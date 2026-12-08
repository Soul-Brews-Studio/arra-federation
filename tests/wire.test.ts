// On the real app (src/server.ts createApp, every middleware in place): core's extension and this plugin, loaded by
// arra's real plugin loader, answer the four paths alike, and the hub door beside them is not disturbed.
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';
import { buildWorld, type World } from './core-app.ts';
import { cleanEnv, hasCore, post } from './helpers.ts';

let w: World;
beforeAll(async () => { if (!hasCore) return; setSystemTime(new Date('2026-12-08T00:00:00.000Z')); cleanEnv(); w = await buildWorld(); });
afterAll(() => { setSystemTime(); cleanEnv(); w?.cleanup(); });

const J = { 'content-type': 'application/json' };
const WIRE: Array<[string, string, string, RequestInit?]> = [
  ['status', 'GET', '/api/federation/status'],
  ['status, trailing slash', 'GET', '/api/federation/status/'],
  ['capabilities', 'GET', '/api/federation/capabilities'],
  ['nodes', 'GET', '/api/federation/mesh/nodes'],
  ['register', 'POST', '/api/federation/mesh/nodes/register', post({ id: 'edge', url: 'https://relay.example.test/x/?a=1', capabilities: ['maw:peek'], metadata: { k: 1 } })],
  ['register again (update)', 'POST', '/api/federation/mesh/nodes/register', post({ id: 'edge', url: 'https://relay.example.test/y', status: 'disabled' })],
  ['400 bad id', 'POST', '/api/federation/mesh/nodes/register', post({ id: '../bad', url: 'https://relay.example.test' })],
  ['422 url empty', 'POST', '/api/federation/mesh/nodes/register', post({ url: '' })],
  ['422 no body', 'POST', '/api/federation/mesh/nodes/register'],
  ['nodes after', 'GET', '/api/federation/mesh/nodes'],
  ['status after', 'GET', '/api/federation/status'],
];
/** Core's 422 carries TypeBox's `errors` array and a random correlation id; the plugin has neither. Everything else must match. */
const strip = (t: string) => {
  try {
    const v = JSON.parse(t);
    if (v?.details?.message) { const m = JSON.parse(v.details.message); delete m.errors; v.details = { message: m }; }
    return JSON.stringify(v);
  } catch { return t; }
};

describe.skipIf(!hasCore)('the real app, core extension against the plugin', () => {
  for (const [name, method, path, init] of WIRE) {
    test(`${name}: ${method} ${path}`, async () => {
      const a = await w.core(path, { ...init, method });
      const b = await w.plugin(path, { ...init, method });
      expect(b.status).toBe(a.status);
      expect(strip(await b.text())).toBe(strip(await a.text()));
      expect(b.headers.get('content-type')?.split(';')[0]).toBe(a.headers.get('content-type')?.split(';')[0]);
    });
  }

  test('KNOWN GAP: a malformed JSON body is refused by the plugin route\'s own Elysia app before the handler runs, so it is the bare text "Bad Request" (400), not core\'s error envelope', async () => {
    const init = { method: 'POST', headers: J, body: '{bad' };
    const a = await w.core('/api/federation/mesh/nodes/register', init);
    const b = await w.plugin('/api/federation/mesh/nodes/register', init);
    expect([a.status, b.status]).toEqual([400, 400]);
    expect(JSON.parse(await a.text())).toMatchObject({ success: false, error: 'Bad Request', code: 400 });
    expect(await b.text()).toBe('Bad Request');
  });

  test('KNOWN GAP: the middleware answers of core (no-store, nosniff, frame DENY, referrer policy, etag, x-api-version) are not on a plugin route', async () => {
    const a = await w.core('/api/federation/status');
    const b = await w.plugin('/api/federation/status');
    const missing = [...a.headers.keys()].filter((h) => !b.headers.has(h)).sort();
    expect(missing).toEqual(['cache-control', 'etag', 'referrer-policy', 'x-api-version', 'x-content-type-options', 'x-frame-options', 'x-xss-protection']);
  });

  test('the onRequest-layer middleware still covers the plugin: a body over 1024 KB is 413 on both', async () => {
    const init = { method: 'POST', ...post({ url: 'http://a.test', metadata: { x: 'y'.repeat(2 * 1024 * 1024) } }) };
    const [a, b] = [await w.core('/api/federation/mesh/nodes/register', init), await w.plugin('/api/federation/mesh/nodes/register', init)];
    expect([a.status, b.status]).toEqual([413, 413]);
  });

  test('with the plugin not installed and the extension off the four paths are 404 (off by default)', async () => {
    for (const [, method, path, init] of WIRE.slice(0, 5)) expect((await w.none(path, { ...init, method })).status).toBe(404);
  });

  test('the plugin is `ok` in the registry and its init made the provider', async () => {
    expect(w.runtime.pluginStatuses()).toEqual([{ name: 'arra-federation', status: 'ok' }]);
  });
});

describe.skipIf(!hasCore)('both /api/federation clusters mounted: the hub door and this plugin do not collide', () => {
  test('hub paths still answer as the hub (a vault-less hub says so), the plugin paths answer as the plugin', async () => {
    const hub = await w.plugin('/api/federation/hub');
    expect(hub.status).toBe(404);
    expect(await hub.text()).toContain('hub has no vault');
    expect((await w.plugin('/api/federation/mesh/nodes')).status).toBe(200);
    expect((await w.plugin('/api/federation/mesh/nodes/register', { method: 'POST', ...post({ url: 'http://z.test' }) })).status).toBe(200);
    // the hub's :param paths do not swallow the plugin's, and the plugin does not answer the hub's
    for (const p of ['/api/federation/doc/x', '/api/federation/snapshots/x', '/api/federation/vault', '/api/federation/search']) {
      const res = await w.plugin(p);
      expect(await res.text()).not.toContain('provider');
    }
  });

  test('the hub door refuses a public address; the four federation paths do not look (same in core today)', async () => {
    const outside = { headers: { 'x-arra-peer-ip': '8.8.8.8' } };
    expect((await w.plugin('/api/federation/hub', outside)).status).toBe(403);
    expect((await w.core('/api/federation/hub', outside)).status).toBe(403);
    expect((await w.core('/api/federation/status', outside)).status).toBe(200);
    expect((await w.plugin('/api/federation/status', outside)).status).toBe(200);
  });
});
