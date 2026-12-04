#!/usr/bin/env bash
# Disposable GitHub-hosted runner only. No production credentials or external publications.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]] || exit 2
export HELIX_PILOT_URL=http://127.0.0.1:4007
export HELIX_JWT_SECRET=$(openssl rand -hex 40)
export HELIX_DB_PASSWORD=$(openssl rand -hex 24)
export HELIX_TEMPORAL_PASSWORD=$(openssl rand -hex 24)
export HELIX_META_APP_SECRET=$(openssl rand -hex 32)
export HELIX_META_VERIFY_TOKEN=$(openssl rand -hex 32)
export HELIX_META_APP_ID=123456
compose=(docker compose -p helixrehearsal -f docker-compose.yaml -f compose.helix-pilot.yaml)
cleanup() {
  "${compose[@]}" ps -a
  "${compose[@]}" down --volumes --remove-orphans
}
trap cleanup EXIT
"${compose[@]}" up --build -d temporal postiz
health() {
  curl -fsS "$HELIX_PILOT_URL/auth/login" | grep 'type="password"' >/dev/null &&
    "${compose[@]}" exec -T postiz node -e "fetch('http://127.0.0.1:3002/health/status').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" &&
    [[ $(curl -fsSG "$HELIX_PILOT_URL/api/public/automations/facebook" --data-urlencode 'hub.mode=subscribe' --data-urlencode "hub.verify_token=$HELIX_META_VERIFY_TOKEN" --data-urlencode 'hub.challenge=pilot-ok') == pilot-ok ]]
}
wait_for_health() {
  for attempt in {1..60}; do if health 2>/dev/null; then return 0; fi; sleep 5; done
  "${compose[@]}" logs --tail=60 postiz | sed -E 's#(postgresql|redis)://[^ ]+#<connection>#g'
  return 1
}
wait_for_health
echo 'Sign-in, API webhook verification and worker namespace connection passed.'
"${compose[@]}" exec -T postiz node <<'JS'
const {PrismaClient}=require('@prisma/client');
const db=new PrismaClient();
(async()=>{
  const org=await db.organization.create({data:{name:'HELIX rehearsal'}});
  for(const [providerIdentifier,internalId] of [['facebook','101'],['instagram','201']]){
    await db.integration.create({data:{organizationId:org.id,name:'Test account',type:'social',providerIdentifier,internalId,token:'fixture'}});
  }
})().finally(()=>db.$disconnect()).catch(()=>process.exit(1));
JS
send() {
  local channel=$1 payload=$2 signature
  signature=$(printf '%s' "$payload" | openssl dgst -sha256 -hmac "$HELIX_META_APP_SECRET" | awk '{print $NF}')
  curl -fsS "$HELIX_PILOT_URL/api/public/automations/$channel" -H 'Content-Type: application/json' -H "X-Hub-Signature-256: sha256=$signature" --data-binary "$payload" >/dev/null
}
for attempt in 1 2; do
  send facebook '{"entry":[{"id":"101","changes":[{"field":"feed","value":{"item":"comment","verb":"add","comment_id":"311","post_id":"101_112","from":{"id":"401"},"message":"Facebook rehearsal"}}]}]}'
  send instagram '{"entry":[{"id":"201","messaging":[{"sender":{"id":"402"},"message":{"mid":"m-312","text":"Instagram rehearsal","reply_to":{"story":{"id":"999"}}}}]}]}'
done
"${compose[@]}" restart postiz
wait_for_health
"${compose[@]}" exec -T postiz node <<'JS'
const assert=require('node:assert/strict');
const {PrismaClient}=require('@prisma/client');
const db=new PrismaClient();
(async()=>{
  const rows=await db.pilotInboxItem.findMany({select:{text:true,kind:true},orderBy:{text:'asc'}});
  assert.deepEqual(rows,[{text:'Facebook rehearsal',kind:'Post comment'},{text:'Instagram rehearsal',kind:'Story reply'}]);
  console.log('Two signed deliveries per channel produced one persisted inbox entry per channel after restart.');
})().finally(()=>db.$disconnect()).catch(e=>{console.error(e);process.exit(1)});
JS
