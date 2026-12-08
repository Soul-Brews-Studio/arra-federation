// The plugin's four routes against core's own, same request in, same answer out (status and body text).
// Core side: src/routes/federation/routes.gen.ts behind the same hooks the server puts in front of it
// (response-format, api-key-auth, api-token). Needs arra's checkout: ARRA_CORE=<path>, default ../arra-oracle-v3.
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';
import { join } from 'node:path';
import { CORE, call, cleanEnv, freshPlugin, hasCore, manifest, post } from './helpers.ts';

type Req = [name: string, method: string, path: string, init?: RequestInit];
const J = { 'content-type': 'application/json' };
const reg = (name: string, body: string): Req => [name, 'POST', '/api/federation/mesh/nodes/register', { headers: J, body }];

// Every request runs on both sides, in this order, against a node list that grows the same way on both.
const REQUESTS: Req[] = [
  ['status', 'GET', '/api/federation/status'],
  ['status trailing slash', 'GET', '/api/federation/status/'],
  ['status query', 'GET', '/api/federation/status?x=1'],
  ['capabilities', 'GET', '/api/federation/capabilities'],
  ['nodes', 'GET', '/api/federation/mesh/nodes'],
  reg('register full', '{"id":" EDGE-1 ","name":"Edge relay","url":"https://relay.example.test/root/?secret=1#frag","capabilities":["Maw:Hey","maw:peek","maw:hey"],"metadata":{"role":"relay","":"drop"}}'),
  reg('register minimal', '{"url":"http://127.0.0.1:3456"}'),
  reg('register update', '{"id":"edge-1","url":"http://127.0.0.1:3457/","capabilities":["federation:status"],"status":"disabled"}'),
  reg('register extra prop', '{"url":"http://a.test","zzz":1}'),
  reg('register metadata array', '{"url":"http://b.test","metadata":[1]}'),
  reg('register metadata string', '{"url":"http://c.test","metadata":"s"}'),
  reg('register metadata number', '{"url":"http://d.test","metadata":5}'),
  ['register form body', 'POST', '/api/federation/mesh/nodes/register', { headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'url=http://form.test' }],
  reg('400 bad id', '{"id":"../bad","url":"https://relay.example.test"}'),
  reg('400 bad scheme', '{"id":"good","url":"file:///tmp/node"}'),
  reg('400 bad capability', '{"url":"http://a.test","capabilities":["a b"]}'),
  reg('400 bad url', '{"url":"nope"}'),
  ['422 no body', 'POST', '/api/federation/mesh/nodes/register'],
  reg('422 empty object', '{}'),
  reg('422 url empty', '{"url":""}'),
  reg('422 url number', '{"url":5}'),
  reg('422 url null', '{"url":null}'),
  reg('422 url object', '{"url":{}}'),
  reg('422 url array', '{"url":[1]}'),
  reg('422 bad status', '{"url":"http://a.test","status":"x"}'),
  reg('422 status number', '{"url":"http://a.test","status":5}'),
  reg('422 name number', '{"url":"http://a.test","name":3}'),
  reg('422 id null', '{"url":"http://a.test","id":null}'),
  reg('422 first error wins', '{"name":3,"url":1}'),
  reg('422 schema order', '{"capabilities":"x","url":5}'),
  reg('422 status behind url', '{"status":"zz"}'),
  reg('422 caps not array', '{"url":"http://a.test","capabilities":"x"}'),
  reg('422 caps null', '{"url":"http://a.test","capabilities":null}'),
  reg('422 caps object', '{"url":"http://a.test","capabilities":{}}'),
  reg('422 caps item', '{"url":"http://a.test","capabilities":["ok",2]}'),
  reg('422 metadata null', '{"url":"http://a.test","metadata":null}'),
  reg('422 json null', 'null'),
  reg('422 json array', '[1]'),
  reg('422 json number', '5'),
  reg('422 json string', '""'),
  reg('422 extras reordered in found', '{"zzz":1,"name":3,"id":"a"}'),
  ['422 text/plain', 'POST', '/api/federation/mesh/nodes/register', { headers: { 'content-type': 'text/plain' }, body: '{"url":"http://a.test"}' }],
  ['wrong method', 'PUT', '/api/federation/status'],
  ['GET on register', 'GET', '/api/federation/mesh/nodes/register'],
  ['nodes at the end', 'GET', '/api/federation/mesh/nodes'],
  ['status at the end', 'GET', '/api/federation/status'],
];

