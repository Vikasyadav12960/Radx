// Fixed (non-randomized) invariant tests for the RADX protocol reference model.
//
// Run:  node --test protocol.test.mjs
//
// These tests exercise the RULES in model.mjs. They do not exercise the Android
// app (which does not yet compile) and they do not exercise a real radio.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_FRAME_BYTES,
  VERSION,
  ERR,
  ProtocolError,
  isProtocolError,
  makeRng,
  mix32,
  getKey,
  makeDirectory,
  encode,
  decode,
  signFrame,
  verifyFrame,
  maxBodyBytes,
  makeFrame,
  makeReceipt,
  verifyReceipt,
  Receiver,
  MemoryStore,
  Queue,
  SimLink,
  runScenario,
  INVARIANTS,
} from './model.mjs';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function expectCode(fn, code, label = '') {
  let thrown = null;
  try {
    fn();
  } catch (e) {
    thrown = e;
  }
  assert.ok(thrown, `${label}: expected a throw, got none`);
  assert.ok(
    isProtocolError(thrown),
    `${label}: expected ProtocolError, got ${thrown && thrown.constructor && thrown.constructor.name}: ${thrown && thrown.message}`,
  );
  assert.equal(thrown.code, code, `${label}: expected ${code}, got ${thrown.code}`);
  return thrown;
}

function expectTypedRejection(fn, allowed, label = '') {
  let thrown = null;
  try {
    fn();
  } catch (e) {
    thrown = e;
  }
  assert.ok(thrown, `${label}: expected a throw, got none`);
  assert.ok(
    isProtocolError(thrown),
    `${label}: non-ProtocolError escaped: ${thrown && thrown.stack}`,
  );
  assert.ok(
    allowed.includes(thrown.code),
    `${label}: code ${thrown.code} not in [${allowed.join(', ')}]`,
  );
}

function unicodeBody(rng, maxBytes) {
  const ranges = [
    [0x20, 0x7e],
    [0xa1, 0x2ff],
    [0x4e00, 0x4fff],
    [0x1f300, 0x1f5ff],
  ];
  let s = '';
  for (;;) {
    const [a, b] = ranges[rng.int(ranges.length)];
    const ch = String.fromCodePoint(a + rng.int(b - a + 1));
    if (Buffer.byteLength(s + ch) > maxBytes) return s;
    s += ch;
  }
}

function freshRig({ seed = 1, maxAttempts = 5, maxSkewMs = 5 * 60 * 1000 } = {}) {
  const rng = makeRng(seed);
  const sender = getKey('sender', seed % 8);
  const peer = getKey('peer', seed % 40);
  const directory = makeDirectory([sender, peer]);
  const now = 1_700_000_000_000;
  const store = new MemoryStore();
  const queue = new Queue({
    store,
    senderFp: sender.fp,
    senderKey: sender,
    directory,
    now,
    maxAttempts,
    baseBackoffMs: 1000,
    maxBackoffMs: 8000,
  });
  const receiver = new Receiver({ key: peer, directory, maxSkewMs, now: () => now });
  return { rng, sender, peer, directory, now, store, queue, receiver };
}

function receiveOk(receiver, bytes, at) {
  const res = receiver.receive(bytes, at);
  assert.equal(res.ok, true, `expected acceptance, got ${res.code}`);
  return res;
}

// ---------------------------------------------------------------------------
// INV6 — wire size boundary
// ---------------------------------------------------------------------------

