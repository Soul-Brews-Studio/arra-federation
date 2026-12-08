// arra-federation: the federation mesh capability provider, four routes under /api/federation/ (the loader mounts a
// route's `path` as written). Nothing is exported besides the handlers plugin.json names, and there is NO default export:
// the loader falls back to `default` for a handler it cannot find, and for a write route that fallback must be an error.
export { status, capabilities, nodes, register, init } from './fed-handlers.ts';
