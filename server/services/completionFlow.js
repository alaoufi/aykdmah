// AYK-525 (the owner's agreement steps): the requester agrees (the request becomes «assigned»), the provider accepts (it becomes
// «in_progress»), then the site asks the requester every day whether the work is done. After two unanswered days it asks the
// provider instead; when the provider says yes the requester has two days to confirm or object, and silence counts as done.
// Every message goes to its reader in the reader's own language (users.ui_lang). Nothing here deletes anything: the chat stays open.
const { query, queryOne } = require('../config/database');
const notificationService = require('./notificationService');
const { translate } = require('../utils/i18n');
const logger = require('../utils/logger');
const adminVoice = require('./adminVoice');

const DAY = 24 * 60 * 60 * 1000;
const CLIENT_ASKS = 2;       // unanswered days before the provider is asked
const PROVIDER_ASKS = 5;     // after this many unanswered days the site stops asking
const EVERY = 5 * 60 * 1000;

const person = async id => {
  const row = await queryOne('SELECT id, full_name, ui_lang FROM users WHERE id = ?', [id]).catch(() => null);
  return { id, name: row?.full_name || '', lang: row?.ui_lang || 'ar' };
};

// Tell one person, in their language (the notice also reaches the phone: see PHONE_TYPES).
async function tell(userId, type, titleKey, bodyKey, request, nameOf) {
  const who = await person(userId);
  const vars = { title: request.title || '', name: nameOf(who.lang) };
  const link = `/requests/${request.id}`;
  // From the administration (AYK-531): a message in the person's thread with the administration, and the notice that opens the request.
  await adminVoice.adminSays(userId, request.id, `${translate(who.lang, titleKey)}\n${translate(who.lang, bodyKey, vars)}`).catch(() => {});
  await notificationService.notifyUser(userId, { type, title: translate(who.lang, titleKey), body: translate(who.lang, bodyKey, vars), link, data: { request_id: request.id } });
}

// The requester's name is never shown to the provider (AYK-142): they see the word «requester» in their language.
const requesterWord = lang => translate(lang, 'requester_label');

async function providerAccepted(request, now = Date.now()) {
  // AYK-580: the provider said yes to the agreement: that is his own part in the request (it earns the review).
  await query('UPDATE offers SET started_by = provider_id WHERE request_id = ? AND provider_id = ?', [request.id, request.assigned_provider_id]).catch(() => {});
  await query("UPDATE requests SET flow_step = 'ask_client', flow_asks = 0, flow_next_at = ? WHERE id = ?", [new Date(now + DAY), request.id]);
  const provider = await person(request.assigned_provider_id);
  await tell(request.client_id, 'request_flow_started', 'flow_started_title', 'flow_started_body', request, () => provider.name);
}

async function proposeToProvider(request, clientName) {
  await tell(request.assigned_provider_id, 'offer_accepted', 'flow_agree_title', 'flow_agree_body', request, lang => requesterWord(lang) || clientName);
}

// The work is finished: thank both and open the ratings. The chat is left alone.
async function finished(request) {
  await query('UPDATE requests SET flow_step = NULL, flow_next_at = NULL, flow_asks = 0 WHERE id = ?', [request.id]);
  const provider = await person(request.assigned_provider_id);
  const client = await person(request.client_id);
  await tell(request.client_id, 'request_completed', 'flow_done_client_title', 'flow_done_client_body', request, () => provider.name);
  await tell(request.assigned_provider_id, 'request_completed', 'flow_done_provider_title', 'flow_done_provider_body', request, lang => requesterWord(lang) || client.name);
}

async function complete(request) {
  const Request = require('../models/Request');
  const admin = { id: request.client_id, role: 'client' };
  await Request.updateStatus(request.id, 'completed', { actor: admin });
  await finished(request);
}

