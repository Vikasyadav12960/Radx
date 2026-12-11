// RADX message-protocol REFERENCE MODEL.
//
// This is NOT the Android implementation and NOT a radio simulation. It is an
// executable statement of the protocol rules so the rules can be property-tested
// deterministically. Signatures use real Ed25519 (node:crypto). Persistence is a
// write-through JSON store that stands in for SQLite.
//
// Wire unit: one frame, hard-capped at MAX_FRAME_BYTES = 1200 bytes.
//
//   magic "RADX" | u8 v | u16 msgIdLen | msgId | u16 fpLen | senderFp |
//   i64 ts | u16 bodyLen | body | u16 sigLen | sig
//
// The signature covers every preceding field. A frame that fails to parse or
// verify is rejected with a ProtocolError that carries a stable `.code`.

import crypto from 'node:crypto';

// ---------------------------------------------------------------------------
// Constants and typed errors
// ---------------------------------------------------------------------------

export const MAX_FRAME_BYTES = 1200;
export const VERSION = 1;
export const SIG_BYTES = 64;
export const MAX_MSG_ID_BYTES = 64;
export const MAX_FP_BYTES = 32;

const MAGIC = Buffer.from('RADX', 'ascii');
const RECEIPT_MAGIC = Buffer.from('RCPT', 'ascii');

/** Stable rejection codes. Tests assert on these, never on message text. */
export const ERR = Object.freeze({
  TOO_SHORT: 'TOO_SHORT',
  TOO_LARGE: 'TOO_LARGE',
  BAD_MAGIC: 'BAD_MAGIC',
  UNKNOWN_VERSION: 'UNKNOWN_VERSION',
  MALFORMED: 'MALFORMED',
  BAD_SIGNATURE: 'BAD_SIGNATURE',
  UNKNOWN_SENDER: 'UNKNOWN_SENDER',
  CLOCK_SKEW: 'CLOCK_SKEW',
  DUPLICATE: 'DUPLICATE',
  DUPLICATE_MSG_ID: 'DUPLICATE_MSG_ID',
  UNKNOWN_MSG_ID: 'UNKNOWN_MSG_ID',
  SENDER_MISMATCH: 'SENDER_MISMATCH',
  ALREADY_DELIVERED: 'ALREADY_DELIVERED',
  NOT_IN_FLIGHT: 'NOT_IN_FLIGHT',
  BAD_STATE: 'BAD_STATE',
  NO_PROGRESS: 'NO_PROGRESS',
  RETRY_DID_NOT_TERMINATE: 'RETRY_DID_NOT_TERMINATE',
});

export class ProtocolError extends Error {
  constructor(code, message, detail) {
    super(message || code);
    this.name = 'ProtocolError';
    this.code = code;
    if (detail !== undefined) this.detail = detail;
  }
}

export function isProtocolError(e) {
  return e instanceof ProtocolError;
}

function fail(code, message, detail) {
  throw new ProtocolError(code, message, detail);
}

// ---------------------------------------------------------------------------
// Seeded PRNG (mulberry32). Same seed => same scenario, byte for byte.
// ---------------------------------------------------------------------------

export function makeRng(seed) {
  let s = (seed >>> 0) || 0x1a2b3c4d;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n) => Math.floor(next() * n);
  const pick = (arr) => arr[int(arr.length)];
  const bool = (p = 0.5) => next() < p;
  const hex = (n) => Buffer.from(Array.from({ length: n }, () => int(256))).toString('hex');
  const shuffle = (arr) => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = int(i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  return { next, int, pick, bool, hex, shuffle };
}

export function mix32(x) {
  x = (x ^ (x >>> 16)) >>> 0;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x = (x ^ (x >>> 15)) >>> 0;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  return x >>> 0;
}

// ---------------------------------------------------------------------------
// Ed25519 identities. Real signatures; fingerprints are truncated SHA-256 of
// the SPKI DER public key.
// ---------------------------------------------------------------------------

const KEY_POOL = new Map();

export function getKey(kind, index) {
  const id = `${kind}:${index}`;
  let k = KEY_POOL.get(id);
  if (!k) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const der = publicKey.export({ type: 'spki', format: 'der' });
    const fp = crypto.createHash('sha256').update(der).digest('hex').slice(0, 16);
    k = Object.freeze({ kind, index, fp, publicKey, privateKey });
    KEY_POOL.set(id, k);
  }
  return k;
}

export function makeDirectory(keys) {
  const m = new Map();
  for (const k of keys) m.set(k.fp, k.publicKey);
  return m;
}

// Signature verification is a pure function of (key, data, sig). The same frame
// is verified once per receiver in a broadcast, so memoize it. The cache is
// bounded; it is not part of the protocol state.
const VERIFY_CACHE = new Map();
const VERIFY_CACHE_MAX = 50000;

function cachedVerify(keyId, data, sig, publicKey) {
  const h = crypto
    .createHash('sha256')
    .update(keyId)
    .update(data)
    .update(sig)
    .digest('hex');
  if (VERIFY_CACHE.has(h)) return VERIFY_CACHE.get(h);
  const ok = crypto.verify(null, data, publicKey, sig);
  if (VERIFY_CACHE.size >= VERIFY_CACHE_MAX) VERIFY_CACHE.clear();
  VERIFY_CACHE.set(h, ok);
  return ok;
}

// ---------------------------------------------------------------------------
// Strict UTF-8. Buffer#toString('utf8') silently substitutes U+FFFD, which
// would let malformed bytes through as if they were valid text.
// ---------------------------------------------------------------------------

const UTF8 = new TextDecoder('utf-8', { fatal: true });

function decodeUtf8(buf, what) {
  try {
    return UTF8.decode(buf);
  } catch {
    fail(ERR.MALFORMED, `${what} is not valid UTF-8`);
  }
}

function toBuffer(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    fail(ERR.MALFORMED, 'frame must be bytes (Buffer/Uint8Array)');
  }
  return Buffer.isBuffer(bytes)
    ? bytes
    : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function sigToBuffer(sig) {
  if (Buffer.isBuffer(sig)) {
    if (sig.length !== SIG_BYTES) fail(ERR.MALFORMED, 'signature must be 64 bytes');
    return sig;
  }
  if (typeof sig !== 'string' || !/^[0-9a-fA-F]{128}$/.test(sig)) {
    fail(ERR.MALFORMED, 'signature must be 128 hex chars');
  }
  return Buffer.from(sig, 'hex');
}

// ---------------------------------------------------------------------------
// Frame encoding
// ---------------------------------------------------------------------------

