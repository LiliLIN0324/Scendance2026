-- 云端 Agent 会话：正文、备忘录与目录统一由 conversation_rpc 写入。
create table if not exists scene_private.conversation_sessions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  studio_id uuid,
  project_id uuid,
  activity_key text not null check (length(activity_key) between 1 and 240),
  session_key text not null check (length(session_key) between 1 and 120),
  title text not null check (length(title) between 1 and 80),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  favorite boolean not null default false,
  memo text,
  bubbles jsonb not null default '[]'::jsonb,
  revision bigint not null default 1 check (revision > 0),
  deleted_at timestamptz,
  unique (owner_id, project_id, activity_key, session_key)
);
create unique index if not exists conversation_sessions_scope_key_idx on scene_private.conversation_sessions(owner_id, coalesce(project_id,'00000000-0000-0000-0000-000000000000'::uuid), activity_key, session_key);
create index if not exists conversation_sessions_scope_idx on scene_private.conversation_sessions(owner_id, project_id, activity_key, updated_at desc) where deleted_at is null;
create table if not exists scene_private.conversation_session_scopes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  project_id uuid,
  activity_key text not null check (length(activity_key) between 1 and 240),
  active_session_key text,
  unique (owner_id, project_id, activity_key)
);
alter table scene_private.conversation_sessions enable row level security;
alter table scene_private.conversation_session_scopes enable row level security;
revoke all on scene_private.conversation_sessions, scene_private.conversation_session_scopes from public, anon, authenticated;
grant select, insert, update, delete on scene_private.conversation_sessions, scene_private.conversation_session_scopes to service_role;

create or replace function public.conversation_rpc(p_actor uuid, p_action text, p_data jsonb default '{}')
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  p scene_private.projects; v_project uuid; v_studio uuid; v_rows jsonb; v_active text; v_session scene_private.conversation_sessions;
  v_activity text; v_key text; v_base bigint; v_hit boolean;
