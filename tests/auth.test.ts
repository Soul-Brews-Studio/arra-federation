// Does arra's token check cover plugin routes? Measured on the real app (createApp, whole middleware chain, no port).
// Phase A found it did NOT (a plugin route is answered in an onRequest hook, before onBeforeHandle), so the plugin carried
// its own copy of both checks. #3152 closed that hole in core (src/plugins/route-guard.ts): the first test below is the canary
// that was written to turn red when it did, and now asserts the new behaviour. The plugin has no token check of its own;
// everything here proves that the host's check is enough, with core's own 401 bodies (tests/golden/auth.json) as the reference.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FOUR, norm } from './cases.ts';
import { buildWorld, installCopy, type World } from './core-app.ts';
import { cleanEnv, hasCore, post, root } from './helpers.ts';

const golden = JSON.parse(readFileSync(join(root, 'tests', 'golden', 'auth.json'), 'utf8')) as { rows: Array<{ label: string; method: string; path: string; status: number; headers: Record<string, string>; text: string }> };
const rows = (label: string) => golden.rows.filter((r) => r.label === label);
const VOLATILE = ['x-request-id', 'x-correlation-id', 'date', 'content-length', 'server-timing', 'x-response-time', 'x-sandbox-label'];
const headersOf = (res: Response) => Object.fromEntries([...res.headers.entries()].filter(([k]) => !VOLATILE.includes(k)).sort(([a], [b]) => a.localeCompare(b)));

let w: World;
beforeAll(async () => { if (!hasCore) return; cleanEnv(); w = await buildWorld(); }, 60_000);
afterAll(() => { cleanEnv(); w?.cleanup(); });

const REG = '/api/federation/mesh/nodes/register';
const call = (f: (p: string, i?: RequestInit) => Promise<Response>, [method, path]: [string, string], headers: Record<string, string> = {}) =>
  f(path, method === 'POST' ? { method, ...post({ id: 'n1', url: 'http://n1.test' }, headers) } : { method, headers });

describe.skipIf(!hasCore)('ARRA_API_TOKEN', () => {
  beforeAll(() => { process.env.ARRA_API_TOKEN = 'secret'; });
  afterAll(() => { delete process.env.ARRA_API_TOKEN; });

  test('CANARY: a plugin route with no check of its own is now 401 without the token (it was 200 before #3152), and 200 with it', async () => {
    const without = await w.unprotected('/api/federation/canary');
    expect(without.status).toBe(401);
    expect(await without.json()).toEqual({ success: false, error: 'api_auth_required', code: 401, details: { message: 'ARRA API token required' } });
    const withToken = await w.unprotected('/api/federation/canary', { headers: { authorization: 'Bearer secret' } });
    expect([withToken.status, await withToken.json()]).toEqual([200, { reached: true }]);
  });

  test('the plugin answers 401 on all four paths without a token, with the bytes and the headers core\'s own routes answered', async () => {
    expect(rows('token missing').length).toBe(4);
    for (const r of rows('token missing')) {
      const res = await call(w.plugin, [r.method, r.path]);
      expect([r.path, res.status]).toEqual([r.path, 401]);
      expect(norm(await res.text())).toBe(r.text);
      const { 'x-api-version': gap, ...sameHeaders } = r.headers;   // KNOWN GAP: route-guard.ts adds no x-api-version (nor etag)
      expect(gap).toBe('v1');
      expect(headersOf(res)).toEqual(sameHeaders);
    }
  });

  test('a wrong token answers as core\'s did; a malformed header is 401; the right token goes through', async () => {
    for (const r of rows('token wrong')) {
      const res = await call(w.plugin, [r.method, r.path], { authorization: 'Bearer wrong' });
      expect([r.path, res.status, await res.text()]).toEqual([r.path, 401, r.text]);
    }
    for (const authorization of ['Basic secret', 'Bearer', 'secret']) expect((await call(w.plugin, FOUR[3], { authorization })).status).toBe(401);
    expect((await call(w.plugin, FOUR[3], { authorization: 'Bearer secret' })).status).toBe(200);
    expect((await call(w.plugin, FOUR[0], { authorization: 'Bearer   secret  ' })).status).toBe(200);
  });

  test('a refused register wrote nothing, and a bad body without the token is 401, not 422 (no validation detail leaks to a stranger)', async () => {
    expect((await w.plugin(REG, { method: 'POST', ...post({ id: 'refused-1', url: 'http://refused.test' }, { authorization: 'Bearer nope' }) })).status).toBe(401);
    expect((await w.plugin(REG, { method: 'POST', ...post({ url: '' }) })).status).toBe(401);
    const list = await (await call(w.plugin, FOUR[2], { authorization: 'Bearer secret' })).json() as any;
    expect(list.nodes.map((n: any) => n.id)).not.toContain('refused-1');
  });
});

