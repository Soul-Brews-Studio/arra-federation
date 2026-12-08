// The four federation routes over one provider (the node list lives here, in memory, as it does in core).
// There is no token check in this file: arra checks the API token and the API key before it calls a plugin route (#3152,
// src/plugins/route-guard.ts). What this file does instead is refuse to run on a host that does not (SDK older than 0.2.0
// never passes the check, and does not pass `ctx.host` either), and answer 503 when there is no provider: never an answer from nothing.
import { createDefaultFederationProvider, type FederationCapabilityProvider, type MeshNodeInput } from './capability-provider.ts';
import { refuse, validationResponse } from './fed-validate.ts';

type Host = { sdk?: { version?: string }; log?: { info?: (message: string, fields?: Record<string, unknown>) => void } };
type Ctx = { request?: Request; body?: unknown; host?: Host };

/** The first SDK in which arra guards plugin routes itself; a plugin runs on a host without `ctx.host` only on an older arra. */
export const MIN_SDK = '0.2.0';

let provider: FederationCapabilityProvider | null = null;

/** Made on first use (init calls it at boot); a throwing constructor leaves it null, so every route answers 503. */
function current(): FederationCapabilityProvider | null {
  if (provider) return provider;
  try { provider = createDefaultFederationProvider(); } catch { provider = null; }
  return provider;
}

/** Tests only: put a provider (a fixed clock, a chosen self node) in place, or null to forget it. */
export function setProviderForTests(next: FederationCapabilityProvider | null): void { provider = next; }

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json;charset=utf-8' } });

/** What core's response-format middleware makes of a plain object: { success: true, data: body, ...body }. The loader does
 *  not run that middleware for a plugin route, so the plugin says it itself; applied twice it changes nothing. */
const standard = (body: object): Response => json({ success: true, data: body, ...body });

const unavailable = (): Response => json({ ok: false, error: 'federation provider unavailable' }, 503);
const hostTooOld = (): Response => json({ ok: false, error: `federation needs arra plugin SDK ${MIN_SDK} or newer` }, 503);

/** True when `ctx.host` says an SDK of at least MIN_SDK; anything else (no host, no version, a range Bun cannot read) is false. */
export function hostIsNew(host: Host | undefined): boolean {
  const version = host?.sdk?.version;
  try { return typeof version === 'string' && Bun.semver.satisfies(version, `>=${MIN_SDK}`); } catch { return false; }
}

/** The host check, then the provider; a Response means "answer with this". */
function gate(ctx: Ctx): { stop: Response } | { provider: FederationCapabilityProvider } {
  if (!hostIsNew(ctx.host)) return { stop: hostTooOld() };
  const p = current();
  return p ? { provider: p } : { stop: unavailable() };
}

/** Lifecycle init: build the provider now so a failure shows as `degraded` in the plugin registry instead of on the first call. */
export function init(ctx: Ctx = {}): { ok: true } {
  if (!hostIsNew(ctx.host)) throw new Error(`federation needs arra plugin SDK ${MIN_SDK} or newer`);
  const made = current();
  if (!made) throw new Error('federation provider failed to start (check ORACLE_HTTP_URL / ORACLE_API)');
  ctx.host?.log?.info?.('federation provider ready', { nodes: made.listNodes().length });
  return { ok: true };
}

export function status(ctx: Ctx): Response {
  const g = gate(ctx);
  return 'stop' in g ? g.stop : standard(g.provider.status());
}

export function capabilities(ctx: Ctx): Response {
  const g = gate(ctx);
  return 'stop' in g ? g.stop : standard({ capabilities: g.provider.capabilities(), nodes: g.provider.listNodes().length });
}

export function nodes(ctx: Ctx): Response {
  const g = gate(ctx);
  if ('stop' in g) return g.stop;
  const list = g.provider.listNodes();
  return standard({ count: list.length, nodes: list });
}

export function register(ctx: Ctx): Response {
  const g = gate(ctx);
  if ('stop' in g) return g.stop;
  const refused = refuse(ctx.body);
  if (refused) return validationResponse(ctx.body, refused, ctx.request);
  try {
    return json({ success: true, node: g.provider.registerNode(ctx.body as MeshNodeInput) });
  } catch (error) {
    return json({ success: false, error: error instanceof Error ? error.message : String(error) }, 400);
  }
}
