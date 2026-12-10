import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import http from 'node:http';
import dns from 'node:dns';
import dgram from 'node:dgram';
import { once } from 'node:events';
import { installNetguard, netguardSelfTest, withLocalEncoderOrigin } from '../src/netguard.js';

test('the configured encoder origin is temporary, exact, and safe across overlapping runs', async (t) => {
  const server = http.createServer((_req, res) => { res.end('{}'); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  const g = installNetguard();
  t.after(() => g.restore());
  await assert.rejects(fetch('http://encoder:8080/v1/embeddings'), /network blocked/);
  const one = withLocalEncoderOrigin(url, () => Promise.all([
    fetch(`${url}/v1/embeddings`),
    assert.rejects(fetch('http://encoder.invalid:8080'), /network blocked/),
    assert.rejects(fetch(`http://user@${new URL(url).host}/v1/embeddings`), /blocked|credentials|URL/i),
    assert.rejects(fetch(url.replace('http:', 'https:') + '/v1/embeddings'), /network blocked|EPROTO|SSL|fetch failed/),
    assert.throws(() => net.connect({ host: '192.0.2.1', port: 80 }), /network blocked/),
  ]));
  const two = withLocalEncoderOrigin(url, () => fetch(`${url}/v1/embeddings`));
  await Promise.all([one, two]);
  await assert.rejects(fetch('http://encoder:8080/v1/embeddings'), /network blocked/);
});

test('the exact named bundled encoder survives the fetch socket, while arbitrary remote hosts stay blocked', async (t) => {
  const server = http.createServer((_req, res) => res.end('{}'));
  server.listen(8080, '127.0.0.1');
  try { await once(server, 'listening'); }
  catch (error) { server.close(); t.skip(`loopback port 8080 unavailable (${error.code}); Docker's encoder check covers this exact port`); return; }
  t.after(() => server.close());
  // Docker supplies this name on its private network; host-only tests supply the
  // equivalent lookup without changing /etc/hosts or contacting a name server.
  const realLookup = dns.lookup;
  t.mock.method(dns, 'lookup', (host, ...rest) => realLookup.call(dns, host === 'encoder' ? '127.0.0.1' : host, ...rest));
  const g = installNetguard();
  t.after(() => g.restore());
  await assert.rejects(fetch('http://encoder:8080/v1/embeddings'), /network blocked/);
  const reply = await withLocalEncoderOrigin('http://encoder:8080', () => fetch('http://encoder:8080/v1/embeddings'));
  assert.equal(await reply.text(), '{}');
  await withLocalEncoderOrigin('http://encoder:8080', async () => {
    await assert.rejects(fetch('http://192.0.2.1:8080/v1/embeddings'), /network blocked/);
    await assert.rejects(fetch('http://encoder.invalid:8080/v1/embeddings'), /network blocked/);
    await assert.rejects(fetch('http://foo.encoder:8080/v1/embeddings'), /network blocked/);
    await assert.rejects(fetch('http://encoder:8771/v1/embeddings'), (error) => /network blocked/.test(error.cause?.message || error.message));
  });
  await assert.rejects(fetch('http://encoder:8080/v1/embeddings'), /network blocked/);
});

test('self-test: every route out is refused and recorded, none reaches the network', async () => {
  const r = await netguardSelfTest();
  assert.equal(r.ok, true, r.detail);
  assert.equal(r.blocked, 7);
  assert.match(r.detail, /fetch: blocked.*socket: blocked.*socket-ip: blocked.*dns: blocked.*dns-resolve: blocked.*udp: blocked.*udp-connect: blocked/);
  installNetguard().restore();
});

test('a real outbound attempt is blocked and appears in attempts', async () => {
  const g = installNetguard();
  // The timeout makes a loosened fetch guard fail fast (TimeoutError) instead of hanging on a real lookup.
  await assert.rejects(fetch('https://example.invalid/', { signal: AbortSignal.timeout(20_000) }), /network blocked/);
  await assert.rejects(new Promise((res, rej) => { const q = http.get('http://other.invalid/', res); q.on('error', rej); }), /network blocked|ENOTFOUND|blocked/);
  assert.ok(g.attempts.some((a) => a === 'fetch:example.invalid'));
  assert.ok(g.attempts.some((a) => a.includes('other.invalid')));
  g.restore();
});

test('loopback still works under the guard', async () => {
  const g = installNetguard();
  const server = http.createServer((_q, s) => s.end('ok'));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/`, { signal: AbortSignal.timeout(30_000) });
    assert.equal(await res.text(), 'ok');
    assert.deepEqual(g.attempts, []);
  } finally { await new Promise((r) => server.close(r)); g.restore(); } // always close: a failed assertion must not leave a listener that hangs the run
});

test('restore puts the real functions back', async () => {
  const before = net.Socket.prototype.connect;
  const g = installNetguard();
  assert.notEqual(net.Socket.prototype.connect, before);
  g.restore();
  assert.equal(net.Socket.prototype.connect, before);
});

test('raw IP-literal sockets are refused and recorded as socket:<ip>', async () => {
  const g = installNetguard();
  assert.throws(() => net.connect({ host: '192.0.2.1', port: 80 }), /network blocked: 192\.0\.2\.1/);
  assert.throws(() => net.connect(80, '192.0.2.2'), /network blocked: 192\.0\.2\.2/);
  assert.throws(() => http.get({ host: '192.0.2.3', port: 80 }), /network blocked: 192\.0\.2\.3/);
  assert.deepEqual(g.attempts.filter((a) => a.startsWith('socket:')), ['socket:192.0.2.1', 'socket:192.0.2.2', 'socket:192.0.2.3']);
  g.restore();
});

test('a wildcard bind (container IPBLAB_BIND=0.0.0.0) can listen, but connecting to it is still refused', async () => {
  const g = installNetguard();
  const srv = net.createServer((c) => c.end());
  await new Promise((res, rej) => { srv.once('error', rej); srv.listen(0, '0.0.0.0', res); });
  try {
    const { port } = srv.address();
    assert.deepEqual(g.attempts, [], 'listening is not an outbound attempt');
    await assert.rejects(new Promise((res, rej) => { try { const s = net.connect({ host: '0.0.0.0', port }); s.on('error', rej); s.on('connect', () => { s.destroy(); res(); }); } catch (e) { rej(e); } }), /network blocked/);
    assert.ok(g.attempts.includes('socket:0.0.0.0'));
  } finally { await new Promise((r) => srv.close(r)); g.restore(); }
});

test('dns.resolve*, dns.promises.* and Resolver are refused and recorded; loopback names pass the check', async () => {
  const g = installNetguard();
  await assert.rejects(dns.promises.resolve4('probe.invalid'), /network blocked/);
  await assert.rejects(dns.promises.lookup('probe2.invalid'), /network blocked/);
  await assert.rejects(new dns.promises.Resolver().resolve4('probe3.invalid'), /network blocked/);
  await new Promise((res) => dns.resolve4('probe4.invalid', (e) => { assert.match(e.message, /network blocked/); res(); }));
  for (const h of ['probe', 'probe2', 'probe3', 'probe4']) assert.ok(g.attempts.includes(`dns:${h === 'probe' ? 'probe' : h}.invalid`), h);
  g.restore();
});

test('udp: the address is found by position, so a message body cannot masquerade as it', () => {
  const g = installNetguard();
  const s = dgram.createSocket('udp4');
  try {
    assert.throws(() => s.send('127.0.0.1', 9, 'evil.invalid'), /network blocked: evil\.invalid/);
    assert.throws(() => s.send(Buffer.from('x'), 0, 1, 9, 'evil2.invalid'), /network blocked: evil2\.invalid/);
    assert.throws(() => s.send('x', 9, 'evil3.invalid', () => {}), /network blocked: evil3\.invalid/);
    assert.deepEqual(g.attempts.filter((a) => a.startsWith('udp:')), ['udp:evil.invalid', 'udp:evil2.invalid', 'udp:evil3.invalid']);
    s.send('plain message', 9, '127.0.0.1', () => {}); // a string body is fine for loopback
  } finally { s.close(); g.restore(); }
});

test('UDP connect-then-send is guarded: connecting to a non-loopback peer is refused and recorded, so the address-less send never runs', async () => {
  const g = installNetguard();
  const s = dgram.createSocket('udp4');
  let sent = false;
  try {
    assert.throws(() => s.connect(9, ['192', '0', '2', '17'].join('.'), () => { sent = true; s.send('hello'); }), /network blocked/);
    assert.throws(() => s.connect(9, 'peer.invalid'), /network blocked/);
    assert.ok(g.attempts.includes('udp-connect:192.0.2.17'));
    assert.equal(sent, false);
  } finally { s.close(); g.restore(); }
});

test('UDP connect to loopback still works under the guard, and a connected send goes through', async () => {
  const g = installNetguard();
  const server = dgram.createSocket('udp4');
  await new Promise((r) => server.bind(0, '127.0.0.1', r));
  const got = new Promise((r) => server.once('message', (m) => r(String(m))));
  const c = dgram.createSocket('udp4');
  try {
    await new Promise((r) => c.connect(server.address().port, '127.0.0.1', r));
    c.send('ping');
    assert.equal(await got, 'ping');
    assert.deepEqual(g.attempts, []);
  } finally { c.close(); server.close(); g.restore(); }
});
