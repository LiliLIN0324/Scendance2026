-- 2026-11-30：可见性预检不要把户外历史的文本项目槽当成 uuid。
--
-- 20261120150000 的 scene_rpc 在转发之前无条件执行
-- `(p_data->>'projectId')::uuid`。云项目读写需要这个转换；
-- outdoor-history 的 projectId 是文本槽（线上实锤：`project:draft`、
-- `project:house-…`、`project:<uuid>`）。文本槽一转就抛
-- `invalid input syntax for type uuid`，边函数只能收成 DATABASE_ERROR 500，
-- 访客空搜和已登录用户的历史都读不到。
--
-- 只把转换收进真正要做可见性预检的动作。其余动作（含 outdoor-history）
-- 原样交给 scene_rpc_before_project_visibility。已应用过的旧函数不会重跑，
-- 所以这里整份替换当前 scene_rpc，不改历史迁移文件。

create or replace function public.scene_rpc(p_actor uuid, p_action text, p_data jsonb default '{}') returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_pr scene_private.projects;
  v_pid uuid;
  v_visibility text;
  -- 改变项目内容或状态的动作；view-only / private 下非物主一律拦在进入下游前。
  v_writes text[] := array[
    'projects.rename', 'projects.delete', 'projects.restore',
    'lease.acquire', 'lease.renew', 'scene.save',
    'proposals.store', 'proposals.apply', 'history.restore', 'publish'
  ];
  -- 读取动作：private 项目对非物主不可见，同样在进入下游前挡掉。
  v_reads text[] := array[
    'projects.get', 'lease.check', 'proposals.get', 'sources.list', 'materials'
  ];
begin
  if p_action = 'projects.list' then
    if p_actor is null then raise exception 'UNAUTHENTICATED'; end if;
    return coalesce((select jsonb_agg(to_jsonb(x)) from (
      select pr.id, pr.name, pr.studio_id, pr.revision, pr.updated_at, pr.visibility,
        case when pr.lease_expires > clock_timestamp() then m.display_name end as current_editor,
        pr.lease_expires
      from scene_private.projects pr
      left join scene_private.members m on m.studio_id = pr.studio_id and m.user_id = pr.lease_user
      where pr.deleted_at is null and (
        pr.created_by = p_actor
        or (pr.visibility in ('team', 'view-only') and scene_private.is_member(p_actor, pr.studio_id))
      )
      order by pr.updated_at desc limit 100) x), '[]'::jsonb);
  end if;

  if p_action = 'projects.set_visibility' then
    if p_actor is null then raise exception 'UNAUTHENTICATED'; end if;
    v_pid := (p_data->>'projectId')::uuid;
    select * into v_pr from scene_private.projects where id = v_pid for update;
    if not found or not scene_private.can_read_project(p_actor, v_pr) then raise exception 'PROJECT_NOT_FOUND'; end if;
    -- 只有物主或工作室 owner 能调整可见性；editor 不能把别人的方案改成私有或只读。
    if v_pr.created_by <> p_actor and not exists(select 1 from scene_private.members
      where studio_id = v_pr.studio_id and user_id = p_actor and role = 'owner') then
      raise exception 'FORBIDDEN';
    end if;
    v_visibility := p_data->>'visibility';
    if v_visibility not in ('team', 'view-only', 'private') then raise exception 'INVALID_VISIBILITY'; end if;
    update scene_private.projects set visibility = v_visibility, updated_at = clock_timestamp()
      where id = v_pr.id returning * into v_pr;
    return to_jsonb(v_pr);
  end if;

  -- 文本项目槽（outdoor-history 的 project:draft / project:house-…）不进这条。
  -- 无条件 ::uuid 会在转发前抛错，调用方只能看到 DATABASE_ERROR。
  if p_action = any(v_writes) or p_action = any(v_reads) then
    v_pid := (p_data->>'projectId')::uuid;
    if v_pid is not null then
      select * into v_pr from scene_private.projects where id = v_pid;
      if found then
        -- 不可读一律按不存在处理，不向同室非受邀成员泄露项目存在。
        if not scene_private.can_read_project(p_actor, v_pr) then raise exception 'PROJECT_NOT_FOUND'; end if;
        if p_action = any(v_writes) and not scene_private.can_edit_project(p_actor, v_pr) then raise exception 'FORBIDDEN'; end if;
      end if;
    end if;
  end if;

  return public.scene_rpc_before_project_visibility(p_actor, p_action, p_data);
end $$;

revoke all on function public.scene_rpc(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.scene_rpc(uuid, text, jsonb) to service_role;
