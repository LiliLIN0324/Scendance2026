-- 项目记忆 / 工作室默认偏好 · 迁移审阅稿（2026-12-05）
--
-- 状态：**审阅稿，未执行**。按 AGENTS.md §八，数据库迁移需要人 review 后才能 apply；
-- 本文件由 Agent 起草，不得由 Agent 自行执行、不得自动进 supabase/migrations。
-- 审阅通过后，改名为 supabase/migrations/<timestamp>_project_memory.sql 再走正常流程。
--
-- 验证方式：`tests/project-memory-integration.test.ts` 在 PGlite 里执行本文件，
-- 走真实 RPC 验证读写/越权/上限；这不等于在真实 Supabase 上执行过迁移。
--
-- 口径：
-- - 只存用户明确确认过的偏好短句；不存对话原文、不存客户个人信息。
-- - facts 是 jsonb 数组，元素形状由 supabase/functions/_shared/project-memory.ts 解释；
--   数据库兜底「是数组、条数与总长有上限」，语义校验在应用层。
-- - 访问只走 service_role（与 conversation_turns 同口径），不给 authenticated 直接读写；
--   RLS 开启但当前不建 policy，service_role 绕过 RLS。
-- - 独立 project_memory_rpc，不往 scene_rpc 里塞分支：后者已被多轮迁移整段 replace。

create table if not exists scene_private.project_memory (
  project_id uuid primary key references scene_private.projects(id) on delete cascade,
  facts jsonb not null default '[]'::jsonb,
  updated_by uuid references auth.users,
  updated_at timestamptz not null default clock_timestamp(),
  check (jsonb_typeof(facts) = 'array' and jsonb_array_length(facts) <= 20)
);

create table if not exists scene_private.studio_preferences (
  studio_id uuid primary key references scene_private.studios(id) on delete cascade,
  facts jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default clock_timestamp(),
  check (jsonb_typeof(facts) = 'array' and jsonb_array_length(facts) <= 20)
);

alter table scene_private.project_memory enable row level security;
alter table scene_private.studio_preferences enable row level security;
revoke all on scene_private.project_memory from public, anon, authenticated;
revoke all on scene_private.studio_preferences from public, anon, authenticated;
grant select, insert, update, delete on scene_private.project_memory to service_role;
grant select, insert, update, delete on scene_private.studio_preferences to service_role;

create or replace function public.project_memory_rpc(p_actor uuid, p_action text, p_data jsonb default '{}')
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  p scene_private.projects;
  m scene_private.members;
  v_facts jsonb;
  v_add jsonb;
  v_item jsonb;
  v_text text;
  v_count integer;
  v_total integer;
  v_target uuid;
