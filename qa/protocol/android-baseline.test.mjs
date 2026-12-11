import test from 'node:test';
import assert from 'node:assert/strict';
import {
  encode, decode, getKey, makeDirectory, makeFrame, Receiver, Queue, MemoryStore,
  makeRng, ERR, maxBodyBytes
} from './model.mjs';

test('2048 seeded notice scenarios', () => {
  const sender = getKey('organiser', 0);
  const receiver = getKey('student', 1);
  const directory = makeDirectory([sender, receiver]);
  for (let seed = 1; seed <= 2048; seed++) {
    const rng = makeRng(seed);
    const now = 1700000000000 + rng.int(100000);
    const inbox = new Receiver({ key: receiver, directory });
    const queue = new Queue({ store: new MemoryStore(), senderFp: sender.fp,
      senderKey: sender, directory, now, maxAttempts: 2 });
    const msgId = rng.hex(12);
    const body = rng.pick(['公告', '📢', 'कक्षा', 'notice ']).repeat(1 + rng.int(35));
    const check = 'seed ' + seed;
    queue.enqueue({ msgId, body });
    queue.beginAttempt(msgId);
    const bytes = queue.encodedFrame(msgId);
    assert.equal(decode(bytes).body, body, check);
    switch (seed % 8) {
      case 0: {
        const result = inbox.receive(bytes, now);
        assert.ok(result.ok, check);
        assert.ok(queue.applyReceipt(result.receipt).ok, check);
        assert.equal(queue.get(msgId).state, 'delivered', check);
        assert.equal(inbox.receive(bytes, now).code, ERR.DUPLICATE, check);
        break;
      }
      case 1:
        bytes[bytes.length - 1 - rng.int(64)] ^= 1;
        assert.equal(inbox.receive(bytes, now).code, ERR.BAD_SIGNATURE, check);
        break;
      case 2:
        assert.equal(inbox.receive(bytes, now + 300001 + rng.int(999)).code, ERR.CLOCK_SKEW, check);
        break;
      case 3:
        assert.equal(inbox.receive(bytes.subarray(0, rng.int(bytes.length)), now).ok, false, check);
        break;
      case 4:
        queue.restart();
        assert.equal(queue.get(msgId).state, 'pending', check);
        assert.deepEqual(queue.encodedFrame(msgId), bytes, check);
        break;
      case 5:
        queue.failAttempt(msgId);
        queue.now = queue.get(msgId).nextAttemptAt;
        queue.beginAttempt(msgId);
        queue.failAttempt(msgId);
        assert.equal(queue.get(msgId).state, 'failed', check);
        break;
      case 6: {
        const frame = { msgId, senderFp: sender.fp, ts: now };
        frame.body = 'a'.repeat(maxBodyBytes(frame));
        assert.equal(encode(makeFrame(frame, sender.privateKey)).length, 1200, check);
        frame.body += 'x';
        assert.throws(() => encode(makeFrame(frame, sender.privateKey)), { code: ERR.TOO_LARGE }, check);
        break;
      }
      case 7:
        directory.delete(sender.fp);
        try { assert.equal(inbox.receive(bytes, now).code, ERR.UNKNOWN_SENDER, check); }
        finally { directory.set(sender.fp, sender.publicKey); }
    }
  }
});