begin
  if p_actor is null then raise exception 'UNAUTHENTICATED'; end if;
  if p_action like 'session.%' then
    v_project := nullif(p_data->>'projectId','')::uuid;
    v_activity := p_data->>'activityKey';
    if v_activity is null or length(v_activity) not between 1 and 240 then raise exception 'INVALID_ARGUMENT'; end if;
    if v_project is not null then
      select * into p from scene_private.projects where id=v_project and deleted_at is null;
      if not found or not scene_private.is_member(p_actor,p.studio_id) then raise exception 'PROJECT_NOT_FOUND'; end if;
      v_studio := p.studio_id;
    end if;
    if p_action='session.list' then
      select coalesce(jsonb_agg(jsonb_build_object(
        'id',session_key,'title',title,'createdAt',floor(extract(epoch from created_at)*1000)::bigint,
        'updatedAt',floor(extract(epoch from updated_at)*1000)::bigint,'favorite',favorite,'activityKey',activity_key,
        'projectId',project_id,'memo',memo,'bubbles',bubbles) order by favorite desc, updated_at desc), '[]'::jsonb)
      into v_rows from scene_private.conversation_sessions
      where owner_id=p_actor and project_id is not distinct from v_project and activity_key=v_activity and deleted_at is null;
      select active_session_key into v_active from scene_private.conversation_session_scopes where owner_id=p_actor and project_id is not distinct from v_project and activity_key=v_activity;
      if not exists(select 1 from scene_private.conversation_sessions where owner_id=p_actor and project_id is not distinct from v_project and activity_key=v_activity and session_key=v_active and deleted_at is null) then v_active:=null; end if;
      return jsonb_build_object('sessions',v_rows,'activeId',v_active);
    end if;
    if p_action='session.active' then
      v_active:=nullif(p_data->>'activeId','');
      if v_active is not null and not exists(select 1 from scene_private.conversation_sessions where owner_id=p_actor and project_id is not distinct from v_project and activity_key=v_activity and session_key=v_active and deleted_at is null) then raise exception 'SESSION_NOT_FOUND'; end if;
      insert into scene_private.conversation_session_scopes(owner_id,project_id,activity_key,active_session_key) values(p_actor,v_project,v_activity,v_active)
      on conflict(owner_id,project_id,activity_key) do update set active_session_key=excluded.active_session_key;
      return jsonb_build_object('saved',true);
    end if;
    if p_action='session.delete' then
      -- v_base=0 表示调用方不要求 CAS（与 upsert 同义）；此时删除是幂等的：
      -- 行不存在按「已删除」返回，不再抛 SESSION_CONFLICT，否则前端删没有的行会被判成同步失败。
      v_key:=p_data->>'sessionId'; v_base:=coalesce((p_data->>'expectedUpdatedAt')::bigint,0);
      update scene_private.conversation_sessions set deleted_at=clock_timestamp(),revision=revision+1
      where owner_id=p_actor and project_id is not distinct from v_project and activity_key=v_activity and session_key=v_key and deleted_at is null
        and (v_base=0 or floor(extract(epoch from updated_at)*1000)::bigint=v_base);
      v_hit:=found;
      if not v_hit and v_base<>0 then raise exception 'SESSION_CONFLICT'; end if;
      update scene_private.conversation_session_scopes set active_session_key=null where owner_id=p_actor and project_id is not distinct from v_project and activity_key=v_activity and active_session_key=v_key;
      return jsonb_build_object('deleted',v_hit);
    end if;
    if p_action='session.upsert' then
      if p_data->'session'->>'projectId' is distinct from p_data->>'projectId' or p_data->'session'->>'activityKey' is distinct from v_activity then raise exception 'SESSION_SCOPE_MISMATCH'; end if;
      v_key:=p_data->'session'->>'id'; v_base:=coalesce((p_data->>'expectedUpdatedAt')::bigint,0);
      select * into v_session from scene_private.conversation_sessions where owner_id=p_actor and project_id is not distinct from v_project and activity_key=v_activity and session_key=v_key for update;
      if found then
        if v_session.deleted_at is not null or (v_base<>0 and floor(extract(epoch from v_session.updated_at)*1000)::bigint<>v_base) then raise exception 'SESSION_CONFLICT'; end if;
        -- 契约里的时间戳是毫秒；整数除法会截成秒，回读值就不等于写入值（CAS 会误判冲突），必须按 double 保全毫秒。
        update scene_private.conversation_sessions set title=p_data->'session'->>'title',updated_at=to_timestamp((p_data->'session'->>'updatedAt')::bigint::double precision/1000),favorite=(p_data->'session'->>'favorite')::boolean,memo=p_data->'session'->'memo',bubbles=p_data->'session'->'bubbles',revision=revision+1 where id=v_session.id;
      else
        if v_base<>0 then raise exception 'SESSION_CONFLICT'; end if;
        insert into scene_private.conversation_sessions(owner_id,studio_id,project_id,activity_key,session_key,title,created_at,updated_at,favorite,memo,bubbles)
        values(p_actor,v_studio,v_project,v_activity,v_key,p_data->'session'->>'title',to_timestamp((p_data->'session'->>'createdAt')::bigint::double precision/1000),to_timestamp((p_data->'session'->>'updatedAt')::bigint::double precision/1000),(p_data->'session'->>'favorite')::boolean,p_data->'session'->'memo',p_data->'session'->'bubbles');
      end if;
      return jsonb_build_object('saved',true);
    end if;
  end if;
  if p_action='turn.put' then
    v_project := nullif(p_data->>'projectId','')::uuid;
    if v_project is not null then
      select * into p from scene_private.projects where id=v_project and deleted_at is null;
      if not found or not scene_private.is_member(p_actor,p.studio_id) then raise exception 'PROJECT_NOT_FOUND'; end if;
      v_studio := p.studio_id;
    end if;
    insert into scene_private.conversation_turns(turn_key,owner_id,studio_id,project_id,session_id,turn_index,surface,user_text,assistant_text,provider,model,tool_summary,outcome,error_code,latency_ms,agent_run_id)
    values((p_data->>'turnKey')::uuid,p_actor,v_studio,v_project,left(coalesce(p_data->>'sessionId','unknown'),120),coalesce((p_data->>'turnIndex')::int,0),p_data->>'surface',left(p_data->>'userText',8000),left(nullif(p_data->>'assistantText',''),40000),nullif(p_data->>'provider',''),nullif(p_data->>'model',''),coalesce(p_data->'toolSummary','[]'::jsonb),p_data->>'outcome',nullif(p_data->>'errorCode',''),nullif(p_data->>'latencyMs','')::int,nullif(p_data->>'agentRunId','')::uuid)
    on conflict(owner_id,turn_key) do update set assistant_text=coalesce(excluded.assistant_text,scene_private.conversation_turns.assistant_text),provider=coalesce(excluded.provider,scene_private.conversation_turns.provider),model=coalesce(excluded.model,scene_private.conversation_turns.model),tool_summary=case when jsonb_array_length(excluded.tool_summary)>0 then excluded.tool_summary else scene_private.conversation_turns.tool_summary end,outcome=excluded.outcome,error_code=coalesce(excluded.error_code,scene_private.conversation_turns.error_code),latency_ms=coalesce(excluded.latency_ms,scene_private.conversation_turns.latency_ms),agent_run_id=coalesce(excluded.agent_run_id,scene_private.conversation_turns.agent_run_id),updated_at=clock_timestamp()
    returning id into v_project;
    return jsonb_build_object('id',v_project);
  end if;
  if p_action='turn.list' then
    v_project:=nullif(p_data->>'projectId','')::uuid;
    if v_project is null then raise exception 'INVALID_ARGUMENT'; end if;
    select * into p from scene_private.projects where id=v_project and deleted_at is null;
    if not found or not scene_private.is_member(p_actor,p.studio_id) then raise exception 'PROJECT_NOT_FOUND'; end if;
    select coalesce(jsonb_agg(row order by turn_index,created_at),'[]'::jsonb) into v_rows from (select jsonb_build_object('id',id,'turnIndex',turn_index,'surface',surface,'userText',user_text,'assistantText',assistant_text,'outcome',outcome,'errorCode',error_code,'createdAt',created_at) as row from scene_private.conversation_turns where project_id=v_project and (nullif(p_data->>'sessionId','') is null or session_id=p_data->>'sessionId') order by turn_index,created_at limit least(coalesce((p_data->>'limit')::int,100),200)) t;
    return v_rows;
  end if;
  raise exception 'UNKNOWN_ACTION';
end $$;
revoke all on function public.conversation_rpc(uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.conversation_rpc(uuid,text,jsonb) to service_role;
