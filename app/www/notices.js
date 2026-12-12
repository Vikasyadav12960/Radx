'use strict';

document.addEventListener('DOMContentLoaded', () => {
  const byId = id => document.getElementById(id);
  const nearby = window.Capacitor?.Plugins?.Nearby;
  const root = document.documentElement;
  const theme = byId('theme');
  const themeLabel = byId('theme-label');
  const share = byId('share');
  const find = byId('find');
  const stop = byId('stop');
  const input = byId('notice');
  const send = byId('send');
  const status = byId('status');
  const inbox = byId('inbox');
  const empty = byId('empty');
  const count = byId('count');
  const THEME_KEY = 'radx-theme';

  let phase = 'idle';
  let sending = false;
  let generation = 0;

  const storedTheme = () => {
    try {
      const value = localStorage.getItem(THEME_KEY);
      return value === 'dark' || value === 'light' ? value : null;
    } catch {
      return null;
    }
  };
  const systemDark = window.matchMedia?.('(prefers-color-scheme: dark)')?.matches === true;
  let mode = storedTheme() || (systemDark ? 'dark' : 'light');

  function paintTheme() {
    root.dataset.theme = mode;
    theme.setAttribute('aria-checked', String(mode === 'dark'));
    themeLabel.textContent = mode === 'dark' ? 'Dark' : 'Light';
  }

  function bytes() {
    return new TextEncoder().encode(input.value).length;
  }

  function render() {
    const active = phase === 'starting' || phase === 'waiting' || phase === 'connected';
    const size = bytes();
    share.disabled = find.disabled = !nearby || active;
    stop.disabled = !['waiting', 'connected'].includes(phase);
    send.disabled = sending || phase !== 'connected' || !input.value.trim() || size > 1200;
    count.textContent = size + ' / 1200 bytes';
    count.dataset.over = String(size > 1200);
  }

  function setState(next, message) {
    phase = next;
    status.textContent = message;
    render();
  }

  function addNotice(who, message, delivery) {
    const row = document.createElement('li');
    row.className = 'notice';
    const text = document.createElement('span');
    text.className = 'notice-text';
    text.textContent = message;
    const meta = document.createElement('span');
    meta.className = 'notice-meta';
    meta.textContent = who + ' · ' + delivery;
    row.append(text, meta);
    inbox.prepend(row);
    empty.hidden = inbox.children.length > 0;
    while (inbox.children.length > 100) inbox.lastElementChild.remove();
  }

  function onEvent(event) {
    if (!event || typeof event.kind !== 'string') return;
    if (event.kind === 'connected') setState('connected', event.message || 'Connected');
    else if (event.kind === 'notice') addNotice('Nearby phone', event.message || '', 'received');
    else if (event.kind === 'status') status.textContent = event.message || 'Transfer status changed';
    else if (event.kind === 'ended') {
      generation++;
      setState('idle', event.message || 'Session ended');
    }
  }

  async function start(method) {
    if (!nearby || phase !== 'idle') return;
    const current = ++generation;
    setState('starting', method === 'startAdvertising' ? 'Requesting permission and starting Share…' : 'Requesting permission and starting Find…');
    try {
      await nearby[method]({});
      if (current === generation && phase === 'starting') setState('waiting', 'Waiting for the other phone…');
    } catch (error) {
      if (current === generation) setState('idle', error?.message || 'Could not start nearby connection');
    }
  }

  theme.addEventListener('click', () => {
    mode = mode === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(THEME_KEY, mode); } catch { /* storage can be unavailable */ }
    paintTheme();
  });

  share.addEventListener('click', () => start('startAdvertising'));
  find.addEventListener('click', () => start('startDiscovery'));
  input.addEventListener('input', render);

  stop.addEventListener('click', async () => {
    if (!nearby) return;
    generation++;
    setState('starting', 'Disconnecting…');
    try {
      await nearby.stop({});
      setState('idle', 'Ready to connect');
    } catch (error) {
      setState('idle', error?.message || 'Could not disconnect');
    }
  });

  send.addEventListener('click', async () => {
    const text = input.value.trim();
    if (!nearby || phase !== 'connected' || !text || sending) return;
    const session = generation;
    sending = true;
    render();
    try {
      await nearby.send({ text });
      if (session !== generation) return;
      addNotice('You', text, 'sent');
      if (input.value.trim() === text) input.value = '';
      status.textContent = 'Notice sent to the connected phone';
    } catch (error) {
      if (session === generation) status.textContent = error?.message || 'Notice could not be sent. Try again.';
    } finally {
      sending = false;
      render();
    }
  });

  paintTheme();
  if (nearby) {
    nearby.addListener('event', onEvent);
    setState('idle', 'Ready to connect');
  } else {
    setState('idle', 'Nearby connection is unavailable in this app build');
  }
});
