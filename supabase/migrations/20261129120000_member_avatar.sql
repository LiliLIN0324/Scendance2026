-- 成员头像进云端：此前头像只存在浏览器 localStorage，key 是本机 userId，
-- 只有本人那张能被读到，同事一律显示字母圆片（见 account-avatars.ts 的旧注释）。
-- 这里把「我选的那一张」挂到 (studio_id,user_id) 这一行上，成员接口带出来，两边的圆片就一致了。
-- 只存预设 id（'01'…'10'），不存 URL：预设是仓库里的静态 svg，存 URL 会让别人指向一个本机路径。
alter table scene_private.members
  add column avatar text check (avatar is null or avatar ~ '^[0-9a-z_-]{1,32}$');

-- studio_rpc 历史上是整表 replace 演进：这里复制 20261120150000 的现行定义，只加三处——
--   1) studios.members.list 回带 avatar；
--   2) 新增 studios.members.avatar：本人改本人（编辑成员也要能改，所以放在负责人闸门之前）；
--   3) studios.members.put 的回执同样带 avatar，与成员表一致。
create or replace function public.studio_rpc(p_actor uuid, p_action text, p_data jsonb default '{}') returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare st scene_private.studios; m scene_private.members; msg scene_private.member_messages;
        peer uuid; target uuid; created boolean; marked integer; invite_email text; avatar_id text;
