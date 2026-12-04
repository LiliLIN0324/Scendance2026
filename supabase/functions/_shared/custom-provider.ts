import { z } from 'zod';
import { ApiError } from './domain.ts';
import type { Backend } from './backend.ts';
import type { Env } from './http.ts';
import type { ChatProviderCapability } from './chat-provider.ts';

/**
 * 用户级“自定义兼容端点”。
 *
 * 接入范式与主流 OpenAI-compatible 服务一致：
 *   Base URL（到 /v1 为止，也接受完整的 /chat/completions）+ API Key + 模型 id。
 * 密钥只以 AES-GCM 密文落库，浏览器只拿到 label/baseUrl/model/updatedAt。
 *
 * 一个用户一行，id 固定为 'custom'，复用既有 chat provider 槽位；
 * 用户行优先于服务端 AGENT_CHAT_* 的全局 custom 槽。
 */

export const CUSTOM_PROVIDER_ID = 'custom' as const;
const CUSTOM_PROVIDER_PREFIX = 'scendance:custom-chat-provider:v1:';

const rawProviderSchema = z.object({
  label: z.string().min(1).max(40),
  baseUrl: z.string().min(8).max(500),
  model: z.string().min(1).max(120),
  keyCiphertext: z.string().min(1).max(4096).optional(),
  keyIv: z.string().min(1).max(128).optional(),
  updatedAt: z.unknown().optional(),
});

export const customProviderInputSchema = z.strictObject({
  label: z.string().trim().min(1).max(40).optional(),
  baseUrl: z.string().trim().min(8).max(500),
  /** 更新时省略表示保留原密钥；首次接入必填。 */
  apiKey: z.string().trim().min(8).max(512).optional(),
  model: z.string().trim().min(1).max(120),
});

export type CustomProviderInput = z.infer<typeof customProviderInputSchema>;

export interface UserCustomProvider {
  label: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  updatedAt: string | null;
}

export interface CustomProviderMetadata {
  label: string;
  baseUrl: string;
  model: string;
  updatedAt: string | null;
}

const encoder = new TextEncoder();
const keyCache = new Map<string, Promise<CryptoKey>>();

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  let binary: string;
  try {
    binary = atob(value);
  } catch {
    throw new ApiError('CUSTOM_PROVIDER_SECRET_INVALID', 500);
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function encryptionSecret(env: Env): string {
  const dedicated = env('CUSTOM_PROVIDER_ENCRYPTION_KEY')?.trim();
  if (dedicated) return dedicated;
  // 部署基线已经要求 service role key；没有单独配置加密密钥时用它派生，
  // 避免“功能上线但所有人还要再补一个 secret 才能用”。轮换 service role key
  // 会让旧密文不可解，这是明确的取舍，部署时优先配置独立密钥。
  const service = env('SUPABASE_SERVICE_ROLE_KEY')?.trim();
  if (service) return service;
  throw new ApiError('CUSTOM_PROVIDER_ENCRYPTION_NOT_CONFIGURED', 503);
}

function encryptionKey(env: Env): Promise<CryptoKey> {
  const secret = encryptionSecret(env);
  const cached = keyCache.get(secret);
  if (cached) return cached;
  const derived = crypto.subtle.digest('SHA-256', encoder.encode(CUSTOM_PROVIDER_PREFIX + secret))
    .then(bytes => crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']));
  keyCache.set(secret, derived);
  return derived;
}

async function encryptSecret(env: Env, plaintext: string): Promise<{ keyCiphertext: string; keyIv: string }> {
  const key = await encryptionKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(plaintext));
  return { keyCiphertext: toBase64(new Uint8Array(ciphertext)), keyIv: toBase64(iv) };
}

async function decryptSecret(env: Env, ciphertext: string, iv: string): Promise<string> {
  const key = await encryptionKey(env);
  try {
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(iv) },
      key,
      fromBase64(ciphertext),
    );
    return new TextDecoder().decode(plaintext);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError('CUSTOM_PROVIDER_SECRET_INVALID', 500);
  }
}

function privateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;
  // 纯数字主机（十进制 IPv4）和 ``::`` 未指定地址同样可能落回本机。
  if (host === '::' || /^\d+$/.test(host)) return true;
  const ipv4 = host.startsWith('::ffff:') ? host.slice('::ffff:'.length) : host;
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(ipv4)) {
    const parts = ipv4.split('.').map(Number);
    if (parts.some(part => part > 255)) return true;
    return parts[0] === 0 || parts[0] === 10 || parts[0] === 127
      || (parts[0] === 169 && parts[1] === 254)
      || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
      || (parts[0] === 192 && parts[1] === 168)
      || (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127);
  }
  if (host.startsWith('::ffff:7f') || host.startsWith('::ffff:0:')) return true;
  return host === '::1' || (host.includes(':') && (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')));
}

/**
 * Base URL 规范化：
 * - 只接受 https；本机 http 仅在 CUSTOM_PROVIDER_ALLOW_HTTP=1 时放行；
 * - 拒绝账号、查询串、片段和私网/回环字面量，避免把服务端当成任意内网代理；
 * - 用户粘完整的 /chat/completions 也可以，统一裁掉后再由 chatRequest 拼接。
 */
export function normalizeCustomProviderBaseUrl(raw: string, env: Env): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new ApiError('CUSTOM_PROVIDER_URL_INVALID', 422);
  }
  const local = url.protocol === 'http:'
    && ['localhost', '127.0.0.1', '[::1]', '::1'].includes(url.hostname)
    && env('CUSTOM_PROVIDER_ALLOW_HTTP') === '1';
  if (!local && url.protocol !== 'https:') throw new ApiError('CUSTOM_PROVIDER_URL_INVALID', 422);
  if (url.username || url.password || url.search || url.hash) throw new ApiError('CUSTOM_PROVIDER_URL_INVALID', 422);
  if (!local && privateHost(url.hostname)) throw new ApiError('CUSTOM_PROVIDER_URL_INVALID', 422);

  const suffix = '/chat/completions';
  let path = url.pathname.replace(/\/+$/, '');
  if (path.endsWith(suffix)) path = path.slice(0, -suffix.length).replace(/\/+$/, '');
  url.pathname = path || '/';
  return url.toString().replace(/\/$/, '');
}

