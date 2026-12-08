import { describe, expect, test } from 'bun:test';
import { refuse, validationMessage, validationResponse } from '../fed-validate.ts';

describe('refuse(): the MeshNodeBody rules', () => {
  test('a valid body passes, with only the url, or every field', () => {
    expect(refuse({ url: 'http://a.test' })).toBeNull();
    expect(refuse({ id: 'a', name: 'b', url: 'http://a.test', capabilities: ['x'], metadata: { k: 1 }, status: 'disabled', extra: 1 })).toBeNull();
    expect(refuse({ url: 'http://a.test', metadata: [1] })).toBeNull();          // core accepts these (Record<string, unknown> lets them by)
    expect(refuse({ url: 'http://a.test', metadata: 'x' })).toBeNull();
  });

  test('no body or a null body is "Expected object" at root', () => {
    expect(refuse(undefined)).toEqual({ property: 'root', message: 'Expected object', summary: 'Expected object' });
    expect(refuse(null)?.property).toBe('root');
  });

  test('a body that is not an object is read as {} and fails on the missing url', () => {
    for (const v of ['', 'text', 5, true, [1]]) expect(refuse(v)).toMatchObject({ property: '/url', summary: "Expected property 'url' to be string but found: undefined" });
  });

  test('the first failing field in schema order is the one reported', () => {
    expect(refuse({ name: 3, url: 1 })?.property).toBe('/name');
    expect(refuse({ capabilities: 'x', url: 5 })?.property).toBe('/url');
    expect(refuse({ status: 'zz' })?.property).toBe('/url');
    expect(refuse({ url: 'http://a.test', capabilities: ['ok', 2] })).toMatchObject({ property: '/capabilities/1', summary: "Expected property 'capabilities.1' to be string but found: 2" });
    expect(refuse({ url: 'http://a.test', status: 'x' })).toMatchObject({ property: '/status', message: 'Expected union value' });
    expect(refuse({ url: '' })?.message).toBe('Expected string length greater or equal to 1');
  });
});

describe('validationResponse()', () => {
  test('422 in the server\'s error envelope, the validation fields pretty-printed in details.message, the request\'s own correlation id', async () => {
    const req = new Request('http://local/x', { headers: { 'x-request-id': 'abc-1' } });
    const refusal = refuse({ url: '' })!;
    const res = validationResponse({ url: '' }, refusal, req);
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ success: false, error: 'Unprocessable Entity', code: 422, details: { message: validationMessage({ url: '' }, refusal), correlationId: 'abc-1' } });
  });

  test('`found` is the body cut to the schema keys in schema order; none for a missing body; null for null', () => {
    const msg = (v: unknown) => JSON.parse(validationMessage(v, refuse(v)!));
    expect(msg({ zzz: 1, name: 3, id: 'a' }).found).toEqual({ id: 'a', name: 3 });
    expect(Object.keys(msg({ zzz: 1, name: 3, id: 'a' }).found)).toEqual(['id', 'name']);
    expect('found' in msg(undefined)).toBe(false);
    expect(msg(null).found).toBeNull();
  });
});
