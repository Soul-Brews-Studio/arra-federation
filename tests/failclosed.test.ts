// What the plugin does by itself when something is missing, without arra (tests/auth.test.ts runs the same on the real app).
// The token check is not here: arra runs it before it calls a plugin route (#3152), and tests/auth.test.ts proves that.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import * as plugin from '../index.ts';
import { hostIsNew, setProviderForTests } from '../fed-handlers.ts';
import { HOST, call, cleanEnv, manifest, post } from './helpers.ts';

beforeEach(() => { cleanEnv(); setProviderForTests(null); });
afterEach(() => { cleanEnv(); setProviderForTests(null); });
const GETS = [['GET', '/api/federation/status'], ['GET', '/api/federation/capabilities'], ['GET', '/api/federation/mesh/nodes']] as const;
const REG = '/api/federation/mesh/nodes/register';
/** The handler plugin.json names for the route, called with a context of our choosing (no host, an old host, ...). */
const raw = async (method: string, path: string, ctx: Record<string, unknown>) => {
  const route = manifest.apiRoutes.find((r: any) => r.path === path && r.methods.includes(method));
  return (plugin as any)[route.handler]({ request: new Request(`http://local${path}`, { method }), body: method === 'POST' ? { url: 'http://a.test' } : undefined, ...ctx }) as Response;
};

describe('hostIsNew()', () => {
  test('SDK 0.2.0 and newer pass; nothing, an older version and rubbish do not', () => {
    for (const v of ['0.2.0', '0.2.1', '0.10.0', '1.0.0']) expect([v, hostIsNew({ sdk: { version: v } })]).toEqual([v, true]);
    for (const h of [undefined, {}, { sdk: {} }, { sdk: { version: '0.1.9' } }, { sdk: { version: '' } }, { sdk: { version: 'x.y' } }, { sdk: { version: 2 as any } }]) expect(hostIsNew(h as any)).toBe(false);
  });
});

describe('fail closed', () => {
  test('a host that is not SDK 0.2.0 or newer (it does not guard the route, nor pass ctx.host): 503 on all four, nothing registered', async () => {
    for (const ctx of [{}, { host: {} }, { host: { sdk: { version: '0.1.0' } } }]) {
      for (const [m, p] of [...GETS.map(([m, p]) => [m, p]), ['POST', REG]] as const) {
        const res = await raw(m, p, ctx);
        expect([p, res.status]).toEqual([p, 503]);
        expect(await res.json()).toEqual({ ok: false, error: 'federation needs arra plugin SDK 0.2.0 or newer' });
      }
    }
    expect(((await (await call('GET', '/api/federation/mesh/nodes')).json()) as any).nodes.map((n: any) => n.id)).not.toContain('a.test');
  });

  test('init refuses a host that is too old, so the registry shows the plugin as degraded', () => {
    expect(() => plugin.init()).toThrow('federation needs arra plugin SDK 0.2.0 or newer');
    expect(() => plugin.init({ host: { sdk: { version: '0.1.0' } } } as any)).toThrow('SDK 0.2.0');
  });

  test('no provider (init failed): 503 on all four, and init throws so the registry shows the plugin as degraded', async () => {
    process.env.ORACLE_HTTP_URL = 'not a url';
    expect(() => plugin.init({ host: HOST })).toThrow('federation provider failed to start');
    for (const [m, p] of GETS) {
      const r = await call(m, p);
      expect([p, r.status]).toEqual([p, 503]);
    }
    const reg = await call('POST', REG, post({ url: 'http://a.test' }));
    expect(reg.status).toBe(503);
    expect(await reg.json()).toEqual({ ok: false, error: 'federation provider unavailable' });
  });

  test('the provider survives a reload: a second init keeps the nodes registered so far', async () => {
    plugin.init({ host: HOST });
    await call('POST', REG, post({ id: 'kept', url: 'http://kept.test' }));
    plugin.init({ host: HOST });
    expect(((await (await call('GET', '/api/federation/mesh/nodes')).json()) as any).nodes.map((n: any) => n.id)).toContain('kept');
  });
});
