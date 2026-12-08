// Records what arra's core answers, into tests/golden/*.json. Run it ONCE against a core checkout that still has the
// federation extension (the commit before the removal), never against one without it:
//   RECORD_GOLDEN=1 ARRA_CORE=<core checkout> bun test scripts/record-golden.test.ts
// It is a test file only so that bun:test's fixed clock is available; without RECORD_GOLDEN it does nothing.
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FOUR, HUB, PARITY, WIRE, norm, type Req } from '../tests/cases.ts';
import { buildWorld, type Fetch, type World } from '../tests/core-app.ts';
import { CORE, cleanEnv, root } from '../tests/helpers.ts';

const on = process.env.RECORD_GOLDEN === '1';
const out = join(root, 'tests', 'golden');
const save = (name: string, value: unknown) => writeFileSync(join(out, name), JSON.stringify(value, null, 2) + '\n');
const VOLATILE = new Set(['date', 'x-request-id', 'x-correlation-id', 'content-length', 'server-timing', 'x-response-time', 'x-sandbox-label']);

async function answer(f: Fetch, [name, method, path, init]: Req) {
  const res = await f(path, { ...init, method });
  const headers = Object.fromEntries([...res.headers.entries()].filter(([k]) => !VOLATILE.has(k)).sort(([a], [b]) => a.localeCompare(b)));
  return { name, method, path, init: init ? { headers: init.headers, body: init.body } : undefined, status: res.status, headers, text: norm(await res.text()) };
}

let w: World;
beforeAll(async () => { if (!on) return; setSystemTime(new Date('2026-12-08T00:00:00.000Z')); cleanEnv(); w = await buildWorld(true); mkdirSync(out, { recursive: true }); });
afterAll(() => { setSystemTime(); cleanEnv(); w?.cleanup(); });

describe.skipIf(!on)('record golden', () => {
  test('parity: core routes behind the server hooks, route level', async () => {
    const [{ Elysia }, routes, fmt, def, keyMw, tokenMw] = await Promise.all([
      import(join(CORE, 'node_modules/elysia/dist/index.mjs')), import(join(CORE, 'src/routes/federation/routes.gen.ts')),
      import(join(CORE, 'src/middleware/response-format.ts')), import(join(CORE, 'src/federation/capability-provider.ts')),
      import(join(CORE, 'src/middleware/auth.ts')), import(join(CORE, 'src/middleware/server-hooks.ts')),
    ]);
    const app = new Elysia().use(keyMw.createApiKeyAuthMiddleware()).use(tokenMw.createApiTokenMiddleware()).use(fmt.createResponseFormatMiddleware())
      .use(routes.createRoutes({ provider: def.createDefaultFederationProvider() }));
    const rows = [];
    for (const r of PARITY) rows.push(await answer((path, init) => app.handle(new Request(new URL(path, 'http://local'), init)), r));
    save('parity.json', { core: commit(), rows });
  });

  test('wire: the real app with the extension on', async () => {
    const via: Fetch = w.core;
    const rows = [];
    for (const r of WIRE) rows.push(await answer(via, r));
    const bad = await answer(via, ['malformed json', 'POST', '/api/federation/mesh/nodes/register', { headers: { 'content-type': 'application/json' }, body: '{bad' }]);
    const huge = JSON.stringify({ url: 'http://a.test', metadata: { x: 'y'.repeat(2 * 1024 * 1024) } });
    const big = await (await w.core('/api/federation/mesh/nodes/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: huge })).status;
    save('wire.json', { core: commit(), rows, malformed: bad, bodyOver1024KbStatus: big });
  });

  test('auth: core refuses the four paths with these bodies', async () => {
    const rows: unknown[] = [];
    const fire = async (label: string, headers: Record<string, string>) => {
      for (const [method, path] of FOUR) {
        const init = method === 'POST' ? { headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ id: 'n1', url: 'http://n1.test' }) } : { headers };
        rows.push({ label, ...(await answer(w.core, [`${label} ${method} ${path}`, method, path, init])) });
      }
    };
    process.env.ARRA_API_TOKEN = 'secret';
    await fire('token missing', {}); await fire('token wrong', { authorization: 'Bearer wrong' });
    delete process.env.ARRA_API_TOKEN; process.env.ARRA_API_KEY = 'k-1';
    await fire('key missing', {}); await fire('key wrong', { authorization: 'Bearer wrong' });
    delete process.env.ARRA_API_KEY;
    save('auth.json', { core: commit(), rows });
  });

  test('hub: the hub door answers under the same prefix (core, extension off)', async () => {
    const rows = [];
    for (const r of HUB) rows.push(await answer(w.none, r));
    expect(rows.length).toBe(HUB.length);
    save('hub.json', { core: commit(), rows });
  });
});

function commit(): string { return execFileSync('git', ['-C', CORE, 'rev-parse', '--short=8', 'HEAD']).toString().trim(); }
