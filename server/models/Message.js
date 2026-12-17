const { query, queryOne, transaction } = require('../config/database');
const { assertMarketplaceWriteAccess } = require('../middleware/verificationPolicy');
const { validateChatMessage } = require('../utils/chatMessageValidation');
const Conversation = require('./Conversation');

async function createOnConnection({ conversation_id, sender_id, content, message_type = 'text',
                        reply_to_id = null, files = [],
                        latitude = null, longitude = null, accuracy_m = null }, conn) {
    await Conversation.assertCanSend(conversation_id, sender_id, conn);
    const [participants] = await conn.query(`SELECT cp.id FROM conversation_participants cp JOIN users u ON u.id = cp.user_id
      WHERE cp.conversation_id = ? AND cp.user_id = ? AND u.deleted_at IS NULL AND u.is_active = 1 AND u.is_blocked = 0
      FOR SHARE OF cp, u`, [conversation_id, sender_id]);
    if (!participants.length) throw Object.assign(new Error('Forbidden conversation'), { status: 403 });
    await assertMarketplaceWriteAccess(sender_id, { query: async (sql, params) => (await conn.query(sql, params))[0] });
    validateChatMessage({ content, message_type, files });
    if (message_type === 'location' && (!Number.isFinite(Number(latitude)) || !Number.isFinite(Number(longitude))
        || latitude == null || longitude == null || Number(latitude) < -90 || Number(latitude) > 90
        || Number(longitude) < -180 || Number(longitude) > 180
        || (accuracy_m != null && (!Number.isSafeInteger(Number(accuracy_m)) || Number(accuracy_m) < 0 || Number(accuracy_m) > 100000)))) {
      throw Object.assign(new Error('Invalid location'), { status: 400 });
    }
    if (reply_to_id) {
      const [replies] = await conn.query('SELECT id FROM messages WHERE id = ? AND conversation_id = ? AND deleted_at IS NULL', [reply_to_id, conversation_id]);
      if (!replies.length) throw Object.assign(new Error('Invalid reply message'), { status: 400 });
    }
    const [result] = await conn.execute(
      `INSERT INTO messages
        (conversation_id, sender_id, content, message_type, reply_to_id,
         latitude, longitude, accuracy_m)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [conversation_id, sender_id, content || null, message_type, reply_to_id,
       latitude, longitude, accuracy_m]
    );
    const messageId = result.insertId;

    if (Array.isArray(files) && files.length) {
      const values = files.map(f => [messageId, f.file_url, f.file_name, f.file_type, f.file_size, f.duration_seconds ?? null]);
      await conn.query(
        `INSERT INTO message_files (message_id, file_url, file_name, file_type, file_size, duration_seconds) VALUES ${values.map(() => '(' + Array(6).fill('?').join(', ') + ')').join(', ')}`,
        values.flat()
      );
    }
    await conn.execute(
      'UPDATE conversations SET last_message_id = ?, last_message_at = CURRENT_TIMESTAMP WHERE id = ?',
      [messageId, conversation_id]
    );
    return messageId;
}

async function create(data, { connection } = {}) {
  return connection ? createOnConnection(data,connection) : transaction(conn => createOnConnection(data,conn));
}

async function getForwardReceipt(senderId, operationId, targetId) {
  return queryOne('SELECT fingerprint, message_ids FROM chat_forward_receipts WHERE sender_id = ? AND operation_id = ? AND target_conversation_id = ?', [senderId,operationId,targetId]);
}

// A receipt and every copy for one target commit together. An interrupted HTTP
// response can safely replay the same operation after a process restart.
async function forwardToTarget({sourceId,targetId,senderId,operationId,fingerprint,messages}) {
  return transaction(async conn => {
    await conn.query('SELECT pg_advisory_xact_lock(hashtext(?))', [`chat-forward:${senderId}:${operationId}`]);
    const [[previous]] = await conn.query('SELECT fingerprint FROM chat_forward_receipts WHERE sender_id = ? AND operation_id = ? LIMIT 1', [senderId,operationId]);
    if (previous && previous.fingerprint !== fingerprint) throw Object.assign(new Error('Forward operation changed'),{status:409});
    const [[receipt]] = await conn.query('SELECT message_ids FROM chat_forward_receipts WHERE sender_id = ? AND operation_id = ? AND target_conversation_id = ?', [senderId,operationId,targetId]);
    if (receipt) return {messageIds:typeof receipt.message_ids === 'string' ? JSON.parse(receipt.message_ids) : receipt.message_ids,replayed:true};
    await Conversation.assertCanRead(sourceId,senderId,conn);
    const ids = messages.map(message => Number(message.id));
    const [sources] = await conn.query(`SELECT id FROM messages WHERE id IN (${ids.map(()=>'?').join(',')}) AND sender_id = ? AND conversation_id = ? AND deleted_at IS NULL ORDER BY id FOR SHARE`, [...ids,senderId,sourceId]);
    if (sources.length !== ids.length) throw Object.assign(new Error('Forward source unavailable'),{status:404});
    const messageIds=[];
    for (const message of messages) {
      const files=(message.files||[]).map(({file_url,file_name,file_type,file_size,duration_seconds})=>({file_url,file_name,file_type,file_size,duration_seconds}));
      messageIds.push(await create({conversation_id:targetId,sender_id:senderId,content:message.content,message_type:message.message_type,files},{connection:conn}));
    }
    await conn.execute('INSERT INTO chat_forward_receipts (sender_id,operation_id,target_conversation_id,fingerprint,message_ids) VALUES (?,?,?,?,?)',[senderId,operationId,targetId,fingerprint,JSON.stringify(messageIds)]);
    return {messageIds,replayed:false};
  });
}

async function findById(id) {
  const msg = await queryOne(
    `SELECT m.*, u.full_name AS sender_name, u.avatar AS sender_avatar, u.role AS sender_role,
            ru.full_name AS reply_sender_name, ru.id AS reply_sender_id, ru.role AS reply_sender_role,
            rm.content AS reply_content, rm.message_type AS reply_type
     FROM messages m
     JOIN users u ON m.sender_id = u.id
      LEFT JOIN messages rm ON m.reply_to_id = rm.id AND rm.conversation_id = m.conversation_id AND rm.deleted_at IS NULL
     LEFT JOIN users ru ON rm.sender_id = ru.id
     WHERE m.id = ? AND m.deleted_at IS NULL`,
    [id]
  );
  if (!msg) return null;
  msg.files = await query('SELECT * FROM message_files WHERE message_id = ?', [id]);
  return msg;
}

async function getSenderId(id) {
  const row = await queryOne(
    'SELECT sender_id, conversation_id FROM messages WHERE id = ? AND deleted_at IS NULL',
    [id]
  );
  return row || null;
}

// includeDeleted: administrators reviewing a dispute also see messages their author deleted.
// One conversation, or (AYK-365) all the conversations of two people, as one timeline by message id.
// viewerId (AYK-381, as in WhatsApp): a message its author deleted for everyone stays in its place as
// «حُذفت هذه الرسالة», with nothing of what it said; one the viewer deleted for themselves is left out.
async function listByConversation(conversationId, { beforeId = null, afterId = null, limit = 50, includeDeleted = false, viewerId = null } = {}) {
  // A dispute is read whole (AYK-381: it was cut at 100 messages although 500 were asked for).
  limit = Math.max(1, Math.min(includeDeleted ? 2000 : 100, Number.parseInt(limit, 10) || 50));
  const viewer = Number.isSafeInteger(Number(viewerId)) && Number(viewerId) > 0 ? Number(viewerId) : null;
  const conversationIds = (Array.isArray(conversationId) ? conversationId : [conversationId]).map(Number).filter(Number.isSafeInteger);
  const params = [...conversationIds];
  let beforeSql = '';
  if (beforeId) {
    beforeSql = 'AND m.id < ?';
    params.push(beforeId);
  }
  // Only what came after the last message on screen (AYK-231): the catch-up after a reconnect.
  if (afterId) {
    beforeSql += ' AND m.id > ?';
    params.push(afterId);
  }
  params.push(Number(limit));

  const messages = await query(
    `SELECT m.*, u.full_name AS sender_name, u.avatar AS sender_avatar, u.role AS sender_role,
            ru.full_name AS reply_sender_name, ru.id AS reply_sender_id, ru.role AS reply_sender_role,
            rm.content AS reply_content, rm.message_type AS reply_type,
            mc.request_id AS request_id, mr.title AS request_title
     FROM messages m
     JOIN users u ON m.sender_id = u.id
      LEFT JOIN messages rm ON m.reply_to_id = rm.id AND rm.conversation_id = m.conversation_id AND rm.deleted_at IS NULL
     LEFT JOIN users ru ON rm.sender_id = ru.id
     LEFT JOIN conversations mc ON mc.id = m.conversation_id
     LEFT JOIN requests mr ON mr.id = mc.request_id
     WHERE m.conversation_id IN (${conversationIds.map(() => '?').join(', ')})
       ${includeDeleted || viewer ? '' : 'AND m.deleted_at IS NULL'}
       ${viewer ? `AND NOT EXISTS (SELECT 1 FROM message_hidden mh WHERE mh.message_id = m.id AND mh.user_id = ${viewer})` : ''}
       ${beforeSql}
     ORDER BY m.id DESC LIMIT ?`,
    params
  );
  if (!messages.length) return [];

  const ids = messages.map(m => m.id);
  const files = await query(
    `SELECT * FROM message_files WHERE message_id IN (${ids.map(() => '?').join(',')})`,
    ids
  );
  const byMsg = {};
  for (const f of files) {
    if (!byMsg[f.message_id]) byMsg[f.message_id] = [];
    byMsg[f.message_id].push(f);
  }
  for (const m of messages) m.files = byMsg[m.id] || [];
  // For the two people, a deleted message keeps only its place, sender and time.
  if (viewer && !includeDeleted) for (const m of messages) if (m.deleted_at) blankDeleted(m);
  return messages.reverse();
}

function blankDeleted(m) {
  Object.assign(m, {
    deleted: true, content: null, latitude: null, longitude: null, accuracy_m: null, files: [],
    reply_to_id: null, reply_content: null, reply_type: null, reply_sender_name: null, reply_sender_id: null, reply_sender_role: null,
    is_edited: 0, edited_at: null,
  });
  return m;
}

// The sender and conversation of a message, deleted or not (to hide it for oneself).
async function getMeta(id) {
  return (await queryOne('SELECT id, sender_id, conversation_id, deleted_at FROM messages WHERE id = ?', [id])) || null;
}

// «حذف لدي» (AYK-381): off this person's screen only.
async function hideFor(messageId, userId) {
  await query('INSERT INTO message_hidden (message_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING', [messageId, userId]);
}

async function markRead(messageId) {
  await query('UPDATE messages SET is_read = 1, read_at = CURRENT_TIMESTAMP WHERE id = ?', [messageId]);
}

async function softDelete(id) {
  await query('UPDATE messages SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?', [id]);
}

async function searchInConversation(conversationId, q, { limit = 30, beforeId = null, viewerId = null } = {}) {
  const viewer = Number.isSafeInteger(Number(viewerId)) && Number(viewerId) > 0 ? Number(viewerId) : null;
  const ids = (Array.isArray(conversationId) ? conversationId : [conversationId]).map(Number).filter(Number.isSafeInteger);
  return query(
    `SELECT m.id, m.conversation_id, m.content, m.message_type, m.created_at, m.sender_id,
            u.full_name AS sender_name, u.role AS sender_role
     FROM messages m JOIN users u ON m.sender_id = u.id
     WHERE m.conversation_id IN (${ids.map(() => '?').join(', ')}) AND m.deleted_at IS NULL
       ${viewer ? `AND NOT EXISTS (SELECT 1 FROM message_hidden mh WHERE mh.message_id = m.id AND mh.user_id = ${viewer})` : ''}
       AND ${require('../utils/searchFold').foldSql('m.content')} LIKE ? AND (?::bigint IS NULL OR m.id < ?)
     ORDER BY m.id DESC LIMIT ?`,
    // AYK-566: the site's one way to search (ة/ه, أ/ا, ي/ى, التشكيل…).
    [...ids, `%${require('../utils/searchFold').likeEscape(require('../utils/searchFold').foldText(q))}%`, beforeId, beforeId, Number(limit)]
  );
}

// Messages to this reader that reached their phone: their app connected (AYK-122). The sender
// is told which ones, so ✓ becomes a grey ✓✓; read ones turn blue later as before.
async function markDelivered(io, readerId, conversationId = null) {
  const rows = await query(`UPDATE messages SET delivered_at = CURRENT_TIMESTAMP
    WHERE delivered_at IS NULL AND is_read = 0 AND deleted_at IS NULL AND sender_id <> ?
      AND conversation_id IN (SELECT conversation_id FROM conversation_participants WHERE user_id = ?)
      ${conversationId ? 'AND conversation_id = ?' : ''}
    RETURNING id, conversation_id`, conversationId ? [readerId, readerId, conversationId] : [readerId, readerId]);
  const byConversation = new Map();
  for (const row of rows || []) {
    const list = byConversation.get(row.conversation_id) || [];
    list.push(Number(row.id));
    byConversation.set(row.conversation_id, list);
  }
  const { emitConversation } = require('../utils/conversationEvents');
  for (const [id, ids] of byConversation) {
    await emitConversation(io, id, 'chat:delivered', { conversationId: Number(id), ids });
  }
}

module.exports = {
  create, forwardToTarget, getForwardReceipt, findById, listByConversation, markRead, softDelete, getMeta, hideFor, blankDeleted,
  getSenderId, searchInConversation, markDelivered };
