// What arra's loader (src/plugins/unified-loader.ts) needs from this plugin: every handler plugin.json names is an export of
// index.ts, the paths and methods are the four core has, the lifecycle names an export, and there is no `default` to fall back to.
import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as plugin from '../index.ts';
import { manifest, root } from './helpers.ts';

describe('plugin.json against index.ts', () => {
  test('every handler named by an apiRoute or the lifecycle is an exported function', () => {
    const handlers = [...manifest.apiRoutes.map((r: any) => r.handler), manifest.lifecycle.init];
    expect(handlers.sort()).toEqual(['capabilities', 'init', 'nodes', 'register', 'status']);
    for (const h of handlers) expect(typeof (plugin as any)[h]).toBe('function');
  });

  test('index.ts exports only those, and has no default (the loader falls back to `default` for a handler it cannot find)', () => {
    expect(Object.keys(plugin).sort()).toEqual(['capabilities', 'init', 'nodes', 'register', 'status']);
    expect('default' in plugin).toBe(false);
  });

  test('the four paths and methods are core\'s: three GET, register is POST only', () => {
    const by = Object.fromEntries(manifest.apiRoutes.map((r: any) => [r.path, r.methods]));
    expect(by).toEqual({
      '/api/federation/status': ['GET'], '/api/federation/capabilities': ['GET'],
      '/api/federation/mesh/nodes': ['GET'], '/api/federation/mesh/nodes/register': ['POST'],
    });
  });

  test('none of the paths is one of the hub door\'s (the arra-hub plugin, once src/routes/hub in core; tests/wire.test.ts reads its manifest), so both can be mounted', () => {
    const hub = ['/api/federation/doc/:id', '/api/federation/hub', '/api/federation/join', '/api/federation/search', '/api/federation/share',
      '/api/federation/snapshots', '/api/federation/snapshots/:file', '/api/federation/vault'];
    for (const r of manifest.apiRoutes) expect(hub).not.toContain(r.path);
  });

  test('name, tier, no MCP tool, no page, no menu, no CLI: it is routes only', () => {
    expect(manifest).toMatchObject({ name: 'arra-federation', tier: 'extra', entry: './index.ts' });
    for (const k of ['mcpTools', 'pages', 'ui', 'menu', 'cliSubcommands', 'proxy', 'server']) expect(manifest[k]).toBeUndefined();
  });

  test('it asks for SDK 0.2.0 and needs nothing from ctx.host beyond what is always there; it carries no token check of its own', () => {
    expect(manifest.sdk).toBe('^0.2.0');
    expect(manifest.host).toEqual({ needs: [] });
    expect(existsSync(join(root, 'fed-guard.ts'))).toBe(false);          // arra guards the route (#3152): tests/auth.test.ts proves it on the real app
    for (const f of ['index.ts', 'fed-handlers.ts', 'fed-validate.ts', 'capability-provider.ts']) expect([f, /ARRA_API_(TOKEN|KEY)/.test(readFileSync(join(root, f), 'utf8'))]).toEqual([f, false]);
  });

  test('the shipped files stay at 250 lines or fewer, and hold no address or secret', () => {
    for (const f of readdirSync(root, { recursive: true }) as string[]) {
      if (!/\.(ts|json|md|mjs)$/.test(f) || f.startsWith('node_modules') || f.startsWith('.git/') || f.startsWith('tests/golden/')) continue;
      const text = readFileSync(join(root, f), 'utf8');
      expect([f, text.split('\n').length <= 250]).toEqual([f, true]);
      if (f.startsWith('tests/')) continue;
      expect([f, /\b100\.\d+\.\d+\.\d+\b|\b192\.168\.|ts\.net|netbird|wireguard/i.test(text)]).toEqual([f, false]);
    }
  });
});
