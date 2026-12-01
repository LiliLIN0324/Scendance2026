-- 2026-12-02：任务清单帧（kind='plan'）。
--
-- 为什么要第三种帧：`tool` 是回执（刚做了什么），`thought` 是自述（这一轮怎么想）。
-- 界面上要回答的第三个问题是「还要做哪几件事」——那是模型自己列的计划，既不是回执，
-- 也不能塞进 400 字的 thought 里当文本让前端去解析。塞进去就等于让前端从散文里
-- 推断计划，而推断出来的进度不是事实。
--
-- 形状固定：plan = {"items":[{"id","label","status"}]}，1–8 项，status ∈
-- pending|doing|done|skipped。整表覆盖，不做增量合并：模型每次提交完整清单，
-- 读回时就取最后一次，不会出现半新半旧的清单。
--
-- 与既有帧一样，plan 不是完成证明：某项标 done 只代表模型这么说，真实执行仍看 tool 帧。
-- 旧行 kind 仍走默认值 'tool'，旧客户端忽略多余字段；未跑这条迁移前，runner 发的 plan
-- 帧会被 append 拒绝，run 本身不受影响（事件写入一直是 best-effort）。

alter table scene_private.agent_run_events
  add column if not exists plan jsonb;

alter table scene_private.agent_run_events drop constraint if exists agent_run_events_kind_check;
alter table scene_private.agent_run_events
  add constraint agent_run_events_kind_check check (kind in ('tool','thought','plan'));

alter table scene_private.agent_run_events drop constraint if exists agent_run_events_plan_check;
alter table scene_private.agent_run_events
  add constraint agent_run_events_plan_check check (
    plan is null or (
      jsonb_typeof(plan) = 'object'
      and case
        when jsonb_typeof(plan->'items') is distinct from 'array' then false
        else jsonb_array_length(plan->'items') between 1 and 8
      end
    )
  );

alter table scene_private.agent_run_events drop constraint if exists agent_run_events_frame_check;
alter table scene_private.agent_run_events
  add constraint agent_run_events_frame_check check (
    (kind='tool' and tool is not null and stage is not null and thought is null and round is null and plan is null)
    or (kind='thought' and thought is not null and round is not null
        and tool is null and stage is null and outcome is null and error_code is null
        and args_summary is null and duration_ms is null and plan is null)
    or (kind='plan' and plan is not null
        and tool is null and stage is null and outcome is null and error_code is null
        and args_summary is null and duration_ms is null and thought is null and round is null)
  );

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
       or ((p_data->'event') - array['tool','stage','outcome','errorCode','argsSummary','durationMs','thought','round','plan']) <> '{}'::jsonb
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
    if p_data->'event' ? 'plan' then
      -- A plan frame carries exactly {plan:{items:[...]}}; a malformed list is refused
      -- rather than stored, so the UI never reads a half-shaped checklist.
      -- Checks are sequential IFs, not one big OR: PostgreSQL does not guarantee
      -- evaluation order inside an expression, and jsonb_array_length on a
      -- non-array raises instead of returning NULL.
      if ((p_data->'event') - array['plan']) <> '{}'::jsonb
         or jsonb_typeof(p_data->'event'->'plan') is distinct from 'object'
         or jsonb_typeof(p_data->'event'->'plan'->'items') is distinct from 'array'
      then raise exception 'INVALID_AGENT_EVENT'; end if;
      if jsonb_array_length(p_data->'event'->'plan'->'items') not between 1 and 8 then raise exception 'INVALID_AGENT_EVENT'; end if;
      if exists (
           select 1 from jsonb_array_elements(p_data->'event'->'plan'->'items') item
           where jsonb_typeof(item) is distinct from 'object'
              or jsonb_typeof(item->'id') is distinct from 'string'
              or jsonb_typeof(item->'label') is distinct from 'string'
              or char_length(item->>'label') not between 1 and 40
              or char_length(item->>'id') not between 1 and 24
              or coalesce(item->>'status','') not in ('pending','doing','done','skipped')
         )
      then raise exception 'INVALID_AGENT_EVENT'; end if;
      insert into scene_private.agent_run_events(run_id,seq,kind,plan)
        values(r.id,next_seq,'plan',p_data->'event'->'plan');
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
        'argsSummary',args_summary,'durationMs',duration_ms,'round',round,'thought',thought,'plan',plan) order by seq),'[]'::jsonb),
      'nextCursor',coalesce(max(seq),cursor_value),'mayBeIncomplete',true) into result
      from (select seq,kind,tool,stage,outcome,error_code,args_summary,duration_ms,round,thought,plan
        from scene_private.agent_run_events where run_id=r.id and seq>cursor_value order by seq limit 50) e;
    return result;
  end if;
  raise exception 'UNKNOWN_ACTION';
end $$;
revoke all on function public.agent_run_events_rpc(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.agent_run_events_rpc(uuid,text,jsonb) to service_role;
