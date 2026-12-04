-- 用户级自定义 OpenAI 兼容端点。
--
-- 设计取舍：
-- * 只允许一行/用户。本轮产品入口是“接入新模型”一个表单，重复提交即更新，
--   不先做多端点管理；表结构用 owner_id 主键把“一人一个”写死在约束里。
-- * 密钥只存密文。Edge Function 用 AES-GCM 加密后写入，明文只在请求内存里；
--   这张表没有 RLS policy，只授给 service_role，浏览器永远读不到。
-- * 元数据（label / base_url / model）与密文同表，便于一个 RPC 原子读写；
--   RPC 只返回元数据和密文，解密发生在 Edge Function。

create table if not exists scene_private.custom_chat_providers (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 40),
  base_url text not null check (char_length(base_url) between 8 and 500),
  model text not null check (char_length(model) between 1 and 120),
  key_ciphertext text not null check (char_length(key_ciphertext) between 1 and 4096),
  key_iv text not null check (char_length(key_iv) between 1 and 128),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);

alter table scene_private.custom_chat_providers enable row level security;
revoke all on scene_private.custom_chat_providers from public, anon, authenticated;
grant select, insert, update, delete on scene_private.custom_chat_providers to service_role;

create or replace function public.custom_provider_rpc(p_actor uuid, p_action text, p_data jsonb default '{}')
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r scene_private.custom_chat_providers%rowtype;
begin
  if p_actor is null then raise exception 'UNAUTHENTICATED'; end if;

  if p_action = 'get' then
    select * into r from scene_private.custom_chat_providers where owner_id = p_actor;
    if not found then
      return jsonb_build_object('configured', false);
    end if;
    return jsonb_build_object(
      'configured', true,
      'provider', jsonb_build_object(
        'label', r.label,
        'baseUrl', r.base_url,
        'model', r.model,
        'keyCiphertext', r.key_ciphertext,
        'keyIv', r.key_iv,
        'updatedAt', r.updated_at
      )
    );
  end if;

  if p_action = 'put' then
    if char_length(coalesce(p_data->>'label','')) not between 1 and 40
       or char_length(coalesce(p_data->>'baseUrl','')) not between 1 and 500
       or char_length(coalesce(p_data->>'model','')) not between 1 and 120
       or char_length(coalesce(p_data->>'keyCiphertext','')) not between 1 and 4096
       or char_length(coalesce(p_data->>'keyIv','')) not between 1 and 128
    then
      raise exception 'INVALID_CUSTOM_PROVIDER';
    end if;

    insert into scene_private.custom_chat_providers
      (owner_id, label, base_url, model, key_ciphertext, key_iv)
    values
      (p_actor, p_data->>'label', p_data->>'baseUrl', p_data->>'model', p_data->>'keyCiphertext', p_data->>'keyIv')
    on conflict (owner_id) do update set
      label = excluded.label,
      base_url = excluded.base_url,
      model = excluded.model,
      key_ciphertext = excluded.key_ciphertext,
      key_iv = excluded.key_iv,
      updated_at = clock_timestamp()
    returning * into r;

    return jsonb_build_object(
      'configured', true,
      'provider', jsonb_build_object(
        'label', r.label,
        'baseUrl', r.base_url,
        'model', r.model,
        'updatedAt', r.updated_at
      )
    );
  end if;

  if p_action = 'delete' then
    delete from scene_private.custom_chat_providers where owner_id = p_actor;
    return jsonb_build_object('configured', false);
  end if;

  raise exception 'INVALID_ACTION';
end;
$$;

revoke all on function public.custom_provider_rpc(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.custom_provider_rpc(uuid, text, jsonb) to service_role;
