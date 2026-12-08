// Does arra's token check cover plugin routes? Measured on the real app (createApp, whole middleware chain, no port).
// Answer: NO. A plugin route is answered in an onRequest hook (src/plugins/runtime-routes.ts) before onBeforeHandle runs, so
// ARRA_API_TOKEN and ARRA_API_KEY never see it. The first test below is the canary that proves it; the rest show that this
// plugin guards itself (fed-guard.ts), answering exactly as core's own hooks do, and that every failure to load leaves the routes closed.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { buildWorld, installCopy, type World } from './core-app.ts';
import { cleanEnv, hasCore, post } from './helpers.ts';

let w: World;
beforeAll(async () => { if (!hasCore) return; cleanEnv(); w = await buildWorld(); });
afterAll(() => { cleanEnv(); w?.cleanup(); });

const REG = '/api/federation/mesh/nodes/register';
const FOUR: Array<[string, string]> = [['GET', '/api/federation/status'], ['GET', '/api/federation/capabilities'], ['GET', '/api/federation/mesh/nodes'], ['POST', REG]];
const call = (f: (p: string, i?: RequestInit) => Promise<Response>, [method, path]: [string, string], headers: Record<string, string> = {}) =>
  f(path, method === 'POST' ? { method, ...post({ id: 'n1', url: 'http://n1.test' }, headers) } : { method, headers });

describe.skipIf(!hasCore)('ARRA_API_TOKEN', () => {
  beforeAll(() => { process.env.ARRA_API_TOKEN = 'secret'; });
  afterAll(() => { delete process.env.ARRA_API_TOKEN; });

  test('CANARY: a plugin route with no check of its own answers 200 without a token; core\'s own route answers 401', async () => {
    expect((await w.core('/api/federation/status')).status).toBe(401);
    const canary = await w.unprotected('/api/federation/canary');
    expect(canary.status).toBe(200);                       // if this turns 401, arra now guards plugin routes: PHASE-B.md can drop fed-guard.ts
    expect(await canary.json()).toEqual({ reached: true });
  });

  test('this plugin answers 401 on all four paths without a token, with core\'s exact body', async () => {
    for (const route of FOUR) {
      const [a, b] = [await call(w.core, route), await call(w.plugin, route)];
      expect([route[1], b.status]).toEqual([route[1], 401]);
      expect(await b.text()).toBe(await a.text());
    }
  });

  test('a wrong token is 401, a malformed header is 401, the right token goes through', async () => {
    for (const authorization of ['Bearer wrong', 'Basic secret', 'Bearer', 'secret']) expect((await call(w.plugin, FOUR[3], { authorization })).status).toBe(401);
    expect((await call(w.plugin, FOUR[3], { authorization: 'Bearer secret' })).status).toBe(200);
    expect((await call(w.plugin, FOUR[0], { authorization: 'Bearer   secret  ' })).status).toBe(200);
  });

  test('a refused register wrote nothing', async () => {
    const refused = await w.plugin(REG, { method: 'POST', ...post({ id: 'refused-1', url: 'http://refused.test' }, { authorization: 'Bearer nope' }) });
    expect(refused.status).toBe(401);
    const list = await (await call(w.plugin, FOUR[2], { authorization: 'Bearer secret' })).json() as any;
    expect(list.nodes.map((n: any) => n.id)).not.toContain('refused-1');
  });

  test('an unauthenticated request with a bad body is 401, not 422 (no validation detail leaks to a caller without the token)', async () => {
    const res = await w.plugin(REG, { method: 'POST', ...post({ url: '' }) });
    expect(res.status).toBe(401);
  });
});

describe.skipIf(!hasCore)('ARRA_API_KEY', () => {
  beforeAll(() => { process.env.ARRA_API_KEY = 'k-1'; });
  afterAll(() => { delete process.env.ARRA_API_KEY; });

  test('core refuses, the canary slips through, this plugin refuses with core\'s body (missing and invalid)', async () => {
    expect((await w.unprotected('/api/federation/canary')).status).toBe(200);
    for (const route of FOUR) for (const headers of [{}, { authorization: 'Bearer wrong' }]) {
      const [a, b] = [await call(w.core, route, headers), await call(w.plugin, route, headers)];
      expect([route[1], a.status, b.status]).toEqual([route[1], 401, 401]);
      expect(await b.text()).toBe(await a.text());
    }
    expect((await call(w.plugin, FOUR[0], { authorization: 'Bearer k-1' })).status).toBe(200);
  });

  test('with both set a request needs both: the key alone is not enough', async () => {
    process.env.ARRA_API_TOKEN = 'secret';
    try {
      expect((await call(w.plugin, FOUR[0], { authorization: 'Bearer k-1' })).status).toBe(401);
      expect((await call(w.core, FOUR[0], { authorization: 'Bearer k-1' })).status).toBe(401);
    } finally { delete process.env.ARRA_API_TOKEN; }
  });
});

describe.skipIf(!hasCore)('a plugin that does not load leaves the routes closed', () => {
  test('not installed: 404 on all four, with or without a token', async () => {
    for (const route of FOUR) expect((await call(w.none, route)).status).toBe(404);
    process.env.ARRA_API_TOKEN = 'secret';
    try { for (const route of FOUR) expect([401, 404]).toContain((await call(w.none, route)).status); } finally { delete process.env.ARRA_API_TOKEN; }
  });

  test('plugin.json that does not parse: the plugin is skipped, 404', async () => {
    const dir = join(w.tmp, 'bad-json'); installCopy(dir, 'arra-federation', { 'plugin.json': '{ not json' });
    const app = await w.make([dir]);
    expect(app.runtime.pluginCount).toBe(0);
    for (const route of FOUR) expect((await call(app.fetch, route)).status).toBe(404);
  });

  test('index.ts that does not compile, or lacks the handler: 500 { ok:false }, never an answer', async () => {
    for (const [name, text] of [['syntax', 'export const status = ('], ['missing', 'export const other = 1;']] as const) {
      const dir = join(w.tmp, `bad-${name}`); installCopy(dir, 'arra-federation', { 'index.ts': text });
      const app = await w.make([dir]);
      for (const route of FOUR) {
        const res = await call(app.fetch, route);
        expect([route[1], res.status]).toEqual([route[1], 500]);
        expect(await res.json()).toMatchObject({ ok: false });
      }
    }
  });

  test('init fails (the self URL is not a URL): the plugin is degraded and all four routes answer 503, not an empty mesh', async () => {
    process.env.ORACLE_HTTP_URL = 'not a url';
    try {
      const dir = join(w.tmp, 'bad-init'); installCopy(dir);
      const app = await w.make([dir]);
      expect(app.runtime.pluginStatuses()).toMatchObject([{ name: 'arra-federation', status: 'degraded' }]);
      for (const route of FOUR) {
        const res = await call(app.fetch, route);
        expect([route[1], res.status]).toEqual([route[1], 503]);
        expect(await res.json()).toEqual({ ok: false, error: 'federation provider unavailable' });
      }
    } finally { cleanEnv(); }
  });

  test('a copy that lost lifecycle.init still works (the provider is made on the first call) and index.ts has no default export', async () => {
    const manifest = JSON.parse(await Bun.file(join(import.meta.dir, '..', 'plugin.json')).text()); delete manifest.lifecycle;
    const dir = join(w.tmp, 'no-lifecycle'); installCopy(dir, 'arra-federation', { 'plugin.json': JSON.stringify(manifest) });
    const app = await w.make([dir]);
    expect((await call(app.fetch, FOUR[0])).status).toBe(200);
    expect('default' in (await import('../index.ts'))).toBe(false);
  });
});