// POST answer: 'yes' | 'no' from the person the current step is asking.
async function answer(request, user, said, now = Date.now(), reason = '') {
  const step = request.flow_step;
  const isClient = Number(user.id) === Number(request.client_id);
  const isProvider = Number(user.id) === Number(request.assigned_provider_id);
  if (request.status !== 'in_progress') return { ok: false, reason: 'not_in_progress' };
  if (said === 'yes' && isClient && ['ask_client', 'await_client_confirm', 'ask_provider'].includes(step || 'ask_client')) { await complete(request); return { ok: true, status: 'completed' }; }
  if (said === 'yes' && isProvider && step !== 'await_client_confirm') {
    await query("UPDATE requests SET flow_step = 'await_client_confirm', flow_asks = 0, flow_next_at = ? WHERE id = ?", [new Date(now + 2 * DAY), request.id]);
    const provider = await person(request.assigned_provider_id);
    await tell(request.client_id, 'request_flow_confirm', 'flow_confirm_title', 'flow_confirm_body', request, () => provider.name);
    return { ok: true, status: 'await_client_confirm' };
  }
  if (said === 'no' && (isClient || isProvider)) {
    // «What is blocking it?» (AYK-531): the answer is required, kept in the thread with the administration and sent to it.
    const why = String(reason || '').trim();
    if (why.length < 3) return { ok: false, reason: 'reason_required' };
    await adminVoice.ask(user.id, request.id, 'flow_blocked_question', { title: request.title || '' });
    await adminVoice.userSays(user.id, request.id, why, { title: 'مشاكل تعيق التنفيذ' });
    const next = isClient ? 'ask_client' : 'ask_provider';
    await query('UPDATE requests SET flow_step = ?, flow_asks = 0, flow_next_at = ? WHERE id = ?', [next, new Date(now + DAY), request.id]);
    return { ok: true, status: next };
  }
  return { ok: false, reason: 'not_your_question' };
}

// Every few minutes: ask whoever is due. A row is claimed first so two server copies never send twice.
async function tick(now = new Date()) {
  const due = await query(`SELECT * FROM requests WHERE status = 'in_progress' AND deleted_at IS NULL AND flow_step IS NOT NULL
    AND flow_next_at <= ? ORDER BY flow_next_at LIMIT 100`, [now]);
  let handled = 0;
  for (const request of due) {
    const claimed = await query('UPDATE requests SET flow_next_at = ? WHERE id = ? AND flow_next_at <= ?', [new Date(now.getTime() + DAY), request.id, now]);
    if (!claimed.affectedRows) continue;
    handled += 1;
    const provider = await person(request.assigned_provider_id);
    const client = await person(request.client_id);
    if (request.flow_step === 'await_client_confirm') { await complete(request); continue; }
    if (request.flow_step === 'ask_client') {
      if (request.flow_asks >= CLIENT_ASKS) {
        await query("UPDATE requests SET flow_step = 'ask_provider', flow_asks = 1, flow_next_at = ? WHERE id = ?", [new Date(now.getTime() + DAY), request.id]);
        await tell(request.assigned_provider_id, 'request_flow_ask', 'flow_ask_provider_title', 'flow_ask_provider_body', request, lang => requesterWord(lang));
      } else {
        await query('UPDATE requests SET flow_asks = flow_asks + 1 WHERE id = ?', [request.id]);
        await tell(request.client_id, 'request_flow_ask', 'flow_ask_client_title', 'flow_ask_client_body', request, () => provider.name);
      }
      continue;
    }
    if (request.flow_step === 'ask_provider') {
      if (request.flow_asks >= PROVIDER_ASKS) { await query('UPDATE requests SET flow_step = NULL, flow_next_at = NULL WHERE id = ?', [request.id]); continue; }
      await query('UPDATE requests SET flow_asks = flow_asks + 1 WHERE id = ?', [request.id]);
      await tell(request.assigned_provider_id, 'request_flow_ask', 'flow_ask_provider_title', 'flow_ask_provider_body', request, lang => requesterWord(lang));
    }
  }
  return handled;
}

let timer = null;
function start() {
  if (timer || process.env.NODE_ENV === 'test') return;
  timer = setInterval(() => { tick().catch(err => logger.warn('Completion flow failed:', err.message)); }, EVERY);
  timer.unref();
}

module.exports = { providerAccepted, proposeToProvider, finished, answer, tick, start };
