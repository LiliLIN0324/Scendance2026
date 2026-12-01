-- 历史审阅稿；用户于 2026-12-01 确认修复与发版后，落为
-- supabase/migrations/20261201140000_agent_observation_repair.sql。
-- 本文件保留审阅依据；实际执行状态见 Agent 收口文档 §10。
-- 对齐现有 TypeScript 工具/错误白名单；不改身份、租约、128帧或6轮上限。
alter table scene_private.agent_run_events drop constraint agent_run_events_tool_check;
alter table scene_private.agent_run_events add constraint agent_run_events_tool_check
  check (tool is null or tool in ('get_scene','search_resources','search_places','search_web','fetch_page','inspect_zone','find_free_areas','prepare_seating_candidate','prepare_shared_seating_candidate','create_parametric_model','inspect_materials','customize_material','validate_candidate','submit_candidates','get_bom','start_lux3d_model','get_outdoor_plan','prepare_plan_zones','prepare_plan_facilities','prepare_plan_routes','prepare_plan_workers','validate_plan_candidate','submit_plan_candidates'));
alter table scene_private.agent_run_events drop constraint agent_run_events_error_code_check;
alter table scene_private.agent_run_events add constraint agent_run_events_error_code_check
  check (error_code is null or error_code in ('INVALID_TOOL_INPUT','UNKNOWN_TOOL','AGENT_TOOL_FAILED','CANDIDATE_GEOMETRY_CONFLICT','CANDIDATES_NOT_DISTINCT','DIMENSION_CONFLICT','INVALID_SELECTION','INVALID_MATERIAL_TARGET','OBJECT_LOCKED','OBJECT_NOT_FOUND','OUT_OF_BOUNDS','STRUCTURAL_COLLISION','RESOURCE_NOT_FOUND','PREPARED_CANDIDATE_NOT_FOUND','VALIDATED_CANDIDATE_NOT_FOUND','SEATING_ALLOCATION_CONFLICT','SEATING_ALLOCATION_UNCONFIRMED','SEATING_SPEC_CONFLICT','SEATING_SPEC_UNCONFIRMED','PLACE_SEARCH_FAILED','PLACE_SEARCH_UNAVAILABLE','PLAN_UNKNOWN_TEMPLATE','PLAN_UNKNOWN_ZONE','PLAN_UNKNOWN_NODE','PLAN_CANDIDATE_NOT_FOUND'));

-- 后续 state_hygiene 迁移曾覆写掉 thought 支持。恢复带 kind/round/thought 的帧与读回形状，
-- 保留最新只读 lease 检查；append 锁 run 行并使用75ms锁超时，保持原有身份/租约/期限护栏。
create or replace function public.agent_run_events_rpc(p_actor uuid,p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security invoker set search_path='' as $$
declare r scene_private.agent_runs; p scene_private.projects; cursor_value integer; next_seq integer; round_value integer; result jsonb;
begin
  if p_actor is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into p from scene_private.projects where id=(p_data->>'projectId')::uuid and deleted_at is null;
  if not found or not scene_private.is_member(p_actor,p.studio_id) then raise exception 'PROJECT_NOT_FOUND'; end if;
  if p_action='append' then
    -- Observability must yield promptly to the actual run when its row is busy.
    perform set_config('lock_timeout','75ms',true);
    select * into r from scene_private.agent_runs where id=(p_data->>'id')::uuid and project_id=p.id and owner_id=p_actor for update;
  else
    select * into r from scene_private.agent_runs where id=(p_data->>'id')::uuid and project_id=p.id and owner_id=p_actor;
  end if;
  if not found then raise exception 'AGENT_RUN_NOT_FOUND'; end if;
  if p_action='append' then
    if r.state<>'running' or r.deadline<=clock_timestamp() or r.claim is distinct from (p_data->>'claim')::uuid then raise exception 'AGENT_RUN_STOPPED'; end if;
    -- Match the running agent's existing run-then-project lock order and lease/revision guard.
    -- The short lock timeout is telemetry-only: competing user actions must not wait on it.
    perform scene_private.check_lease_current(p_actor,r.input||jsonb_build_object('projectId',p.id));
    if jsonb_typeof(p_data->'event') is distinct from 'object'
       or ((p_data->'event') - array['tool','stage','outcome','errorCode','argsSummary','durationMs','thought','round']) <> '{}'::jsonb
    then raise exception 'INVALID_AGENT_EVENT'; end if;
    select coalesce(max(seq),0)+1 into next_seq from scene_private.agent_run_events where run_id=r.id;
    if next_seq>128 then raise exception 'AGENT_EVENT_LIMIT'; end if;
    if p_data->'event' ? 'thought' then
      -- A thought frame carries exactly round + thought; anything else is refused.
      if ((p_data->'event') - array['thought','round']) <> '{}'::jsonb
         or jsonb_typeof(p_data->'event'->'thought') <> 'string'
         or char_length(p_data->'event'->>'thought') not between 1 and 400
      then raise exception 'INVALID_AGENT_EVENT'; end if;
      begin round_value:=(p_data->'event'->>'round')::integer;
      exception when others then raise exception 'INVALID_AGENT_EVENT'; end;
      if round_value is null or round_value<1 or round_value>6 then raise exception 'INVALID_AGENT_EVENT'; end if;
      insert into scene_private.agent_run_events(run_id,seq,kind,round,thought,tool,stage,outcome,error_code)
        values(r.id,next_seq,'thought',round_value,p_data->'event'->>'thought',null,null,null,null);
      return jsonb_build_object('seq',next_seq);
    end if;
    if p_data->'event'->>'argsSummary' is not null and char_length(p_data->'event'->>'argsSummary') > 240 then raise exception 'INVALID_AGENT_EVENT'; end if;
    insert into scene_private.agent_run_events(run_id,seq,kind,tool,stage,outcome,error_code,args_summary,duration_ms)
      values(r.id,next_seq,'tool',p_data->'event'->>'tool',p_data->'event'->>'stage',p_data->'event'->>'outcome',p_data->'event'->>'errorCode',
        p_data->'event'->>'argsSummary',
        case when p_data->'event'->'durationMs' is null then null else (p_data->'event'->>'durationMs')::integer end);
    return jsonb_build_object('seq',next_seq);
  elsif p_action='list' then
    cursor_value:=coalesce((p_data->>'after')::integer,0);
    if cursor_value<0 or cursor_value>128 then raise exception 'INVALID_AGENT_EVENT'; end if;
    select jsonb_build_object('events',coalesce(jsonb_agg(jsonb_build_object(
        'seq',seq,'kind',kind,'tool',tool,'stage',stage,'outcome',outcome,'errorCode',error_code,
        'argsSummary',args_summary,'durationMs',duration_ms,'round',round,'thought',thought) order by seq),'[]'::jsonb),
      'nextCursor',coalesce(max(seq),cursor_value),'mayBeIncomplete',true) into result
      from (select seq,kind,tool,stage,outcome,error_code,args_summary,duration_ms,round,thought
        from scene_private.agent_run_events where run_id=r.id and seq>cursor_value order by seq limit 50) e;
    return result;
  end if;
  raise exception 'UNKNOWN_ACTION';
end $$;
revoke all on function public.agent_run_events_rpc(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.agent_run_events_rpc(uuid,text,jsonb) to service_role;
