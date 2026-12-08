# PHASE-B: take federation out of core (issue #3138)

Phase A is this repo: the plugin answers like core's four routes (`tests/parity.test.ts`: 48 cases, `tests/wire.test.ts`: the same on the real app). Core is untouched. Line numbers below are core at `a43b2549` (branch `delta`). Do this only after wave 0 (#3132 tables, #3133 host API, #3134 pages) has landed; the plugin needs none of their pieces, so the wait is only about the shared recipe (W0-recipe).

## 0. Answers measured in phase A (evidence: `tests/auth.test.ts`, `tests/wire.test.ts`)

- **Does the global token check cover a plugin route? No.** `src/plugins/runtime-routes.ts:32-41` answers a plugin route inside an `onRequest` hook (`exact.app.handle(request)`), so the `onBeforeHandle` hooks never run: `api-key-auth` (`src/middleware/auth.ts:52`, ARRA_API_KEY) and `api-token` (`src/middleware/server-hooks.ts:7`, ARRA_API_TOKEN). With `ARRA_API_TOKEN=secret`: core's `GET /api/federation/status` is 401; a plugin route at `/api/federation/canary` with no check of its own is 200 with no header. The same hole exists for every plugin route in the split (skills `add`, forum writes, ...). This plugin carries its own copy of both checks (`fed-guard.ts`) and a test that its 401 bodies equal core's, byte for byte. **Tell the other plugin-split issues and the wave 0 owners.** The real fix is in `src/plugins/runtime-routes.ts` (run the chain's `onBeforeHandle` / `onAfterHandle` / `onError` for the plugin's app); when it lands, the canary test in `tests/auth.test.ts` turns red on purpose, and `fed-guard.ts` can go.
- **Hooks that still cover plugin routes** (they are `onRequest`): body limit (413 over 1024 KB, tested on both) and the CORS/PNA preflight (an OPTIONS answers the same on both). **Hooks that do not** (they are `onBeforeHandle`/`onAfterHandle`/`onError`): both token checks, `response-format` (the `{ success, data }` wrapper; the plugin adds it itself), `error` (the envelope for 422; the plugin builds it), `cache-headers`, `security-headers`, `etag`, `api-version-header`. Missing on the wire for a plugin route: `cache-control`, `etag`, `referrer-policy`, `x-api-version`, `x-content-type-options`, `x-frame-options`, `x-xss-protection` (pinned in `tests/wire.test.ts` "KNOWN GAP"). A malformed JSON body is the bare text `Bad Request` (400) instead of core's envelope (same test).
- **The hub door's private-address check does not apply** to these four routes, in core today or as a plugin: `GET /api/federation/status` from a public peer address is 200 in both (`tests/wire.test.ts`), while `/api/federation/hub` from the same address is 403. `src/routes/instructions/text.ts:37` ("The door answers tailnet and LAN addresses only") is about the hub, not about these four. Decision for Nat: keep (parity) or add a `privateOnly` config to the plugin. Not built, since core does not do it.
- **State is in memory.** The provider is built once in module scope (`fed-handlers.ts`), by `init` or on the first call. A plugin reload keeps the nodes (the module is cached; a second `init` keeps the provider); a restart of arra drops them, as in core. No table, so W0-db is not needed.

## 1. Which paths each plugin owns (so `arra-federation` and `arra-hub` (#3140) can both be mounted)

| path | method | owner | notes |
|---|---|---|---|
| `/api/federation/status` | GET | **arra-federation** | |
| `/api/federation/capabilities` | GET | **arra-federation** | |
| `/api/federation/mesh/nodes` | GET | **arra-federation** | |
| `/api/federation/mesh/nodes/register` | POST | **arra-federation** | |
| `/api/federation/hub` | GET | arra-hub | `src/routes/hub/hub-info.ts` |
| `/api/federation/join` | POST | arra-hub | |
| `/api/federation/share` | POST | arra-hub | |
| `/api/federation/vault` | GET | arra-hub | |
| `/api/federation/search` | GET | arra-hub | |
| `/api/federation/doc/:id` | GET | arra-hub | `:param` |
| `/api/federation/snapshots` | GET | arra-hub | |
| `/api/federation/snapshots/:file` | GET, PUT | arra-hub | `:param` |

Rules for both plugins: no wildcard or `:param` at the second segment (`/api/federation/:x`, `/api/federation/*`); the hub keeps `hub join share vault search doc snapshots`, federation keeps `status capabilities mesh`; a new path under the prefix goes in this table first. Mount order does not matter: no path is in both lists, and `runtime-routes.ts:37-41` answers static plugin paths before any local `:param` route (checked: `tests/wire.test.ts` "both clusters mounted", with the hub still in core). **Add the same table check to `arra-hub`'s tests:** read both `plugin.json` files and assert the path sets are disjoint (the federation side of that test is `tests/loader-contract.test.ts` "none of the paths is one of the hub door's").