function buildHeader(frame) {
  const { v, ts } = frame;
  if (v !== VERSION) {
    fail(ERR.UNKNOWN_VERSION, `unsupported version ${v}`);
  }
  if (typeof frame.msgId !== 'string' || frame.msgId.length === 0) {
    fail(ERR.MALFORMED, 'msgId must be a non-empty string');
  }
  if (typeof frame.senderFp !== 'string' || frame.senderFp.length === 0) {
    fail(ERR.MALFORMED, 'senderFp must be a non-empty string');
  }
  if (typeof frame.body !== 'string') {
    fail(ERR.MALFORMED, 'body must be a string');
  }
  if (!Number.isSafeInteger(ts)) {
    fail(ERR.MALFORMED, 'ts must be a safe integer (ms since epoch)');
  }

  const msgIdBuf = Buffer.from(frame.msgId, 'utf8');
  const fpBuf = Buffer.from(frame.senderFp, 'utf8');
  const bodyBuf = Buffer.from(frame.body, 'utf8');

  if (msgIdBuf.length > MAX_MSG_ID_BYTES) fail(ERR.MALFORMED, 'msgId too long');
  if (fpBuf.length > MAX_FP_BYTES) fail(ERR.MALFORMED, 'senderFp too long');
  if (bodyBuf.length > 0xffff) fail(ERR.TOO_LARGE, 'body exceeds u16 length field');

  const buf = Buffer.alloc(
    4 + 1 + 2 + msgIdBuf.length + 2 + fpBuf.length + 8 + 2 + bodyBuf.length,
  );
  let o = 0;
  MAGIC.copy(buf, o);
  o += 4;
  buf.writeUInt8(v, o);
  o += 1;
  buf.writeUInt16BE(msgIdBuf.length, o);
  o += 2;
  msgIdBuf.copy(buf, o);
  o += msgIdBuf.length;
  buf.writeUInt16BE(fpBuf.length, o);
  o += 2;
  fpBuf.copy(buf, o);
  o += fpBuf.length;
  buf.writeBigInt64BE(BigInt(ts), o);
  o += 8;
  buf.writeUInt16BE(bodyBuf.length, o);
  o += 2;
  bodyBuf.copy(buf, o);
  return buf;
}

export function maxBodyBytes({ msgId, senderFp, sigBytes = SIG_BYTES } = {}) {
  const m = msgId === undefined ? 0 : Buffer.byteLength(msgId);
  const f = senderFp === undefined ? 0 : Buffer.byteLength(senderFp);
  return MAX_FRAME_BYTES - (4 + 1 + 2 + m + 2 + f + 8 + 2 + 2 + sigBytes);
}

/** Return the signing region (everything before the signature). */
export function signingBytes(frame) {
  return buildHeader(frame);
}

export function encode(frame) {
  const header = buildHeader(frame);
  const sig = sigToBuffer(frame.sig);
  const total = header.length + 2 + sig.length;
  if (total > MAX_FRAME_BYTES) {
    fail(ERR.TOO_LARGE, `encoded frame ${total} > ${MAX_FRAME_BYTES} bytes`);
  }
  const out = Buffer.alloc(total);
  header.copy(out, 0);
  out.writeUInt16BE(sig.length, header.length);
  sig.copy(out, header.length + 2);
  return out;
}

// ---------------------------------------------------------------------------
// Frame decoding
// ---------------------------------------------------------------------------

const MIN_FRAME_BYTES = 4 + 1 + 2 + 2 + 8 + 2 + 2;

function need(buf, offset, n, what) {
  if (offset + n > buf.length) {
    fail(ERR.MALFORMED, `truncated: need ${n} bytes for ${what}`);
  }
}

export function decode(bytes) {
  const buf = toBuffer(bytes);
  if (buf.length < MIN_FRAME_BYTES) {
    fail(ERR.TOO_SHORT, `frame ${buf.length} < minimum ${MIN_FRAME_BYTES}`);
  }
  if (buf.length > MAX_FRAME_BYTES) {
    fail(ERR.TOO_LARGE, `frame ${buf.length} > ${MAX_FRAME_BYTES}`);
  }
  if (!buf.subarray(0, 4).equals(MAGIC)) {
    fail(ERR.BAD_MAGIC, 'bad magic');
  }
  let o = 4;
  const v = buf.readUInt8(o);
  o += 1;
  if (v !== VERSION) fail(ERR.UNKNOWN_VERSION, `unsupported version ${v}`);

  need(buf, o, 2, 'msgIdLen');
  const msgIdLen = buf.readUInt16BE(o);
  o += 2;
  if (msgIdLen === 0) fail(ERR.MALFORMED, 'empty msgId');
  if (msgIdLen > MAX_MSG_ID_BYTES) fail(ERR.MALFORMED, 'msgId too long');
  need(buf, o, msgIdLen, 'msgId');
  const msgId = decodeUtf8(buf.subarray(o, o + msgIdLen), 'msgId');
  o += msgIdLen;

  need(buf, o, 2, 'fpLen');
  const fpLen = buf.readUInt16BE(o);
  o += 2;
  if (fpLen === 0) fail(ERR.MALFORMED, 'empty senderFp');
  if (fpLen > MAX_FP_BYTES) fail(ERR.MALFORMED, 'senderFp too long');
  need(buf, o, fpLen, 'senderFp');
  const senderFp = decodeUtf8(buf.subarray(o, o + fpLen), 'senderFp');
  o += fpLen;

  need(buf, o, 8, 'ts');
  const tsBig = buf.readBigInt64BE(o);
  o += 8;
  if (tsBig > BigInt(Number.MAX_SAFE_INTEGER) || tsBig < BigInt(Number.MIN_SAFE_INTEGER)) {
    fail(ERR.MALFORMED, 'ts outside safe integer range');
  }
  const ts = Number(tsBig);

  need(buf, o, 2, 'bodyLen');
  const bodyLen = buf.readUInt16BE(o);
  o += 2;
  need(buf, o, bodyLen, 'body');
  const body = decodeUtf8(buf.subarray(o, o + bodyLen), 'body');
  o += bodyLen;

  need(buf, o, 2, 'sigLen');
  const sigLen = buf.readUInt16BE(o);
  o += 2;
  if (sigLen !== SIG_BYTES) {
    fail(ERR.MALFORMED, `signature length ${sigLen} != ${SIG_BYTES}`);
  }
  need(buf, o, sigLen, 'signature');
  const sig = buf.subarray(o, o + sigLen).toString('hex');
  o += sigLen;

  if (o !== buf.length) {
    fail(ERR.MALFORMED, `${buf.length - o} trailing byte(s)`);
  }

  return { v, msgId, senderFp, ts, body, sig };
}

// ---------------------------------------------------------------------------
// Frame signing / verification
// ---------------------------------------------------------------------------

export function signFrame(frame, privateKey) {
  const sig = crypto.sign(null, buildHeader(frame), privateKey);
  return { ...frame, sig: sig.toString('hex') };
}

export function verifyFrameSignature(frame, directory) {
  const publicKey = directory.get(frame.senderFp);
  if (!publicKey) fail(ERR.UNKNOWN_SENDER, `unknown sender ${frame.senderFp}`);
  const sig = sigToBuffer(frame.sig);
  return cachedVerify(frame.senderFp, buildHeader(frame), sig, publicKey);
}