test('INV6 — exactly 1200 bytes fits; 1201 is rejected', () => {
  const sender = getKey('sender', 0);
  const msgId = 'msg-boundary-0001';
  const maxBody = maxBodyBytes({ msgId, senderFp: sender.fp });
  const mk = (n) =>
    signFrame(
      {
        v: VERSION,
        msgId,
        senderFp: sender.fp,
        ts: 1_700_000_000_000,
        body: 'a'.repeat(n),
        sig: '',
      },
      sender.privateKey,
    );

  const exact = encode(mk(maxBody));
  assert.equal(exact.length, MAX_FRAME_BYTES, 'maxBody must produce exactly 1200 bytes');
  const decoded = decode(exact);
  assert.equal(decoded.body.length, maxBody);
  assert.ok(encode(decoded).equals(exact), '1200-byte frame must round-trip');

  expectCode(() => encode(mk(maxBody + 1)), ERR.TOO_LARGE, 'encode body max+1');
  expectCode(
    () => decode(Buffer.concat([exact, Buffer.from([0])])),
    ERR.TOO_LARGE,
    'decode 1201-byte buffer',
  );

  // The brief also phrases the cap as "a payload of 1200 bytes". A 1200-byte
  // BODY cannot fit in a 1200-byte frame (headers alone are ~120 bytes), so the
  // only self-consistent wire unit is the encoded frame tested above. This
  // assertion records the consequence rather than hiding it.
  expectCode(() => encode(mk(1200)), ERR.TOO_LARGE, '1200-byte body cannot fit');
});

// ---------------------------------------------------------------------------
// INV3 — round-trip for valid frames
// ---------------------------------------------------------------------------

test('INV3 — decode(encode(x)) round-trips for 500 generated valid frames', () => {
  const rng = makeRng(0xa11ce);
  const sender = getKey('sender', 1);
  const directory = makeDirectory([sender]);

  for (let i = 0; i < 500; i++) {
    const msgId = `m-${i}-${rng.hex(4)}`;
    const maxBody = maxBodyBytes({ msgId, senderFp: sender.fp });
    let body;
    if (rng.bool(0.3)) body = unicodeBody(rng, maxBody);
    else if (rng.bool(0.5)) body = 'x'.repeat(rng.int(maxBody + 1));
    else body = ['', 'hello', '火災訓練 10:00', '🚨 Evacuate — west', 'e\u0301', 'a\nb\tc'][
      rng.int(6)
    ];
    if (Buffer.byteLength(body) > maxBody) body = 'x'.repeat(maxBody);

    const ts = 1_600_000_000_000 + rng.int(1_000_000_000);
    const frame = makeFrame({ msgId, senderFp: sender.fp, ts, body }, sender.privateKey);
    const bytes = encode(frame);
    assert.ok(bytes.length <= MAX_FRAME_BYTES);

    const decoded = decode(bytes);
    assert.deepEqual(decoded, frame, `frame ${i} must round-trip`);
    assert.ok(encode(decoded).equals(bytes), `frame ${i} must re-encode byte-identically`);
    assert.equal(verifyFrame(decoded, directory, ts, 60_000), true);
  }
});

// ---------------------------------------------------------------------------
// INV3 — invalid frames are typed rejections, never crashes
// ---------------------------------------------------------------------------

