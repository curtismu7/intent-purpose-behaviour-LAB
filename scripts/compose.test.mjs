import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { portProblem } from '../server/src/safety.js';

// Every published port must be bound to loopback on the host. A small line parser (no YAML dependency).
export function publishedPorts(text) {
  const out = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)ports:\s*$/.exec(lines[i]);
    if (!m) continue;
    for (let j = i + 1; j < lines.length; j++) {
      const item = /^\s*-\s*["']?([^"'\s#]+)["']?/.exec(lines[j]);
      if (!item || lines[j].search(/\S/) <= m[1].length) break;
      out.push(item[1]);
    }
  }
  return out;
}
const here = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('docker-compose.yml publishes only on 127.0.0.1', () => {
  const ports = publishedPorts(here('docker-compose.yml'));
  assert.ok(ports.length > 0, 'the parser found the published port');
  for (const p of ports) assert.match(p, /^127\.0\.0\.1:/, `${p} must start with 127.0.0.1:`);
});

test('the parser flags an unbound or wildcard publish', () => {
  for (const bad of ['- "7100:7100"', '- "0.0.0.0:7100:7100"', '- 7100', '- "::1:7100:7100"']) {
    const ports = publishedPorts(`services:\n  a:\n    ports:\n      ${bad}\n`);
    assert.equal(ports.length, 1);
    assert.doesNotMatch(ports[0], /^127\.0\.0\.1:/);
  }
});

test('compose default host port and Dockerfile port are allowed ports and agree', () => {
  const compose = here('docker-compose.yml');
  const host = Number(/\$\{HOST_PORT:-(\d+)\}/.exec(compose)[1]);
  assert.equal(portProblem(host), null);
  const docker = here('Dockerfile');
  const port = Number(/^EXPOSE (\d+)/m.exec(docker)[1]);
  assert.equal(portProblem(port), null);
  assert.match(compose, new RegExp(`:${port}"`));
  assert.match(docker, /^ENV IPBLAB_BIND=0\.0\.0\.0$/m);
  assert.match(docker, /^USER node$/m);
});

test('the production image copies the recorded scores the Mock playground reads at boot', () => {
  const docker = here('Dockerfile');
  assert.match(docker, /^COPY docs\/specs\/2026-12-08-intent-playground-scores\.json docs\/specs\/2026-12-08-intent-playground-scores\.json$/m);
  assert.match(here('.dockerignore'), /^!docs\/specs\/2026-12-08-intent-playground-scores\.json$/m);
});

test('the container is locked down: read-only fs, no capabilities, no new privileges', () => {
  const compose = here('docker-compose.yml');
  assert.match(compose, /read_only: true/);
  assert.match(compose, /cap_drop: \[ALL\]/);
  assert.match(compose, /no-new-privileges:true/);
});

test('bundled Real encoder is pinned, unpublished, never holds up Mock, and downloads without root', () => {
  const compose = here('docker-compose.yml');
  const lab = compose.split(/\n  encoder-model:/)[0];
  assert.match(lab, /IPB_INTENT_ENCODER_URL: \$\{IPB_INTENT_ENCODER_URL:-http:\/\/encoder:8080\}/);
  assert.doesNotMatch(lab, /depends_on:/);
  const jobs = compose.split(/^  (?=encoder(?:-model)?:$)/m).slice(1);
  assert.equal(jobs.length, 2);
  for (const job of jobs) {
    assert.match(job, /llama\.cpp.*@sha256:fd349ea1bebb5b2eb1e31987260d955261d6c9f2d72bf7768d7922e76f0dcb1a/);
    assert.match(job, /read_only: true/);
    assert.doesNotMatch(job, /^    ports:/m);
    assert.match(job, /- \$\{INTENT_MODEL_DIR:-encoder-models\}:\/models/);
  }
  assert.match(jobs[1], /read_only: true/);
  assert.match(jobs[1], /restart: unless-stopped/);
  assert.match(jobs[1], /encoder-model:\n        condition: service_completed_successfully/);
  assert.match(jobs[1], /curl", "--fail", "--silent", "http:\/\/localhost:8080\/health/);
  assert.match(jobs[1], /--pooling\n      - mean/);
  assert.doesNotMatch(jobs[0], /^    restart:/m);
  // Chown is scoped to the one-shot root ownership step. The network fetch has
  // UID/GID 1000, all capabilities dropped and cannot regain root.
  assert.match(jobs[0], /cap_add: \[CHOWN, SETUID, SETGID, SETPCAP\]/);
  assert.match(jobs[0], /entrypoint: \["\/bin\/sh", "\/scripts\/encoder-model-entrypoint\.sh"\]/);
  const entrypoint = here('scripts/encoder-model-entrypoint.sh');
  assert.match(entrypoint, /^setpriv --reuid 1000 --regid 1000 --clear-groups --inh-caps=-all --ambient-caps=-all --bounding-set=-all --no-new-privs test -w \/models \|\| chown 1000:1000 \/models$/m);
  assert.doesNotMatch(entrypoint, /\[ ! -w \/models \] \|\| exit 0/);
  assert.match(entrypoint, /^exec setpriv --reuid 1000 --regid 1000 --clear-groups --inh-caps=-all --ambient-caps=-all --bounding-set=-all --no-new-privs \/bin\/sh \/scripts\/encoder-model\.sh$/m);
  assert.match(jobs[1], /user: "1000:1000"/);
  assert.match(compose, /^volumes:\n  encoder-models:\n/m);
  assert.doesNotMatch(compose, /\$\{INTENT_MODEL_DIR:-\.\/encoder-models\}/);
});

