#!/usr/bin/env bash
# Run twice with one fresh, anonymous volume. Never read the deployment .env or data.
set -euo pipefail
image="${1:?usage: scripts/check-image.sh IMAGE}"
volume="$(docker volume create)"
trap 'docker volume rm "$volume" >/dev/null' EXIT
export SESSION_SECRET="$(openssl rand -hex 32)"
export FAMILY_ACCESS_PASSWORD="$(openssl rand -hex 16)"
for phase in write read; do
  docker run --rm -i --network none -v "$volume:/app/data" \
    -e SESSION_SECRET -e FAMILY_ACCESS_PASSWORD -e PARENT_PIN=8351 -e PHASE="$phase" \
    "$image" node --input-type=module <<'NODE'
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createApp } from './dist/app.js';
import { loadConfig } from './dist/config.js';
const config = loadConfig();
assert.equal(config.nodeEnv, 'production');
assert.equal(config.databasePath, '/app/data/buddy.db');
assert.equal(config.uploadsDir, '/app/data/uploads');
const { app, dbHandle } = await createApp({config, forceMockAi: true});
try {
  assert.equal((await app.inject({url:'/api/health'})).statusCode, 200);
  assert.match((await app.inject({url:'/'})).body, /<html/);
  const marker = config.uploadsDir + '/smoke.txt';
  if (process.env.PHASE === 'write') {
    dbHandle.sqlite.prepare("UPDATE children SET name = '持久化测试'").run();
    fs.writeFileSync(marker, 'ok');
  } else {
    assert.equal(dbHandle.sqlite.prepare('SELECT name FROM children LIMIT 1').get().name, '持久化测试');
    assert.equal(fs.readFileSync(marker, 'utf8'), 'ok');
    assert.equal(dbHandle.sqlite.pragma('integrity_check', {simple:true}), 'ok');
    assert.deepEqual(dbHandle.sqlite.pragma('foreign_key_check'), []);
  }
} finally {
  await app.close();
}
NODE
done
echo 'Image startup and persistence checks passed.'
