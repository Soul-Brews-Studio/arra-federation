# arra-federation

The federation mesh capability provider of arra as a plugin: four routes under `/api/federation/` to register mesh nodes and list their capabilities. It was the opt-in `federation` extension of core (`ORACLE_ENABLED_PLUGINS=federation`); installing the plugin is the new switch.

## Install

```
maw plugin install Soul-Brews-Studio/arra-federation
```

Update: `maw plugin update arra-federation`

No restart: the plugin lands in `~/.arra/plugins/arra-federation` and the four routes answer at once. Not installed means 404 with a hint that the feature moved here, as with the old switch off. `ORACLE_ENABLED_PLUGINS=federation` is ignored by arra from now on. Needs Bun.

## Quick start

Nothing to configure. Registered nodes live in memory.

```
ARRA=http://localhost:47778
curl -s $ARRA/api/federation/status
curl -s $ARRA/api/federation/capabilities
curl -s $ARRA/api/federation/mesh/nodes
curl -s -X POST $ARRA/api/federation/mesh/nodes/register -H 'content-type: application/json' \
  -d '{"id":"mesh-relay","url":"https://relay.example.test","capabilities":["maw:hey","maw:peek"]}'
```

| route | answers |
|---|---|
| `GET /api/federation/status` | `{ ok, provider: "arra-oracle-federation", nodes, activeNodes, capabilities }` |
| `GET /api/federation/capabilities` | `{ capabilities, nodes }` |
| `GET /api/federation/mesh/nodes` | `{ count, nodes }` |
| `POST /api/federation/mesh/nodes/register` | `{ success: true, node }`; 400 `{ success: false, error }` for a bad id, url or capability; 422 for a body of the wrong shape |

The register body: `url` (required, http or https), and optional `id`, `name`, `capabilities` (strings), `metadata` (object), `status` (`active` or `disabled`). A node is stored under its id (default: the host of its url); registering the same id again updates it.

## Configuration

| env | default | what |
|---|---|---|
| `ORACLE_HTTP_URL`, else `ORACLE_API` | `http://127.0.0.1:<port>` | url of the local node (`local-oracle`), registered at start with the capabilities `maw:hey`, `maw:peek`, `federation:status`, `federation:mesh-register`, `mcp:tools`, `vector:proxy` |
| `ORACLE_PORT`, else `PORT` | `47778` | the port used when neither url is set |
| `ARRA_API_TOKEN`, `ARRA_API_KEY` | unset | read by arra, not by the plugin: when set, every route needs `Authorization: Bearer <value>` (see Safety) |

## Safety

- **The token check is arra's.** With `ARRA_API_TOKEN` or `ARRA_API_KEY` set, arra refuses a plugin route without `Authorization: Bearer <value>` before it calls the plugin (arra #3152, `src/plugins/route-guard.ts`), with the same 401 bodies as its own routes. The plugin has no check of its own (phase A carried a copy, `fed-guard.ts`, because arra did not guard plugin routes then). `tests/auth.test.ts` proves it on the real app: all four paths answer 401 without the token, with core's bytes.
- **Needs arra with plugin SDK 0.2.0 or newer** (`"sdk": "^0.2.0"` and a `host` block in `plugin.json`). That SDK is the one that guards the route. An arra without it does not pass `ctx.host`, and every handler then answers 503 `federation needs arra plugin SDK 0.2.0 or newer` and `init` fails, so the plugin never serves an open route on an old arra.
- **Closed when it cannot run.** A plugin that is not installed, whose `plugin.json` does not parse, or whose `index.ts` does not load, answers 404 or 500 and never a node list; with a token set, a caller without it gets 401 first. If the provider cannot start (for example a bad `ORACLE_HTTP_URL`), `init` fails, the registry shows the plugin `degraded` and all four routes answer 503.
- **Not private-address only.** Like core's extension, these routes do not look at the peer address (the hub door, `/api/federation/hub` and the rest of the hub cluster, does). Put the token on if the port is reachable beyond your tailnet or LAN.

## Notes

- **Nodes are kept in memory.** A restart of arra forgets every registered node and the local node is registered again, as in core. A plugin reload (any change to a `plugin.json`) keeps them: the provider lives in module scope and `init` only builds one when there is none.
- **Same prefix as the hub.** `/api/federation/hub`, `join`, `share`, `vault`, `search`, `doc/:id` and `snapshots` belong to the hub cluster (`arra-hub`). This plugin owns only `status`, `capabilities`, `mesh/nodes` and `mesh/nodes/register`, so both can be installed.
- **What a plugin route gets from arra, and what not.** Since arra #3152 the token check and the security headers (no-store, nosniff, frame DENY, referrer policy) are on every plugin answer. Still missing against core's own routes: `etag` and `x-api-version` (pinned as KNOWN GAP in `tests/wire.test.ts` and `tests/auth.test.ts`). The `{ success, data }` wrapper and the 422 envelope are not added by arra for a plugin route, so the plugin builds them. A malformed JSON body is answered by arra's plugin route with the bare text `Bad Request` (400), not core's envelope.
- **422 detail.** A body that breaks the schema answers 422 with core's validation fields in `details.message`; TypeBox's long `errors` array is left out.

## Development

```
git clone https://github.com/Soul-Brews-Studio/arra-federation && cd arra-federation
just test       # bun test --isolate tests/  (the tests that run on the real app need ARRA_CORE=<arra checkout with node_modules>, else they skip)
just check      # parse every server file, validate plugin.json
just install    # copy this checkout to ~/.arra/plugins/arra-federation
```

`tests/golden/*.json` is what arra's own federation extension answered (recorded from it before it was removed from core, arra `12c57cf4`): `parity.json` (48 requests, route level), `wire.json` and `auth.json` (the real app), `hub.json` (the hub door beside it: core's own door, which left core at #3140 for the plugin `Soul-Brews-Studio/arra-hub`). The tests compare the plugin with those files, so they need no old core. The hub-door tests mount the arra-hub plugin beside this one, from `ARRA_HUB=<checkout>` (default `../arra-hub`); without it they print `skip: ...` and do not run, so CI must check arra-hub out and fail on that line. To record again, on an arra that still has the extension: `RECORD_GOLDEN=1 ARRA_CORE=<that checkout> bun test scripts/record-golden.test.ts`.

`capability-provider.ts` is a verbatim copy of the provider that was in core (`src/federation/capability-provider.ts` at `12c57cf4`); keep it that way. Files stay at 250 lines or fewer. MIT license.

Versioning: CalVer `yy.m.d-alpha.HMM`, `just calver` to bump.