let core: (request: Request) => Promise<Response>;

beforeAll(async () => {
  if (!hasCore) return;
  setSystemTime(new Date('2026-12-08T00:00:00.000Z'));
  cleanEnv();
  const [{ Elysia }, routes, fmt, def, keyMw, tokenMw] = await Promise.all([
    import(join(CORE, 'node_modules/elysia/dist/index.mjs')),
    import(join(CORE, 'src/routes/federation/routes.gen.ts')),
    import(join(CORE, 'src/middleware/response-format.ts')),
    import(join(CORE, 'src/federation/capability-provider.ts')),
    import(join(CORE, 'src/middleware/auth.ts')),
    import(join(CORE, 'src/middleware/server-hooks.ts')),
  ]);
  const app = new Elysia().use(keyMw.createApiKeyAuthMiddleware()).use(tokenMw.createApiTokenMiddleware()).use(fmt.createResponseFormatMiddleware())
    .use(routes.createRoutes({ provider: def.createDefaultFederationProvider() }));
  core = (request) => app.handle(request);
  freshPlugin();
});
afterAll(() => { setSystemTime(); cleanEnv(); });

const pretty = (text: string) => { try { return JSON.parse(text); } catch { return text; } };
/** What the server's error middleware makes of Elysia's validation error (the plugin builds this itself, see fed-validate.ts). */
const envelope = (v: any) => (v?.details ? { ...v, details: { message: v.details.message } } : { success: false, error: 'Unprocessable Entity', code: 422, details: { message: JSON.stringify(v, null, 2) } });
/** Core's 422 carries TypeBox's `errors` array; the plugin leaves it out. Everything else must be equal. */
const withoutErrors = (v: any) => (v && typeof v === 'object' && v.type === 'validation' ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'errors')) : v);

describe.skipIf(!hasCore)('plugin routes against core routes (same request, same answer)', () => {
  test('the plugin names the same four paths and methods as core\'s routes.gen.ts', async () => {
    const gen = await import(join(CORE, 'src/routes/federation/routes.gen.ts'));
    const core = gen.ROUTES.map((r: any) => r.spec).sort();
    const mine = manifest.apiRoutes.map((r: any) => `${r.methods[0]} ${r.path}`).sort();
    expect(mine).toEqual(core);
  });

  for (const [name, method, path, init] of REQUESTS) {
    test(`${name}: ${method} ${path}`, async () => {
      const make = () => new Request(new URL(path, 'http://local'), { ...init, method });
      const a = await core(make());
      const b = await call(method, path, init);
      expect(b.status).toBe(a.status);
      const [ta, tb] = [await a.text(), await b.text()];
      if (a.status === 422) expect(envelope(pretty(tb))).toEqual(envelope(withoutErrors(pretty(ta))));
      else if (a.status === 404) expect(b.status).toBe(404);
      else {
        expect(tb).toBe(ta);                                               // byte for byte
        expect(b.headers.get('content-type')).toBe(a.headers.get('content-type'));
      }
    });
  }

  test('the 422 body is the envelope of core\'s validation text with the `errors` array left out', async () => {
    const make = () => new Request('http://local/api/federation/mesh/nodes/register', { method: 'POST', ...post({ url: '' }) });
    const raw = JSON.parse(await (await core(make())).text());
    const mine = JSON.parse(await (await call('POST', '/api/federation/mesh/nodes/register', post({ url: '' }))).text());
    expect(mine).toMatchObject({ success: false, error: 'Unprocessable Entity', code: 422 });
    expect(mine.details.message).toBe(JSON.stringify(withoutErrors(raw), null, 2));
    expect(mine.details.correlationId).toMatch(/^[0-9a-f-]{36}$/);
  });
});