begin
  if p_actor is null then raise exception 'UNAUTHENTICATED'; end if;
  if p_action='studios.create' then
    insert into scene_private.studios(id,name) values ((p_data->>'requestId')::uuid,p_data->>'name')
      on conflict (id) do nothing;
    created := found;
    select * into st from scene_private.studios where id=(p_data->>'requestId')::uuid for update;
    select * into m from scene_private.members where studio_id=st.id and role='owner';
    if not created then
      if m.user_id is distinct from p_actor or st.name is distinct from p_data->>'name' or m.display_name is distinct from p_data->>'displayName' then
        raise exception 'IDEMPOTENCY_CONFLICT';
      end if;
    else
      insert into scene_private.members(studio_id,user_id,role,display_name)
        values (st.id,p_actor,'owner',p_data->>'displayName') returning * into m;
    end if;
    return jsonb_build_object('id',st.id,'name',st.name,'role',m.role,'displayName',m.display_name);
  end if;

  select * into st from scene_private.studios where id=(p_data->>'studioId')::uuid for update;
  if not found or not scene_private.is_member(p_actor,st.id) then raise exception 'STUDIO_NOT_FOUND'; end if;
  if p_action='studios.projects.list' then
    return coalesce((select jsonb_agg(to_jsonb(x) order by x.updated_at desc,x.id) from (
      select pr.id,pr.name,pr.studio_id,pr.revision,pr.updated_at,pr.visibility,pr.lease_expires,
        case when pr.lease_expires>clock_timestamp() then membership.display_name end as current_editor
      from scene_private.projects pr left join scene_private.members membership on membership.studio_id=pr.studio_id and membership.user_id=pr.lease_user
      where pr.studio_id=st.id and pr.deleted_at is null
        and (pr.created_by=p_actor or pr.visibility in ('team','view-only'))
    ) x),'[]');
  end if;
  if p_action='studios.members.list' then
    return coalesce((select jsonb_agg(jsonb_build_object('userId',user_id,'role',role,'displayName',display_name,
        'email',scene_private.member_email(user_id),'avatar',avatar)
      order by role desc,display_name,user_id) from scene_private.members where studio_id=st.id),'[]');
  end if;

  peer := nullif(p_data->>'peerId','')::uuid;
  if p_action='studios.messages.list' then
    if not scene_private.is_member(peer,st.id) then raise exception 'USER_NOT_FOUND'; end if;
    return coalesce((select jsonb_agg(x order by x."createdAt",x.id) from (
      select id,from_user as "fromUserId",to_user as "toUserId",body,created_at as "createdAt",read_at as "readAt"
      from scene_private.member_messages
      where studio_id=st.id and ((from_user=p_actor and to_user=peer) or (from_user=peer and to_user=p_actor))
      order by created_at desc,id desc limit 200
    ) x),'[]');
  end if;
  if p_action='studios.messages.send' then
    if not scene_private.is_member(peer,st.id) then raise exception 'USER_NOT_FOUND'; end if;
    insert into scene_private.member_messages(id,studio_id,from_user,to_user,body,read_at)
      values ((p_data->>'requestId')::uuid,st.id,p_actor,peer,p_data->>'body',
        case when peer=p_actor then clock_timestamp() end)
      on conflict (id) do nothing;
    created := found;
    select * into msg from scene_private.member_messages where id=(p_data->>'requestId')::uuid;
    if not found then raise exception 'MESSAGE_NOT_FOUND'; end if;
    if not created and (msg.studio_id<>st.id or msg.from_user<>p_actor or msg.to_user<>peer
      or msg.body is distinct from p_data->>'body') then
      raise exception 'IDEMPOTENCY_CONFLICT';
    end if;
    return jsonb_build_object('id',msg.id,'fromUserId',msg.from_user,'toUserId',msg.to_user,
      'body',msg.body,'createdAt',msg.created_at,'readAt',msg.read_at);
  end if;
  if p_action='studios.messages.read' then
    update scene_private.member_messages set read_at=clock_timestamp()
      where studio_id=st.id and to_user=p_actor and from_user=peer and read_at is null;
    get diagnostics marked = row_count;
    return jsonb_build_object('marked',marked);
  end if;
  if p_action='studios.messages.unread' then
    return coalesce((select jsonb_agg(jsonb_build_object('userId',user_id,'count',unread) order by user_id) from (
      select from_user as user_id,count(*) as unread from scene_private.member_messages
      where studio_id=st.id and to_user=p_actor and read_at is null and from_user<>p_actor
      group by from_user
    ) x),'[]');
  end if;

  -- 头像只由本人改：编辑成员也要能换，因此放在下面的负责人闸门之前。
  -- 传 null / 空串表示回到默认（前端继续按 userId 派生），不删除成员行。
  if p_action='studios.members.avatar' then
    target := nullif(p_data->>'userId','')::uuid;
    if target is distinct from p_actor then raise exception 'FORBIDDEN'; end if;
    avatar_id := nullif(lower(btrim(coalesce(p_data->>'avatar',''))),'');
    if avatar_id is not null and avatar_id !~ '^[0-9a-z_-]{1,32}$' then raise exception 'INVALID_AVATAR'; end if;
    update scene_private.members set avatar=avatar_id
      where studio_id=st.id and user_id=p_actor returning * into m;
    if not found then raise exception 'USER_NOT_FOUND'; end if;
    return jsonb_build_object('userId',m.user_id,'avatar',m.avatar);
  end if;

  if not exists(select 1 from scene_private.members where studio_id=st.id and user_id=p_actor and role='owner') then
    raise exception 'FORBIDDEN';
  end if;
  if p_action='studios.rename' then
    update scene_private.studios set name=p_data->>'name' where id=st.id returning * into st;
    select * into m from scene_private.members where studio_id=st.id and user_id=p_actor;
    return jsonb_build_object('id',st.id,'name',st.name,'role',m.role,'displayName',m.display_name);
  elsif p_action='studios.delete' then
    if exists(select 1 from scene_private.projects where studio_id=st.id and deleted_at is null) then raise exception 'STUDIO_NOT_EMPTY'; end if;
    update scene_private.studios set deleted_at=clock_timestamp() where id=st.id;
    delete from scene_private.members where studio_id=st.id;
    return '{"removed":true}';
  end if;

  invite_email := nullif(lower(trim(coalesce(p_data->>'email',''))),'');
  if invite_email is not null then
    target := scene_private.member_id_by_email(invite_email);
    if target is null then raise exception 'USER_NOT_FOUND'; end if;
  else
    target := (p_data->>'userId')::uuid;
  end if;
  if exists(select 1 from scene_private.members where studio_id=st.id and user_id=target and role='owner') then
    raise exception 'OWNER_PROTECTED';
  end if;
  if p_action='studios.members.put' then
    begin
      insert into scene_private.members(studio_id,user_id,role,display_name) values (st.id,target,'editor',p_data->>'displayName')
        on conflict (studio_id,user_id) do update set display_name=excluded.display_name returning * into m;
    exception when foreign_key_violation then
      raise exception 'USER_NOT_FOUND';
    end;
    return jsonb_build_object('userId',m.user_id,'role',m.role,'displayName',m.display_name,
      'email',scene_private.member_email(m.user_id),'avatar',m.avatar);
  elsif p_action='studios.members.remove' then
    perform id from scene_private.projects where studio_id=st.id order by id for update;
    delete from scene_private.members where studio_id=st.id and user_id=target and role='editor';
    update scene_private.projects set lease_user=null,lease_session=null,lease_expires=null,lease_generation=lease_generation+1
      where studio_id=st.id and lease_user=target;
    return '{"removed":true}';
  end if;
  raise exception 'UNKNOWN_ACTION';
end $$;

revoke all on function public.studio_rpc(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.studio_rpc(uuid, text, jsonb) to service_role;