describe.skipIf(!hasCore)('ARRA_API_KEY', () => {
  beforeAll(() => { process.env.ARRA_API_KEY = 'k-1'; });
  afterAll(() => { delete process.env.ARRA_API_KEY; });

  test('the canary is refused, and the plugin refuses with core\'s body (missing and invalid)', async () => {
    expect((await w.unprotected('/api/federation/canary')).status).toBe(401);
    for (const [label, headers] of [['key missing', {}], ['key wrong', { authorization: 'Bearer wrong' }]] as const) {
      expect(rows(label).length).toBe(4);
      for (const r of rows(label)) {
        const res = await call(w.plugin, [r.method, r.path], headers);
        expect([r.path, res.status, await res.text()]).toEqual([r.path, 401, r.text]);
      }
    }
    expect((await call(w.plugin, FOUR[0], { authorization: 'Bearer k-1' })).status).toBe(200);
  });

  test('with both set a request needs both: the key alone is not enough', async () => {
    process.env.ARRA_API_TOKEN = 'secret';
    try { expect((await call(w.plugin, FOUR[0], { authorization: 'Bearer k-1' })).status).toBe(401); } finally { delete process.env.ARRA_API_TOKEN; }
  });
});

describe.skipIf(!hasCore)('a plugin that does not load, with a token set: never an answer to a caller without it', () => {
  const SECRET = { authorization: 'Bearer secret' };
  const broken = async (name: string, files: Record<string, string>, env: Record<string, string> = {}) => {
    const dir = join(w.tmp, name); installCopy(dir, 'arra-federation', files);
    Object.assign(process.env, env);
    try { return await w.make([dir]); } finally { for (const k of Object.keys(env)) delete process.env[k]; }
  };
  const withToken = async (run: () => Promise<void>) => { process.env.ARRA_API_TOKEN = 'secret'; try { await run(); } finally { delete process.env.ARRA_API_TOKEN; } };

  test('not installed: 404 without a token configured; 401 or 404 with one', async () => {
    for (const route of FOUR) expect((await call(w.none, route)).status).toBe(404);
    await withToken(async () => { for (const route of FOUR) expect([401, 404]).toContain((await call(w.none, route)).status); });
  });

  test('plugin.json that does not parse: the plugin is skipped, 404; with a token, 401 or 404', async () => {
    const app = await broken('bad-json', { 'plugin.json': '{ not json' });
    expect(app.runtime.pluginCount).toBe(0);
    for (const route of FOUR) expect((await call(app.fetch, route)).status).toBe(404);
    await withToken(async () => { for (const route of FOUR) expect([401, 404]).toContain((await call(app.fetch, route)).status); });
  });

  test('index.ts that does not compile, or lacks the handler: 500 { ok:false } for the holder of the token, 401 for anyone else', async () => {
    for (const [name, text] of [['syntax', 'export const status = ('], ['missing', 'export const other = 1;']] as const) {
      const app = await broken(`bad-${name}`, { 'index.ts': text });
      for (const route of FOUR) {
        const open = await call(app.fetch, route);
        expect([route[1], open.status]).toEqual([route[1], 500]);
        expect(await open.json()).toMatchObject({ ok: false });
      }
      await withToken(async () => {
        for (const route of FOUR) {
          expect([route[1], (await call(app.fetch, route)).status]).toEqual([route[1], 401]);
          const owner = await call(app.fetch, route, SECRET);
          expect([route[1], owner.status]).toEqual([route[1], 500]);
        }
      });
    }
  });

  test('init fails (the self URL is not a URL): the plugin is degraded; 503 on all four, not an empty mesh; with a token, 401 first', async () => {
    const app = await broken('bad-init', {}, { ORACLE_HTTP_URL: 'not a url' });
    expect(app.runtime.pluginStatuses()).toMatchObject([{ name: 'arra-federation', status: 'degraded' }]);
    process.env.ORACLE_HTTP_URL = 'not a url';
    try {
      for (const route of FOUR) {
        const res = await call(app.fetch, route);
        expect([route[1], res.status, await res.json()]).toEqual([route[1], 503, { ok: false, error: 'federation provider unavailable' }]);
      }
      await withToken(async () => {
        for (const route of FOUR) {
          expect((await call(app.fetch, route)).status).toBe(401);
          expect((await call(app.fetch, route, SECRET)).status).toBe(503);
        }
      });
    } finally { cleanEnv(); }
  });

  test('a copy that asks for a newer SDK than arra has is degraded and answers nothing; a copy that lost lifecycle.init still works', async () => {
    const manifest = JSON.parse(readFileSync(join(root, 'plugin.json'), 'utf8'));
    const future = await broken('future-sdk', { 'plugin.json': JSON.stringify({ ...manifest, sdk: '^9.0.0' }) });
    expect(future.runtime.pluginStatuses()).toMatchObject([{ name: 'arra-federation', status: 'degraded' }]);
    for (const route of FOUR) expect((await call(future.fetch, route)).status).toBe(404);
    const { lifecycle: _drop, ...rest } = manifest;
    const bare = await broken('no-lifecycle', { 'plugin.json': JSON.stringify(rest) });
    expect((await call(bare.fetch, FOUR[0])).status).toBe(200);
    expect('default' in (await import('../index.ts'))).toBe(false);
  });
});
