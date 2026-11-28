-- 20261112191350_create_place_shapes_hangzhou.sql
--
-- 【此文件是按线上实况重建的，不是原始迁移】
-- 背景：远端 supabase_migrations.schema_migrations 记着 20261112191350 | create_place_shapes_hangzhou，
-- 但仓库、git 历史与各 worktree 里都没有对应文件，`supabase db push` 因此报
-- "Remote migration versions not found in local migrations directory."。
-- 本文件按 2026-11-29 的线上实况逐字重建 schema：列、索引、RLS 与策略全部取自线上
-- pg_catalog / pg_policies，未凭记忆杜撰。
--
-- 刻意只写 schema、不写数据：杭州 AOI 数据由受控 service_role 脚本或 definer RPC 灌入
-- （见 docs/plans/2026-11-23-place-outline-supply-plan.md:172「共享库写入只走 service_role 脚本或受控 definer RPC」）。
-- 该文档 :47 也早已记明「public.place_shapes 线上直连可读，无对应 migration 文件」。
--
-- 重建时保留线上实况、不做「顺手改进」，包括两处观察：
--   1) 该表没有主键/唯一约束（id 与 name_norm 都可能重复；文档 :83 提到 IN77 有 7 条重复行待合并）；
--   2) pg_trgm 是项目级启用的扩展（仓库内没有任何迁移创建它），本文件依赖它，但不代为创建。
-- 若要改这两点，请另开新迁移——线上表已存在，修改本文件不会回头影响它。

create table if not exists public.place_shapes (
  name_norm text not null,
  id text not null,
  name text not null,
  kind text not null default 'area',
  center_lng double precision not null,
  center_lat double precision not null,
  bounds jsonb not null,
  polygon jsonb not null,
  pts integer not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists place_shapes_center_idx
  on public.place_shapes using btree (center_lng, center_lat);
create index if not exists place_shapes_name_norm_idx
  on public.place_shapes using btree (name_norm);
create index if not exists place_shapes_name_norm_trgm_idx
  on public.place_shapes using gin (name_norm gin_trgm_ops);

alter table public.place_shapes enable row level security;

grant select, insert, update on public.place_shapes to anon, authenticated;
grant all on public.place_shapes to service_role;

drop policy if exists place_shapes_select_public on public.place_shapes;
create policy place_shapes_select_public
  on public.place_shapes for select
  to anon, authenticated
  using (true);

-- 写入只允许杭州 bbox 内、点数与名字长度合理的行（线上策略原文）。
drop policy if exists place_shapes_insert_hangzhou on public.place_shapes;
create policy place_shapes_insert_hangzhou
  on public.place_shapes for insert
  to anon, authenticated
  with check (
    center_lng >= 119.9 and center_lng <= 120.9
    and center_lat >= 29.9 and center_lat <= 30.6
    and pts >= 3 and pts <= 2000
    and char_length(name_norm) >= 1 and char_length(name_norm) <= 80
  );

drop policy if exists place_shapes_update_hangzhou on public.place_shapes;
create policy place_shapes_update_hangzhou
  on public.place_shapes for update
  to anon, authenticated
  using (
    center_lng >= 119.9 and center_lng <= 120.9
    and center_lat >= 29.9 and center_lat <= 30.6
  );
