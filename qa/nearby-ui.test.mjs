import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

const source = readFileSync(new URL('../app/www/notices.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../app/www/index.html', import.meta.url), 'utf8');

function element() {
  return {
    value: '', disabled: false, hidden: false, textContent: '', children: [],
    parent: null, dataset: {}, attributes: {},
    addEventListener(type, listener) { this['on' + type] = listener; },
    setAttribute(name, value) { this.attributes[name] = String(value); },
    getAttribute(name) { return this.attributes[name] ?? null; },
    append(...items) { for (const item of items) { item.parent = this; this.children.push(item); } },
    prepend(item) { item.parent = this; this.children.unshift(item); },
    get lastElementChild() { return this.children[this.children.length - 1]; },
    remove() {
      if (!this.parent) return;
      const index = this.parent.children.indexOf(this);
      if (index >= 0) this.parent.children.splice(index, 1);
    }
  };
}

function screen(plugin, { dark = false, stored = null } = {}) {
  const nodes = Object.fromEntries(Array.from(html.matchAll(/id="([^"]+)"/g),
    ([, id]) => [id, element()]));
  const documentElement = element();
  const store = new Map();
  if (stored) store.set('radx-theme', stored);
  const localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)); }
  };
  let receive;
  if (plugin) plugin.addListener = (_, listener) => { receive = listener; };
  runInNewContext(source, {
    TextEncoder,
    window: {
      Capacitor: { Plugins: { Nearby: plugin } },
      matchMedia: () => ({ matches: dark })
    },
    document: {
      documentElement,
      getElementById: id => nodes[id],
      createElement: () => element(),
      addEventListener: (type, listener) => {
        if (type === 'DOMContentLoaded') listener();
      }
    },
    localStorage
  });
  return { nodes, receive, documentElement, store };
}

test('missing bridge disables nearby actions', () => {
  const { nodes } = screen();
  for (const id of ['share', 'find', 'send', 'stop']) assert.ok(nodes[id].disabled);
});

test('theme follows the system preference until toggled', () => {
  const light = screen({});
  assert.equal(light.documentElement.dataset.theme, 'light');
  assert.equal(light.nodes.theme.getAttribute('aria-checked'), 'false');
  assert.equal(light.nodes['theme-label'].textContent, 'Light');

  const dark = screen({}, { dark: true });
  assert.equal(dark.documentElement.dataset.theme, 'dark');
  assert.equal(dark.nodes.theme.getAttribute('aria-checked'), 'true');
  assert.equal(dark.nodes['theme-label'].textContent, 'Dark');
});

test('theme toggle flips the mode and is remembered', () => {
  const { nodes, documentElement, store } = screen({});
  nodes.theme.onclick();
  assert.equal(documentElement.dataset.theme, 'dark');
  assert.equal(nodes.theme.getAttribute('aria-checked'), 'true');
  assert.equal(nodes['theme-label'].textContent, 'Dark');
  assert.equal(store.get('radx-theme'), 'dark');

  nodes.theme.onclick();
  assert.equal(documentElement.dataset.theme, 'light');
  assert.equal(nodes['theme-label'].textContent, 'Light');
  assert.equal(store.get('radx-theme'), 'light');
});

test('a saved theme wins over the system preference', () => {
  const { documentElement, nodes } = screen({}, { dark: true, stored: 'light' });
  assert.equal(documentElement.dataset.theme, 'light');
  assert.equal(nodes.theme.getAttribute('aria-checked'), 'false');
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
  assert.equal(nodes.count.textContent, '1200 / 1200 bytes');
  nodes.notice.value += 'a';
  nodes.notice.oninput();
  assert.equal(nodes.send.disabled, true);
  assert.equal(nodes.count.textContent, '1201 / 1200 bytes');
  assert.equal(nodes.count.dataset.over, 'true');
  receive({ kind: 'notice', message: '<b>Room 4</b>' });
  const row = nodes.inbox.children[0];
  assert.equal(row.children[0].textContent, '<b>Room 4</b>');
  assert.equal(row.children[1].textContent, 'Nearby phone · received');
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
