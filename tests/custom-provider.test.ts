import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApi } from '../supabase/functions/_shared/api.ts';
import { customProviderView, normalizeCustomProviderBaseUrl } from '../supabase/functions/_shared/custom-provider.ts';
import { chatRequest } from '../supabase/functions/_shared/providers.ts';
import type { Env } from '../supabase/functions/_shared/http.ts';
import { database, owner } from './fixtures.ts';

const config: Record<string, string> = {
  CUSTOM_PROVIDER_ENCRYPTION_KEY: 'custom-provider-test-key',
  BRIEF_CONVERSATION_ENABLED: '1',
};
const env: Env = key => config[key];
const auth = { Authorization: `Bearer ${owner}`, 'Content-Type': 'application/json' };

describe('user custom provider', () => {
  let fixture: Awaited<ReturnType<typeof database>>;
  beforeAll(async () => { fixture = await database(); }, 30_000);
  afterAll(async () => { await fixture.db.close(); });

  it('normalizes OpenAI-compatible base URLs and rejects private or credentialed ones', () => {
    expect(normalizeCustomProviderBaseUrl('https://api.example.com/v1/', env)).toBe('https://api.example.com/v1');
    expect(normalizeCustomProviderBaseUrl('https://api.example.com/v1/chat/completions', env)).toBe('https://api.example.com/v1');
    expect(() => normalizeCustomProviderBaseUrl('http://api.example.com/v1', env)).toThrow();
    expect(() => normalizeCustomProviderBaseUrl('https://user:pass@api.example.com/v1', env)).toThrow();
    expect(() => normalizeCustomProviderBaseUrl('https://127.0.0.1/v1', env)).toThrow();
    expect(() => normalizeCustomProviderBaseUrl('https://localhost/v1', env)).toThrow();
    expect(() => normalizeCustomProviderBaseUrl('https://2130706433/v1', env)).toThrow();
    expect(() => normalizeCustomProviderBaseUrl('https://[::ffff:7f00:1]/v1', env)).toThrow();
  });

  it('stores only ciphertext and never returns the key', async () => {
    const api = createApi(fixture.backend, env, vi.fn());
    const put = await api(new Request('https://api.test/chat/custom-provider', {
      method: 'PUT', headers: auth,
      body: JSON.stringify({ label: '测试接入', baseUrl: 'https://api.example.com/v1', apiKey: 'sk-test-secret-value', model: 'gpt-test' }),
    }));
    expect(put.status).toBe(200);
    const body = await put.json() as { provider: Record<string, unknown> };
    expect(body.provider).toMatchObject({ label: '测试接入', baseUrl: 'https://api.example.com/v1', model: 'gpt-test' });
    expect(JSON.stringify(body)).not.toContain('sk-test-secret-value');

    const row = await fixture.db.query<{ key_ciphertext: string; key_iv: string }>(
      'select key_ciphertext, key_iv from scene_private.custom_chat_providers where owner_id=$1', [owner],
    );
    expect(row.rows).toHaveLength(1);
    expect(row.rows[0]!.key_ciphertext).not.toContain('sk-test-secret-value');
    expect(row.rows[0]!.key_iv.length).toBeGreaterThan(0);
  });

  it('adds the user row to capabilities only for an authenticated caller', async () => {
    const api = createApi(fixture.backend, env, vi.fn());
    const anonymous = await api(new Request('https://api.test/chat/capabilities'));
    const anon = await anonymous.json() as { providers: { id: string; configured: boolean }[] };
    expect(anon.providers.find(item => item.id === 'custom')?.configured).toBe(false);

    const authenticated = await api(new Request('https://api.test/chat/capabilities', { headers: { Authorization: `Bearer ${owner}` } }));
    const authed = await authenticated.json() as { providers: { id: string; configured: boolean; label: string; model: string }[] };
    expect(authed.providers.find(item => item.id === 'custom')).toMatchObject({ configured: true, label: '测试接入', model: 'gpt-test' });
  });

  it('routes a pinned custom brief request to the saved endpoint with its decrypted key', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json({
      choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ extraction: { headcount: 30 }, reply: '好的', unhandled: [], factEvidence: [] }) } }],
    }));
    const api = createApi(fixture.backend, env, fetcher);
    const response = await api(new Request('https://api.test/brief/extract', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ responseMode: 'conversation_v1', message: '30人', history: [], provider: 'custom' }),
    }));
    expect(response.status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe('https://api.example.com/v1/chat/completions');
    expect((init as RequestInit).headers).toMatchObject({ Authorization: 'Bearer sk-test-secret-value' });
    expect(JSON.parse(String((init as RequestInit).body))).toMatchObject({ model: 'gpt-test' });
  });

  it('keeps the saved key when metadata is edited without a new key, then removes it', async () => {
    const api = createApi(fixture.backend, env, vi.fn());
    const put = await api(new Request('https://api.test/chat/custom-provider', {
      method: 'PUT', headers: auth,
      body: JSON.stringify({ label: '改名', baseUrl: 'https://api.example.com/v1', model: 'gpt-test-2' }),
    }));
    expect(put.status).toBe(200);
    expect((await put.json() as { provider: { label: string; model: string } }).provider).toMatchObject({ label: '改名', model: 'gpt-test-2' });

    const del = await api(new Request('https://api.test/chat/custom-provider', { method: 'DELETE', headers: auth }));
    expect(del.status).toBe(200);
    const capabilities = await api(new Request('https://api.test/chat/capabilities', { headers: { Authorization: `Bearer ${owner}` } }));
    expect((await capabilities.json() as { providers: { id: string; configured: boolean }[] }).providers.find(item => item.id === 'custom')?.configured).toBe(false);
  });

  it('projects the decrypted provider into the chat env without leaking it into defaults', () => {
    const view = customProviderView(env, {
      label: 'x', baseUrl: 'https://api.example.com/v1', model: 'gpt-test', apiKey: 'sk-test-secret-value', updatedAt: null,
    });
    expect(view('AGENT_CHAT_BASE_URL')).toBe('https://api.example.com/v1');
    expect(view('AGENT_CHAT_MODEL')).toBe('gpt-test');
    expect(view('AGENT_CHAT_KEY')).toBe('sk-test-secret-value');
    expect(view('BAILIAN_PRODUCT_ENABLED')).toBe('');
    const request = chatRequest(view, { messages: [{ role: 'user', content: 'hi' }] });
    expect(request.url).toBe('https://api.example.com/v1/chat/completions');
    const body = JSON.parse(String(request.init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({ model: 'gpt-test' });
    expect(body).not.toHaveProperty('thinking');
  });
});