test('INV3 — malformed inputs raise typed errors, never escape as crashes', () => {
  const sender = getKey('sender', 2);
  const peer = getKey('peer', 2);
  const directory = makeDirectory([sender, peer]);
  const frame = makeFrame(
    { msgId: 'msg-mal-1', senderFp: sender.fp, ts: 1_700_000_000_000, body: 'hello' },
    sender.privateKey,
  );
  const good = encode(frame);
  const now = 1_700_000_000_000;
  const receiver = new Receiver({ key: peer, directory, now: () => now });
  const rng = makeRng(0xbadf00d);

  const allowDecode = [
    ERR.TOO_SHORT,
    ERR.TOO_LARGE,
    ERR.BAD_MAGIC,
    ERR.UNKNOWN_VERSION,
    ERR.MALFORMED,
  ];

  const cases = [];
  // Every truncation, including empty.
  for (let n = 0; n < good.length; n++) cases.push(good.subarray(0, n));
  // One bit flipped at every position.
  for (let i = 0; i < good.length; i++) {
    const b = Buffer.from(good);
    b[i] ^= 1 << (i % 8);
    cases.push(b);
  }
  // Explicit garbage shapes.
  cases.push(
    Buffer.alloc(0),
    Buffer.alloc(20),
    Buffer.alloc(1201),
    Buffer.from('not a radx frame'),
    Buffer.concat([good, Buffer.alloc(1)]),
  );

  for (let k = 0; k < 2000; k++) {
    const b = Buffer.from(good);
    const flips = 1 + rng.int(4);
    for (let f = 0; f < flips; f++) b[rng.int(b.length)] ^= 1 << rng.int(8);
    if (!b.equals(good)) cases.push(b);
  }

  for (let idx = 0; idx < cases.length; idx++) {
    const bytes = cases[idx];
    let decodeErr = null;
    try {
      decode(bytes);
    } catch (e) {
      decodeErr = e;
    }
    if (decodeErr !== null) {
      assert.ok(
        isProtocolError(decodeErr),
        `case ${idx}: decode escaped ${decodeErr && decodeErr.stack}`,
      );
      assert.ok(
        allowDecode.includes(decodeErr.code),
        `case ${idx}: unexpected decode code ${decodeErr.code}`,
      );
    }

    let res;
    try {
      res = receiver.receive(bytes);
    } catch (e) {
      assert.fail(`case ${idx}: receiver crashed instead of rejecting: ${e && e.stack}`);
    }
    assert.equal(res.ok, false, `case ${idx}: malformed frame accepted`);
    assert.ok(
      typeof res.code === 'string' && res.code.length > 0,
      `case ${idx}: rejection must carry a typed code`,
    );
  }

  for (const bad of [null, undefined, 'string', 42, {}, []]) {
    expectCode(() => decode(bad), ERR.MALFORMED, `decode(${String(bad)})`);
    let res;
    try {
      res = receiver.receive(bad);
    } catch (e) {
      assert.fail(`receiver crashed on ${String(bad)}: ${e && e.stack}`);
    }
    assert.equal(res.ok, false);
  }
});

test('INV3 — every flipped signature bit is BAD_SIGNATURE', () => {
  const sender = getKey('sender', 6);
  const peer = getKey('peer', 6);
  const directory = makeDirectory([sender, peer]);
  const now = 1_700_000_000_000;
  const receiver = new Receiver({ key: peer, directory, now: () => now });
  const frame = makeFrame(
    { msgId: 'msg-sig-1', senderFp: sender.fp, ts: now, body: 'signed notice' },
    sender.privateKey,
  );
  const bytes = encode(frame);

  for (let bit = 0; bit < 64 * 8; bit++) {
    const b = Buffer.from(bytes);
    b[b.length - 64 + (bit >> 3)] ^= 1 << (bit & 7);
    const decoded = decode(b); // structure is untouched
    const res = receiver.receive(b);
    assert.equal(res.ok, false, `bit ${bit}: must be rejected`);
    assert.equal(res.code, ERR.BAD_SIGNATURE, `bit ${bit}: expected BAD_SIGNATURE`);
    assert.equal(decoded.sig === frame.sig, false);
  }
});

test('INV3 — clock skew is bounded; tampered timestamps fail as bad signatures', () => {
  const sender = getKey('sender', 7);
  const peer = getKey('peer', 7);
  const directory = makeDirectory([sender, peer]);
  const now = 1_700_000_000_000;
  const maxSkew = 60_000;
  const receiver = new Receiver({ key: peer, directory, maxSkewMs: maxSkew, now: () => now });

  const inside = makeFrame(
    { msgId: 'skew-in', senderFp: sender.fp, ts: now + maxSkew - 1, body: 'ok' },
    sender.privateKey,
  );
  assert.equal(receiver.receive(encode(inside), now).ok, true);

  const beyond = makeFrame(
    { msgId: 'skew-out', senderFp: sender.fp, ts: now + maxSkew + 1, body: 'late' },
    sender.privateKey,
  );
  const rejected = receiver.receive(encode(beyond), now);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.code, ERR.CLOCK_SKEW);
  assert.equal(receiver.storedCount('skew-out'), 0);

  // Re-encoding with a changed ts but the old signature must be BAD_SIGNATURE,
  // not CLOCK_SKEW: signature is checked first.
  const original = makeFrame(
    { msgId: 'tamper-ts', senderFp: sender.fp, ts: now, body: 'x' },
    sender.privateKey,
  );
  const decoded = decode(encode(original));
  const tamperedBytes = encode({ ...decoded, ts: now + 120_000 });
  const tampered = receiver.receive(tamperedBytes, now);
  assert.equal(tampered.ok, false);
  assert.equal(tampered.code, ERR.BAD_SIGNATURE);
});

