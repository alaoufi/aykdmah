// Is this account's app really on a screen right now? (AYK-125, AYK-561)
// A message is not also sent as a phone alert while the app is on screen, because the app shows it there with
// its own tone. The app says «on screen» over its live connection, but that word can be stale: an app that was
// closed or lost its network still looks connected for up to a minute, and the alert was then skipped
// (the owner: «ضروري يصله تنبيه»). So an app that can answer is asked, and only an answer counts; one that
// does not answer within a few seconds is not on screen. An older app that cannot answer is trusted as before.
const PROBE_MS = 3000;

function ask(socket, ms) {
  return new Promise((resolve) => {
    let done = false;
    // Asked through the server's view of the connection, the answer comes back as a list (one per connection).
    const finish = (value) => { if (!done) { done = true; resolve(Array.isArray(value) ? value.some(v => v === true) : value === true); } };
    const timer = setTimeout(() => finish(false), ms + 500);
    try {
      socket.timeout(ms).emit('app:probe', (err, visible) => { clearTimeout(timer); finish(err ? false : visible); });
    } catch (_) { clearTimeout(timer); finish(false); }
  });
}

async function onScreen(io, userId, { probeMs = PROBE_MS } = {}) {
  if (!io) return false;
  try {
    const claiming = (await io.in(`user:${userId}`).fetchSockets()).filter(s => s.data?.visible === true);
    if (!claiming.length) return false;
    if (claiming.some(s => s.data?.canProbe !== true)) return true;
    return (await Promise.all(claiming.map(s => ask(s, probeMs)))).some(Boolean);
  } catch (_) { return false; }
}

module.exports = { onScreen };
