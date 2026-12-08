# arra-federation

The federation mesh capability provider of arra as a plugin: four routes under `/api/federation/` to register mesh nodes and list their capabilities. It was the opt-in `federation` extension of core (`ORACLE_ENABLED_PLUGINS=federation`); installing the plugin is the new switch.

## Install

```
maw plugin install Soul-Brews-Studio/arra-federation
arra plugin install Soul-Brews-Studio/arra-federation
```

Update: `maw plugin update arra-federation`

No restart: the plugin lands in `~/.arra/plugins/arra-federation` and the four routes answer at once. Not installed means 404, exactly as with the old switch off. Needs Bun.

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
| `ARRA_API_TOKEN`, `ARRA_API_KEY` | unset | when set, every route needs `Authorization: Bearer <value>` (see Safety) |

## Safety

- **The plugin checks the token itself.** arra checks `ARRA_API_TOKEN` and `ARRA_API_KEY` in hooks that a plugin route never reaches (measured on the real app: `tests/auth.test.ts`), so without its own check, registering a mesh node would need no token on a server that has one. `fed-guard.ts` repeats core's two checks and answers with core's 401 bodies. It runs before the body is read.
- **Closed when it cannot run.** A plugin that is not installed, whose `plugin.json` does not parse, or whose `index.ts` does not load, answers 404 or 500 and never a node list. If the provider cannot start (for example a bad `ORACLE_HTTP_URL`), `init` fails, the registry shows the plugin `degraded` and all four routes answer 503.
- **Not private-address only.** Like core's extension, these routes do not look at the peer address (the hub door, `/api/federation/hub` and the rest of the hub cluster, does). Put the token on if the port is reachable beyond your tailnet or LAN.

## Notes

- **Nodes are kept in memory.** A restart of arra forgets every registered node and the local node is registered again, as in core. A plugin reload (any change to a `plugin.json`) keeps them: the provider lives in module scope and `init` only builds one when there is none.
- **Same prefix as the hub.** `/api/federation/hub`, `join`, `share`, `vault`, `search`, `doc/:id` and `snapshots` belong to the hub cluster (`arra-hub`). This plugin owns only `status`, `capabilities`, `mesh/nodes` and `mesh/nodes/register`, so both can be installed.
- **What a plugin route does not get from arra today:** the `{ success, data }` wrapper, no-store and security headers, the ETag and the error envelope are added by hooks that skip plugin routes. The plugin adds the wrapper and the 401/422 envelopes itself; it cannot add the headers. A malformed JSON body is answered by arra's plugin route with the bare text `Bad Request` (400). Both are pinned as KNOWN GAP tests in `tests/wire.test.ts`.
- **422 detail.** A body that breaks the schema answers 422 with core's validation fields in `details.message`; TypeBox's long `errors` array is left out.

## Development

```
git clone https://github.com/Soul-Brews-Studio/arra-federation && cd arra-federation
just test       # bun test --isolate tests/  (unit tests always; the comparison against arra's core when ARRA_CORE or ../arra-oracle-v3 has node_modules)
just check      # parse every server file, validate plugin.json
just install    # copy this checkout to ~/.arra/plugins/arra-federation
```

`capability-provider.ts` is a verbatim copy of core's `src/federation/capability-provider.ts`; keep it that way. Files stay at 250 lines or fewer.
