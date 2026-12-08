// The body check POST /api/federation/mesh/nodes/register gets in core from the MeshNodeBody schema
// (src/routes/federation/model.ts, an Elysia/TypeBox t.Object). A plugin route has no schema, so the same rules live here
// and a refusal answers 422 with the same fields. Not reproduced: the long `errors` array (TypeBox's internal error records).
//
// MeshNodeBody:  id?: string, name?: string, url: string (minLength 1), capabilities?: string[],
//                metadata?: Record<string, unknown>, status?: 'active' | 'disabled'
// The first failing field in that order is the one reported (TypeBox walks the schema in order).

export type Refusal = { property: string; message: string; summary: string };

const SCHEMA_ORDER = ['id', 'name', 'url', 'capabilities', 'metadata', 'status'] as const;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const show = (v: unknown): string => String(v);

function expectString(key: string, value: unknown, path = `/${key}`, label = key): Refusal | null {
  if (typeof value === 'string') return null;
  return { property: path, message: 'Expected string', summary: `Expected property '${label}' to be string but found: ${show(value)}` };
}

/** The first rule the body breaks, or null when it passes. `value` is what the route got as `body`. */
export function refuse(value: unknown): Refusal | null {
  if (value === undefined || value === null) return { property: 'root', message: 'Expected object', summary: 'Expected object' };
  const body = isObject(value) && !Array.isArray(value) ? value : {};
  for (const key of SCHEMA_ORDER) {
    const v = body[key];
    if (key === 'url') {
      const bad = expectString('url', v);
      if (bad) return bad;
      if ((v as string).length < 1) return { property: '/url', message: 'Expected string length greater or equal to 1', summary: 'Expected string length greater or equal to 1' };
    } else if (v === undefined) {
      continue;
    } else if (key === 'id' || key === 'name') {
      const bad = expectString(key, v);
      if (bad) return bad;
    } else if (key === 'capabilities') {
      if (!Array.isArray(v)) return { property: '/capabilities', message: 'Expected array', summary: 'Expected array' };
      for (let i = 0; i < v.length; i += 1) {
        const bad = expectString('capabilities', v[i], `/capabilities/${i}`, `capabilities.${i}`);
        if (bad) return bad;
      }
    } else if (key === 'metadata') {
      if (v === null) return { property: '/metadata', message: 'Expected object', summary: 'Expected object' };
    } else if (v !== 'active' && v !== 'disabled') {
      return { property: '/status', message: 'Expected union value', summary: "Property 'status' should be one of: 'string', 'string'" };
    }
  }
  return null;
}

/** What core's 422 shows as `found`: the body cut to the schema's keys, in the schema's order ({} for a body that is not an object). */
function found(value: unknown): unknown {
  if (value === null) return null;
  if (!isObject(value) || Array.isArray(value)) return {};
  return Object.fromEntries(SCHEMA_ORDER.filter((k) => k in value).map((k) => [k, value[k]]));
}

/** Elysia's own validation error, as its `.message` carries it: the fields, pretty-printed, without the long `errors` array. */
export function validationMessage(value: unknown, refusal: Refusal): string {
  const out: Record<string, unknown> = { type: 'validation', on: 'body', ...refusal, expected: { url: ' ' } };
  if (value !== undefined) out.found = found(value);
  return JSON.stringify(out, null, 2);
}

/** The 422 answer as the server shows it. Core's error middleware (src/middleware/errors.ts) turns Elysia's validation error into
 *  { success:false, error:'Unprocessable Entity', code:422, details:{ message, correlationId } }; it does not run for a plugin
 *  route, so the plugin builds that envelope itself. The correlation id is the request's own, else a new one, as in core. */
export function validationResponse(value: unknown, refusal: Refusal, request?: Request): Response {
  const correlationId = request?.headers.get('x-request-id') ?? request?.headers.get('x-correlation-id') ?? crypto.randomUUID();
  const body = { success: false, error: 'Unprocessable Entity', code: 422, details: { message: validationMessage(value, refusal), correlationId } };
  return new Response(JSON.stringify(body), { status: 422, headers: { 'content-type': 'application/json', 'x-request-id': correlationId, 'x-correlation-id': correlationId } });
}
