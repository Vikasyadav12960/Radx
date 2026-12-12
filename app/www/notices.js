'use strict';

document.addEventListener('DOMContentLoaded', () => {
  const byId = id => document.getElementById(id);
  const nearby = window.Capacitor?.Plugins?.Nearby;
  const share = byId('share');
  const find = byId('find');
  const stop = byId('stop');
  const input = byId('notice');
  const send = byId('send');
  const status = byId('status');
  const inbox = byId('inbox');
  const empty = byId('empty');

  let phase = 'idle';
  let sending = false;
  let generation = 0;

  function render() {
    const active = phase === 'starting' || phase === 'waiting' || phase === 'connected';
    share.disabled = find.disabled = !nearby || active;
    stop.disabled = !['waiting', 'connected'].includes(phase);
    send.disabled = sending || phase !== 'connected' || !input.value.trim() ||
      new TextEncoder().encode(input.value).length > 1200;
  }

  function setState(next, message) {
    phase = next;
    status.textContent = message;
    render();
  }

  function addNotice(who, message, delivery) {
    const row = document.createElement('li');
    row.textContent = who + ': ' + message + ' [' + delivery + ']';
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
    sending = true;
    render();
    try {
      await nearby.send({ text });
      addNotice('You', text, 'sent');
      if (input.value.trim() === text) input.value = '';
      status.textContent = 'Notice sent to the connected phone';
    } catch (error) {
      status.textContent = error?.message || 'Notice could not be sent. Try again.';
    } finally {
      sending = false;
      render();
    }
  });

  if (nearby) {
    nearby.addListener('event', onEvent);
    setState('idle', 'Ready to connect');
  } else {
    setState('idle', 'Nearby connection is unavailable in this app build');
  }
});
