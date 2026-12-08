// The HTTP tests core has for these routes (tests/http/federation/capability-provider.test.ts), called through the plugin's handlers.
import { beforeEach, describe, expect, test } from 'bun:test';
import { setProviderForTests } from '../fed-handlers.ts';
import { FederationCapabilityProvider } from '../capability-provider.ts';
import { call, cleanEnv, post } from './helpers.ts';

beforeEach(() => {
  cleanEnv();
  setProviderForTests(new FederationCapabilityProvider({
    self: { id: 'local-oracle', url: 'http://127.0.0.1:47778', capabilities: ['maw:hey', 'federation:status'] },
  }));
});

const json = async (res: Response) => JSON.parse(await res.text());

describe('federation capability routes', () => {
  test('reports provider status and active capabilities', async () => {
    const status = await call('GET', '/api/federation/status');
    const capabilities = await call('GET', '/api/federation/capabilities');
    expect(status.status).toBe(200);
    expect(await json(status)).toMatchObject({ ok: true, provider: 'arra-oracle-federation', nodes: 1, activeNodes: 1, capabilities: ['federation:status', 'maw:hey'] });
    expect(await json(capabilities)).toMatchObject({ nodes: 1, capabilities: ['federation:status', 'maw:hey'] });
  });

  test('registers and updates mesh nodes', async () => {
    const registered = await call('POST', '/api/federation/mesh/nodes/register', post({
      id: 'edge-relay', name: 'Edge Relay', url: 'https://relay.example.test/root/?drop=1',
      capabilities: ['maw:peek', 'mcp:tools'], metadata: { tunnel: 'cloudflared' },
    }));
    const listed = await call('GET', '/api/federation/mesh/nodes');
    expect(registered.status).toBe(200);
    expect(await json(registered)).toMatchObject({ success: true, node: { id: 'edge-relay', name: 'Edge Relay', url: 'https://relay.example.test/root', capabilities: ['maw:peek', 'mcp:tools'] } });
    expect(await json(listed)).toMatchObject({ count: 2, nodes: [{ id: 'edge-relay', metadata: { tunnel: 'cloudflared' } }, { id: 'local-oracle' }] });
  });

  test('rejects invalid mesh node registration with 400 and { success:false, error }', async () => {
    const response = await call('POST', '/api/federation/mesh/nodes/register', post({ id: '../bad', url: 'https://relay.example.test' }));
    expect(response.status).toBe(400);
    expect(await json(response)).toMatchObject({ success: false, error: expect.stringContaining('mesh node id') });
  });

  test('a body core refuses with 422 is refused with 422 and the same validation fields (in the error envelope the server gives)', async () => {
    const response = await call('POST', '/api/federation/mesh/nodes/register', post({ url: '' }));
    expect(response.status).toBe(422);
    const body = await json(response);
    expect(body).toMatchObject({ success: false, error: 'Unprocessable Entity', code: 422 });
    expect(JSON.parse(body.details.message)).toMatchObject({ type: 'validation', on: 'body', property: '/url', message: 'Expected string length greater or equal to 1' });
  });
});