## 2. Core removals (one PR, after the plugin is tagged and indexed)

Delete:
- [ ] `src/routes/federation/` whole folder (6 files, 124 lines: `capabilities.ts` 12, `mesh-node-register.ts` 20, `mesh-nodes-list.ts` 12, `model.ts` 33, `routes.gen.ts` 38, `status.ts` 9)
- [ ] `src/federation/capability-provider.ts` (147 lines; the plugin has a verbatim copy)
- [ ] `src/extensions/federation/extension.ts` (15) and `src/extensions/federation/routes.ts` (6)
- [ ] `tests/http/federation/capability-provider.test.ts` (89) and `tests/unit/federation/capability-provider.test.ts` (79): moved to the plugin as `tests/routes.test.ts` and `tests/provider.test.ts`

Edit:
- [ ] `src/extensions/index.ts:29` drop `import federation ...`; `:35` drop `federation` from the `BUILTIN_EXTENSIONS` list (`vectorExtension, memoryExtension, vaultExtension, indexerExtension, federation]`)
- [ ] `src/extensions/routes.ts:11` drop `import federationRoutes ...`; `:35` drop `'federation': federationRoutes,`
- [ ] `tests/unit/server/server-plugin-loader.test.ts:106-132` delete the test `federation capability provider is opt-in and registers mesh nodes` (covered by `tests/wire.test.ts` in the plugin)
- [ ] `tests/unit/server/_plugins.ts:17` comment ("opt-in federation and ..."), `:22` the `federationRoutes` import, `:25` the `{ name: 'federation', ... }` entry
- [ ] `tests/http/health/extensions.test.ts:18` title ("... except opt-in federation ...") and `:19-23`: no extension is off by default any more, so expect `body.extensions.items.filter((e) => e.state !== 'on')` to equal `[]`
- [ ] `tests/server/extension-routes.test.ts:40-41,44` drop `ORACLE_ENABLED_PLUGINS: 'federation'` and the comment about opt-in; `:52-58` delete the test `federation is opt-in ...` (replace with: `paths({}).has('GET /api/federation/status')` is false and `/api/federation/hub` is still there, if a hub is in core)
- [ ] `tests/unit/integration/api-token-auth.test.ts:89` title says "... and federation stays absent": no assertion uses federation, so only the words "and federation stays absent" leave the title
- [ ] `src/routes/hub/`, `src/routes/arra/index.ts:17`, `src/arra/discover.ts`, `src/arra/hub-client.ts`: **leave**. They use `/api/federation/*` hub paths, not these four (checked with `rg`: none of them imports `routes/federation`)
- [ ] Regenerate: `bun scripts/gen-routes.ts` (the folder disappears; no other `routes.gen.ts` changes); `tests/build/routes-generated.test.ts` must stay green
- [ ] No change needed (checked): `src/catalog/builtin.ts` (no `federation` entry), `src/config/tool-groups-core.ts` and the MCP files (no tool), `frontend/` (the two `federation` hits call `/api/v1/federation/hub`, the hub door), `src/menu/*` (no menu entry), `tests/workers/federation-*.test.ts` (the Cloudflare worker)

Docs (they say "mounted only when `ORACLE_ENABLED_PLUGINS=federation`"):
- [ ] `docs/FEDERATION.md` (126 lines): rewrite the top as "moved to the plugin `arra-federation`" with the install command and the table from the plugin README; keep the curl examples; drop `ORACLE_ENABLED_PLUGINS` (`:25,27,60`) and the "Verified source paths" list (`:7-17`)
- [ ] `docs/http-api-reference.md:174-184`: replace "mounted only when `ORACLE_ENABLED_PLUGINS=federation`" with "served by the plugin `arra-federation`"; the Request column says "None." for auth; add "Bearer token when `ARRA_API_TOKEN` or `ARRA_API_KEY` is set" (true today for core, and the plugin guards itself)
- [ ] `docs/TONIGHT-SHIPPED.md:17,206-226`: history; add one line "moved to the plugin arra-federation, see docs/RETIRED.md" rather than rewriting
- [ ] `docs/API-REFERENCE-INDEX.md` (`docs/openapi.json` does not list them): regenerate if they list the four paths (`rg "mesh/nodes" docs`); check whether `/api/docs/json` lists plugin routes at all before deciding what the spec should say
- [ ] `docs/RETIRED.md`: add one row (columns when, what, stopped, record, succeeded by, why):
  `| <date> | the opt-in extension federation: src/routes/federation/ (4 routes, 124 lines), src/federation/capability-provider.ts (147), src/extensions/federation/ (21) | removed from core at <commit>; ORACLE_ENABLED_PLUGINS=federation no longer does anything | git show <last-commit-with-it>:src/federation/capability-provider.ts (the plugin holds a verbatim copy); restore the old way with git revert of the removal commit, or run arra plugin install Soul-Brews-Studio/arra-federation | plugin arra-federation <tag> | smallest cluster, no table and no consumer in the repo; the switch is now install |`
