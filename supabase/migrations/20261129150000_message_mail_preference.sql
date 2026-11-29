-- 私信邮件提醒的个人开关（2026-11-29 用户要求「提醒偏好可以加一下」）。
--
-- 为什么单独一张表 + 单独一个 RPC，而不是往 scene_private.user_preferences 的
-- 白名单里加一个键：那个写入口在 public.scene_rpc 里，而这个仓库的 scene_rpc 是
-- 「整份复制再重定义」演进的大分发器——为了一个布尔值再复制一遍，会把同期别人的
-- 分支一起卷进来（同类事故在本仓库发生过）。这里只做加法：新表、新函数，
-- 现有 scene_rpc / studio_rpc 一个字都不动；回滚只需要 drop 这两个对象。
--
-- 默认开：没有记录 = 收提醒，与加邮件链路之前的行为一致。

create table if not exists scene_private.message_mail_preferences (
  user_id uuid primary key references auth.users on delete cascade,
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table scene_private.message_mail_preferences enable row level security;
revoke all on table scene_private.message_mail_preferences from public, anon, authenticated;
grant select, insert, update, delete on table scene_private.message_mail_preferences to service_role;

create or replace function public.message_mail_rpc(
  p_actor uuid,
  p_action text,
  p_data jsonb default '{}'
) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare next_enabled boolean;
begin
  if p_actor is null then raise exception 'UNAUTHENTICATED'; end if;

  if p_action = 'message-mail.get' then
    return jsonb_build_object('enabled', coalesce(
      (select enabled from scene_private.message_mail_preferences where user_id = p_actor), true));
  end if;

  if p_action = 'message-mail.put' then
    if jsonb_typeof(p_data->'enabled') <> 'boolean' then
      raise exception 'INVALID_PREFERENCE_VALUE';
    end if;
    next_enabled := (p_data->>'enabled')::boolean;
    insert into scene_private.message_mail_preferences(user_id, enabled)
      values (p_actor, next_enabled)
      on conflict (user_id) do update set enabled = excluded.enabled, updated_at = now();
    return jsonb_build_object('enabled', next_enabled);
  end if;

  raise exception 'UNKNOWN_ACTION';
end $$;

revoke all on function public.message_mail_rpc(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.message_mail_rpc(uuid, text, jsonb) to service_role;