/**
 * Full receiver-side frame check: structure -> known sender -> signature ->
 * clock skew. Signature is checked before skew so a tampered timestamp is
 * reported as BAD_SIGNATURE, not as a clock problem.
 */
export function verifyFrame(frame, directory, at, maxSkewMs) {
  if (!verifyFrameSignature(frame, directory)) {
    fail(ERR.BAD_SIGNATURE, 'bad signature');
  }
  if (maxSkewMs !== undefined && Math.abs(at - frame.ts) > maxSkewMs) {
    fail(
      ERR.CLOCK_SKEW,
      `timestamp ${frame.ts} is ${Math.abs(at - frame.ts)}ms from ${at}`,
    );
  }
  return true;
}

// ---------------------------------------------------------------------------
// Receipts. A receipt proves a receiver stored a specific (msgId, senderFp).
// It is signed by the receiver identity so forged/reordered receipts cannot
// ack a notice they do not match.
// ---------------------------------------------------------------------------

function buildReceiptBody(r) {
  if (r.v !== VERSION) fail(ERR.UNKNOWN_VERSION, `unsupported receipt version ${r.v}`);
  for (const k of ['msgId', 'senderFp', 'receiverFp']) {
    if (typeof r[k] !== 'string' || r[k].length === 0) {
      fail(ERR.MALFORMED, `receipt.${k} must be a non-empty string`);
    }
  }
  if (!Number.isSafeInteger(r.ts)) fail(ERR.MALFORMED, 'receipt.ts must be a safe integer');
  const msgId = Buffer.from(r.msgId, 'utf8');
  const senderFp = Buffer.from(r.senderFp, 'utf8');
  const receiverFp = Buffer.from(r.receiverFp, 'utf8');
  const buf = Buffer.alloc(
    4 + 1 + 2 + msgId.length + 2 + senderFp.length + 2 + receiverFp.length + 8,
  );
  let o = 0;
  RECEIPT_MAGIC.copy(buf, o);
  o += 4;
  buf.writeUInt8(r.v, o);
  o += 1;
  buf.writeUInt16BE(msgId.length, o);
  o += 2;
  msgId.copy(buf, o);
  o += msgId.length;
  buf.writeUInt16BE(senderFp.length, o);
  o += 2;
  senderFp.copy(buf, o);
  o += senderFp.length;
  buf.writeUInt16BE(receiverFp.length, o);
  o += 2;
  receiverFp.copy(buf, o);
  o += receiverFp.length;
  buf.writeBigInt64BE(BigInt(r.ts), o);
  return buf;
}

export function makeReceipt({ msgId, senderFp, receiverFp, ts }, privateKey) {
  const base = { v: VERSION, msgId, senderFp, receiverFp, ts };
  const sig = crypto.sign(null, buildReceiptBody(base), privateKey);
  return { ...base, sig: sig.toString('hex') };
}

export function verifyReceipt(receipt, directory) {
  if (!receipt || typeof receipt !== 'object') fail(ERR.MALFORMED, 'receipt must be an object');
  const publicKey = directory.get(receipt.receiverFp);
  if (!publicKey) fail(ERR.UNKNOWN_SENDER, `unknown receiver ${receipt.receiverFp}`);
  const sig = sigToBuffer(receipt.sig);
  const ok = cachedVerify(
    receipt.receiverFp,
    buildReceiptBody(receipt),
    sig,
    publicKey,
  );
  if (!ok) fail(ERR.BAD_SIGNATURE, 'bad receipt signature');
  return true;
}

/** Build a frame, sign it, and return the wire bytes. */
export function makeFrame({ msgId, senderFp, body = '', ts, v = VERSION }, privateKey) {
  return signFrame({ v, msgId, senderFp, ts, body, sig: '' }, privateKey);
}

export function encodeFrame(frame) {
  return encode(frame);
}

// ---------------------------------------------------------------------------
// Receiver
// ---------------------------------------------------------------------------

export const DEFAULT_MAX_SKEW_MS = 5 * 60 * 1000;

export class Receiver {
  constructor({ key, directory, maxSkewMs = DEFAULT_MAX_SKEW_MS, now = () => Date.now() }) {
    this.key = key;
    this.fp = key.fp;
    this.directory = directory;
    this.maxSkewMs = maxSkewMs;
    this.now = now;
    this.stored = new Map(); // msgId -> frame, at most once
    this.accepted = 0;
    this.rejected = 0;
    this.rejectCodes = new Map();
  }

  _reject(code) {
    this.rejected++;
    this.rejectCodes.set(code, (this.rejectCodes.get(code) || 0) + 1);
    return { ok: false, code };
  }

  /**
   * Process one wire frame. Expected failures are returned as
   * { ok:false, code }. Unexpected exceptions are allowed to escape so the
   * harness can report a genuine crash rather than hide it.
   */
  receive(bytes, at = this.now()) {
    let frame;
    try {
      frame = decode(bytes);
      verifyFrame(frame, this.directory, at, this.maxSkewMs);
    } catch (e) {
      if (isProtocolError(e)) return this._reject(e.code);
      throw e;
    }
    if (this.stored.has(frame.msgId)) return this._reject(ERR.DUPLICATE);

    this.stored.set(frame.msgId, frame);
    this.accepted++;
    const receipt = makeReceipt(
      {
        msgId: frame.msgId,
        senderFp: frame.senderFp,
        receiverFp: this.fp,
        ts: at,
      },
      this.key.privateKey,
    );
    return { ok: true, receipt, frame };
  }

  storedCount(msgId) {
    return this.stored.has(msgId) ? 1 : 0;
  }
}

// ---------------------------------------------------------------------------
// Persistence. A write-through JSON store stands in for SQLite. Every state
// change is persisted before the call returns, so a restart can never lose a
// queued notice.
// ---------------------------------------------------------------------------

export class MemoryStore {
  constructor(initial = null) {
    this.state = initial === null ? null : JSON.parse(JSON.stringify(initial));
    this.writes = 0;
  }

  read() {
    return this.state === null ? null : JSON.parse(JSON.stringify(this.state));
  }

  write(state) {
    this.state = JSON.parse(JSON.stringify(state));
    this.writes++;
  }
}

// ---------------------------------------------------------------------------
// Outbound queue
//
// States: pending -> sending -> acked -> delivered, plus failed when the retry
// budget is exhausted. `deliver()` refuses unless the notice is `acked` with a
// receipt for the same msgId and senderFp, which is invariant 1 enforced in
// code rather than merely observed.
// ---------------------------------------------------------------------------

const ALLOWED_STATES = new Set(['pending', 'sending', 'acked', 'delivered', 'failed']);

export class Queue {
  constructor({
    store,
    senderFp,
    senderKey,
    directory,
    now = Date.now(),
    maxAttempts = 5,
    baseBackoffMs = 1000,
    maxBackoffMs = 30000,
  }) {
    if (!store) throw new Error('Queue requires a store');
    this.store = store;
    this.senderFp = senderFp;
    this.senderKey = senderKey;
    this.directory = directory;
    this.now = now;
    this.maxAttempts = maxAttempts;
    this.baseBackoffMs = baseBackoffMs;
    this.maxBackoffMs = maxBackoffMs;
    this.notices = new Map();
    this.bytesCache = new Map();
    this.restarts = 0;
    this.initialIds = new Set();

    const raw = store.read();
    if (raw) this._load(raw);
  }