- [ ] Mention in the release notes: the env var `ORACLE_ENABLED_PLUGINS=federation` is ignored from now on. Anyone who had it set must install the plugin; until they do the four paths are 404, as before the var was set.

## 3. Plugin side, before the core PR

- [ ] Create `Soul-Brews-Studio/arra-federation` from the W0-recipe template, push this repo's `main` (history: `git log` has the phase A commit), tag `v0.1.0`
- [ ] CI: `just check` and `bun test --isolate tests/`. The three core-dependent files (`parity`, `wire`, `auth`) skip when no checkout is found; in CI check out arra at the commit under test and set `ARRA_CORE`, or those tests prove nothing (the skip is quiet by design so local `just test` works anywhere: add a CI step that fails when `skip` count is not 0)
- [ ] `arra-plugins/index.json` entry (sorted by name, 5 fields): `{ "name": "arra-federation", "repo": "Soul-Brews-Studio/arra-federation", "provides": ["api"], "description": "Federation mesh capability provider: register nodes, list capabilities (/api/federation/status, capabilities, mesh/nodes). Replaces ORACLE_ENABLED_PLUGINS=federation.", "minArra": "<first version that runs plugin hooks, see below, or the current one if the guard is kept>" }`; `bun check.ts` prints `ok`
- [ ] Plugin name: `arra-federation` here (issue sketch). W0-recipe says a plugin name should equal the built-in catalog name so saved state carries over; federation has no catalog entry and no saved state, so no rename is needed
- [ ] Verify on a clean data dir with a throwaway arra (not :47790; pick a free port, temp `ORACLE_DATA_DIR`, `ARRA_PLUGINS` pointing at an empty folder): 404 on the four paths; `just install`; the four paths answer with no restart; `/api/federation/hub` still answers the hub's own reply; with `ARRA_API_TOKEN` set the four are 401 without the header
- [ ] When arra runs the chain for plugin routes (see section 0): delete `fed-guard.ts`, its tests in `tests/guard.test.ts` / `tests/auth.test.ts`, and the `refusal()` call in `fed-handlers.ts`; the 422/`success`/`data` envelopes the plugin builds (`fed-validate.ts` `validationResponse`, `fed-handlers.ts` `standard`) stay correct either way: the wrapper is idempotent and a returned `Response` is not rewrapped

## 4. Gate for the core PR (from the issue's "Done when")

- [ ] `bunx tsc --noEmit` green in core; `bun test --isolate tests/unit/federation/ tests/http/federation/ tests/http/health/ tests/unit/server/ tests/build/ tests/server/` green (the first two folders are gone, drop them from the command; `tests/server/extension-routes.test.ts` is in the edit list above)
- [ ] With the plugin not installed `GET /api/federation/status` is 404; `/api/health` no longer lists a `federation` extension
- [ ] Core `src/` drops by 292 lines (124 + 147 + 21); re-measure with `git ls-files src | xargs wc -l` before quoting (the issue's 92,477 -> 92,185 counts a different base); `tests/build/file-size.test.ts` grandfathered list unchanged (none of the removed files is on it: confirm with `rg federation tests/build`)
- [ ] `ARRA_CORE=<core checkout> bun test --isolate tests/` in the plugin repo: 0 skip, 0 fail, run against the commit that removed the extension: `parity.test.ts` then fails by design (it imports `src/routes/federation/`); freeze it first by recording its answers as `tests/golden/*.json` from the last core commit that has the routes (W0-recipe `just golden`), and keep `wire.test.ts`'s plugin-only checks. Do this recording BEFORE merging the core removal

## 5. Open questions

- Fold federation into `arra-hub`? It has no consumer in the repo and 4 routes, but a different state (in memory, no vault), different auth (none vs node tokens), and the hub door is private-address only while this is not. Keeping two plugins keeps those policies apart; merging them would force one of them to change. Recommendation: keep separate until Nat decides what `mesh/nodes` is for.
- `privateOnly` option (section 0).
- Persisting nodes needs W0-db and a table; out of scope until something reads them.
