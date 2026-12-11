import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

const source = readFileSync(new URL('../app/www/notices.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../app/www/index.html', import.meta.url), 'utf8');

function screen(plugin) {
  const nodes = Object.fromEntries(Array.from(html.matchAll(/id="([^"]+)"/g),
    ([, id]) => [id, { value: '', children: [], prepend(item) { this.children.unshift(item); } }]));
  let receive;
  if (plugin) plugin.addListener = (_, listener) => { receive = listener; };
  runInNewContext(source, {
    TextEncoder, window: { Capacitor: { Plugins: { Nearby: plugin } } },
    document: { getElementById: id => nodes[id], createElement: () => ({}) }
  });
  return { nodes, receive };
}

test('missing bridge disables nearby actions', () => {
  const { nodes } = screen();
  for (const id of ['share', 'find', 'send', 'stop']) assert.ok(nodes[id].disabled);
});

test('denied permission offers another attempt', async () => {
  const { nodes } = screen({ async startDiscovery() { throw Error('Permission denied'); } });
  await nodes.find.onclick();
  assert.equal(nodes.status.textContent, 'Permission denied');
  assert.equal(nodes.find.disabled, false);
  assert.equal(nodes.send.disabled, true);
});

test('connection, unicode byte limit, received notice, disconnect', async () => {
  const { nodes, receive } = screen({ async startAdvertising() {}, async stop() {} });
  await nodes.share.onclick();
  assert.ok(nodes.send.disabled);
  receive({ kind: 'connected', message: 'Connected' });
  nodes.notice.value = '📢'.repeat(300);
  nodes.notice.oninput();
  assert.equal(nodes.send.disabled, false);
  nodes.notice.value += 'a';
  nodes.notice.oninput();
  assert.equal(nodes.send.disabled, true);
  receive({ kind: 'notice', message: '<b>Room 4</b>' });
  assert.equal(nodes.inbox.children[0].textContent, '<b>Room 4</b>');
  await nodes.stop.onclick();
  assert.equal(nodes.share.disabled, false);
});

test('failed send preserves the draft for retry', async () => {
  const { nodes, receive } = screen({ async send() { throw Error('Transfer failed'); } });
  receive({ kind: 'connected', message: 'Connected' });
  nodes.notice.value = 'Room 4';
  await nodes.send.onclick();
  assert.equal(nodes.notice.value, 'Room 4');
  assert.equal(nodes.status.textContent, 'Transfer failed');
  assert.equal(nodes.send.disabled, false);
});

test('late send completion cannot overwrite disconnect or clear draft', async () => {
  let complete;
  const { nodes, receive } = screen({ send: () => new Promise(resolve => { complete = resolve; }) });
  receive({ kind: 'connected', message: 'Connected' });
  nodes.notice.value = 'Library';
  const pending = nodes.send.onclick();
  receive({ kind: 'ended', message: 'Disconnected' });
  complete();
  await pending;
  assert.equal(nodes.status.textContent, 'Disconnected');
  assert.equal(nodes.notice.value, 'Library');
  assert.ok(nodes.send.disabled);
});
