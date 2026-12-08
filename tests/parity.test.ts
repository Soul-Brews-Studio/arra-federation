// The plugin's four routes against what core answered, recorded in tests/golden/parity.json by scripts/record-golden.test.ts
// from core's own routes behind the server hooks (response-format, api-key-auth, api-token). No core checkout needed: the
// recording is the reference. Every request runs in the recorded order, against a node list that grows the same way.
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PARITY, norm } from './cases.ts';
import { call, cleanEnv, freshPlugin, post, root } from './helpers.ts';

const golden = JSON.parse(readFileSync(join(root, 'tests', 'golden', 'parity.json'), 'utf8')) as { rows: Array<{ name: string; method: string; path: string; init?: RequestInit; status: number; headers: Record<string, string>; text: string }> };

beforeAll(() => { setSystemTime(new Date('2026-12-08T00:00:00.000Z')); cleanEnv(); freshPlugin(); });
afterAll(() => { setSystemTime(); cleanEnv(); });

const pretty = (text: string) => { try { return JSON.parse(text); } catch { return text; } };
/** What the server's error middleware makes of Elysia's validation error (the plugin builds this itself, see fed-validate.ts). */
const envelope = (v: any) => (v?.details ? { ...v, details: { message: v.details.message } } : { success: false, error: 'Unprocessable Entity', code: 422, details: { message: JSON.stringify(v, null, 2) } });
/** Core's 422 carries TypeBox's `errors` array; the plugin leaves it out. Everything else must be equal. */
const withoutErrors = (v: any) => (v && typeof v === 'object' && v.type === 'validation' ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'errors')) : v);

describe('plugin routes against the recording of core\'s routes (same request, same answer)', () => {
  test('the recording is of the requests listed in cases.ts, in order', () => {
    expect(golden.rows.map((r) => [r.name, r.method, r.path])).toEqual(PARITY.map(([name, method, path]) => [name, method, path]));
  });

  for (const row of PARITY.map((r, i) => [r, i] as const)) {
    const [[name, method, path, init], i] = row;
    test(`${name}: ${method} ${path}`, async () => {
      const recorded = golden.rows[i];
      const b = await call(method, path, init);
      expect(b.status).toBe(recorded.status);
      const [ta, tb] = [recorded.text, norm(await b.text())];
      if (recorded.status === 422) expect(envelope(pretty(tb))).toEqual(envelope(withoutErrors(pretty(ta))));
      else if (recorded.status === 404) expect(b.status).toBe(404);
      else {
        expect(tb).toBe(ta);                                               // byte for byte
        expect(b.headers.get('content-type')).toBe(recorded.headers['content-type']);
      }
    });
  }

  test('the 422 body is the envelope of core\'s validation text with the `errors` array left out', async () => {
    const recorded = golden.rows.find((r) => r.name === '422 url empty')!;
    const raw = JSON.parse(recorded.text);
    const mine = JSON.parse(await (await call('POST', '/api/federation/mesh/nodes/register', post({ url: '' }))).text());
    expect(mine).toMatchObject({ success: false, error: 'Unprocessable Entity', code: 422 });
    expect(mine.details.message).toBe(JSON.stringify(withoutErrors(raw), null, 2));
    expect(mine.details.correlationId).toMatch(/^[0-9a-f-]{36}$/);
  });
});
