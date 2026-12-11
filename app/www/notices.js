'use strict';
const byId = id => document.getElementById(id);
const nearby = window.Capacitor?.Plugins?.Nearby;
let phase = 'idle';
let sending = false;
let generation = 0;

function render() {
  byId('share').disabled = byId('find').disabled = !nearby || phase !== 'idle';
  byId('stop').disabled = !['waiting', 'connected'].includes(phase);
  const value = byId('notice').value;
  byId('send').disabled = sending || phase !== 'connected' || !value.trim() ||
    new TextEncoder().encode(value).length > 1200;
}
function state(next, message) {
  phase = next;
  byId('status').textContent = message;
  render();
}
function received({kind, message}) {
  if (kind === 'ended') { generation++; state('idle', message); }
  else if (kind === 'connected') state('connected', message);
  else if (kind === 'status') byId('status').textContent = message;
  else if (kind === 'notice') {
    const row = document.createElement('li');
    row.textContent = message;
    const inbox = byId('inbox');
    inbox.prepend(row);
    if (inbox.children.length > 100) inbox.lastElementChild.remove();
    byId('empty').hidden = true;
  }
}
async function start(method) {
  const session = ++generation;
  state('starting', 'Starting nearby connection…');
  try {
    await nearby[method]({});
    if (generation === session && phase === 'starting') state('waiting', 'Waiting for the other phone…');
  } catch (error) { if (session === generation) state('idle', error.message); }
}
byId('share').onclick = () => start('startAdvertising');
byId('find').onclick = () => start('startDiscovery');
byId('notice').oninput = render;
byId('stop').onclick = async () => {
  generation++;
  state('stopping', 'Disconnecting…');
  try { await nearby.stop({}); state('idle', 'Disconnected'); }
  catch (error) { state('waiting', error.message); }
};
byId('send').onclick = async () => {
  const session = generation;
  const text = byId('notice').value;
  sending = true;
  render();
  try {
    await nearby.send({text});
    if (session === generation) {
      if (byId('notice').value === text) byId('notice').value = '';
      byId('status').textContent = 'Notice submitted for transfer';
    }
  } catch (error) { if (session === generation) byId('status').textContent = error.message; }
  finally { sending = false; render(); }
};
if (nearby) nearby.addListener('event', received);
else byId('status').textContent = 'Open RADX on an Android phone to connect.';
render();
