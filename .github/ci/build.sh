#!/bin/bash
set -eu
test "$(id -u)" != 0
awk -F: 'NR>2 && $1 !~ /^[[:space:]]*lo$/ {exit 1}' /proc/net/dev
test -z "${GITHUB_TOKEN:-}"
export PRISMA_GENERATE_SKIP_AUTOINSTALL=1 CHECKPOINT_DISABLE=1 PRISMA_HIDE_UPDATE_MESSAGE=1
export PRISMA_SCHEMA_ENGINE_BINARY="$HOME/schema-engine"
export PRISMA_QUERY_ENGINE_LIBRARY="$HOME/libquery_engine.so.node"
export DATABASE_URL='postgresql://localhost/synthetic'
export NODE_OPTIONS=--max-old-space-size=5100
check() {
  local label=$1
  shift
  if "$@" >"$HOME/task.log" 2>&1; then
    echo "PASS $label"
  else
    echo "FAIL $label"
    grep -oE 'error TS[0-9]+' "$HOME/task.log" | sort | uniq -c | head -10 || true
    grep -oE 'TS[0-9]{4}|MODULE_NOT_FOUND|ERR_[A-Z_]{3,}|ECONNREFUSED|EAI_AGAIN|ETIMEDOUT|EACCES|ENOSPC|ENOMEM|Type error|Failed to compile|Error occurred prerendering|Module not found|Invalid URL|Cannot find module|out of memory' "$HOME/task.log" | sort | uniq -c | head -15 || true
    grep -oE '(src/|libraries/)[a-zA-Z0-9_./-]+\.(tsx?|js):[0-9]+:[0-9]+|Generating static pages|Checking validity|Collecting page data|Compiled successfully|Running TypeScript|Killed|Unexpected token|JavaScript heap|Build error occurred' "$HOME/task.log" | head -10 || true
    return 1
  fi
}
schema=libraries/nestjs-libraries/src/database/prisma/schema.prisma
check versions node -e 'for(const [key,ver] of Object.entries({"prisma":"6.5.0","@prisma/client":"6.5.0","typescript":"5.5.4"}))if(require("./node_modules/"+key+"/package.json").version!==ver)process.exit(1)'
check pairing node .github/ci/pairing.cjs
check prisma node node_modules/prisma/build/index.js generate --schema "$schema"

export ISOLATED_CI=1 NEXT_TELEMETRY_DISABLED=1 SENTRY_DISABLE_AUTO_UPLOAD=true NODE_ENV=production
export FRONTEND_URL=http://localhost:4200 NEXT_PUBLIC_BACKEND_URL=http://localhost:3000
export UPLOAD_DIRECTORY="$HOME/local" MAIN_URL=http://localhost:4200 NEXT_PUBLIC_UPLOAD_DIRECTORY=/uploads
mkdir -p "$UPLOAD_DIRECTORY"
export BACKEND_INTERNAL_URL=http://localhost:3000 STORAGE_PROVIDER=local
export NEXT_PUBLIC_POSTIZ_OAUTH_URL=http://localhost:4200
export NEST_CLI_ANALYTICS=false npm_config_offline=true
status=0
for app in backend orchestrator; do
  (
    cd "apps/$app" || exit 1
    check "$app" node ../../node_modules/@nestjs/cli/bin/nest.js build || exit 1
    test -s "dist/apps/$app/src/main.js" || { echo "FAIL $app output"; exit 1; }
  ) || status=1
done
(
  cd apps/frontend || exit 1
  check sanitizer node -e 'const d=require("isomorphic-dompurify");if((d.default||d).sanitize("<p>demo</p>")!=="<p>demo</p>")throw Error("Unexpected output")' || exit 1
  check frontend node ../../node_modules/next/dist/bin/next build --webpack || exit 1
  test -s .next/BUILD_ID || { echo 'FAIL frontend output'; exit 1; }
) || status=1
exit "$status"
