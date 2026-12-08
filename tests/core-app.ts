// Builds arra's real Elysia app in-process (src/server.ts createApp: the whole middleware chain, no port) once with core's own
// federation extension on and once with this plugin loaded by arra's real plugin loader. Only for the tests that need core
// (ARRA_CORE=<path>, default ../arra-oracle-v3); every import is dynamic so a missing core only skips them.
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CORE, FIXED_ENV, HUB_DIR, hasCore, hasHub, root } from './helpers.ts';

export type Fetch = (path: string, init?: RequestInit) => Promise<Response>;
export type Made = { runtime: any; fetch: Fetch };
/** `hub`: the arra-hub plugin alone, `both`: it beside this plugin (null when the arra-hub checkout is not there: see hasHub). */
export type World = { core: Fetch; plugin: Fetch; hub: Fetch | null; both: Fetch | null; unprotected: Fetch; none: Fetch; runtime: any; tmp: string; make: (dirs: string[], optIn?: boolean) => Promise<Made>; cleanup: () => void };

const SKIP = new Set(['.git', 'node_modules', 'tests', 'scripts']);

/** A copy of this plugin (its shipped files only) in `dir/<name>`: what `maw plugin install` leaves behind. */
export function installCopy(dir: string, name = 'arra-federation', overrides: Record<string, string> = {}): void {
  const to = join(dir, name);
  mkdirSync(to, { recursive: true });
  for (const f of readdirSync(root)) if (!SKIP.has(f)) cpSync(join(root, f), join(to, f), { recursive: true });
  for (const [file, text] of Object.entries(overrides)) writeFileSync(join(to, file), text);   // a damaged copy, for the fail-closed tests
}

/** A copy of the arra-hub plugin (its shipped files only) in `dir/hub`: the door that left core at #3140 (plugin.json name `hub`). */
export function installHub(dir: string): void {
  const to = join(dir, 'hub');
  mkdirSync(to, { recursive: true });
  for (const f of readdirSync(HUB_DIR)) if (!SKIP.has(f)) cpSync(join(HUB_DIR, f), join(to, f), { recursive: true });
}

/** A plugin that answers a federation-prefix route with no auth of its own: the canary for "does the host guard plugin routes". */
export function installCanary(dir: string): void {
  const to = join(dir, 'canary');
  mkdirSync(to, { recursive: true });
  writeFileSync(join(to, 'plugin.json'), JSON.stringify({ name: 'canary', version: '0.0.1', entry: './index.ts', apiRoutes: [{ path: '/api/federation/canary', methods: ['GET'], handler: 'h' }] }));
  writeFileSync(join(to, 'index.ts'), 'export const h = () => ({ reached: true });');
}

/** `withCore` also builds the world with core's own federation extension on: only the golden recorder, run on a core that still has it. */
export async function buildWorld(withCore = false): Promise<World> {
  if (!hasCore) throw new Error('no core');
  const tmp = mkdtempSync(join(tmpdir(), 'arra-federation-wire-'));
  process.env.ORACLE_DATA_DIR = tmp;
  process.env.ORACLE_DB_PATH = join(tmp, 'oracle.db');
  Object.assign(process.env, FIXED_ENV);
  await import(join(CORE, 'src/db/sqlite-runtime.ts'));
  const [{ createApp }, { loadUnifiedPlugins }, ext, { createExtensionRegistry }] = await Promise.all([
    import(join(CORE, 'src/server.ts')), import(join(CORE, 'src/plugins/unified-loader.ts')),
    import(join(CORE, 'src/extensions/index.ts')), import(join(CORE, 'src/extensions/registry.ts')),
  ]);
  const quiet = { warn() {} };
  const make = async (dirs: string[], optIn = false): Promise<Made> => {
    ext.setExtensionsForTests(createExtensionRegistry(ext.BUILTIN_EXTENSIONS, optIn ? { ORACLE_ENABLED_PLUGINS: 'federation' } : {}, quiet));
    const runtime = await loadUnifiedPlugins({ dirs, warn() {} });
    await runtime.init();
    const app = createApp({ unifiedPlugins: runtime, dataDir: tmp, vectorUrl: '' });
    return { runtime, fetch: ((path, init) => app.handle(new Request(new URL(path, 'http://local'), init))) as Fetch };
  };
  const plugins = join(tmp, 'plugins'); installCopy(plugins);
  const canary = join(tmp, 'canary-plugins'); installCanary(canary);
  const coreApp = withCore ? await make([], true) : null;
  const pluginApp = await make([plugins], false);
  const unprotected = await make([canary], false);
  const hubDir = join(tmp, 'hub-plugins'); const bothDir = join(tmp, 'both-plugins');
  if (hasHub) { installHub(hubDir); installHub(bothDir); installCopy(bothDir); }
  const hubApp = hasHub ? await make([hubDir], false) : null;
  const bothApp = hasHub ? await make([bothDir], false) : null;
  const none = await make([], false);
  return { core: coreApp?.fetch ?? (async () => { throw new Error('built without the core extension'); }), plugin: pluginApp.fetch, hub: hubApp?.fetch ?? null, both: bothApp?.fetch ?? null, unprotected: unprotected.fetch, none: none.fetch, runtime: pluginApp.runtime, tmp, make,
    cleanup: () => { ext.setExtensionsForTests(null); rmSync(tmp, { recursive: true, force: true }); } };
}
