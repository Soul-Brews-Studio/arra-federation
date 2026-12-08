// The requests the golden files were recorded from (scripts/record-golden.test.ts) and are compared with. One list, so a
// recording and its test cannot drift apart. Order matters: the node list grows the same way on every run.
import { post } from './helpers.ts';

export type Req = [name: string, method: string, path: string, init?: RequestInit];
/** A random id (the correlation id of a 422) made constant, so a recording and a later answer compare. */
export const norm = (text: string): string => text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<uuid>');
export const J = { 'content-type': 'application/json' };
export const reg = (name: string, body: string): Req => [name, 'POST', '/api/federation/mesh/nodes/register', { headers: J, body }];

export const PARITY: Req[] = [
  ['status', 'GET', '/api/federation/status'],
  ['status trailing slash', 'GET', '/api/federation/status/'],
  ['status query', 'GET', '/api/federation/status?x=1'],
  ['capabilities', 'GET', '/api/federation/capabilities'],
  ['nodes', 'GET', '/api/federation/mesh/nodes'],
  reg('register full', '{"id":" EDGE-1 ","name":"Edge relay","url":"https://relay.example.test/root/?secret=1#frag","capabilities":["Maw:Hey","maw:peek","maw:hey"],"metadata":{"role":"relay","":"drop"}}'),
  reg('register minimal', '{"url":"http://127.0.0.1:3456"}'),
  reg('register update', '{"id":"edge-1","url":"http://127.0.0.1:3457/","capabilities":["federation:status"],"status":"disabled"}'),
  reg('register extra prop', '{"url":"http://a.test","zzz":1}'),
  reg('register metadata array', '{"url":"http://b.test","metadata":[1]}'),
  reg('register metadata string', '{"url":"http://c.test","metadata":"s"}'),
  reg('register metadata number', '{"url":"http://d.test","metadata":5}'),
  ['register form body', 'POST', '/api/federation/mesh/nodes/register', { headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'url=http://form.test' }],
  reg('400 bad id', '{"id":"../bad","url":"https://relay.example.test"}'),
  reg('400 bad scheme', '{"id":"good","url":"file:///tmp/node"}'),
  reg('400 bad capability', '{"url":"http://a.test","capabilities":["a b"]}'),
  reg('400 bad url', '{"url":"nope"}'),
  ['422 no body', 'POST', '/api/federation/mesh/nodes/register'],
  reg('422 empty object', '{}'),
  reg('422 url empty', '{"url":""}'),
  reg('422 url number', '{"url":5}'),
  reg('422 url null', '{"url":null}'),
  reg('422 url object', '{"url":{}}'),
  reg('422 url array', '{"url":[1]}'),
  reg('422 bad status', '{"url":"http://a.test","status":"x"}'),
  reg('422 status number', '{"url":"http://a.test","status":5}'),
  reg('422 name number', '{"url":"http://a.test","name":3}'),
  reg('422 id null', '{"url":"http://a.test","id":null}'),
  reg('422 first error wins', '{"name":3,"url":1}'),
  reg('422 schema order', '{"capabilities":"x","url":5}'),
  reg('422 status behind url', '{"status":"zz"}'),
  reg('422 caps not array', '{"url":"http://a.test","capabilities":"x"}'),
  reg('422 caps null', '{"url":"http://a.test","capabilities":null}'),
  reg('422 caps object', '{"url":"http://a.test","capabilities":{}}'),
  reg('422 caps item', '{"url":"http://a.test","capabilities":["ok",2]}'),
  reg('422 metadata null', '{"url":"http://a.test","metadata":null}'),
  reg('422 json null', 'null'),
  reg('422 json array', '[1]'),
  reg('422 json number', '5'),
  reg('422 json string', '""'),
  reg('422 extras reordered in found', '{"zzz":1,"name":3,"id":"a"}'),
  ['422 text/plain', 'POST', '/api/federation/mesh/nodes/register', { headers: { 'content-type': 'text/plain' }, body: '{"url":"http://a.test"}' }],
  ['wrong method', 'PUT', '/api/federation/status'],
  ['GET on register', 'GET', '/api/federation/mesh/nodes/register'],
  ['nodes at the end', 'GET', '/api/federation/mesh/nodes'],
  ['status at the end', 'GET', '/api/federation/status'],
];

export const WIRE: Req[] = [
  ['status', 'GET', '/api/federation/status'],
  ['status, trailing slash', 'GET', '/api/federation/status/'],
  ['capabilities', 'GET', '/api/federation/capabilities'],
  ['nodes', 'GET', '/api/federation/mesh/nodes'],
  ['register', 'POST', '/api/federation/mesh/nodes/register', post({ id: 'edge', url: 'https://relay.example.test/x/?a=1', capabilities: ['maw:peek'], metadata: { k: 1 } })],
  ['register again (update)', 'POST', '/api/federation/mesh/nodes/register', post({ id: 'edge', url: 'https://relay.example.test/y', status: 'disabled' })],
  ['400 bad id', 'POST', '/api/federation/mesh/nodes/register', post({ id: '../bad', url: 'https://relay.example.test' })],
  ['422 url empty', 'POST', '/api/federation/mesh/nodes/register', post({ url: '' })],
  ['422 no body', 'POST', '/api/federation/mesh/nodes/register'],
  ['nodes after', 'GET', '/api/federation/mesh/nodes'],
  ['status after', 'GET', '/api/federation/status'],
];

/** The four routes, for the token and key cases. */
export const FOUR: Array<[string, string]> = [['GET', '/api/federation/status'], ['GET', '/api/federation/capabilities'], ['GET', '/api/federation/mesh/nodes'], ['POST', '/api/federation/mesh/nodes/register']];

/** The hub door's paths under the same prefix (src/routes/hub, staying in core), answered by a hub with no vault and no node token. */
export const HUB: Req[] = [
  ['hub', 'GET', '/api/federation/hub'],
  ['hub from a public address', 'GET', '/api/federation/hub', { headers: { 'x-arra-peer-ip': '8.8.8.8' } }],
  ['join', 'POST', '/api/federation/join', post({})],
  ['share', 'POST', '/api/federation/share', post({})],
  ['vault', 'GET', '/api/federation/vault'],
  ['search', 'GET', '/api/federation/search?q=x'],
  ['doc', 'GET', '/api/federation/doc/x'],
  ['snapshots', 'GET', '/api/federation/snapshots'],
  ['snapshot get', 'GET', '/api/federation/snapshots/x'],
  ['snapshot put', 'PUT', '/api/federation/snapshots/x', { headers: { 'content-type': 'text/plain' }, body: 'abc' }],
  ['a path under the prefix nobody owns', 'GET', '/api/federation/nonexistent'],
];
