// The plugin's own token check and its fail-closed behaviour, without arra (tests/auth.test.ts runs the same on the real app).
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import * as plugin from '../index.ts';
import { setProviderForTests } from '../fed-handlers.ts';
import { refusal } from '../fed-guard.ts';
import { call, cleanEnv, post } from './helpers.ts';

beforeEach(() => { cleanEnv(); setProviderForTests(null); });
afterEach(() => { cleanEnv(); setProviderForTests(null); });
const req = (authorization?: string) => new Request('http://local/api/federation/status', { headers: authorization ? { authorization } : {} });

describe('refusal()', () => {
  test('no key and no token configured: everything goes through (as in core)', () => {
    expect(refusal(req())).toBeNull();
    expect(refusal(req('Bearer anything'))).toBeNull();
  });

  test('ARRA_API_TOKEN: missing, wrong and malformed are 401 api_auth_required; the token, in any case of "Bearer", passes', async () => {
    process.env.ARRA_API_TOKEN = '  secret  ';
    for (const h of [undefined, 'Bearer wrong', 'Basic secret', 'secret', 'Bearer ']) {
      const r = refusal(req(h));
      expect(r?.status).toBe(401);
      expect(await r!.json()).toEqual({ success: false, error: 'api_auth_required', code: 401, details: { message: 'ARRA API token required' } });
    }
    expect(refusal(req('Bearer secret'))).toBeNull();
    expect(refusal(req('bearer   secret '))).toBeNull();
  });

  test('ARRA_API_KEY: 401 api_key_auth_required with reason missing (no header) or invalid (any header that does not match)', async () => {
    process.env.ARRA_API_KEY = 'k-1';
    expect((await refusal(req())!.json()).details).toEqual({ reason: 'missing', message: 'Authorization: Bearer token required' });
    expect((await refusal(req('Bearer nope'))!.json()).details).toEqual({ reason: 'invalid', message: 'Invalid API key' });
    expect((await refusal(req('Bearer k-1, x'))!.json()).details.reason).toBe('invalid');
    expect(refusal(req('Bearer k-1'))).toBeNull();
  });

  test('a whitespace-only token or key does not turn the check on', () => {
    process.env.ARRA_API_TOKEN = '   '; process.env.ARRA_API_KEY = '  ';
    expect(refusal(req())).toBeNull();
  });

  test('no request object at all is refused, never let through', () => {
    expect(refusal(undefined)?.status).toBe(401);
  });
});

describe('fail closed', () => {
  test('a handler checks the guard before it looks at the provider or the body', async () => {
    process.env.ARRA_API_TOKEN = 'secret';
    for (const [m, p] of [['GET', '/api/federation/status'], ['GET', '/api/federation/capabilities'], ['GET', '/api/federation/mesh/nodes']] as const) expect((await call(m, p)).status).toBe(401);
    expect((await call('POST', '/api/federation/mesh/nodes/register', post({ url: '' }))).status).toBe(401);
    expect((await call('POST', '/api/federation/mesh/nodes/register', post({ url: 'http://a.test' }))).status).toBe(401);
  });

  test('no provider (init failed): 503 on all four, and init throws so the registry shows the plugin as degraded', async () => {
    process.env.ORACLE_HTTP_URL = 'not a url';
    expect(() => plugin.init()).toThrow('federation provider failed to start');
    for (const [m, p] of [['GET', '/api/federation/status'], ['GET', '/api/federation/capabilities'], ['GET', '/api/federation/mesh/nodes']] as const) {
      const r = await call(m, p);
      expect([p, r.status]).toEqual([p, 503]);
    }
    const reg = await call('POST', '/api/federation/mesh/nodes/register', post({ url: 'http://a.test' }));
    expect(reg.status).toBe(503);
    expect(await reg.json()).toEqual({ ok: false, error: 'federation provider unavailable' });
  });

  test('the provider survives a reload: a second init keeps the nodes registered so far', async () => {
    plugin.init();
    await call('POST', '/api/federation/mesh/nodes/register', post({ id: 'kept', url: 'http://kept.test' }));
    plugin.init();
    expect(((await (await call('GET', '/api/federation/mesh/nodes')).json()) as any).nodes.map((n: any) => n.id)).toContain('kept');
  });
});