  _persist() {
    this.store.write({
      v: 1,
      senderFp: this.senderFp,
      notices: [...this.notices.values()].map((n) => ({ ...n })),
    });
  }

  _load(raw) {
    if (!raw || raw.v !== 1) fail(ERR.BAD_STATE, 'unrecognised persisted queue');
    if (raw.senderFp !== this.senderFp) fail(ERR.BAD_STATE, 'queue owner mismatch');
    if (!Array.isArray(raw.notices)) fail(ERR.BAD_STATE, 'persisted notices must be an array');

    const loaded = new Map();
    for (const stored of raw.notices) {
      if (!stored || typeof stored.msgId !== 'string') {
        fail(ERR.BAD_STATE, 'persisted notice missing msgId');
      }
      if (loaded.has(stored.msgId)) {
        fail(ERR.BAD_STATE, `duplicate msgId ${stored.msgId} in persisted queue`);
      }
      const n = { ...stored };
      if (!ALLOWED_STATES.has(n.state)) fail(ERR.BAD_STATE, `bad persisted state ${n.state}`);
      if (n.state === 'sending') {
        // An attempt that was in flight when the process died is retried.
        n.state = 'pending';
        n.nextAttemptAt = this.now;
      } else if (n.state === 'pending') {
        n.nextAttemptAt = this.now;
      } else if (n.state === 'acked') {
        // A receipt was persisted; finish the commit.
        if (!n.ackReceipt) fail(ERR.BAD_STATE, 'acked notice has no receipt');
        n.state = 'delivered';
        n.deliveredAt = n.deliveredAt ?? this.now;
      }
      loaded.set(n.msgId, n);
    }
    this.notices = loaded;
    this.bytesCache.clear();
    this.initialIds = new Set(loaded.keys());
  }

  /** Simulate a process restart: discard memory, reload from the store. */
  restart() {
    this.restarts++;
    this.notices = new Map();
    this.bytesCache.clear();
    this._load(this.store.read());
    return {
      count: this.notices.size,
      restarts: this.restarts,
      storeWrites: this.store.writes,
      ids: [...this.notices.keys()],
    };
  }

  enqueue({ body = '', msgId, ts = this.now } = {}) {
    const id = msgId ?? `msg-${crypto.randomBytes(8).toString('hex')}`;
    const existing = this.notices.get(id);
    if (existing) return { created: false, notice: existing };

    const frame = signFrame(
      { v: VERSION, msgId: id, senderFp: this.senderFp, ts, body, sig: '' },
      this.senderKey.privateKey,
    );
    const n = {
      msgId: id,
      senderFp: this.senderFp,
      body,
      ts,
      sig: frame.sig,
      state: 'pending',
      attempts: 0,
      enqueuedAt: this.now,
      nextAttemptAt: this.now,
      lastAttemptAt: null,
      ackReceipt: null,
      deliveredAt: null,
      failedAt: null,
    };
    this.notices.set(id, n);
    this.initialIds.add(id);
    this._persist();
    return { created: true, notice: n };
  }

  get(msgId) {
    return this.notices.get(msgId);
  }

  get size() {
    return this.notices.size;
  }

  pendingCount() {
    let c = 0;
    for (const n of this.notices.values()) if (n.state === 'pending') c++;
    return c;
  }

  terminalCounts() {
    const out = { pending: 0, sending: 0, acked: 0, delivered: 0, failed: 0 };
    for (const n of this.notices.values()) out[n.state]++;
    return out;
  }

  all() {
    return [...this.notices.values()];
  }

  frameOf(msgId) {
    const n = this.notices.get(msgId);
    if (!n) fail(ERR.UNKNOWN_MSG_ID, `unknown msgId ${msgId}`);
    return { v: VERSION, msgId: n.msgId, senderFp: n.senderFp, ts: n.ts, body: n.body, sig: n.sig };
  }

  encodedFrame(msgId) {
    if (!this.bytesCache.has(msgId)) {
      this.bytesCache.set(msgId, encode(this.frameOf(msgId)));
    }
    return this.bytesCache.get(msgId);
  }

  _backoff(attempts) {
    const d = this.baseBackoffMs * 2 ** Math.max(0, attempts - 1);
    return Math.min(this.maxBackoffMs, d);
  }

  beginAttempt(msgId) {
    const n = this.notices.get(msgId);
    if (!n) fail(ERR.UNKNOWN_MSG_ID, `unknown msgId ${msgId}`);
    if (n.state !== 'pending') fail(ERR.BAD_STATE, `cannot send from state ${n.state}`);
    if (n.attempts >= this.maxAttempts) {
      n.state = 'failed';
      n.failedAt = this.now;
      this._persist();
      fail(ERR.BAD_STATE, `retry budget already exhausted for ${msgId}`);
    }
    n.state = 'sending';
    n.attempts += 1;
    n.lastAttemptAt = this.now;
    this._persist();
    return n;
  }

  /** An attempt ended without a receipt: schedule a retry or fail permanently. */
  failAttempt(msgId) {
    const n = this.notices.get(msgId);
    if (!n) fail(ERR.UNKNOWN_MSG_ID, `unknown msgId ${msgId}`);
    if (n.state !== 'sending') fail(ERR.BAD_STATE, `cannot fail from state ${n.state}`);
    if (n.attempts >= this.maxAttempts) {
      n.state = 'failed';
      n.failedAt = this.now;
      n.nextAttemptAt = null;
    } else {
      n.state = 'pending';
      n.nextAttemptAt = this.now + this._backoff(n.attempts);
    }
    this._persist();
    return n;
  }

  /**
   * Apply a receipt. A receipt only touches the notice with the same msgId,
   * and only if the receipt's senderFp matches. Anything else is rejected
   * without changing state.
   */
  applyReceipt(receipt, directory = this.directory) {
    try {
      verifyReceipt(receipt, directory);
    } catch (e) {
      if (isProtocolError(e)) return { ok: false, code: e.code };
      throw e;
    }

    const n = this.notices.get(receipt.msgId);
    if (!n) return { ok: false, code: ERR.UNKNOWN_MSG_ID };
    if (n.senderFp !== receipt.senderFp) {
      return { ok: false, code: ERR.SENDER_MISMATCH };
    }
    if (n.state === 'delivered') return { ok: false, code: ERR.ALREADY_DELIVERED };
    if (n.state === 'failed') return { ok: false, code: ERR.NOT_IN_FLIGHT };

    n.state = 'acked';
    n.ackReceipt = { ...receipt };
    this._persist();

    // Receipt is the ack; commit the delivery as a separate guarded step.
    this.deliver(n.msgId);
    return { ok: true, state: n.state, notice: n };
  }