// ---------------------------------------------------------------------------
// INV1 — delivered requires a matching ack
// ---------------------------------------------------------------------------

test('INV1 — delivered is impossible without an acked receipt for the same msgId and sender', () => {
  const { queue: q, receiver, sender, peer, now } = freshRig({ seed: 3 });
  q.enqueue({ body: 'A', msgId: 'A', ts: now });
  q.enqueue({ body: 'B', msgId: 'B', ts: now });
  q.enqueue({ body: 'E', msgId: 'E', ts: now });

  q.beginAttempt('A');
  expectCode(() => q.deliver('A'), ERR.BAD_STATE, 'deliver from sending');
  expectCode(() => q.deliver('E'), ERR.BAD_STATE, 'deliver from pending');

  const a = receiveOk(receiver, q.encodedFrame('A'), now).receipt;
  let r = q.applyReceipt(a);
  assert.equal(r.ok, true);
  assert.equal(q.get('A').state, 'delivered');
  assert.equal(q.get('A').ackReceipt.msgId, 'A');
  assert.equal(q.get('A').ackReceipt.senderFp, sender.fp);

  // A correctly signed receipt that names the wrong sender must not ack B.
  q.beginAttempt('B');
  const wrongSender = makeReceipt(
    { msgId: 'B', senderFp: getKey('sender', 4).fp, receiverFp: peer.fp, ts: now },
    peer.privateKey,
  );
  r = q.applyReceipt(wrongSender);
  assert.equal(r.ok, false);
  assert.equal(r.code, ERR.SENDER_MISMATCH);
  assert.equal(q.get('B').state, 'sending');
  assert.equal(q.get('B').ackReceipt, null);

  const b = receiveOk(receiver, q.encodedFrame('B'), now).receipt;
  r = q.applyReceipt(b);
  assert.equal(r.ok, true);
  assert.equal(q.get('B').state, 'delivered');

  // A correctly signed receipt for a msgId we never queued is ignored.
  const ghost = makeReceipt(
    { msgId: 'ghost', senderFp: sender.fp, receiverFp: peer.fp, ts: now },
    peer.privateKey,
  );
  assert.equal(q.applyReceipt(ghost).code, ERR.UNKNOWN_MSG_ID);

  // A tampered receipt is BAD_SIGNATURE and changes nothing.
  const last = a.sig.slice(-2);
  const tampered = { ...a, sig: a.sig.slice(0, -2) + (last === '00' ? '11' : '00') };
  assert.equal(q.applyReceipt(tampered).code, ERR.BAD_SIGNATURE);
  assert.equal(q.get('A').state, 'delivered');
});

test('INV1 — a failed notice stays failed even when a stale valid receipt arrives', () => {
  const { queue: q, receiver, now } = freshRig({ seed: 11, maxAttempts: 2 });
  q.enqueue({ body: 'D', msgId: 'D', ts: now });
  q.beginAttempt('D');
  q.failAttempt('D');
  q.beginAttempt('D');
  q.failAttempt('D');
  assert.equal(q.get('D').state, 'failed');
  assert.equal(q.get('D').attempts, 2);

  const receipt = receiveOk(receiver, q.encodedFrame('D'), now).receipt;
  const r = q.applyReceipt(receipt);
  assert.equal(r.ok, false);
  assert.equal(r.code, ERR.NOT_IN_FLIGHT);
  assert.equal(q.get('D').state, 'failed');
  assert.equal(q.get('D').ackReceipt, null);
});

// ---------------------------------------------------------------------------
// INV2 — receiver dedupe
// ---------------------------------------------------------------------------

