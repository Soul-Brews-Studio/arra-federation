// Shared by the tests: the plugin's routes called the way the loader calls them, and where arra's core is.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as plugin from '../index.ts';
import { setProviderForTests } from '../fed-handlers.ts';

export const root = join(import.meta.dir, '..');
export const manifest = JSON.parse(readFileSync(join(root, 'plugin.json'), 'utf8'));

/** arra's checkout, for the tests that compare against core: ARRA_CORE, else the sibling folder of this repo. */
export const CORE = process.env.ARRA_CORE ?? join(root, '..', 'arra-oracle-v3');
export const hasCore = existsSync(join(CORE, 'src', 'server.ts')) && existsSync(join(CORE, 'node_modules'));

/** The hub door left core (arra #3140) and lives in the plugin Soul-Brews-Studio/arra-hub: ARRA_HUB, else the sibling folder of this repo. */
export const HUB_DIR = process.env.ARRA_HUB ?? join(root, '..', 'arra-hub');
export const hasHub = hasCore && existsSync(join(HUB_DIR, 'plugin.json')) && existsSync(join(HUB_DIR, 'index.ts'));
if (hasCore && !hasHub) console.log(`skip: the hub-door tests need the arra-hub plugin (checked out at ${HUB_DIR}; set ARRA_HUB=<path> or clone Soul-Brews-Studio/arra-hub next to this repo)`);

/** The self node the default provider builds from the env (fixed so core and plugin make the same one). */
export const FIXED_ENV = { ORACLE_HTTP_URL: 'https://oracle.example.test/api?drop=1', ORACLE_API: '', ORACLE_PORT: '', PORT: '' };
const KEYS = ['ARRA_API_TOKEN', 'ARRA_API_KEY', ...Object.keys(FIXED_ENV)];

export function cleanEnv(extra: Record<string, string> = {}): void {
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, FIXED_ENV, extra);
  for (const k of Object.keys(FIXED_ENV)) if (!process.env[k]) delete process.env[k];
}

/** What `ctx.host` is on arra's SDK 0.2.0, as far as this plugin looks: the version, and a log. */
export const HOST = { sdk: { version: '0.2.0' }, log: { info() {}, warn() {}, error() {} } };

/** A fresh default provider in the plugin, as init makes one at boot. */
export function freshPlugin(): void { setProviderForTests(null); plugin.init({ host: HOST }); }

/** What Elysia hands a route as `body`: parsed JSON or form, the raw text for anything else, undefined when empty. */
export async function parseBody(request: Request): Promise<unknown> {
  const text = await request.clone().text();
  if (!text) return undefined;
  const type = request.headers.get('content-type') ?? '';
  if (type.includes('json')) return JSON.parse(text);
  if (type.includes('x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(text));
  return text;
}

/** Call the handler plugin.json names for this method and path, with the context the loader builds (unified-loader.ts invoke()). */
export async function call(method: string, path: string, init: RequestInit = {}): Promise<Response> {
  const pathname = new URL(path, 'http://local').pathname.replace(/\/+$/, '');
  const route = manifest.apiRoutes.find((r: any) => r.path === pathname && r.methods.includes(method));
  if (!route) return new Response('NOT_FOUND', { status: 404 });
  const request = new Request(new URL(path, 'http://local'), { ...init, method });
  const body = method === 'GET' ? undefined : await parseBody(request);
  const result = await (plugin as any)[route.handler]({ source: 'api', plugin: manifest.name, request, body, query: {}, params: {}, args: body, host: HOST });
  if (!(result instanceof Response)) throw new Error(`handler ${route.handler} returned a ${typeof result}, not a Response`);
  return result;
}

export const post = (body: unknown, headers: Record<string, string> = {}) =>
  ({ headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
