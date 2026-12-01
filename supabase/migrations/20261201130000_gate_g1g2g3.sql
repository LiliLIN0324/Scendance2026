-- Gate G1/G2/G3 landing migration (signed off S1/S2/S3/S4 on 2026-12-01; see
-- docs/contracts/2026-12-01-gate-signoff-board.md). Local scaffold only: NOT applied to
-- the live database, NOT deployed. Function bodies below were taken from the PGlite fixture
-- baseline via pg_get_functiondef; only the signed-off deltas are applied.
--
-- G1 (S1/S2): advisory lock and busy check scope tighten to (owner_id, project_id).
-- Lock key uses its own agent-project-lock: namespace, kept separate from the durable
-- agent: idempotency key. The unique (owner_id, project_id, request_key) stays untouched.
-- G2 (S3): events RPC merges the thought/round frame back into the hygiene body; lease
-- guard stays the read-only check_lease_current, lock_timeout 75ms and event advisory lock
-- are preserved.
-- G3 (S4): project_plans child table + indexes. G4 (S5) needs no DB change: the existing
-- jsonb_typeof(object) fallback is kept as-is, no schemaVersion check is added here.


CREATE OR REPLACE FUNCTION public.agent_rpc_scene_unguarded_internal(p_actor uuid, p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $$
declare r scene_private.agent_runs; p scene_private.projects; c jsonb; stored jsonb; items jsonb:='[]'; v_day date;
  v_pending jsonb; v_plan jsonb; v_refund numeric; v_hit uuid;
begin
  select * into p from scene_private.projects where id=(p_data->>'projectId')::uuid;
  if p_actor is null or not found or not scene_private.is_member(p_actor,p.studio_id) then raise exception 'PROJECT_NOT_FOUND'; end if;
  if p_action='create' then
    perform pg_advisory_xact_lock(hashtextextended('agent-project-lock:'||p_actor::text||':'||p.id::text,0));
    perform pg_advisory_xact_lock(hashtextextended('agent:'||p_actor::text||':'||p.id::text||':'||(p_data->'input'->>'requestId'),0));
    select * into r from scene_private.agent_runs where owner_id=p_actor and project_id=p.id and request_key=(p_data->'input'->>'requestId')::uuid for update;
    if found then
      if r.fingerprint is distinct from p_data->>'fingerprint' then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
      return scene_private.agent_view(r)||'{"reused":true}';
    end if;
    perform scene_private.require_lease(p_actor,p_data->'input'||jsonb_build_object('projectId',p.id));
    perform scene_private.check_assets(p_actor,p_data->'input'->'scene');
    if exists(select 1 from scene_private.agent_runs where owner_id=p_actor and project_id=p.id and state in ('queued','running') and deadline>clock_timestamp()) then raise exception 'AI_BUSY'; end if;
    insert into scene_private.agent_runs(owner_id,project_id,request_key,fingerprint,input,base_hash,execution_mode)
      values(p_actor,p.id,(p_data->'input'->>'requestId')::uuid,p_data->>'fingerprint',p_data->'input',p_data->>'baseHash',p_data->>'executionMode') returning * into r;
    return scene_private.agent_view(r)||'{"reused":false}';
  end if;
  -- Read without a row lock first. Writes re-select with `for update` below.
  if p_action='by_request' then
    select * into r from scene_private.agent_runs where owner_id=p_actor and project_id=p.id and request_key=(p_data->>'requestId')::uuid;
  else
    select * into r from scene_private.agent_runs where id=(p_data->>'id')::uuid and owner_id=p_actor and project_id=p.id;
  end if;
  if not found then raise exception 'AGENT_RUN_NOT_FOUND'; end if;
  if r.state in ('queued','running') and r.deadline<=clock_timestamp() then
    -- Conditional convergence: exactly one caller wins, everyone else reads the
    -- converged row. Refund only after a row was actually updated.
    update scene_private.agent_runs set
      state=case when jsonb_array_length(candidates)>0 or jsonb_array_length(coalesce(plan_candidates,'[]'::jsonb))>0 then 'complete' else 'failed' end,
      error_code='AGENT_DEADLINE',
      progress='执行已中断，保留有效结果',
      evaluation=case when (input->>'jevEnabled')::boolean then jsonb_build_object('status','partial','message','运行已中断，保留通过检查的方案，未完成评价。') else null end
      where id=r.id and state in ('queued','running') and deadline<=clock_timestamp()
      returning id into v_hit;
    if v_hit is not null then
      v_refund:=scene_private.refund_unused_agent_calls(r.id);
      if v_refund>0 then
        update scene_private.agent_runs set committed_cents=greatest(0,committed_cents-v_refund) where id=r.id;
      end if;
    end if;
    if p_action='by_request' then
      select * into r from scene_private.agent_runs where owner_id=p_actor and project_id=p.id and request_key=(p_data->>'requestId')::uuid;
    else
      select * into r from scene_private.agent_runs where id=(p_data->>'id')::uuid and owner_id=p_actor and project_id=p.id;
    end if;
    if not found then raise exception 'AGENT_RUN_NOT_FOUND'; end if;
  end if;
  if p_action in ('get','by_request') then
    -- 轮询走 slim：运行中只回摘要，终态照旧回全量（确认卡要 base_scene/candidate）。
    -- 不传 slim 的调用方（恢复、旧客户端、测试）语义完全不变。
    if coalesce((p_data->>'slim')::boolean,false) and r.state in ('queued','running') then
      return scene_private.agent_view(r)||'{"candidates":[],"planCandidates":[]}'::jsonb;
    end if;
    return scene_private.agent_view(r);
  end if;
  -- Every remaining action mutates (or must observe a stable row): lock now.
  select * into r from scene_private.agent_runs where id=r.id for update;
  if not found then raise exception 'AGENT_RUN_NOT_FOUND'; end if;
  if p_action='note' then
    if r.state not in ('queued','running') or r.deadline<=clock_timestamp() then raise exception 'AGENT_RUN_STOPPED'; end if;
    update scene_private.agent_runs
      set steer_notes=case when jsonb_array_length(steer_notes)>=8 then steer_notes - 0 else steer_notes end
        || jsonb_build_array(jsonb_build_object('text',left(coalesce(p_data->>'note',''),500),'at',clock_timestamp())),
      steer_total=steer_total+1
      where id=r.id returning * into r;
    return scene_private.agent_view(r)||'{"accepted":true}';
  end if;
  if p_action='cancel' then
    if r.state in ('queued','running') then
      v_refund:=scene_private.refund_unused_agent_calls(r.id);
    else
      v_refund:=0;
    end if;
    update scene_private.agent_runs set state='cancelled',progress='已取消',execution_mode='preview',
      committed_cents=greatest(0,committed_cents-coalesce(v_refund,0))
      where id=r.id returning * into r;
    return scene_private.agent_view(r);
  end if;
  if p_action='start' then
    if r.state<>'queued' then return '{"claimed":false}'; end if;
    update scene_private.agent_runs set state='running',claim=gen_random_uuid(),progress='正在读取当前场景',phase=coalesce(phase,'survey'),
      deadline=least(clock_timestamp()+interval '90 seconds',created_at+interval '10 minutes')
      where id=r.id returning * into r;
    return jsonb_build_object('claimed',true,'claim',r.claim,'input',r.input,'deadline',r.deadline,'studioId',p.studio_id,'phase',r.phase);
  end if;
  if r.state<>'running' or r.claim is distinct from (p_data->>'claim')::uuid then raise exception 'AGENT_RUN_STOPPED'; end if;
  if p_action='take_notes' then
    v_pending:=r.steer_notes;
    if v_pending='[]'::jsonb then return '{"notes":[]}'; end if;
    update scene_private.agent_runs set steer_notes='[]',
      deadline=least(clock_timestamp()+interval '90 seconds',created_at+interval '10 minutes') where id=r.id;
    return jsonb_build_object('notes',coalesce((select jsonb_agg(e->>'text') from jsonb_array_elements(v_pending) e),'[]'::jsonb));
  end if;
  if p_action='fail' then
    -- A retried fail must not refund the same charge twice: only a transition
    -- out of queued/running owns the unused-step refund.
    if r.state in ('queued','running') then
      v_refund:=scene_private.refund_unused_agent_calls(r.id);
    else
      v_refund:=0;
    end if;
    update scene_private.agent_runs set state=case when (jsonb_array_length(candidates)>0 or jsonb_array_length(coalesce(plan_candidates,'[]'::jsonb))>0) and p_data->>'errorCode' not in ('LEASE_LOST','LEASE_BUSY','REVISION_CONFLICT','FORBIDDEN','PROJECT_NOT_FOUND') then 'complete' else 'failed' end,
      error_code=p_data->>'errorCode',progress='执行中断，原场景与有效方案已保留',
      evaluation=case when (input->>'jevEnabled')::boolean then jsonb_build_object('status','partial','message','后续处理未完成，有效方案已保留，未生成推荐概率。') else null end,
      committed_cents=greatest(0,committed_cents-coalesce(v_refund,0))
      where id=r.id returning * into r;
    return scene_private.agent_view(r);
  end if;
  perform scene_private.require_lease(p_actor,r.input||jsonb_build_object('projectId',p.id));
  if p_action='check' then
    update scene_private.agent_runs set deadline=least(clock_timestamp()+interval '90 seconds',created_at+interval '10 minutes') where id=r.id;
    return jsonb_build_object('active',true);
  end if;
  if p_action='step' then
    if r.call_count>=6 then raise exception 'AGENT_CALL_LIMIT'; end if;
    v_day:=(clock_timestamp() at time zone 'Asia/Shanghai')::date;
    insert into scene_private.text_daily_budgets(usage_day,committed_cents) values(v_day,20)
      on conflict(usage_day) do update set committed_cents=scene_private.text_daily_budgets.committed_cents+20;
    update scene_private.agent_runs set call_count=call_count+1,progress=p_data->>'progress',phase=coalesce(p_data->>'phase',phase),
      committed_cents=committed_cents+20,
      deadline=least(clock_timestamp()+interval '90 seconds',created_at+interval '10 minutes')
      where id=r.id returning * into r;
    return jsonb_build_object('callCount',r.call_count,'phase',r.phase);
  elsif p_action='usage' then
    update scene_private.agent_runs set usage=usage||jsonb_build_array(p_data->'usage'),
      deadline=least(clock_timestamp()+interval '90 seconds',created_at+interval '10 minutes') where id=r.id;
    return '{}';
  elsif p_action='progress' then
    update scene_private.agent_runs set progress=left(p_data->>'progress',200),phase=coalesce(p_data->>'phase',phase),
      deadline=least(clock_timestamp()+interval '90 seconds',created_at+interval '10 minutes') where id=r.id;
    return '{}';
  elsif p_action in ('finish','checkpoint') then
    if jsonb_array_length(p_data->'candidates')>3 then raise exception 'INVALID_CANDIDATES'; end if;
    v_plan:=coalesce(p_data->'planCandidates','[]'::jsonb);
    if jsonb_typeof(v_plan) is distinct from 'array' then raise exception 'INVALID_PLAN_CANDIDATES'; end if;
    if jsonb_array_length(v_plan)>3 then raise exception 'INVALID_CANDIDATES'; end if;
    if p_data ? 'candidates' then
    for c in select value from jsonb_array_elements(p_data->'candidates') loop
      stored:=public.scene_rpc(p_actor,'proposals.store',r.input||jsonb_build_object('projectId',p.id,'id',gen_random_uuid(),
        'baseHash',r.base_hash,'candidate',c->'scene','explanation',c->>'explanation','warnings',c->'warnings'));
      stored:=stored||jsonb_build_object('modelSuggestions',coalesce(c->'modelSuggestions','[]'),'materialSuggestions',coalesce(c->'materialSuggestions','[]'));
      insert into scene_private.agent_proposals values((stored->>'id')::uuid,r.id);
      items:=items||jsonb_build_array(jsonb_build_object('label',c->>'label','title',c->>'title','proposal',stored));
    end loop;
    end if;
    update scene_private.agent_runs set state=case when p_action='checkpoint' then 'running' else 'complete' end,
      progress=case when p_action='checkpoint' then '已保存通过检查的候选方案' else '方案已准备好' end,
      candidates=case when p_data ? 'candidates' then items else candidates end,
      plan_candidates=case when p_data ? 'planCandidates' then v_plan else plan_candidates end,
      evaluation=p_data->'evaluation',message=p_data->>'message',
      deadline=least(clock_timestamp()+interval '90 seconds',created_at+interval '10 minutes')
      where id=r.id returning * into r;
    return scene_private.agent_view(r);
  end if;
  raise exception 'UNKNOWN_ACTION';
end $$;


CREATE OR REPLACE FUNCTION public.agent_rpc_activity_unguarded(p_actor uuid, p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $$
declare
  r scene_private.agent_runs; p scene_private.projects;
  v_input jsonb; v_context jsonb; v_item jsonb; v_ref jsonb; v_result jsonb;
  v_allowed jsonb:='{}'; v_task_ids jsonb:='{}'; v_seen_refs jsonb; v_seen_rows jsonb:='{}';
  v_rows jsonb:='[]'; v_refs jsonb; v_row jsonb; v_sorted_refs jsonb;
  v_key text; v_row_key text; v_title text; v_acceptance text; v_day date;
  v_uuid_pattern constant text := '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$';
begin
  if p_action='create' then
    v_input:=p_data->'input';
    -- A missing discriminator remains the original Scene protocol, including its fingerprint and response.
    if not coalesce(v_input ? 'kind',false) then
      return public.agent_rpc_before_activity_tasks(p_actor,p_action,p_data);
    end if;
    if jsonb_typeof(v_input) is distinct from 'object' or v_input->>'kind' is distinct from 'activity_tasks' then
      raise exception 'INVALID_ACTIVITY_INPUT';
    end if;
  else
    if p_action='by_request' then
      select * into r from scene_private.agent_runs where owner_id=p_actor and project_id=(p_data->>'projectId')::uuid
        and request_key=(p_data->>'requestId')::uuid for update;
    else
      select * into r from scene_private.agent_runs where id=(p_data->>'id')::uuid and owner_id=p_actor
        and project_id=(p_data->>'projectId')::uuid for update;
    end if;
    if not found or r.input->>'kind' is distinct from 'activity_tasks' then
      return public.agent_rpc_before_activity_tasks(p_actor,p_action,p_data);
    end if;
  end if;

  select * into p from scene_private.projects where id=(p_data->>'projectId')::uuid;
  if p_actor is null or not found or p.deleted_at is not null or not scene_private.is_member(p_actor,p.studio_id) then
    raise exception 'PROJECT_NOT_FOUND';
  end if;

  if p_action='create' then
    if not (v_input ?& array['kind','requestId','sessionId','generation','expectedRevision','instruction','activityContext'])
      or exists(select 1 from jsonb_object_keys(v_input) k where k not in ('kind','requestId','sessionId','generation','expectedRevision','instruction','activityContext'))
      or jsonb_typeof(v_input->'requestId') is distinct from 'string' or (v_input->>'requestId') !~* v_uuid_pattern
      or jsonb_typeof(v_input->'sessionId') is distinct from 'string' or (v_input->>'sessionId') !~* v_uuid_pattern
      or jsonb_typeof(v_input->'generation') is distinct from 'number'
      or jsonb_typeof(v_input->'expectedRevision') is distinct from 'number'
      or jsonb_typeof(v_input->'instruction') is distinct from 'string'
      or length(v_input->>'instruction') not between 1 and 6000 or (v_input->>'instruction') ~ '^[[:space:]]*$'
      or jsonb_typeof(p_data->'fingerprint') is distinct from 'string' or length(p_data->>'fingerprint') not between 1 and 256
      or jsonb_typeof(p_data->'baseHash') is distinct from 'string' or (p_data->>'baseHash') !~ '^[a-f0-9]{64}$'
      or (p_data ? 'executionMode' and p_data->>'executionMode' is distinct from 'preview') then
      raise exception 'INVALID_ACTIVITY_INPUT';
    end if;
    if (v_input->>'generation')::numeric not between 1 and 9007199254740991
      or (v_input->>'generation')::numeric <> trunc((v_input->>'generation')::numeric)
      or (v_input->>'expectedRevision')::numeric not between 0 and 9007199254740991
      or (v_input->>'expectedRevision')::numeric <> trunc((v_input->>'expectedRevision')::numeric) then
      raise exception 'INVALID_ACTIVITY_INPUT';
    end if;
    v_context:=v_input->'activityContext';
    if jsonb_typeof(v_context) is distinct from 'object' then raise exception 'INVALID_ACTIVITY_INPUT'; end if;
    if not (v_context ?& array['projectId','dataKind','briefText','tasks','objects'])
      or exists(select 1 from jsonb_object_keys(v_context) k where k not in ('projectId','dataKind','briefText','tasks','objects'))
      or jsonb_typeof(v_context->'projectId') is distinct from 'string' or length(v_context->>'projectId') not between 1 and 128
      or v_context->>'projectId'='local' or (v_context->>'projectId') ~ '^[[:space:]]*$'
      or jsonb_typeof(v_context->'dataKind') is distinct from 'string' or v_context->>'dataKind' not in ('unspecified','rehearsal','real')
      or jsonb_typeof(v_context->'briefText') is distinct from 'string' or length(v_context->>'briefText')>12000
      or jsonb_typeof(v_context->'tasks') is distinct from 'array' or jsonb_typeof(v_context->'objects') is distinct from 'array' then
      raise exception 'INVALID_ACTIVITY_INPUT';
    end if;
    if jsonb_array_length(v_context->'tasks')>500 or jsonb_array_length(v_context->'objects')>500 then raise exception 'INVALID_ACTIVITY_INPUT'; end if;
    -- The edge validates the full context schema; the database protects identity and reference boundaries.
    for v_item in select value from jsonb_array_elements(v_context->'objects') loop
      if jsonb_typeof(v_item) is distinct from 'object' then raise exception 'INVALID_ACTIVITY_INPUT'; end if;
      if exists(select 1 from jsonb_object_keys(v_item) k where k not in ('id','name','type','floorId','floorName','size','color','position','rotation','elevation'))
        or jsonb_typeof(v_item->'id') is distinct from 'string' or length(v_item->>'id') not between 1 and 128
        or (v_item->>'id') ~ '^[[:space:]]*$' then raise exception 'INVALID_ACTIVITY_INPUT'; end if;
      v_key:=scene_private.activity_agent_reference_key(v_item->>'id');
      if v_allowed ? v_key then raise exception 'INVALID_ACTIVITY_INPUT'; end if;
      v_allowed:=v_allowed||jsonb_build_object(v_key,v_item->>'id');
    end loop;
    for v_item in select value from jsonb_array_elements(v_context->'tasks') loop
      if jsonb_typeof(v_item) is distinct from 'object' then raise exception 'INVALID_ACTIVITY_INPUT'; end if;
      if exists(select 1 from jsonb_object_keys(v_item) k where k not in ('id','title','phase','acceptance','plannedStartAt','plannedEndAt','status','objectIds'))
        or jsonb_typeof(v_item->'id') is distinct from 'string' or (v_item->>'id') !~* v_uuid_pattern
        or jsonb_typeof(v_item->'title') is distinct from 'string' or length(v_item->>'title') not between 1 and 120
        or (v_item->>'title') ~ '^[[:space:]]*$'
        or jsonb_typeof(v_item->'phase') is distinct from 'string' or v_item->>'phase' not in ('preparation','setup','event','teardown')
        or jsonb_typeof(v_item->'acceptance') is distinct from 'string' or length(v_item->>'acceptance')>1000
        or jsonb_typeof(v_item->'status') is distinct from 'string' or v_item->>'status' not in ('todo','doing','review','accepted','needs_review')
        or jsonb_typeof(v_item->'objectIds') is distinct from 'array' then raise exception 'INVALID_ACTIVITY_INPUT'; end if;
      v_key:=scene_private.activity_agent_reference_key(v_item->>'id');
      if v_task_ids ? v_key or jsonb_array_length(v_item->'objectIds')>500 then raise exception 'INVALID_ACTIVITY_INPUT'; end if;
      v_task_ids:=v_task_ids||jsonb_build_object(v_key,true);
      v_seen_refs:='{}';
      for v_ref in select value from jsonb_array_elements(v_item->'objectIds') loop
        if jsonb_typeof(v_ref) is distinct from 'string' or length(v_ref#>>'{}') not between 1 and 128
          or (v_ref#>>'{}') ~ '^[[:space:]]*$' then raise exception 'INVALID_ACTIVITY_INPUT'; end if;
        v_key:=scene_private.activity_agent_reference_key(v_ref#>>'{}');
        if not (v_allowed ? v_key) or v_seen_refs ? v_key then raise exception 'INVALID_ACTIVITY_INPUT'; end if;
        v_seen_refs:=v_seen_refs||jsonb_build_object(v_key,true);
      end loop;
    end loop;

    perform pg_advisory_xact_lock(hashtextextended('agent-project-lock:'||p_actor::text||':'||p.id::text,0));
    perform pg_advisory_xact_lock(hashtextextended('agent:'||p_actor::text||':'||p.id::text||':'||(v_input->>'requestId'),0));
    select * into r from scene_private.agent_runs where owner_id=p_actor and project_id=p.id
      and request_key=(v_input->>'requestId')::uuid for update;
    if found then
      if r.fingerprint is distinct from p_data->>'fingerprint' or r.input->>'kind' is distinct from 'activity_tasks' then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
      return scene_private.activity_agent_view(r)||'{"reused":true}';
    end if;
    perform scene_private.require_lease(p_actor,v_input||jsonb_build_object('projectId',p.id));
    if exists(select 1 from scene_private.agent_runs where owner_id=p_actor and project_id=p.id and state in ('queued','running') and deadline>clock_timestamp()) then raise exception 'AI_BUSY'; end if;
    insert into scene_private.agent_runs(owner_id,project_id,request_key,fingerprint,input,base_hash,execution_mode)
      values(p_actor,p.id,(v_input->>'requestId')::uuid,p_data->>'fingerprint',v_input,p_data->>'baseHash','preview') returning * into r;
    return scene_private.activity_agent_view(r)||'{"reused":false}';
  end if;

  if r.state in ('queued','running') and r.deadline<=clock_timestamp() then
    update scene_private.agent_runs set state='failed',error_code='AGENT_DEADLINE',progress='执行已超时',activity_result=null
      where id=r.id returning * into r;
  end if;
  if p_action in ('get','by_request') then return scene_private.activity_agent_view(r); end if;
  if p_action='cancel' then
    update scene_private.agent_runs set state='cancelled',progress='已取消',execution_mode='preview',activity_result=null
      where id=r.id returning * into r;
    return scene_private.activity_agent_view(r);
  end if;
  if p_action='start' then
    if r.state<>'queued' then return '{"claimed":false}'; end if;
    update scene_private.agent_runs set state='running',claim=gen_random_uuid(),progress='正在读取活动资料' where id=r.id returning * into r;
    return jsonb_build_object('claimed',true,'claim',r.claim,'input',r.input,'deadline',r.deadline,'studioId',p.studio_id);
  end if;
  if r.state<>'running' or r.claim is distinct from (p_data->>'claim')::uuid then raise exception 'AGENT_RUN_STOPPED'; end if;
  if p_action='fail' then
    update scene_private.agent_runs set state='failed',error_code=p_data->>'errorCode',progress='执行中断，请重新准备建议',activity_result=null
      where id=r.id returning * into r;
    return scene_private.activity_agent_view(r);
  end if;
  perform scene_private.require_lease(p_actor,r.input||jsonb_build_object('projectId',p.id));
  if p_action='check' then return jsonb_build_object('active',true); end if;
  if p_action='step' then
    if r.call_count>=1 then raise exception 'AGENT_CALL_LIMIT'; end if;
    v_day:=(clock_timestamp() at time zone 'Asia/Shanghai')::date;
    insert into scene_private.text_daily_budgets(usage_day,committed_cents) values(v_day,20)
      on conflict(usage_day) do update set committed_cents=scene_private.text_daily_budgets.committed_cents+20;
    update scene_private.agent_runs set call_count=call_count+1,progress=left(p_data->>'progress',200) where id=r.id returning * into r;
    return jsonb_build_object('callCount',r.call_count);
  elsif p_action='usage' then
    update scene_private.agent_runs set usage=usage||jsonb_build_array(p_data->'usage') where id=r.id;
    return '{}';
  elsif p_action='progress' then
    update scene_private.agent_runs set progress=left(p_data->>'progress',200) where id=r.id;
    return '{}';
  elsif p_action='finish' then
    if p_data ?| array['candidates','evaluation','proposal','scene'] then raise exception 'INVALID_ACTIVITY_RESULT'; end if;
    v_result:=p_data->'activityResult';
    if jsonb_typeof(v_result) is distinct from 'object' then raise exception 'INVALID_ACTIVITY_RESULT'; end if;
    if not (v_result ? 'suggestions') or exists(select 1 from jsonb_object_keys(v_result) k where k<>'suggestions')
      or jsonb_typeof(v_result->'suggestions') is distinct from 'array' then raise exception 'INVALID_ACTIVITY_RESULT'; end if;
    if jsonb_array_length(v_result->'suggestions') not between 1 and 500 then raise exception 'INVALID_ACTIVITY_RESULT'; end if;
    for v_item in select value from jsonb_array_elements(r.input->'activityContext'->'objects') loop
      v_allowed:=v_allowed||jsonb_build_object(scene_private.activity_agent_reference_key(v_item->>'id'),v_item->>'id');
    end loop;
    for v_item in select value from jsonb_array_elements(v_result->'suggestions') loop
      if jsonb_typeof(v_item) is distinct from 'object' then raise exception 'INVALID_ACTIVITY_RESULT'; end if;
      if not (v_item ?& array['title','phase','acceptance'])
        or exists(select 1 from jsonb_object_keys(v_item) k where k not in ('title','phase','acceptance','objectIds'))
        or jsonb_typeof(v_item->'title') is distinct from 'string' or length(v_item->>'title') not between 1 and 120
        or (v_item->>'title') ~ '^[[:space:]]*$'
        or jsonb_typeof(v_item->'phase') is distinct from 'string' or v_item->>'phase' not in ('preparation','setup','event','teardown')
        or jsonb_typeof(v_item->'acceptance') is distinct from 'string' or length(v_item->>'acceptance') not between 1 and 1000
        or (v_item->>'acceptance') ~ '^[[:space:]]*$'
        or (v_item ? 'objectIds' and jsonb_typeof(v_item->'objectIds') is distinct from 'array') then raise exception 'INVALID_ACTIVITY_RESULT'; end if;
      v_refs:=coalesce(v_item->'objectIds','[]');
      if jsonb_array_length(v_refs)>500 then raise exception 'INVALID_ACTIVITY_RESULT'; end if;
      v_seen_refs:='{}'; v_row:='[]';
      for v_ref in select value from jsonb_array_elements(v_refs) loop
        if jsonb_typeof(v_ref) is distinct from 'string' or length(v_ref#>>'{}') not between 1 and 128
          or (v_ref#>>'{}') ~ '^[[:space:]]*$' then raise exception 'INVALID_ACTIVITY_RESULT'; end if;
        v_key:=scene_private.activity_agent_reference_key(v_ref#>>'{}');
        if not (v_allowed ? v_key) or v_seen_refs ? v_key then raise exception 'INVALID_ACTIVITY_RESULT'; end if;
        v_seen_refs:=v_seen_refs||jsonb_build_object(v_key,true);
        v_row:=v_row||jsonb_build_array(v_allowed->>v_key);
      end loop;
      v_title:=regexp_replace(v_item->>'title','^[[:space:]]+|[[:space:]]+$','','g');
      v_acceptance:=regexp_replace(v_item->>'acceptance','^[[:space:]]+|[[:space:]]+$','','g');
      select coalesce(jsonb_agg(k order by k),'[]') into v_sorted_refs from jsonb_object_keys(v_seen_refs) k;
      v_row_key:=jsonb_build_object('title',v_title,'phase',v_item->>'phase','acceptance',v_acceptance,'objectIds',v_sorted_refs)::text;
      if v_seen_rows ? v_row_key then raise exception 'INVALID_ACTIVITY_RESULT'; end if;
      v_seen_rows:=v_seen_rows||jsonb_build_object(v_row_key,true);
      v_rows:=v_rows||jsonb_build_array(jsonb_build_object('title',v_title,'phase',v_item->>'phase','acceptance',v_acceptance,'objectIds',v_row));
    end loop;
    -- Result storage and the completed state are one commit; no Scene proposal is created.
    update scene_private.agent_runs set state='complete',progress='任务建议已准备好',activity_result=jsonb_build_object('suggestions',v_rows),
      error_code=null,message=p_data->>'message' where id=r.id returning * into r;
    return scene_private.activity_agent_view(r);
  end if;
  raise exception 'UNKNOWN_ACTION';
end $$;


create or replace function public.agent_run_events_rpc(p_actor uuid,p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security invoker set search_path='' as $$
declare r scene_private.agent_runs; p scene_private.projects; cursor_value integer; next_seq integer; round_value integer; result jsonb;
begin
  if p_actor is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into p from scene_private.projects where id=(p_data->>'projectId')::uuid and deleted_at is null;
  if not found or not scene_private.is_member(p_actor,p.studio_id) then raise exception 'PROJECT_NOT_FOUND'; end if;
  select * into r from scene_private.agent_runs where id=(p_data->>'id')::uuid and project_id=p.id and owner_id=p_actor;
  if not found then raise exception 'AGENT_RUN_NOT_FOUND'; end if;
  if p_action='append' then
    perform set_config('lock_timeout','75ms',true);
    if r.state<>'running' or r.deadline<=clock_timestamp() or r.claim is distinct from (p_data->>'claim')::uuid then raise exception 'AGENT_RUN_STOPPED'; end if;
    perform scene_private.check_lease_current(p_actor,r.input||jsonb_build_object('projectId',p.id));
    if jsonb_typeof(p_data->'event') <> 'object' or ((p_data->'event') - array['tool','stage','outcome','errorCode','argsSummary','durationMs','thought','round']) <> '{}'::jsonb then raise exception 'INVALID_AGENT_EVENT'; end if;
    perform pg_advisory_xact_lock(hashtextextended('agent-events:'||r.id::text,0));
    select coalesce(max(seq),0)+1 into next_seq from scene_private.agent_run_events where run_id=r.id;
    if next_seq>128 then raise exception 'AGENT_EVENT_LIMIT'; end if;
    if p_data->'event' ? 'thought' then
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
    select jsonb_build_object('events',coalesce(jsonb_agg(jsonb_build_object('seq',seq,'kind',kind,'tool',tool,'stage',stage,'outcome',outcome,'errorCode',error_code,'argsSummary',args_summary,'durationMs',duration_ms,'round',round,'thought',thought) order by seq),'[]'::jsonb),
      'nextCursor',coalesce(max(seq),cursor_value),'mayBeIncomplete',true) into result
      from (select seq,kind,tool,stage,outcome,error_code,args_summary,duration_ms,round,thought from scene_private.agent_run_events where run_id=r.id and seq>cursor_value order by seq limit 50) e;
    return result;
  end if;
  raise exception 'UNKNOWN_ACTION';
end $$;
revoke all on function public.agent_run_events_rpc(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.agent_run_events_rpc(uuid,text,jsonb) to service_role;

-- G3: independent plan records keyed by project; revision monotonic on its own track,
-- never sharing projects.revision. Old projects.scene / outdoor_plans rows stay read-only;
-- migration into this table happens only on an explicit "save as", never a background split.
create table if not exists scene_private.project_plans (
  plan_id      uuid primary key default gen_random_uuid(),
  project_id   uuid not null references scene_private.projects on delete cascade,
  actor        uuid not null references auth.users on delete cascade,
  name         text not null check (length(name) between 1 and 120),
  data         jsonb not null,
  revision     bigint not null default 1,
  local_activity_id text check (local_activity_id is null or length(local_activity_id) between 1 and 200),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create unique index if not exists project_plans_project_local_idx
  on scene_private.project_plans (project_id, local_activity_id)
  where local_activity_id is not null;
create index if not exists project_plans_project_updated_idx
  on scene_private.project_plans (project_id, updated_at desc);

alter table scene_private.project_plans enable row level security;
revoke all on table scene_private.project_plans from anon, authenticated;

grant select, insert, update, delete on scene_private.project_plans to service_role;