  /** The only transition into `delivered`. Refuses without a matching ack. */
  deliver(msgId) {
    const n = this.notices.get(msgId);
    if (!n) fail(ERR.UNKNOWN_MSG_ID, `unknown msgId ${msgId}`);
    if (n.state !== 'acked') {
      fail(ERR.BAD_STATE, `refusing delivery from state ${n.state} without ack`);
    }
    const r = n.ackReceipt;
    if (!r || r.msgId !== n.msgId || r.senderFp !== n.senderFp) {
      fail(ERR.BAD_STATE, 'ack receipt does not match this notice');
    }
    n.state = 'delivered';
    n.deliveredAt = this.now;
    this._persist();
    return n;
  }

  /**
   * One scheduler step. Sends at most one ready notice. Returns:
   *   { done:true }                    no pending notices
   *   { blocked:true }                 link down, pending remains
   *   { idle:true, nextAt }            all pending are in backoff
   *   { msgId, outcome, ... }          one attempt was made
   */
  step(link, receivers) {
    if (!this.pendingCount()) return { done: true };
    if (!link.up) return { blocked: true };

    const ready = [];
    for (const n of this.notices.values()) {
      if (n.state === 'pending' && n.nextAttemptAt <= this.now) ready.push(n);
    }
    if (ready.length === 0) {
      let nextAt = Infinity;
      for (const n of this.notices.values()) {
        if (n.state === 'pending') nextAt = Math.min(nextAt, n.nextAttemptAt);
      }
      return { idle: true, nextAt };
    }
    ready.sort((a, b) => a.enqueuedAt - b.enqueuedAt || (a.msgId < b.msgId ? -1 : 1));
    const target = ready[0];
    this.beginAttempt(target.msgId);

    const bytes = this.encodedFrame(target.msgId);
    const tx = link.transmit(bytes, receivers, this.now, target.msgId);
    let acked = false;

    if (tx.arrived) {
      for (const receipt of tx.receipts) {
        const r = this.applyReceipt(receipt);
        if (r.ok) {
          acked = true;
          break;
        }
      }
    }

    if (!acked) this.failAttempt(target.msgId);

    const n = this.notices.get(target.msgId);
    return {
      msgId: target.msgId,
      outcome: acked ? 'acked' : tx.arrived ? 'unacked' : 'lost',
      state: n.state,
      attempts: n.attempts,
      receipts: tx.receipts.length,
      arrived: tx.arrived,
    };
  }