test('a fresh writable model directory still runs the non-root downloader', { skip: process.platform === 'win32' }, () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'ipb-model-init-'));
  const dir = path.join(parent, 'models');
  fs.mkdirSync(dir);
  const log = path.join(dir, 'calls');
  fs.writeFileSync(path.join(dir, 'chown'), `#!/bin/sh\nprintf 'chown %s\\n' "$*" >> "$IPB_TEST_LOG"\n`);
  fs.writeFileSync(path.join(dir, 'setpriv'), `#!/bin/sh\nprintf 'setpriv %s\\n' "$*" >> "$IPB_TEST_LOG"\nwhile [ "$#" -gt 0 ]; do case "$1" in --*=*|--no-new-privs) shift;; --*) shift 2;; *) break;; esac; done\n"$@"\n`);
  fs.chmodSync(path.join(dir, 'chown'), 0o755);
  fs.chmodSync(path.join(dir, 'setpriv'), 0o755);
  fs.chmodSync(parent, 0o755);
  fs.chmodSync(dir, 0o755);
  try {
    const entrypoint = path.join(dir, 'entrypoint.sh');
    const models = path.join(dir, 'empty-volume');
    fs.mkdirSync(models);
    const source = here('scripts/encoder-model-entrypoint.sh')
      .replace('/models', models)
      .replace('/scripts/encoder-model.sh', path.join(dir, 'fetch.sh'));
    fs.writeFileSync(path.join(dir, 'fetch.sh'), `#!/bin/sh\nprintf 'fetch uid=%s\\n' "$(id -u)" >> "$IPB_TEST_LOG"\n`, { mode: 0o755 });
    fs.writeFileSync(entrypoint, source);
    const run = spawnSync('/bin/sh', [entrypoint], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, IPB_TEST_LOG: log }, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr || run.error?.message || `exit ${run.status}`);
    const calls = fs.readFileSync(log, 'utf8');
    assert.match(calls, /^fetch uid=/m, 'a writable empty model directory reaches the downloader');
    assert.doesNotMatch(calls, /^chown /m, 'an already writable directory is not changed');
    assert.match(calls, /^setpriv --reuid 1000 --regid 1000 --clear-groups --inh-caps=-all --ambient-caps=-all --bounding-set=-all --no-new-privs \/bin\/sh /m);
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('the one-shot model fetch checks a pinned URL, byte size, digest and atomic rename', () => {
  const script = here('scripts/encoder-model.sh');
  assert.match(script, /0188c9bf409793f810680a5a431e7b899c46104c/);
  assert.match(script, /146146432/);
  assert.match(script, /sha=3e24342164b3d94991ba9692fdc0dd08e3fd7362e0aacc396a9a5c54a544c3b7/);
  assert.match(script, /sha256sum -c/);
  assert.match(script, /tmp="\$dir\/\.\$name\.download\.\$\$"/);
  assert.match(script, /trap 'rm -f "\$tmp"'/);
  assert.match(script, /mv "\$tmp" "\$dir\/\$name"/);
  assert.match(script, /\$\(id -u\)" -ne 0/);
});
