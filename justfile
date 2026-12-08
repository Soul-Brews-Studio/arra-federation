# arra-federation: the federation mesh capability provider plugin (server side only). `just` lists the recipes.
# ARRA_CORE: arra's checkout for the tests that compare against core (default: ../arra-oracle-v3, with node_modules installed).
plugins := env_var_or_default("ARRA_PLUGINS", env_var("HOME") + "/.arra/plugins")

default:
    @just --list

# parse every server file and check plugin.json is valid JSON
check:
    bun build --no-bundle index.ts fed-*.ts capability-provider.ts --outdir /tmp/arra-federation-check >/dev/null
    bun -e 'JSON.parse(require("fs").readFileSync("plugin.json","utf8"))' && echo "ok: server files parse, plugin.json is JSON"

# unit tests always; the parity, wire and auth tests too when arra's checkout is found (they say "skip" when it is not)
test:
    bun test --isolate tests/

# copy this checkout into arra's plugin folder (a no-op when it already is that folder)
install:
    #!/usr/bin/env bash
    set -euo pipefail
    dest="{{plugins}}/arra-federation"
    if [ "$(cd "$dest" 2>/dev/null && pwd -P)" = "$(pwd -P)" ]; then echo "already installed here: $dest"; exit 0; fi
    mkdir -p "$dest"
    rsync -a --exclude .git --exclude node_modules --exclude tests --exclude scripts ./ "$dest/"
    echo "installed: $dest (arra picks it up without a restart)"

# bump the CalVer version (yy.m.d-alpha.HMM) in plugin.json and package.json; `just calver --check` only prints
calver *ARGS:
    bun scripts/calver.ts {{ARGS}}