test('INV2 — 3 deliveries of one frame to 40 receivers store exactly once each', () => {
  const sender = getKey('sender', 5);
  const peers = Array.from({ length: 40 }, (_, i) => getKey('peer', i));
  const directory = makeDirectory([sender, ...peers]);
  const now = 1_700_000_000_000;
  const frame = makeFrame(
    { msgId: 'dup-1', senderFp: sender.fp, ts: now, body: 'same frame' },
    sender.privateKey,
  );
  const bytes = encode(frame);

  for (const peer of peers) {
    const receiver = new Receiver({ key: peer, directory, now: () => now });
    const first = receiver.receive(bytes, now);
    const second = receiver.receive(bytes, now);
    const third = receiver.receive(bytes, now);
    assert.equal(first.ok, true);
    assert.equal(second.ok, false);
    assert.equal(second.code, ERR.DUPLICATE);
    assert.equal(third.ok, false);
    assert.equal(third.code, ERR.DUPLICATE);
    assert.equal(receiver.stored.size, 1);
    assert.equal(receiver.storedCount('dup-1'), 1);
  }
});

// ---------------------------------------------------------------------------
// INV4 — offline queue survives the outage
// ---------------------------------------------------------------------------

test('INV4 — a notice queued while the link is down is retried when the link returns', () => {
  const { queue: q, receiver, now } = freshRig({ seed: 7 });
  q.enqueue({ body: 'queued offline', msgId: 'offline-1', ts: now });

  const link = new SimLink({ up: false, loss: 0, rng: makeRng(7) });
  const blocked = q.drain(link, [receiver]);
  assert.equal(blocked.blocked, true);
  assert.equal(q.get('offline-1').state, 'pending');
  assert.equal(q.get('offline-1').attempts, 0);
  assert.equal(receiver.storedCount('offline-1'), 0);

  link.up = true;
  const done = q.drain(link, [receiver]);
  assert.equal(done.done, true);
  assert.equal(q.get('offline-1').state, 'delivered');
  assert.equal(q.get('offline-1').attempts, 1);
  assert.equal(receiver.storedCount('offline-1'), 1);
});

// ---------------------------------------------------------------------------
// INV5 — termination and boundedness
// ---------------------------------------------------------------------------

test('INV5 — retry terminates, attempts are bounded, queue does not grow', () => {
  const { queue: q, receiver, now } = freshRig({ seed: 9, maxAttempts: 3 });
  const ids = [];
  for (let i = 0; i < 5; i++) {
    const id = `loop-${i}`;
    q.enqueue({ body: `n${i}`, msgId: id, ts: now });
    ids.push(id);
  }

  // loss = 1: every frame is dropped, so every notice must exhaust its budget.
  const link = new SimLink({ up: true, loss: 1, rng: makeRng(9) });
  const res = q.drain(link, [receiver], { maxSteps: 1000 });
  assert.equal(res.done, true);
  assert.equal(q.size, 5);
  for (const id of ids) {
    const n = q.get(id);
    assert.equal(n.state, 'failed', `${id} must terminate as failed`);
    assert.equal(n.attempts, 3, `${id} must use exactly its budget`);
  }
  assert.ok(res.steps < 100, `drain steps ${res.steps} exceeded a sane bound`);
  assert.equal(receiver.stored.size, 0);
});

// ---------------------------------------------------------------------------
// INV7 — out-of-order receipts
// ---------------------------------------------------------------------------

test('INV7 — out-of-order receipts deliver only their own notice', () => {
  const { queue: q, receiver, now } = freshRig({ seed: 13 });
  q.enqueue({ body: 'A', msgId: 'A', ts: now });
  q.enqueue({ body: 'B', msgId: 'B', ts: now });
  q.beginAttempt('A');
  q.beginAttempt('B');

  const rA = receiveOk(receiver, q.encodedFrame('A'), now).receipt;
  const rB = receiveOk(receiver, q.encodedFrame('B'), now).receipt;

  // B's receipt arrives first.
  let r = q.applyReceipt(rB);
  assert.equal(r.ok, true);
  assert.equal(q.get('B').state, 'delivered');
  assert.equal(q.get('A').state, 'sending');
  assert.equal(q.get('A').ackReceipt, null);
  expectCode(() => q.deliver('A'), ERR.BAD_STATE, 'A has no ack yet');

  r = q.applyReceipt(rA);
  assert.equal(r.ok, true);
  assert.equal(q.get('A').state, 'delivered');

  // Replays cannot change anything.
  assert.equal(q.applyReceipt(rB).code, ERR.ALREADY_DELIVERED);
  assert.equal(q.applyReceipt(rA).code, ERR.ALREADY_DELIVERED);
  assert.equal(q.get('A').state, 'delivered');
  assert.equal(q.get('B').state, 'delivered');
});