  /**
   * Drive the queue to a terminal or blocked state. Bounded iteration: a
   * scheduler that cannot make progress is a hard error, not a hang.
   */
  drain(link, receivers, { maxSteps = 10000 } = {}) {
    let steps = 0;
    for (;;) {
      if (steps++ > maxSteps) {
        fail(ERR.RETRY_DID_NOT_TERMINATE, `drain exceeded ${maxSteps} steps`);
      }
      const r = this.step(link, receivers);
      if (r.done) return { done: true, steps };
      if (r.blocked) return { blocked: true, steps };
      if (r.idle) {
        if (!(r.nextAt > this.now)) {
          fail(ERR.NO_PROGRESS, `idle at ${this.now} with nextAt ${r.nextAt}`);
        }
        this.now = r.nextAt;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Simulated radio link. `loss` drops the broadcast frame; each returning
// receipt is also dropped independently. When `up` is false nothing moves.
// ---------------------------------------------------------------------------

export class SimLink {
  constructor({ up = true, loss = 0, rng }) {
    this.up = up;
    this.loss = loss;
    this.rng = rng;
    this.sent = 0;
    this.lost = 0;
    this.arrivedIds = new Set();
    this.codes = Object.create(null);
  }

  _bump(code) {
    this.codes[code] = (this.codes[code] || 0) + 1;
  }

  transmit(bytes, receivers, at, msgId) {
    if (!this.up) return { arrived: false, receipts: [] };
    this.sent++;
    if (this.loss > 0 && this.rng.next() < this.loss) {
      this.lost++;
      return { arrived: false, receipts: [] };
    }
    if (msgId !== undefined) this.arrivedIds.add(msgId);
    const receipts = [];
    for (const rx of receivers) {
      const res = rx.receive(bytes, at); // unexpected throws propagate: a crash is a bug
      if (res.ok) {
        this._bump('ACCEPTED');
        if (!(this.loss > 0 && this.rng.next() < this.loss)) receipts.push(res.receipt);
      } else {
        this._bump(res.code);
      }
    }
    return { arrived: true, receipts };
  }
}

// ---------------------------------------------------------------------------
// Randomized scenario harness
// ---------------------------------------------------------------------------

export const INVARIANTS = Object.freeze({
  INV1: 'no delivered without a matching ack',
  INV2: 'one msgId stored at most once per receiver',
  INV3: 'round-trip and typed rejection, never a crash',
  INV4: 'queued while down is retried after the link returns',
  INV5: 'retry terminates, bounded attempts, no queue growth',
  INV6: '1200-byte frame fits, 1201 rejected',
  INV7: 'out-of-order receipts cannot deliver the wrong notice',
  INV8: 'restart never duplicates or loses a stored notice',
});

const MUTATION_EXPECTATIONS = Object.freeze({
  flip: ['BAD_SIGNATURE', 'MALFORMED', 'UNKNOWN_SENDER', 'TOO_SHORT', 'UNKNOWN_VERSION', 'BAD_MAGIC'],
  truncate: ['TOO_SHORT', 'MALFORMED'],
  oversize: ['TOO_LARGE'],
  version: ['UNKNOWN_VERSION'],
  magic: ['BAD_MAGIC'],
  sigflip: ['BAD_SIGNATURE'],
});

function check(ctx, cond, invariant, message, detail) {
  ctx.assertions++;
  if (!cond) {
    ctx.failures.push({
      invariant,
      message,
      detail: detail === undefined ? null : detail,
      seed: ctx.seed,
      index: ctx.index,
    });
  }
}

function recordCode(ctx, code) {
  ctx.codes[code] = (ctx.codes[code] || 0) + 1;
}

function capUtf8(s, limit) {
  let out = '';
  let n = 0;
  for (const ch of s) {
    const b = Buffer.byteLength(ch);
    if (n + b > limit) break;
    out += ch;
    n += b;
  }
  return out;
}

const FIXED_BODIES = [
  '',
  'Fire drill at 10:00',
  'Evacuate now',
  'All clear',
  '火災訓練 10:00',
  '🚨 Evacuate — west stairwell',
  'Ünïcödé ñotice',
  'مرحبا بكم',
  'e\u0301 combining mark',
  'line one\nline two\t tab',
];

function randomText(rng, n) {
  const ranges = [
    [0x20, 0x7e],
    [0xa1, 0x2ff],
    [0x4e00, 0x4fff],
    [0x1f300, 0x1f5ff],
  ];
  let s = '';
  for (let i = 0; i < n; i++) {
    const [a, b] = rng.pick(ranges);
    s += String.fromCodePoint(a + rng.int(b - a + 1));
  }
  return s;
}

function randomBody(rng) {
  const r = rng.next();
  if (r < 0.1) return '';
  if (r < 0.3) return rng.pick(FIXED_BODIES);
  if (r < 0.55) return randomText(rng, 1 + rng.int(32));
  if (r < 0.8) return `notice-${rng.hex(6)}`;
  return capUtf8(randomText(rng, 150 + rng.int(400)), 1000);
}

function mutateFrame(base, kind, rng) {
  const b = Buffer.from(base);
  switch (kind) {
    case 'flip': {
      const i = rng.int(b.length);
      b[i] ^= 1 << rng.int(8);
      return b;
    }
    case 'truncate':
      return b.subarray(0, rng.int(b.length));
    case 'oversize':
      return Buffer.concat([b, Buffer.alloc(MAX_FRAME_BYTES + 1 - b.length)]);
    case 'version':
      b[4] = 99;
      return b;
    case 'magic':
      b[0] ^= 0xff;
      return b;
    case 'sigflip': {
      const i = b.length - SIG_BYTES + rng.int(SIG_BYTES);
      b[i] ^= 1 << rng.int(8);
      return b;
    }
    default:
      throw new Error(`unknown mutation ${kind}`);
  }
}

function afterStepChecks(ctx, q, expectedSize) {
  check(ctx, q.size === expectedSize, 'INV5', 'queue size constant during retries', {
    size: q.size,
    expected: expectedSize,
  });
  const counts = q.terminalCounts();
  check(ctx, counts.sending === 0, 'INV5', 'no notice stuck in sending after a step', counts);
  for (const n of q.all()) {
    check(ctx, n.attempts <= q.maxAttempts, 'INV5', 'attempts bounded by budget', {
      id: n.msgId,
      attempts: n.attempts,
      max: q.maxAttempts,
    });
    if (n.state === 'delivered') {
      check(
        ctx,
        !!n.ackReceipt && n.ackReceipt.msgId === n.msgId && n.ackReceipt.senderFp === n.senderFp,
        'INV1',
        'delivered implies a matching ack',
        { id: n.msgId },
      );
    }
    if (n.state === 'failed') {
      check(ctx, n.attempts >= q.maxAttempts, 'INV5', 'failed only after budget exhausted', {
        id: n.msgId,
        attempts: n.attempts,
        max: q.maxAttempts,
      });
    }
  }
}

export function runScenario(seed, index = 0, rootSeed = undefined) {
  const ctx = {
    seed: seed >>> 0,
    index,
    rootSeed,
    assertions: 0,
    failures: [],
    codes: {},
    params: null,
    steps: 0,
    restarts: 0,
  };
  const rng = makeRng(ctx.seed);
  try {
    runScenarioBody(ctx, rng);
  } catch (e) {
    const code = isProtocolError(e) ? e.code : 'INTERNAL';
    const invariant =
      code === 'NO_PROGRESS' || code === 'RETRY_DID_NOT_TERMINATE' ? 'INV5' : 'INTERNAL';
    ctx.failures.push({
      invariant,
      message: `scenario threw ${code}: ${e.message}`,
      detail: e.stack || String(e),
      seed: ctx.seed,
      index: ctx.index,
    });
  }
  return ctx;
}

function runScenarioBody(ctx, rng) {
  const numPeers = rng.pick([1, 2, 20, 40]);
  const loss = rng.pick([0, 0, 0, 0.1, 0.2, 0.3, 0.45, 0.6, 0.6]);
  const dupFactor = rng.pick([1, 2, 3]);
  const mode = rng.pick(['flow', 'flow', 'flow', 'reorder', 'down']);
  const restartProb = rng.pick([0, 0.1, 0.25]);
  const maxSkewMs = rng.pick([60_000, 5 * 60_000, 30 * 60_000]);

  const senderKey = getKey('sender', rng.int(8));
  const peerKeys = Array.from({ length: numPeers }, (_, i) => getKey('peer', i));
  const directory = makeDirectory([senderKey, ...peerKeys]);
  const clock = { t: 1_700_000_000_000 + rng.int(10_000_000) };
  const receivers = peerKeys.map(
    (key) => new Receiver({ key, directory, maxSkewMs, now: () => clock.t }),
  );

  const maxAttempts = 3 + rng.int(3); // 3..5
  const store = new MemoryStore();
  const q = new Queue({
    store,
    senderFp: senderKey.fp,
    senderKey,
    directory,
    now: clock.t,
    maxAttempts,
    baseBackoffMs: rng.pick([250, 1000, 4000]),
    maxBackoffMs: rng.pick([4000, 8000, 16000]),
  });

  ctx.params = {
    numPeers,
    loss,
    dupFactor,
    mode,
    restartProb,
    maxSkewMs,
    maxAttempts,
  };

  // --- enqueue ------------------------------------------------------------
  const K = 1 + rng.int(3);
  const ids = [];
  const skewBeyond = new Set();
  const prefix = `msg-${rng.hex(6)}`;
  for (let j = 0; j < K; j++) {
    const id = `${prefix}-${j}`;
    let ts = clock.t + rng.int(1000);
    if (j === 0 && rng.bool(0.35)) {
      ts = clock.t + (rng.bool() ? 1 : -1) * (maxSkewMs + 1 + rng.int(3_600_000));
      skewBeyond.add(id);
    }
    const { created } = q.enqueue({ body: randomBody(rng), msgId: id, ts });
    if (skewBeyond.has(id)) {
      // Exercise the receiver directly: a lossy link may drop every attempt.
      const result = receivers[0].receive(q.encodedFrame(id), clock.t);
      check(ctx, !result.ok && result.code === ERR.CLOCK_SKEW, 'INV3',
        'receiver rejects a notice outside the time window', { id, code: result.code });
    }
    check(ctx, created, 'INV5', 'enqueue created a new notice', { id });
    ids.push(id);
  }
  check(ctx, q.size === K, 'INV5', 'queue size equals enqueued count', { size: q.size, K });
  ctx.params.notices = K;
  ctx.params.skewBeyond = skewBeyond.size;

  // --- invariant 6: exact wire boundary ----------------------------------
  const boundaryId = `cap-${ctx.seed.toString(16)}`;
  const maxBody = maxBodyBytes({ msgId: boundaryId, senderFp: senderKey.fp });
  const makeBoundary = (n) =>
    signFrame(
      {
        v: VERSION,
        msgId: boundaryId,
        senderFp: senderKey.fp,
        ts: clock.t,
        body: 'a'.repeat(n),
        sig: '',
      },
      senderKey.privateKey,
    );
  const exact = encode(makeBoundary(maxBody));
  check(ctx, exact.length === MAX_FRAME_BYTES, 'INV6', 'exactly 1200 bytes fits', {
    len: exact.length,
    maxBody,
  });
  const exactDecoded = decode(exact);
  check(
    ctx,
    exactDecoded.msgId === boundaryId &&
      exactDecoded.body.length === maxBody &&
      encode(exactDecoded).equals(exact),
    'INV3',
    'boundary frame round-trips',
    { msgId: exactDecoded.msgId, bodyLen: exactDecoded.body.length },
  );
  let overErr = null;
  try {
    encode(makeBoundary(maxBody + 1));
  } catch (e) {
    overErr = e;
  }
  check(ctx, overErr && overErr.code === ERR.TOO_LARGE, 'INV6', '1201-byte frame is rejected', {
    code: overErr && overErr.code,
  });
  let decOverErr = null;
  try {
    decode(Buffer.concat([exact, Buffer.from([0])]));
  } catch (e) {
    decOverErr = e;
  }
  check(
    ctx,
    decOverErr && decOverErr.code === ERR.TOO_LARGE,
    'INV6',
    'decode rejects a 1201-byte buffer',
    { code: decOverErr && decOverErr.code },
  );

  // --- invariant 3: every valid notice round-trips ------------------------
  for (const id of ids) {
    const n = q.get(id);
    const bytes = q.encodedFrame(id);
    check(ctx, bytes.length <= MAX_FRAME_BYTES, 'INV6', 'encoded notice within cap', {
      id,
      len: bytes.length,
    });
    const d = decode(bytes);
    check(
      ctx,
      d.msgId === id &&
        d.senderFp === n.senderFp &&
        d.ts === n.ts &&
        d.body === n.body &&
        d.sig === n.sig,
      'INV3',
      'decode(encode(x)) round-trips',
      { id },
    );
    check(ctx, encode(d).equals(bytes), 'INV3', 're-encode is byte-identical', { id });
  }

  // Enqueueing the same msgId twice must not create a second queue entry.
  const beforeDup = q.size;
  const dup = q.enqueue({ body: 'duplicate enqueue', msgId: ids[0], ts: clock.t });
  check(ctx, dup.created === false && q.size === beforeDup, 'INV8', 'enqueue dedupes msgId', {
    size: q.size,
  });

  // --- invariant 8: restart ---------------------------------------------
  const restartNow = () => {
    const before = new Map(
      q.all().map((n) => [n.msgId, { attempts: n.attempts, state: n.state }]),
    );
    const res = q.restart();
    ctx.restarts++;
    check(ctx, q.size === K, 'INV8', 'restart preserves notice count', { size: q.size, K });
    check(ctx, res.count === K, 'INV8', 'reload reports expected count', res);
    const seen = new Set();
    for (const n of q.all()) {
      check(ctx, !seen.has(n.msgId), 'INV8', 'no duplicate msgId after restart', {
        id: n.msgId,
      });
      seen.add(n.msgId);
    }
    for (const id of ids) {
      const n = q.get(id);
      const b = before.get(id);
      check(ctx, !!n, 'INV8', 'restart loses no notice', { id });
      if (!n) continue;
      if (b) {
        check(ctx, n.attempts >= b.attempts, 'INV8', 'attempts not rolled back', {
          id,
          before: b.attempts,
          after: n.attempts,
        });
        if (b.state === 'delivered') {
          check(ctx, n.state === 'delivered', 'INV8', 'delivered stays delivered', {
            id,
            state: n.state,
          });
        }
        if (b.state === 'failed') {
          check(ctx, n.state === 'failed', 'INV8', 'failed stays failed', {
            id,
            state: n.state,
          });
        }
      }
      check(ctx, n.state !== 'sending', 'INV8', 'restart leaves no in-flight sending', {
        id,
        state: n.state,
      });
      if (n.state === 'delivered') {
        check(
          ctx,
          !!n.ackReceipt && n.ackReceipt.msgId === id && n.ackReceipt.senderFp === q.senderFp,
          'INV1',
          'restart-delivered notice keeps a matching ack',
          { id },
        );
      }
    }
    const raw = store.read();
    const rawIds = raw.notices.map((x) => x.msgId);
    check(ctx, new Set(rawIds).size === rawIds.length, 'INV8', 'store has no duplicate msgId', {
      rawIds,
    });
    return res;
  };

  if (rng.bool(restartProb)) restartNow();

  // Restart while a notice is genuinely in flight (sending, not yet acked).
  if (rng.bool(0.25)) {
    const id = ids[0];
    const n0 = q.get(id);
    if (n0 && n0.state === 'pending') {
      q.beginAttempt(id);
      const attempts = q.get(id).attempts;
      q.restart();
      ctx.restarts++;
      const n = q.get(id);
      check(ctx, n.state === 'pending', 'INV8', 'mid-send restart returns notice to pending', {
        id,
        state: n.state,
      });
      check(ctx, n.attempts === attempts, 'INV8', 'mid-send restart preserves attempts', {
        id,
        attempts,
      });
      check(ctx, q.size === K, 'INV8', 'mid-send restart preserves count', { size: q.size, K });
    }
  }

  // --- invariant 4: link is down before the notice is sent ---------------
  const link = new SimLink({ up: mode !== 'down', loss, rng });
  if (mode === 'down') {
    const attemptsBefore = new Map(q.all().map((n) => [n.msgId, n.attempts]));
    let downRes = null;
    try {
      downRes = q.drain(link, receivers);
    } catch (e) {
      check(ctx, false, 'INV4', 'link-down drain must return, not throw', {
        error: String(e),
      });
    }
    check(ctx, !!downRes && downRes.blocked === true, 'INV4', 'link-down drain blocks', downRes);
    check(ctx, q.pendingCount() === K, 'INV4', 'all notices stay pending while down', {
      pending: q.pendingCount(),
      K,
    });
    check(
      ctx,
      q.all().every((n) => n.attempts === attemptsBefore.get(n.msgId)),
      'INV4',
      'down period spends no attempt',
      { attempts: q.all().map((n) => [n.msgId, n.attempts]) },
    );
    link.up = true;
  }

  // --- invariant 7: receipts applied out of order ------------------------
  if (mode === 'reorder') {
    const receipts = [];
    for (let j = 0; j < ids.length; j++) {
      const id = ids[j];
      const rx = receivers[j % receivers.length];
      let res;
      try {
        res = rx.receive(q.encodedFrame(id), clock.t);
      } catch (e) {
        check(ctx, false, 'INV3', 'receiver crashed on a valid frame', {
          id,
          error: String(e),
        });
        continue;
      }
      if (res.ok) {
        receipts.push(res.receipt);
        recordCode(ctx, 'ACCEPTED');
      } else {
        recordCode(ctx, res.code);
      }
    }
    for (const receipt of rng.shuffle(receipts)) {
      const beforeStates = new Map(q.all().map((n) => [n.msgId, n.state]));
      const r = q.applyReceipt(receipt);
      check(ctx, r.ok, 'INV7', 'valid receipt applies', {
        msgId: receipt.msgId,
        code: r.code,
      });
      for (const [id, state] of beforeStates) {
        if (id !== receipt.msgId) {
          check(ctx, q.get(id).state === state, 'INV7', 'receipt leaves other notices untouched', {
            receipt: receipt.msgId,
            other: id,
            before: state,
            after: q.get(id).state,
          });
        }
      }
      const n = q.get(receipt.msgId);
      check(ctx, n.state === 'delivered', 'INV7', 'matching notice is delivered', {
        id: receipt.msgId,
        state: n.state,
      });
      check(
        ctx,
        !!n.ackReceipt && n.ackReceipt.msgId === n.msgId && n.ackReceipt.senderFp === n.senderFp,
        'INV1',
        'delivered notice holds a matching ack',
        { id: receipt.msgId },
      );
    }
    if (receipts.length) {
      const r = q.applyReceipt(receipts[0]);
      check(
        ctx,
        !r.ok && r.code === ERR.ALREADY_DELIVERED,
        'INV7',
        'duplicate receipt cannot change state',
        r,
      );
    }
  }

  // --- retry to completion, with restarts at random boundaries ----------
  let steps = 0;
  const maxSteps = 5000;
  for (;;) {
    if (steps >= maxSteps) {
      check(ctx, false, 'INV5', 'scenario drain exceeded its step bound', { steps });
      break;
    }
    if (restartProb > 0 && rng.next() < restartProb) restartNow();

    let r;
    try {
      r = q.step(link, receivers);
    } catch (e) {
      check(ctx, false, 'INV5', 'scheduler step must not throw', {
        code: e.code,
        message: e.message,
      });
      break;
    }

    if (r.done) break;
    if (r.blocked) {
      check(ctx, false, 'INV5', 'link-up drain must not block', r);
      break;
    }
    if (r.idle) {
      check(ctx, r.nextAt > q.now, 'INV5', 'backoff moves time forward', {
        now: q.now,
        nextAt: r.nextAt,
      });
      if (!(r.nextAt > q.now)) break;
      q.now = r.nextAt;
      clock.t = q.now;
      continue;
    }

    steps++;
    ctx.steps = steps;
    afterStepChecks(ctx, q, K);
    if (restartProb > 0 && rng.next() < restartProb) restartNow();
  }

  evidence: {
    for (const [code, count] of Object.entries(link.codes)) {
      ctx.codes[code] = (ctx.codes[code] || 0) + count;
    }
    const counts = q.terminalCounts();
    check(ctx, counts.pending === 0, 'INV5', 'all notices terminal after link-up drain', counts);
    check(ctx, counts.sending === 0, 'INV5', 'nothing is left in sending', counts);
    check(ctx, q.size === K, 'INV5', 'queue did not grow during retries', { size: q.size, K });
    for (const n of q.all()) {
      check(
        ctx,
        n.state === 'delivered' || n.state === 'failed',
        'INV5',
        'notice reached a terminal state',
        { id: n.msgId, state: n.state },
      );
      if (n.state === 'delivered') {
        check(
          ctx,
          !!n.ackReceipt &&
            n.ackReceipt.msgId === n.msgId &&
            n.ackReceipt.senderFp === n.senderFp,
          'INV1',
          'terminal delivered notice has a matching ack',
          { id: n.msgId },
        );
      }
      if (n.state === 'failed') {
        check(
          ctx,
          n.attempts >= q.maxAttempts,
          'INV5',
          'terminal failed notice burned its budget',
          { id: n.msgId, attempts: n.attempts, max: q.maxAttempts },
        );
      }
    }

    if (loss === 0 && skewBeyond.size === 0) {
      check(
        ctx,
        q.all().every((n) => n.state === 'delivered'),
        'INV4',
        'lossless link delivers every notice',
        { states: counts },
      );
    }
    for (const id of skewBeyond) {
      const n = q.get(id);
      // A future timestamp can enter the allowed window while retries back off.
      if (n.ts > n.enqueuedAt && q.now >= n.ts - maxSkewMs) continue;
      check(ctx, n.state !== 'delivered', 'INV3', 'out-of-window timestamp never delivered', {
        id,
        state: n.state,
      });
      check(ctx, n.state === 'failed', 'INV5', 'out-of-window timestamp fails terminally', {
        id,
        state: n.state,
      });
    }
  }

  // --- invariant 2: repeated broadcast stores once -----------------------
  const probeId = `probe-${ctx.seed.toString(16)}-${ctx.index}`;
  const probeBytes = encode(
    signFrame(
      {
        v: VERSION,
        msgId: probeId,
        senderFp: senderKey.fp,
        ts: q.now,
        body: 'dedupe probe',
        sig: '',
      },
      senderKey.privateKey,
    ),
  );
  for (const rx of receivers) {
    let accepted = 0;
    let duplicates = 0;
    for (let d = 0; d < dupFactor; d++) {
      let res;
      try {
        res = rx.receive(probeBytes, q.now);
      } catch (e) {
        check(ctx, false, 'INV3', 'receiver crashed on a repeated valid frame', {
          error: String(e),
        });
        break;
      }
      if (res.ok) {
        accepted++;
        recordCode(ctx, 'ACCEPTED');
      } else {
        recordCode(ctx, res.code);
        if (res.code === ERR.DUPLICATE) duplicates++;
        else check(ctx, false, 'INV2', 'repeat is rejected specifically as duplicate', {
          code: res.code,
        });
      }
    }
    check(ctx, accepted === 1, 'INV2', 'exactly one acceptance for a repeated frame', {
      accepted,
      dupFactor,
    });
    check(ctx, duplicates === dupFactor - 1, 'INV2', 'all repeats are duplicates', {
      duplicates,
      dupFactor,
    });
    check(ctx, rx.storedCount(probeId) === 1, 'INV2', 'stored at most once', {
      count: rx.storedCount(probeId),
    });
  }

  // --- invariant 3: fuzz invalid frames ----------------------------------
  const fuzzId = ids[rng.int(ids.length)];
  const base = Buffer.from(q.encodedFrame(fuzzId));
  const kinds = Object.keys(MUTATION_EXPECTATIONS);
  for (let m = 0; m < 2; m++) {
    const kind = kinds[rng.int(kinds.length)];
    const mut = mutateFrame(base, kind, rng);
    check(ctx, !mut.equals(base), 'INV3', 'mutation actually changes the frame', { kind });
    const rx = receivers[rng.int(receivers.length)];
    const before = rx.storedCount(fuzzId);
    let res;
    try {
      res = rx.receive(mut, q.now);
    } catch (e) {
      check(ctx, false, 'INV3', 'receiver must not crash on an invalid frame', {
        kind,
        error: String(e),
        stack: e.stack,
      });
      continue;
    }
    check(ctx, !res.ok, 'INV3', 'invalid frame is rejected', { kind, code: res.code });
    if (!res.ok) {
      recordCode(ctx, res.code);
      check(
        ctx,
        MUTATION_EXPECTATIONS[kind].includes(res.code),
        'INV3',
        'rejection carries the expected typed code',
        { kind, code: res.code, expected: MUTATION_EXPECTATIONS[kind] },
      );
    }
    check(ctx, rx.storedCount(fuzzId) === before, 'INV2', 'invalid frame stores nothing', {
      kind,
    });
  }
}




