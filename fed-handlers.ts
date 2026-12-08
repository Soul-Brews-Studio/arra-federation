// The four federation routes over one provider (the node list lives here, in memory, as it does in core).
// Every handler asks the guard first, then for the provider; no provider means 503, never an answer from nothing.
import { createDefaultFederationProvider, type FederationCapabilityProvider, type MeshNodeInput } from './capability-provider.ts';
import { refusal } from './fed-guard.ts';
import { refuse, validationResponse } from './fed-validate.ts';

type Ctx = { request?: Request; body?: unknown };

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

/** The guard, then the provider; a Response means "answer with this". */
function gate(ctx: Ctx): { stop: Response } | { provider: FederationCapabilityProvider } {
  const refused = refusal(ctx.request);
  if (refused) return { stop: refused };
  const p = current();
  return p ? { provider: p } : { stop: unavailable() };
}

/** Lifecycle init: build the provider now so a failure shows as `degraded` in the plugin registry instead of on the first call. */
export function init(): { ok: true } {
  if (!current()) throw new Error('federation provider failed to start (check ORACLE_HTTP_URL / ORACLE_API)');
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