begin
  if p_actor is null then raise exception 'UNAUTHENTICATED'; end if;

  if p_action = 'get' then
    select * into p from scene_private.projects where id = (p_data->>'projectId')::uuid;
    if not found then raise exception 'PROJECT_NOT_FOUND'; end if;
    select * into m from scene_private.members where studio_id = p.studio_id and user_id = p_actor;
    if not found then raise exception 'PROJECT_NOT_FOUND'; end if;
    return jsonb_build_object(
      'project', coalesce((select facts from scene_private.project_memory where project_id = p.id), '[]'::jsonb),
      'studio', coalesce((select facts from scene_private.studio_preferences where studio_id = p.studio_id), '[]'::jsonb));
  end if;

  if p_action not in ('put', 'put_studio') then raise exception 'UNKNOWN_ACTION'; end if;

  v_add := p_data->'additions';
  if v_add is null or jsonb_typeof(v_add) <> 'array' or jsonb_array_length(v_add) = 0 then
    raise exception 'MEMORY_INVALID';
  end if;
  if jsonb_array_length(v_add) > 20 then raise exception 'MEMORY_LIMIT'; end if;

  for v_item in select value from jsonb_array_elements(v_add) loop
    if v_item is null or jsonb_typeof(v_item) is distinct from 'object' then raise exception 'MEMORY_INVALID'; end if;
    v_text := regexp_replace(btrim(coalesce(v_item->>'text', '')), '\s+', ' ', 'g');
    if length(v_text) < 1 or length(v_text) > 200 then raise exception 'MEMORY_INVALID'; end if;
    if v_text ~ '[[:cntrl:]]' then raise exception 'MEMORY_INVALID'; end if;
  end loop;

  if p_action = 'put' then
    select * into p from scene_private.projects where id = (p_data->>'projectId')::uuid for update;
    if not found then raise exception 'PROJECT_NOT_FOUND'; end if;
    select * into m from scene_private.members where studio_id = p.studio_id and user_id = p_actor;
    if not found or m.role not in ('owner', 'editor') then raise exception 'PROJECT_NOT_FOUND'; end if;

    v_facts := coalesce((select facts from scene_private.project_memory where project_id = p.id), '[]'::jsonb);
    -- 同文本不重复；整批里也不重复（两个 additions 文本相同只留一条）。
    select coalesce(jsonb_agg(f), '[]'::jsonb) into v_facts
      from jsonb_array_elements(v_facts) f
      where not exists (
        select 1 from jsonb_array_elements(v_add) a
        where regexp_replace(btrim(a->>'text'), '\s+', ' ', 'g') = f->>'text');
    select coalesce(jsonb_agg(fact), '[]'::jsonb) into v_facts
      from (
        select value as fact from jsonb_array_elements(v_facts)
        union all
        select jsonb_build_object(
          'id', gen_random_uuid()::text,
          'text', regexp_replace(btrim(a->>'text'), '\s+', ' ', 'g'),
          'source', coalesce(a->>'source', 'user'),
          'createdAt', to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
        from (
          select distinct on (regexp_replace(btrim(a->>'text'), '\s+', ' ', 'g')) a
          from jsonb_array_elements(v_add) a
          order by regexp_replace(btrim(a->>'text'), '\s+', ' ', 'g')
        ) a
      ) merged(fact);
    select jsonb_array_length(v_facts), coalesce(sum(length(f->>'text')), 0)
      into v_count, v_total from jsonb_array_elements(v_facts) f;
    if v_count > 20 or v_total > 1200 then raise exception 'MEMORY_LIMIT'; end if;

    insert into scene_private.project_memory(project_id, facts, updated_by)
      values (p.id, v_facts, p_actor)
      on conflict (project_id) do update
        set facts = excluded.facts, updated_by = excluded.updated_by, updated_at = clock_timestamp();
    return jsonb_build_object(
      'project', v_facts,
      'studio', coalesce((select facts from scene_private.studio_preferences where studio_id = p.studio_id), '[]'::jsonb));
  end if;

  -- put_studio：只有工作室 owner 能改默认偏好。
  v_target := (p_data->>'studioId')::uuid;
  select * into m from scene_private.members where studio_id = v_target and user_id = p_actor;
  if not found or m.role <> 'owner' then raise exception 'PROJECT_NOT_FOUND'; end if;

  v_facts := coalesce((select facts from scene_private.studio_preferences where studio_id = v_target), '[]'::jsonb);
  select coalesce(jsonb_agg(f), '[]'::jsonb) into v_facts
    from jsonb_array_elements(v_facts) f
    where not exists (
      select 1 from jsonb_array_elements(v_add) a
      where regexp_replace(btrim(a->>'text'), '\s+', ' ', 'g') = f->>'text');
  select coalesce(jsonb_agg(fact), '[]'::jsonb) into v_facts
    from (
      select value as fact from jsonb_array_elements(v_facts)
      union all
      select jsonb_build_object(
        'id', gen_random_uuid()::text,
        'text', regexp_replace(btrim(a->>'text'), '\s+', ' ', 'g'),
        'source', coalesce(a->>'source', 'user'),
        'createdAt', to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
      from (
        select distinct on (regexp_replace(btrim(a->>'text'), '\s+', ' ', 'g')) a
        from jsonb_array_elements(v_add) a
        order by regexp_replace(btrim(a->>'text'), '\s+', ' ', 'g')
      ) a
    ) merged(fact);
  select jsonb_array_length(v_facts), coalesce(sum(length(f->>'text')), 0)
    into v_count, v_total from jsonb_array_elements(v_facts) f;
  if v_count > 20 or v_total > 1200 then raise exception 'MEMORY_LIMIT'; end if;

  insert into scene_private.studio_preferences(studio_id, facts)
    values (v_target, v_facts)
    on conflict (studio_id) do update set facts = excluded.facts, updated_at = clock_timestamp();
  return jsonb_build_object(
    'project', '[]'::jsonb,
    'studio', v_facts);
end $$;

revoke all on function public.project_memory_rpc(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.project_memory_rpc(uuid, text, jsonb) to service_role;
