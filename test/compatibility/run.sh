#!/bin/sh
set -eu

hono=$1
workspace=$(mktemp -d)
trap 'rm -rf "$workspace"' EXIT

node_types=$(jq -er '.version' node_modules/@types/node/package.json)
typescript=$(jq -er '.version' node_modules/typescript/package.json)
vitest=$(jq -er '.version' node_modules/vitest/package.json)
zod=$(jq -er '.version' node_modules/zod/package.json)

pnpm pack --pack-destination "$workspace" > /dev/null
set -- "$workspace"/*.tgz
tarball=$1
test -f "$tarball"

consumer="$workspace/consumer"
mkdir "$consumer"
cp test/compatibility/hono-consumer.ts "$consumer/hono-consumer.test.ts"

jq -n --arg tarball "file:$tarball" --arg hono "$hono" --arg zod "$zod" \
  --arg node_types "$node_types" --arg typescript "$typescript" --arg vitest "$vitest" '{
    private: true,
    type: "module",
    dependencies: {
      "@kamaalio/hono-standard-openapi": $tarball,
      hono: $hono,
      zod: $zod
    },
    devDependencies: {
      "@types/node": $node_types,
      typescript: $typescript,
      vitest: $vitest
    }
  }' > "$consumer/package.json"

cd "$consumer"
pnpm install --strict-peer-dependencies --ignore-scripts
pnpm exec tsc --strict --module nodenext --target esnext --types node,vitest/globals --noEmit hono-consumer.test.ts
pnpm exec vitest run --globals
