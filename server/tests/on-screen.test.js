// AYK-561: a phone alert for a message is skipped only when an app really answers that it is on screen.
const test = require('node:test');
const assert = require('node:assert/strict');
const { onScreen } = require('../utils/onScreen');

const sock = ({ visible = true, canProbe = true, answer }) => ({
  data: { visible, canProbe },
  timeout: (ms) => ({ emit: (event, cb) => {
    assert.equal(event, 'app:probe');
    if (answer === 'silent') setTimeout(() => cb(new Error('timeout')), ms);
    else if (answer === 'never') { /* a dead connection: nothing comes back at all */ }
    else if (answer === 'throws') throw new Error('gone');
    else setTimeout(() => cb(null, [answer]), 1);
  } }),
});
const io = (sockets) => ({ in: (room) => ({ fetchSockets: async () => { assert.match(room, /^user:\d+$/); return sockets; } }) });
const opts = { probeMs: 30 };

test('no connection, or none claiming the screen: not on screen', async () => {
  assert.equal(await onScreen(null, 1), false);
  assert.equal(await onScreen(io([]), 1, opts), false);
  assert.equal(await onScreen(io([sock({ visible: false, answer: true })]), 1, opts), false);
});
test('an app that answers «visible» is on screen; «hidden» is not', async () => {
  assert.equal(await onScreen(io([sock({ answer: true })]), 1, opts), true);
  assert.equal(await onScreen(io([sock({ answer: false })]), 1, opts), false);
  assert.equal(await onScreen(io([sock({ answer: 'yes' })]), 1, opts), false);
});
test('a closed app still looking connected does not answer: the alert is sent', async () => {
  assert.equal(await onScreen(io([sock({ answer: 'silent' })]), 1, opts), false);
  assert.equal(await onScreen(io([sock({ answer: 'never' })]), 1, opts), false);
  assert.equal(await onScreen(io([sock({ answer: 'throws' })]), 1, opts), false);
});
test('two devices: one dead, one really on screen', async () => {
  assert.equal(await onScreen(io([sock({ answer: 'silent' }), sock({ answer: true })]), 1, opts), true);
});
test('an older app that cannot answer is trusted as before', async () => {
  assert.equal(await onScreen(io([sock({ canProbe: false, answer: 'never' })]), 1, opts), true);
});
test('a failing lookup is not on screen', async () => {
  assert.equal(await onScreen({ in: () => ({ fetchSockets: async () => { throw new Error('down'); } }) }, 1, opts), false);
});

// The real thing: a socket.io server and real clients, as in production (the answer arrives as a list).
test('real connections: a visible app answers, a hidden one and a silent old-style one do not', async () => {
  const http = require('node:http');
  const { Server } = require('socket.io');
  let connect;
  try { ({ io: connect } = require('../../client/node_modules/socket.io-client')); } catch (_) { return; }
  const server = http.createServer();
  const ioServer = new Server(server);
  ioServer.on('connection', (socket) => {
    socket.join('user:7');
    socket.on('app:visible', (visible, version) => { socket.data.visible = visible === true; socket.data.canProbe = Number(version) >= 2; });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const open = async (answer) => {
    const c = connect(url, { transports: ['websocket'], reconnection: false });
    await new Promise(r => c.on('connect', r));
    if (answer !== undefined) c.on('app:probe', (ack) => ack(answer));
    c.emit('app:visible', true, 2);
    await new Promise(r => setTimeout(r, 50));
    return c;
  };
  try {
    const visible = await open(true);
    assert.equal(await onScreen(ioServer, 7, { probeMs: 300 }), true);
    visible.close(); await new Promise(r => setTimeout(r, 50));
    const hidden = await open(false);
    assert.equal(await onScreen(ioServer, 7, { probeMs: 300 }), false);
    hidden.close(); await new Promise(r => setTimeout(r, 50));
    const silent = await open(undefined);
    assert.equal(await onScreen(ioServer, 7, { probeMs: 300 }), false);
    silent.close();
  } finally { ioServer.close(); server.close(); }
});