function metadata(raw: z.infer<typeof rawProviderSchema>): CustomProviderMetadata {
  const updated = typeof raw.updatedAt === 'string' ? raw.updatedAt : null;
  return { label: raw.label, baseUrl: raw.baseUrl, model: raw.model, updatedAt: updated };
}

async function rawCustomProvider(backend: Backend, actor: string): Promise<z.infer<typeof rawProviderSchema> | null> {
  // 迁移未部署时视为“没有用户自定义行”，让既有 env 槽继续工作；
  // 写接口在 save/delete 里单独报 503。
  if (!backend.customProvider) return null;
  const result = await backend.customProvider(actor, 'get', {});
  if (!result || typeof result !== 'object' || result.configured !== true) return null;
  return rawProviderSchema.parse(result.provider);
}

/** 读取并解密当前用户端点；仅服务端调用。 */
export async function readUserCustomProvider(backend: Backend, env: Env, actor: string): Promise<UserCustomProvider | null> {
  const raw = await rawCustomProvider(backend, actor);
  if (!raw) return null;
  if (!raw.keyCiphertext || !raw.keyIv) throw new ApiError('CUSTOM_PROVIDER_SECRET_INVALID', 500);
  return {
    label: raw.label,
    baseUrl: normalizeCustomProviderBaseUrl(raw.baseUrl, env),
    model: raw.model,
    apiKey: await decryptSecret(env, raw.keyCiphertext, raw.keyIv),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
  };
}

export async function getCustomProviderMetadata(backend: Backend, actor: string): Promise<CustomProviderMetadata | null> {
  const raw = await rawCustomProvider(backend, actor);
  return raw ? metadata(raw) : null;
}

export async function saveUserCustomProvider(
  backend: Backend,
  env: Env,
  actor: string,
  input: CustomProviderInput,
): Promise<CustomProviderMetadata> {
  if (!backend.customProvider) throw new ApiError('CUSTOM_PROVIDER_UNAVAILABLE', 503);
  const baseUrl = normalizeCustomProviderBaseUrl(input.baseUrl, env);
  const existing = await rawCustomProvider(backend, actor);
  let secret: { keyCiphertext: string; keyIv: string };
  if (input.apiKey) {
    secret = await encryptSecret(env, input.apiKey);
  } else if (existing) {
    // 编辑元数据时不必重新输入密钥；密文原样保留。
    if (!existing.keyCiphertext || !existing.keyIv) throw new ApiError('CUSTOM_PROVIDER_SECRET_INVALID', 500);
    secret = { keyCiphertext: existing.keyCiphertext, keyIv: existing.keyIv };
  } else {
    throw new ApiError('CUSTOM_PROVIDER_KEY_REQUIRED', 422);
  }
  const label = input.label?.trim() || new URL(baseUrl).hostname.slice(0, 40);
  const result = await backend.customProvider(actor, 'put', {
    label,
    baseUrl,
    model: input.model,
    ...secret,
  });
  const saved = rawProviderSchema.parse(result.provider);
  return metadata(saved);
}

export async function deleteUserCustomProvider(backend: Backend, actor: string): Promise<void> {
  if (!backend.customProvider) throw new ApiError('CUSTOM_PROVIDER_UNAVAILABLE', 503);
  await backend.customProvider(actor, 'delete', {});
}

/** 把用户端点投影成 chatRequest 能消费的 env 视图。 */
export function customProviderView(base: Env, provider: UserCustomProvider): Env {
  const overrides: Record<string, string> = {
    BAILIAN_PRODUCT_ENABLED: '',
    AGENT_CHAT_PROFILE: '',
    AGENT_CHAT_BASE_URL: provider.baseUrl,
    AGENT_CHAT_KEY: provider.apiKey,
    AGENT_CHAT_MODEL: provider.model,
    AGENT_CHAT_MODELS: '',
    AGENT_CHAT_GENERIC: '1',
  };
  return (key: string) => (Object.prototype.hasOwnProperty.call(overrides, key) ? overrides[key] : base(key));
}

export function customProviderCapability(provider: UserCustomProvider | CustomProviderMetadata): ChatProviderCapability {
  return {
    id: CUSTOM_PROVIDER_ID,
    label: provider.label,
    configured: true,
    agentTools: true,
    model: provider.model,
    models: [],
  };
}

/** 能力清单里用用户行覆盖全局 custom 槽；没有用户行时保持原 env 行为。 */
export function mergeCustomProviderCapability(
  providers: ChatProviderCapability[],
  provider: CustomProviderMetadata | null,
): ChatProviderCapability[] {
  if (!provider) return providers;
  return providers.map(item => item.id === CUSTOM_PROVIDER_ID ? customProviderCapability(provider) : item);
}
