// On the real app (src/server.ts createApp, every middleware in place): this plugin, loaded by arra's real plugin loader,
// answers the four paths as core's extension did (tests/golden/wire.json, recorded from it), and the hub door beside them
// answers as it did without the plugin (tests/golden/hub.json). Needs arra's checkout: ARRA_CORE=<path>.
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HUB, WIRE, norm } from './cases.ts';
import { buildWorld, type World } from './core-app.ts';
import { cleanEnv, hasCore, post, root } from './helpers.ts';

const golden = (name: string) => JSON.parse(readFileSync(join(root, 'tests', 'golden', name), 'utf8'));
const wire = golden('wire.json');
const hub = golden('hub.json');

let w: World;
beforeAll(async () => { if (!hasCore) return; setSystemTime(new Date('2026-12-08T00:00:00.000Z')); cleanEnv(); w = await buildWorld(); });
afterAll(() => { setSystemTime(); cleanEnv(); w?.cleanup(); });

/** Core's 422 carries TypeBox's `errors` array and a random correlation id; the plugin has neither. Everything else must match. */
const strip = (t: string) => {
  try {
    const v = JSON.parse(t);
    if (v?.details?.message) { const m = JSON.parse(v.details.message); delete m.errors; v.details = { message: m }; }
    return JSON.stringify(v);
  } catch { return t; }
};
const VOLATILE = ['x-request-id', 'x-correlation-id', 'date', 'content-length', 'server-timing', 'x-response-time', 'x-sandbox-label'];
const headersOf = (res: Response) => Object.fromEntries([...res.headers.entries()].filter(([k]) => !VOLATILE.includes(k)));

describe.skipIf(!hasCore)('the real app, the plugin against what core\'s extension answered', () => {
  for (const [i, [name, method, path, init]] of WIRE.entries()) {
    test(`${name}: ${method} ${path}`, async () => {
      const recorded = wire.rows[i];
      expect([recorded.name, recorded.path]).toEqual([name, path]);
      const b = await w.plugin(path, { ...init, method });
      expect(b.status).toBe(recorded.status);
      expect(strip(norm(await b.text()))).toBe(strip(recorded.text));
      expect(b.headers.get('content-type')?.split(';')[0]).toBe(recorded.headers['content-type']?.split(';')[0]);
    });
  }

  test('the headers core\'s middleware put on the answer are on the plugin\'s answer too (#3152), except the ones named here', async () => {
    const core = wire.rows[0].headers as Record<string, string>;
    const mine = headersOf(await w.plugin('/api/federation/status'));
    const missing = Object.keys(core).filter((h) => !(h in mine)).sort();
    const different = Object.keys(core).filter((h) => h in mine && h !== 'content-type' && h !== 'etag' && mine[h] !== core[h]).sort();
    expect({ missing, different }).toEqual({ missing: ['etag', 'x-api-version'], different: [] });
  });

  test('KNOWN GAP: a malformed JSON body is refused by the plugin route\'s own Elysia app before the handler runs, so it is the bare text "Bad Request" (400), not core\'s error envelope', async () => {
    const res = await w.plugin('/api/federation/mesh/nodes/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' });
    expect(wire.malformed.status).toBe(400);
    expect(JSON.parse(wire.malformed.text)).toMatchObject({ success: false, error: 'Bad Request', code: 400 });
    expect([res.status, await res.text()]).toEqual([400, 'Bad Request']);
  });

  test('the onRequest-layer middleware covers the plugin: a body over 1024 KB is 413, as in core', async () => {
    const res = await w.plugin('/api/federation/mesh/nodes/register', { method: 'POST', ...post({ url: 'http://a.test', metadata: { x: 'y'.repeat(2 * 1024 * 1024) } }) });
    expect([wire.bodyOver1024KbStatus, res.status]).toEqual([413, 413]);
  });

  test('with the plugin not installed the four paths are 404 (nothing in core answers them any more)', async () => {
    for (const [, method, path, init] of WIRE.slice(0, 5)) expect((await w.none(path, { ...init, method })).status).toBe(404);
  });

  test('the plugin is `ok` in the registry and its init made the provider', async () => {
    expect(w.runtime.pluginStatuses()).toEqual([{ name: 'arra-federation', status: 'ok' }]);
  });
});

describe.skipIf(!hasCore)('both /api/federation clusters mounted: the hub door answers as it did before, with the plugin in or out', () => {
  for (const [i, [name, method, path, init]] of HUB.entries()) {
    test(`${name}: ${method} ${path}`, async () => {
      const recorded = hub.rows[i];
      expect([recorded.name, recorded.path]).toEqual([name, path]);
      for (const f of [w.plugin, w.none]) {
        const res = await f(path, { ...init, method });
        expect([res.status, strip(norm(await res.text()))]).toEqual([recorded.status, strip(recorded.text)]);
        expect(res.headers.get('content-type')?.split(';')[0]).toBe(recorded.headers['content-type']?.split(';')[0]);
      }
    });
  }

  test('the plugin\'s four paths are not among the hub\'s, and the hub\'s :param paths do not swallow them', async () => {
    for (const p of ['/api/federation/status', '/api/federation/capabilities', '/api/federation/mesh/nodes']) {
      expect([p, (await w.plugin(p)).status]).toEqual([p, 200]);
      expect([p, (await w.none(p)).status]).toEqual([p, 404]);
    }
  });

  test('the hub door still refuses a public address; the four federation paths never looked at it (same in core before the move)', async () => {
    const outside = { headers: { 'x-arra-peer-ip': '8.8.8.8' } };
    expect((await w.plugin('/api/federation/hub', outside)).status).toBe(403);
    expect((await w.plugin('/api/federation/status', outside)).status).toBe(200);
  });
});