// ---------------------------------------------------------------------------
// INV8 — restart mid-send
// ---------------------------------------------------------------------------

test('INV8 — restart mid-send loses nothing and duplicates no stored notice', () => {
  const { queue: q, receiver, store, now } = freshRig({ seed: 17 });
  for (let i = 0; i < 5; i++) q.enqueue({ body: `b${i}`, msgId: `r-${i}`, ts: now });

  q.beginAttempt('r-0');
  assert.equal(q.get('r-0').state, 'sending');
  assert.equal(q.get('r-0').attempts, 1);

  q.restart();
  assert.equal(q.size, 5);
  assert.equal(new Set(q.all().map((n) => n.msgId)).size, 5);
  assert.equal(q.get('r-0').state, 'pending');
  assert.equal(q.get('r-0').attempts, 1);

  // Deliver once, restart, then resend the identical frame: still one copy.
  receiveOk(receiver, q.encodedFrame('r-0'), now);
  assert.equal(receiver.storedCount('r-0'), 1);
  q.restart();
  const again = receiver.receive(q.encodedFrame('r-0'), now);
  assert.equal(again.ok, false);
  assert.equal(again.code, ERR.DUPLICATE);
  assert.equal(receiver.storedCount('r-0'), 1);

  const raw = store.read();
  const rawIds = raw.notices.map((n) => n.msgId);
  assert.equal(new Set(rawIds).size, rawIds.length, 'persisted queue has duplicate ids');

  const link = new SimLink({ up: true, loss: 0, rng: makeRng(17) });
  const res = q.drain(link, [receiver]);
  assert.equal(res.done, true);
  assert.equal(q.size, 5);
  assert.equal(new Set(q.all().map((n) => n.msgId)).size, 5);
});

// ---------------------------------------------------------------------------
// Randomized properties
// ---------------------------------------------------------------------------

test('randomized scenarios are reproducible from their seed', () => {
  const a = runScenario(0x12345678, 0);
  const b = runScenario(0x12345678, 0);
  assert.deepEqual(a.failures, b.failures);
  assert.deepEqual(a.codes, b.codes);
  assert.equal(a.assertions, b.assertions);
  assert.equal(a.steps, b.steps);
  assert.equal(a.restarts, b.restarts);
});

const SCENARIOS = Number(process.env.RADX_SCENARIOS || 1000);
const MASTER_SEED = Number(process.env.RADX_SEED || 0xc0ffee);

test(`randomized — ${SCENARIOS} seeded scenarios across 1/2/20/40 peers, 0-60% loss`, () => {
  const perInvariant = Object.fromEntries(Object.keys(INVARIANTS).map((k) => [k, 0]));
  let assertions = 0;
  let restarts = 0;
  const failures = [];

  for (let i = 0; i < SCENARIOS; i++) {
    const seed = mix32((MASTER_SEED + Math.imul(i + 1, 0x9e3779b9)) >>> 0) >>> 0;
    const r = runScenario(seed, i, MASTER_SEED);
    assertions += r.assertions;
    restarts += r.restarts;
    for (const f of r.failures) {
      perInvariant[f.invariant] = (perInvariant[f.invariant] || 0) + 1;
      failures.push({
        ...f,
        seed,
        index: i,
        params: r.params,
        repro: `node runner.mjs --scenarios 1 --seed ${seed}`,
      });
    }
  }

  assert.ok(
    assertions >= SCENARIOS * 50,
    `expected at least 50 assertions per scenario, got ${assertions}`,
  );
  assert.deepEqual(
    failures,
    [],
    JSON.stringify(
      {
        scenarios: SCENARIOS,
        masterSeed: MASTER_SEED,
        assertions,
        restarts,
        perInvariant,
        failures: failures.slice(0, 25),
      },
      null,
      2,
    ),
  );
});
