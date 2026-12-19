import { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import CallButtons from '../components/calls/CallButtons';
import { useCall } from '../context/CallContext';
import { useParams, useNavigate, Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  listConversations, getConversation, getMessages, sendMessage, markRead,
  deleteMessage, sendLocationMessage, nudgeConversation, setUserBlocked, setConversationFavorite,
} from '../services/chatService';
import { loadMediaLimits, uploadChatFile } from '../services/mediaUpload';
import { apiError } from '../services/api';
import { useAuth } from '../hooks/useAuth';
import { useNotifications } from '../hooks/useNotifications';
import { useSocket } from '../hooks/useSocket';
import usePublicSettings, { presenceOn } from '../hooks/usePublicSettings';
import MessageBubble from '../components/chat/MessageBubble';
import ChatInput from '../components/chat/ChatInput';
import { createForwardBatchOwner } from '../utils/forwardBatch';
import ForwardPicker from '../components/chat/ForwardPicker';
import MessageSearch from '../components/chat/MessageSearch';
import ChatSettings from '../components/chat/ChatSettings';
import ChatHeaderMenu from '../components/chat/ChatHeaderMenu';
import { useChatPrefs } from '../utils/chatPrefs';
import RequestBrief from '../components/chat/RequestBrief';
import Avatar from '../components/common/Avatar';
import { LoadingState, EmptyState } from '../components/common/Spinner';
import { formatRelativeTime, formatTime, truncate, dayLabel, isSameDay } from '../utils/formatters';
import { getCurrentPosition } from '../utils/geo';
import { chime, sentTone } from '../utils/ringtone';
import { createPollingLoop } from '../utils/polling';
import { agreeRequest, saveToDirectory, contactDirectFresh } from '../services/requestService';
import { askChoice, askConfirm, askText, showAlert, showProblem } from '../components/common/AppDialog';
import AdSlot from '../components/ads/AdSlot';
import BottomNav from '../components/layout/BottomNav';
import useChatViewport from '../hooks/useChatViewport';
import { cachedConversation, cacheConversation, mergeMessages, appendMessages, updateConversationList, isTemporary } from '../utils/chatCache';
import { primeTranslations, receiveTranslation } from '../components/chat/AutoTranslation';
import { peekChatIntro, forgetChatIntro } from '../hooks/useContactIntro';

// A bold back arrow toward the start side: right in Arabic, left in English (AYK-137).
function BackArrow() {
  return (
    <svg className="back-arrow" viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor"
      strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M19 12H5M12 19l-7-7 7-7" />
    </svg>
  );
}

// A message deleted for everyone (AYK-381): its place, sender and time, nothing of what it said.
const deletedPlaceholder = m => ({ ...m, deleted: true, deleted_at: m.deleted_at || new Date().toISOString(), content: null, files: [],
  latitude: null, longitude: null, reply_to_id: null, reply_content: null, translated_text: null, translation: null });

export default function ChatPage() {
  const viewportRef = useChatViewport();
  // The saved message text size applies as soon as the chat opens (AYK-126).
  useChatPrefs();
  const { t } = useTranslation();
  const { id: activeId } = useParams();
  const { user } = useAuth();
  // Reading a chat updates the unread count on "Chats".
  const { refresh: refreshBadges } = useNotifications();
  const { socket, realtimeMode } = useSocket();
  const showPresence = presenceOn(usePublicSettings().settings); // AYK-481: the administration's switch
  const navigate = useNavigate();

  const [conversations, setConversations] = useState([]);
  const [listQuery, setListQuery] = useState('');
  const [listPage, setListPage] = useState(1);
  const [listHasNext, setListHasNext] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [focusedMessage, setFocusedMessage] = useState(null);
  const [selectedMessages, setSelectedMessages] = useState([]);
  const forwardOwner=useRef(null);
  if(!forwardOwner.current)forwardOwner.current=createForwardBatchOwner();
  const openForward=ids=>setForwarding(forwardOwner.current.open(sessionKey,ids));
  const [selectMode,setSelectMode] = useState(false);
  // Chats and their archive (AYK-044): a chat about a finished or closed request, or
  // one closed when the requester agreed with someone else, moves to the archive.
  const [searchParams, setSearchParams] = useSearchParams();
  const showArchive = searchParams.get('archive') === '1';
  // AYK-365: the server says whether the person's row (all their conversations) is archived.
  const archived = c => (typeof c.archived === 'boolean' ? c.archived : Boolean(c.request_id) && (!c.can_send || ['completed', 'closed', 'cancelled'].includes(c.request_status)));
  const [listOwnerId, setListOwnerId] = useState(null);
  const [active, setActive] = useState(null);
  // AYK-365: one chat per two people: the ids of all the conversations shown in this one.
  const pairRef = useRef(new Set());
  const [blockProblem, setBlockProblem] = useState('');
  const listMenuRef = useRef(null);
  const threadMenuRef = useRef(null);
  const [threadSettingsOpen,setThreadSettingsOpen] = useState(false);
  const [listSettingsOpen, setListSettingsOpen] = useState(false);
  const [blockDone, setBlockDone] = useState('');
  const { start: startCall } = useCall();
  const [agreeing, setAgreeing] = useState(false);
  const [activeScope, setActiveScope] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [typingUserId, setTypingUserId] = useState(null);
  const [replyTo, setReplyTo] = useState(null);
  const [sharingLocation, setSharingLocation] = useState(false);
  const endRef = useRef(null);
  const listPollRef = useRef(null);
  const messagePollRef = useRef(null);
  const typingTimerRef = useRef(null);
  const scopeRef = useRef(null);
  const firstScroll = useRef(true);
  const messagesRef = useRef([]);
  messagesRef.current = messages;
  const sessionKey = `${user?.id}:${activeId || ''}`;
  // AYK-434: the introduction a contact button kept, taken once for the conversation it opened.
  const introRef = useRef({});
  if (activeId && !introRef.current[activeId]) introRef.current[activeId] = peekChatIntro();
  useEffect(() => {
    if (!activeId || !introRef.current[activeId]) return undefined;
    // Forgotten once the composer has had time to start with it.
    const timer = setTimeout(forgetChatIntro, 3000);
    return () => clearTimeout(timer);
  }, [activeId]);
  useEffect(() => {setFocusedMessage(null);setSelectedMessages([]);forwardOwner.current.close();setForwarding(null);setSearchOpen(false);setSelectMode(false);}, [activeId,user?.id]);
  scopeRef.current = sessionKey;
  const activeReady = activeScope === sessionKey && Number(active?.id) === Number(activeId);
  const canSend = activeReady && active.can_send !== false;
  const startFreshChat = async () => {
    try {
      const fresh = await contactDirectFresh(otherParticipant.id, active.request_category_id || null);
      navigate(`/chat/${fresh.conversation_id}`);
    } catch (err) { showProblem(err); }
  };
  const canShareLocation = canSend && active.can_share_location !== false;
  const [listError, setListError] = useState(false);
  const [messageError, setMessageError] = useState(false);
  const [messageErrorScope, setMessageErrorScope] = useState(null);
  const listReady = listOwnerId === user?.id;
  const currentMessageError = messageError && messageErrorScope === sessionKey;

  const loadList = useCallback(() => listPollRef.current?.refresh(), []);
  // Searching the list waits for a pause in typing, and the old results stay until the new ones
  // arrive (AYK-231); only another account starts from an empty list.
  const [searchTerm, setSearchTerm] = useState('');
  // The owner's media limits (AYK-248) before the first attachment is chosen.
  useEffect(() => { loadMediaLimits(); }, []);
  useEffect(() => { const timer = setTimeout(() => setSearchTerm(listQuery), 300); return () => clearTimeout(timer); }, [listQuery]);
  useEffect(() => { setConversations([]); setListOwnerId(null); setLoadingList(true); }, [user?.id]);
  // AYK-496: another tab starts on its first page.
  useEffect(() => { setListPage(1); }, [showArchive]);

  useEffect(() => {
    setListError(false);
    if (!user?.id) { setLoadingList(false); return; }
    const poll = createPollingLoop(() => listConversations({q:searchTerm,page:listPage,limit:20,archived:showArchive?1:0}), {
      intervalMs: realtimeMode === 'polling' ? 10000 : null,
      onResult: (items) => {
        setConversations(items || []);
        setListHasNext(Boolean(items?.hasNext));
        setListOwnerId(user.id);
        setLoadingList(false);
        setListError(false);
      },
      onError: () => { setListOwnerId(user.id); setLoadingList(false); setListError(true); },
    });
    listPollRef.current = poll;
    return () => { poll.stop(); listPollRef.current = null; };
  }, [user?.id, realtimeMode, searchTerm, listPage, showArchive]);

  // The first chats of the list are fetched ahead (AYK-231), so opening one shows it at once.
  const prefetched = useRef(new Set());
  const prefetch = useCallback(id => {
    const key = `${user?.id}:${id}`;
    if (!user?.id || prefetched.current.has(key) || cachedConversation(user.id, id)) return;
    prefetched.current.add(key);
    Promise.all([getConversation(id), getMessages(id, { limit: 80 })])
      .then(([conv, msgs]) => { primeTranslations(msgs); if (!cachedConversation(user.id, id)) cacheConversation(user.id, id, conv, msgs); })
      .catch(() => prefetched.current.delete(key));
  }, [user?.id]);
  useEffect(() => {
    if (!listReady) return undefined;
    const timer = setTimeout(() => conversations.slice(0, 6).forEach(c => prefetch(c.id)), 400);
    return () => clearTimeout(timer);
  }, [listReady, conversations, prefetch]);

  // Read, only while the chat is on screen (AYK-231): a chat open in a background tab or on a
  // locked phone no longer turns the sender's ticks blue.
  const readTimer = useRef(null);
  const markReadSoon = useCallback(id => {
    clearTimeout(readTimer.current);
    readTimer.current = setTimeout(() => {
      if (document.visibilityState !== 'visible') return;
      markRead(id).then(() => { refreshBadges(); setConversations(rows => rows.map(c => Number(c.id) === Number(id) ? { ...c, unread_count: 0 } : c)); }).catch(() => {});
    }, 300);
  }, [refreshBadges]);

  useEffect(() => {
    setActive(null);
    setActiveScope(null);
    setMessages([]);
    setReplyTo(null);
    setSelectedMessages([]);
    forwardOwner.current.close();setForwarding(null);
    setSharingLocation(false);
    setTypingUserId(null);
    setMessageError(false);
    setMessageErrorScope(null);
    if (!activeId || !user?.id) { setLoadingMsgs(false); return; }
    const scope = `${user.id}:${activeId}`;
    firstScroll.current = true;
    // Seen before: shown at once from memory while the server is asked (AYK-231).
    const cached = !focusedMessage && cachedConversation(user.id, activeId);
    if (cached) {
      setActive(cached.conv);
      setActiveScope(scope);
      setMessages(cached.messages);
      setLoadingMsgs(false);
    } else setLoadingMsgs(true);
    const poll = createPollingLoop(
      () => Promise.all([getConversation(activeId), getMessages(activeId, { limit: 80, ...(focusedMessage ? { before: Number(focusedMessage) + 1 } : {}) })]),
      {
        // With the socket too, every 15 s: read ticks (✓✓) and missed messages after a dropped connection.
        intervalMs: realtimeMode === 'polling' ? 5000 : 15000,
        onResult: ([conv, msgs]) => {
          primeTranslations(msgs);
          pairRef.current = new Set([Number(activeId), ...((conv?.pair_ids) || []).map(Number)]);
          // Opened on an older conversation with this person that is closed: write in the open one.
          if (conv?.write_id && Number(conv.write_id) !== Number(activeId)) { navigate(`/chat/${conv.write_id}`, { replace: true }); return; }
          setActive(conv);
          setActiveScope(scope);
          // Combined with what is on screen, so a message that came live meanwhile stays.
          setMessages(prev => {
            const next = mergeMessages(prev, msgs || [], user.id);
            if (!focusedMessage) cacheConversation(user.id, activeId, conv, next);
            return next;
          });
          setLoadingMsgs(false);
          setMessageError(false);
          setMessageErrorScope(null);
          if (msgs?.some(m => m.sender_id !== user.id && !m.is_read)) markReadSoon(activeId);
        },
        onError: (error) => {
          setLoadingMsgs(false);
          setMessageError(true);
          setMessageErrorScope(scope);
          if ([403, 404].includes(error?.response?.status)) navigate('/chat', { replace: true });
        },
      },
    );
    messagePollRef.current = poll;
    return () => { poll.stop(); messagePollRef.current = null; };
  }, [activeId, user?.id, realtimeMode, navigate, markReadSoon, focusedMessage]);

  // Back on screen: what arrived while away is marked read then.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && activeId && messagesRef.current.some(m => m.sender_id !== user?.id && !m.is_read)) markReadSoon(activeId);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [activeId, user?.id, markReadSoon]);

  useEffect(() => () => {
    scopeRef.current = null;
    clearTimeout(typingTimerRef.current);
  }, []);

  useEffect(() => {
    if (!socket || !activeId) return;
    const scope = `${user?.id}:${activeId || ''}`;
    socket.emit('chat:join', Number(activeId));
    const onMessage = (msg) => {
      if (scopeRef.current !== scope) return;
      if (Number(msg.conversation_id) === Number(activeId) || pairRef.current.has(Number(msg.conversation_id))) {
        setMessages(prev => appendMessages(prev, [msg]));
        if (Number(msg.sender_id) !== Number(user?.id)) {
          markReadSoon(activeId);
          // AYK-385 (the owner: «الطرف المرسَل إليه يجيه إشعار صوتي بالرسالة»): in the chat open on
          // screen the bell stays quiet (no banner over the chat), so the tone is played here.
          if (document.visibilityState === 'visible' && window.location.pathname === `/chat/${msg.conversation_id}`) chime();
        }
      }
      // The list row moves up in place; the whole list is asked for only for a new chat.
      setConversations(rows => {
        const next = updateConversationList(rows, msg, { activeId, myId: user?.id });
        if (!next) loadList();
        return next || rows;
      });
    };
    // A message's translation, pushed as soon as the server has it (AYK-231).
    const onTranslation = payload => receiveTranslation(payload);
    // Back after a dropped connection: only what came after the last message on screen.
    const onReconnect = () => {
      if (scopeRef.current !== scope) return;
      // A new connection starts outside the chat's room: join it again («يكتب…», live location).
      socket.emit('chat:join', Number(activeId));
      const lastId = messagesRef.current.filter(m => !isTemporary(m)).reduce((max, m) => Math.max(max, Number(m.id) || 0), 0);
      getMessages(activeId, lastId ? { after: lastId, limit: 100 } : { limit: 80 })
        .then(msgs => { if (scopeRef.current === scope && msgs?.length) { primeTranslations(msgs); setMessages(prev => appendMessages(prev, msgs)); } })
        .catch(() => {});
      loadList();
    };
    socket.on('chat:translation', onTranslation);
    socket.io?.on?.('reconnect', onReconnect);
    const onTyping = (data) => {
      if (scopeRef.current !== scope) return;
      if ((Number(data.conversationId) === Number(activeId) || pairRef.current.has(Number(data.conversationId))) && data.userId !== user.id) {
        setTypingUserId(data.isTyping ? data.userId : null);
        if (data.isTyping) {
          clearTimeout(typingTimerRef.current);
          typingTimerRef.current = setTimeout(() => setTypingUserId(null), 2500);
        }
      }
    };
    const onDeleted = (payload) => {
      if (scopeRef.current !== scope) return;
      if (Number(payload.conversationId) === Number(activeId) || pairRef.current.has(Number(payload.conversationId))) {
        // AYK-381: as in WhatsApp, the message keeps its place as «حُذفت هذه الرسالة».
        setMessages(prev => prev.map(m => (m.id === payload.messageId ? deletedPlaceholder(m) : m)));
      }
    };
    const onRead = (payload) => {
      if (scopeRef.current !== scope) return;
      if ((Number(payload.conversationId) === Number(activeId) || pairRef.current.has(Number(payload.conversationId))) && payload.userId !== user.id) {
        setMessages(prev => prev.map(m =>
          m.sender_id === user.id && !m.is_read ? { ...m, is_read: 1 } : m
        ));
      }
    };
    socket.on('chat:message', onMessage);
    socket.on('chat:typing', onTyping);
    socket.on('chat:deleted', onDeleted);
    socket.on('chat:read', onRead);
    // Reached the other phone (AYK-122): ✓ becomes a grey ✓✓.
    const onDelivered = (payload) => {
      if (scopeRef.current !== scope || !(Number(payload.conversationId) === Number(activeId) || pairRef.current.has(Number(payload.conversationId)))) return;
      const ids = new Set((payload.ids || []).map(Number));
      setMessages(prev => prev.map(m => ids.has(Number(m.id)) && !m.delivered_at ? { ...m, delivered_at: new Date().toISOString() } : m));
    };
    socket.on('chat:delivered', onDelivered);
    // AYK-478 (the owner: «إذا الآخر غير متصل تُضاف آخر ظهور»): the header follows the other side live.
    const onPresence = (payload) => {
      if (scopeRef.current !== scope) return;
      const id = Number(payload?.userId);
      const mark = p => (Number(p.id) === id ? { ...p, is_online: payload.isOnline ? 1 : 0, ...(payload.isOnline ? {} : { last_seen_at: payload.lastSeenAt || new Date().toISOString() }) } : p);
      setActive(current => (current?.participants?.some(p => Number(p.id) === id) ? { ...current, participants: current.participants.map(mark) } : current));
    };
    socket.on('user:online', onPresence);
    return () => {
      socket.off('user:online', onPresence);
      socket.off('chat:translation', onTranslation);
      socket.io?.off?.('reconnect', onReconnect);
      socket.off('chat:delivered', onDelivered);
      clearTimeout(typingTimerRef.current);
      socket.emit('chat:leave', Number(activeId));
      socket.off('chat:message', onMessage);
      socket.off('chat:typing', onTyping);
      socket.off('chat:deleted', onDeleted);
      socket.off('chat:read', onRead);
    };
  }, [socket, activeId, user, loadList, markReadSoon]);

  // Opening a chat lands on its last message at once; later messages scroll smoothly.
  useEffect(() => {
    if (focusedMessage) document.getElementById(`chat-message-${focusedMessage}`)?.scrollIntoView({block:'center'});
    else if (messages.length) {
      endRef.current?.scrollIntoView(firstScroll.current ? { block: 'end' } : { behavior: 'smooth' });
      firstScroll.current = false;
    }
  }, [messages.length, messages.at(-1)?.id, typingUserId, focusedMessage]);

  // Own text and media may be forwarded to explicitly selected writable chats.
  const [forwarding, setForwarding] = useState(null);
  const [forwardNote, setForwardNote] = useState('');
  // "🔔 Remind": shown while my last message is unread (AYK-052).
  const [nudgeNote, setNudgeNote] = useState('');
  useEffect(() => { setNudgeNote(''); }, [activeId]);
  const lastMessage = messages[messages.length - 1];
  const canNudge = lastMessage && lastMessage.sender_id === user.id && !lastMessage.is_read;
  const sendNudge = async () => {
    // The sender hears the same tone the other side gets (AYK-106), so the tap is confirmed.
    try {
      const result = await nudgeConversation(activeId);
      sentTone();
      setNudgeNote(result?.reached === false ? t('chat.nudge_unreachable', { name: otherParticipant?.full_name || '' }) : t('chat.nudge_sent'));
    }
    // AYK-564: the server's reason only when it is in the reader's language (apiError); never a raw message.
    catch (err) { setNudgeNote(err?.response?.data?.localized ? apiError(err) : t('chat.nudge_failed')); }
  };
  // Sending is instant (AYK-231): the bubble shows at once with a clock, becomes ✓ when the server
  // has it, and offers «إعادة الإرسال» if it could not be sent. The box is free for the next one.
  const deliver = async (draft, scope) => {
    const { content, files, replyId, conversationId, clientId } = draft;
    const fd = new FormData();
    if (content) fd.append('content', content);
    const isVoice = files.length === 1 && files[0].type?.startsWith('audio/');
    if (isVoice) fd.append('message_type', 'voice');
    else if (files.length && !content) fd.append('message_type', 'file');
    if (replyId) fd.append('reply_to_id', String(replyId));
    fd.append('client_id', clientId);
    try {
      // AYK-248: with R2 on, each file goes from this device straight to R2 (with progress on
      // the bubble); the message then carries only their ids. Otherwise it goes in the form.
      if (files.length && (await loadMediaLimits()).direct) {
        const shares = files.map(() => 0);
        const ids = [];
        for (const [index, file] of files.entries()) {
          ids.push(await uploadChatFile(conversationId, file, {
            onProgress: share => {
              shares[index] = share;
              const percent = Math.round((shares.reduce((a, b) => a + b, 0) / files.length) * 100);
              if (scopeRef.current === scope) setMessages(prev => prev.map(m => m.client_id === clientId && isTemporary(m) ? { ...m, upload_percent: percent } : m));
            },
          }));
        }
        fd.append('media_ids', JSON.stringify(ids));
      } else {
        files.forEach(f => fd.append('files', f));
      }
      const msg = await sendMessage(conversationId, fd);
      if (scopeRef.current !== scope) return;
      setMessages(prev => appendMessages(prev, [{ ...msg, client_id: clientId }]));
      setConversations(rows => updateConversationList(rows, msg, { activeId: conversationId, myId: user?.id }) || rows);
    } catch (err) {
      if (scopeRef.current !== scope) return;
      const reason = err?.response ? apiError(err) : (navigator.onLine === false ? t('chat.offline_hint') : t('errors.generic'));
      setMessages(prev => prev.map(m => m.client_id === clientId && isTemporary(m) ? { ...m, status: 'failed', error: reason } : m));
    }
  };
  const handleSend = async ({ content, files }) => {
    if (!activeId || !canSend) return false;
    const scope = scopeRef.current;
    const clientId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    const isVoice = files.length === 1 && files[0].type?.startsWith('audio/');
    const draft = { content, files, replyId: replyTo?.id || null, conversationId: activeId, clientId };
    const temporary = {
      id: `tmp-${clientId}`, client_id: clientId, status: 'pending', draft,
      conversation_id: Number(activeId), sender_id: user.id, sender_name: user.full_name, content: content || null,
      message_type: isVoice ? 'voice' : files.length && !content ? 'file' : 'text',
      reply_to_id: replyTo?.id || null, reply_content: replyTo?.content || null, reply_type: replyTo?.message_type || null,
      reply_sender_name: replyTo?.sender_name || null, created_at: new Date().toISOString(), is_read: 0,
      files: files.map(file => ({ file_url: URL.createObjectURL(file), file_name: file.name, file_type: file.type, file_size: file.size, local: true })),
      files_pending: files.length > 0,
    };
    setMessages(prev => [...prev, temporary]);
    sentTone();
    setReplyTo(null);
    deliver(draft, scope);
    return true;
  };
  const retrySend = message => {
    if (!message?.draft) return;
    const scope = scopeRef.current;
    setMessages(prev => prev.map(m => m.id === message.id ? { ...m, status: 'pending', error: null } : m));
    deliver(message.draft, scope);
  };
  const discardFailed = message => setMessages(prev => prev.filter(m => m.id !== message.id));

  const handleShareLocation = async () => {
    if (!activeId || !canShareLocation || sharingLocation) return;
    const scope = scopeRef.current;
    setSharingLocation(true);
    try {
      const pos = await getCurrentPosition();
      if (scopeRef.current !== scope) return;
      const msg = await sendLocationMessage(activeId, {
        latitude: pos.latitude, longitude: pos.longitude,
        accuracy_m: pos.accuracy_m,
        reply_to_id: replyTo ? replyTo.id : undefined,
      });
      if (scopeRef.current !== scope) return;
      setMessages(prev => appendMessages(prev, [msg]));
      setReplyTo(null);
      setConversations(rows => updateConversationList(rows, msg, { activeId, myId: user?.id }) || rows);
    } catch (err) {
      if (scopeRef.current === scope) showAlert({ message: t('location.geolocation_failed') });
    } finally {
      if (scopeRef.current === scope) setSharingLocation(false);
    }
  };

  // AYK-381 (the owner: «يستطيع حذف الرسالة وتبقى للإدارة عند النزاع»), as in WhatsApp: «حذف لدي» for any
  // message, «حذف لدى الجميع» for one's own. Either way the administration keeps it for a dispute.
  const askDelete = async message => {
    if (!message || !activeReady) return;
    const scope = scopeRef.current;
    const mine = Number(message.sender_id) === Number(user.id) && !message.deleted;
    const choice = await askChoice({
      title: t('chat.delete_message_title'),
      message: mine ? t('chat.delete_choice_body') : t('chat.delete_for_me_body'),
      tone: 'danger',
      choices: [
        ...(mine ? [{ value: 'all', label: `🗑 ${t('chat.delete_for_everyone')}` }] : []),
        { value: 'me', label: t('chat.delete_for_me') },
      ],
    });
    if (!choice || scopeRef.current !== scope) return;
    try {
      await deleteMessage(activeId, message.id, choice);
      if (scopeRef.current !== scope) return;
      setMessages(prev => (choice === 'me' ? prev.filter(m => m.id !== message.id) : prev.map(m => (m.id === message.id ? deletedPlaceholder(m) : m))));
    } catch (_) { /* the refusal is shown by the save announcement */ }
  };

  // Render with date separators
  const renderedMessages = useMemo(() => {
    const out = [];
    let lastDate = null;
    for (const m of messages) {
      if (!isSameDay(lastDate, m.created_at)) {
        out.push({ __type: 'separator', key: `sep-${m.id}`, date: m.created_at });
        lastDate = m.created_at;
      }
      out.push(m);
    }
    return out;
  }, [messages]);

  const otherParticipant = activeReady ? active?.participants?.find(p => p.id !== user.id) : null;
  const requestId = activeReady ? active?.request_id : null;
  const handleAgree = async () => {
    if (!requestId || !otherParticipant || agreeing) return;
    if (!(await askConfirm({ message: t('chat.agreed_confirm', { name: otherParticipant.full_name }) }))) return;
    setAgreeing(true);
    try {
      await agreeRequest(requestId, otherParticipant.id);
      setActive(current => (current && current.id === active.id ? { ...current, request_status: 'assigned' } : current));
    } catch (_) { /* the request page shows the reason */ } finally { setAgreeing(false); }
  };

  // "📇 Save to My directory" under a chosen name (AYK-109); tapping again renames it.
  const saveContact = async () => {
    const peerId = otherParticipant?.id;
    if (!peerId || !active) return;
    const name = await askText({ title: t('directory.save_title'), message: t('directory.name_prompt'), value: active.directory_name || otherParticipant.full_name || '', required: true, maxLength: 80 });
    if (name === null) return;
    setBlockProblem('');
    try {
      await saveToDirectory(peerId, true, name.trim());
      setActive(current => (current && current.id === active.id ? { ...current, in_directory: true, directory_name: name.trim() || null } : current));
      setNudgeNote(t('directory.saved_note', { name: name.trim() || otherParticipant.full_name }));
    } catch (err) { setBlockProblem(apiError(err)); }
  };

  // ⭐ Favourite conversation (AYK-130): starred chats stay at the top of the list.
  const isFavorite = Boolean(Number(conversations.find(c => c.id === Number(activeId))?.is_favorite));
  const toggleFavorite = async () => {
    const id = Number(activeId);
    const next = !isFavorite;
    setConversations(list => list.map(c => (c.id === id ? { ...c, is_favorite: next ? 1 : 0 } : c)));
    try { await setConversationFavorite(id, next); }
    catch (err) {
      setConversations(list => list.map(c => (c.id === id ? { ...c, is_favorite: next ? 0 : 1 } : c)));
      setBlockProblem(apiError(err));
    }
  };

  // "🚫 Block" / "✅ Unblock" the other side (AYK-084); refused while working together or in warranty.
  const toggleBlock = async () => {
    const peerId = otherParticipant?.id;
    if (!peerId || !active) return;
    const next = !active.blocked_by_me;
    const name = otherParticipant.full_name || '';
    // Asked first, confirmed after, both ways (AYK-115).
    if (!(await askConfirm({ message: t(next ? 'chat.block_confirm' : 'chat.unblock_confirm', { name }), tone: next ? 'danger' : undefined }))) return;
    setBlockProblem(''); setBlockDone('');
    try {
      await setUserBlocked(peerId, next);
      const fresh = await getConversation(active.id);
      setActive(current => (current && current.id === fresh.id ? { ...current, ...fresh } : current));
      setBlockDone(t(next ? 'chat.block_done' : 'chat.unblock_done', { name }));
      setTimeout(() => setBlockDone(''), 6000);
    } catch (err) { setBlockProblem(apiError(err)); }
  };

  return (
    <div ref={viewportRef} className="chat-page" data-view={activeId ? 'conversation' : 'list'}>
      {!activeId && <BottomNav />}
      <aside className={`chat-sidebar ${activeId ? 'hide-on-mobile' : ''}`}>
        <div className="sidebar-header">
          {/* The chats page has no site header, so it carries its own way back (AYK-044). */}
          <div className="flex items-center justify-between gap-2">
            {/* The way home in place of the title (AYK-137); the archive shows beside it when open. */}
            <div className="flex items-center gap-2 min-w-0">
              <Link to="/" className="list-home" data-testid="chat-home" aria-label={t('nav.home')}><BackArrow /></Link>
              <h1 className="chat-list-title">{t('chat.title')}</h1>
              {showArchive && <span className="text-[13px] font-bold text-fg-muted whitespace-nowrap">🗄️ {t('requester.chat_archive')}</span>}
            </div>
            {/* The list's ⋮ (AYK-133): chats or their archive, the messages' settings (which belong
                to all chats, AYK-129), and the way back home (AYK-044). */}
            <ChatHeaderMenu buttonRef={listMenuRef}>
              <button type="button" role="menuitem" aria-current={!showArchive} className={!showArchive ? 'current' : ''} onClick={() => setSearchParams({})} data-testid="chat-tab-active">
                💬 {t('chat.title')}</button>
              <button type="button" role="menuitem" aria-current={showArchive} className={showArchive ? 'current' : ''} onClick={() => setSearchParams({ archive: '1' })} data-testid="chat-tab-archive">
                🗄️ {t('requester.chat_archive')}</button>
              <button type="button" role="menuitem" onClick={() => setListSettingsOpen(true)} data-testid="chat-settings">⚙️ {t('chat.settings')}</button>
            </ChatHeaderMenu>
            <ChatSettings anchorRef={listMenuRef} open={listSettingsOpen} onClose={() => setListSettingsOpen(false)} />
          </div>
          <input data-testid="chat-list-search" type="search" className={`input mt-2 ${listError ? 'border-danger text-danger' : ''}`} aria-invalid={listError} aria-describedby={listError ? 'chat-list-search-error' : undefined} maxLength={200} aria-label={t('chat.search_chats')} placeholder={t('chat.search_chats')} value={listQuery} onChange={e => {setListQuery(e.target.value);setListPage(1);}} />
          {listReady && listError && <p id="chat-list-search-error" role="alert" className="text-xs text-danger">{t('errors.generic')}</p>}
          <div className="flex gap-3 items-center mt-1"><button aria-label={t('common.previous')} type="button" disabled={listPage === 1 || loadingList} onClick={() => setListPage(p => p - 1)}>‹</button><span aria-label={t('common.page_n', { page: listPage })}>{listPage}</span><button aria-label={t('common.next')} data-testid="chat-list-next" type="button" disabled={!listHasNext || loadingList} onClick={() => setListPage(p => p + 1)}>›</button></div>
        </div>
        {loadingList || !listReady ? <LoadingState /> :
         conversations.filter(c => archived(c) === showArchive).length === 0 ? <EmptyState title={t(searchTerm ? 'chat.search_none' : showArchive ? 'requester.chat_archive_empty' : 'chat.no_conversations')} /> :
         (
          <div className="conv-list">
            {!showArchive && <div className="px-3 pt-2"><AdSlot placement="chat_sidebar" /></div>}
            {conversations.filter(c => archived(c) === showArchive)
              .sort((a, b) => Number(Boolean(Number(b.is_favorite))) - Number(Boolean(Number(a.is_favorite))))
              .map(c => {
              const other = typeof c.other_user === 'string' ? JSON.parse(c.other_user) : c.other_user;
              const last = typeof c.last_message === 'string' ? JSON.parse(c.last_message) : c.last_message;
              const isActive = Number(activeId) === c.id || (c.pair_ids || []).map(Number).includes(Number(activeId));
              const lastPreview = last
                ? last.message_type === 'location' ? '📍 ' + t('chat.shared_location')
                  : last.message_type === 'system' && /^call:missed:/.test(last.content || '') ? '📞 ' + t('calls.missed_short')
                : last.message_type === 'voice' ? '🎙️ ' + t('chat.voice_message')
                  : last.message_type === 'image' ? '🖼️ ' + (last.content || t('chat.image'))
                  : last.content || '📎'
                : t('chat.no_messages');
              return (
                // A tidy row like the phone's own chat lists (AYK-154): picture, name with its number,
                // the time, the last message, and the unread count under the time.
                <Link key={c.id} to={`/chat/${c.id}`} onPointerDown={() => prefetch(c.id)} onMouseEnter={() => prefetch(c.id)} className={`conv-item ${isActive ? 'active' : ''} ${c.unread_count > 0 ? 'unread' : ''}`}>
                  {other?.role === 'client' && !other?.avatar
                    ? <span className="conv-avatar-person" aria-hidden="true"><svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor"><path d="M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Zm0 2c-4.2 0-8 2.1-8 5v1.2c0 .4.4.8.8.8h14.4c.4 0 .8-.4.8-.8V19c0-2.9-3.8-5-8-5Z" /></svg></span>
                    : <Avatar src={other?.avatar} name={other?.full_name} />}
                  <div className="conv-text">
                    <div className="conv-top">
                      <span className="conv-name">
                        {Number(c.is_favorite) ? <span aria-label={t('chat.favorite')}>⭐</span> : null}
                        <span className="conv-name-text">{other?.full_name || '—'}</span>
                        {/* AYK-478: green when connected, red when not. */}
                        {showPresence && other && <span aria-hidden="true" title={Number(other.is_online) === 1 ? t('chat.online') : t('availability.label_disconnected')}
                          style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 999, marginInline: 4, background: Number(other.is_online) === 1 ? '#16a34a' : '#e11d48' }} data-testid="conv-presence" />}
                        {other?.referral_code && <span className="conv-code" dir="ltr">{other.referral_code}</span>}
                      </span>
                      <span className="conv-time">{last ? (isSameDay(last.created_at, new Date()) ? formatTime(last.created_at) : dayLabel(last.created_at, t)) : ''}</span>
                    </div>
                    <div className="conv-bottom">
                      <span className="conv-preview">{truncate(lastPreview, 60)}</span>
                      {c.unread_count > 0 && <span className="conv-unread">{c.unread_count}</span>}
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </aside>

      <section className={`chat-main ${!activeId ? 'hide-on-mobile' : ''}`}>
        {!activeId ? (
          <div className="empty-state" style={{ flex: 1 }}>
            <div style={{ fontSize: 48 }}>💬</div>
            <h3>{t('chat.title')}</h3>
            {/* AYK-572: with conversations in the list beside it, the empty pane asks to pick one. */}
            <p>{t(conversations.length ? 'chat.pick_conversation' : 'chat.no_conversations')}</p>
          </div>
        ) : loadingMsgs || (!activeReady && !currentMessageError) ? (
          <LoadingState />
        ) : (
          <>
            <header className="chat-header">
              <Link to="/chat" className="back-btn" aria-label={t('chat.title')}><BackArrow /></Link>
              {otherParticipant && (
                <>
                  <Avatar src={otherParticipant.avatar} name={otherParticipant.full_name} />
                  <div className="chat-peer">
                    <div className="chat-peer-name">
                      {isFavorite && <span aria-label={t('chat.favorite')}>⭐</span>}
                      <strong>{otherParticipant.full_name}</strong>
                      {otherParticipant.referral_code && <span className="chat-peer-code" dir="ltr" data-testid="chat-peer-code">{otherParticipant.referral_code}</span>}
                    </div>
                    <div className="chat-peer-status">
                      {/* AYK-478: «متصل» or «آخر ظهور» always; on the periodic-update mode too (it used to replace them). */}
                      {!showPresence ? '' : Number(otherParticipant.is_online) === 1
                        ? <span className="text-emerald-600 font-semibold" data-testid="chat-online">🟢 {t('chat.online')}</span>
                        : otherParticipant.last_seen_at
                          ? <span className="text-rose-600 font-semibold" data-testid="chat-last-seen">🔴 {t('availability.label_disconnected')} · <span className="font-normal">{`${t('chat.last_seen')} ${dayLabel(otherParticipant.last_seen_at, t)} ${formatTime(otherParticipant.last_seen_at)}`}</span></span>
                          : realtimeMode === 'polling' ? t('chat.periodic_updates') : ''}
                    </div>
                  </div>
                  {canSend && <CallButtons conversationId={Number(activeId)} compact />}
                  <ChatSettings anchorRef={threadMenuRef} open={threadSettingsOpen} onClose={() => setThreadSettingsOpen(false)} />
                  <ChatHeaderMenu buttonRef={threadMenuRef}>
                    <button type="button" role="menuitem" data-testid="chat-settings-inside" onClick={() => setThreadSettingsOpen(true)}>⚙️ {t('chat.settings')}</button>
                    <button type="button" role="menuitem" data-testid="chat-select-toggle" onClick={() => {setSelectMode(v => !v);setSelectedMessages([]);}}>{t('chat.select_message')}</button>
                    <button type="button" role="menuitem" data-testid="chat-search-toggle" onClick={() => setSearchOpen(v => !v)}>{t('chat.search_messages')}</button>
                    {/* Live tracking works only for the agreed pair, so it shows only then. */}
                    {requestId && canShareLocation && (
                      <Link to={`/requests/${requestId}/track`} role="menuitem">📍 {t('tracking.title')}</Link>
                    )}
                    {/* Already in the directory: nothing to show. Removed from it, saving comes back
                        (in_directory is read from the directory each time the chat opens). */}
                    {!active?.in_directory && (
                      <button type="button" role="menuitem" onClick={saveContact} data-testid="chat-save-contact">📇 {t('directory.save')}</button>
                    )}
                    <button type="button" role="menuitem" onClick={toggleFavorite} data-testid="chat-favorite" aria-pressed={isFavorite}>
                      {isFavorite ? '⭐' : '☆'} {t(isFavorite ? 'chat.unfavorite' : 'chat.favorite')}
                    </button>
                    <button type="button" role="menuitem" onClick={toggleBlock} data-testid="chat-block">
                      {active?.blocked_by_me ? '✅' : '🚫'} {t(active?.blocked_by_me ? 'chat.unblock' : 'chat.block')}
                    </button>
                    <Link to="/" role="menuitem" data-testid="chat-home-inside">🏠 {t('nav.home')}</Link>
                  </ChatHeaderMenu>
                </>
              )}
            </header>
            {currentMessageError && <p role="alert" className="text-xs text-danger p-2">{t('errors.generic')}</p>}
            {activeReady && searchOpen && <MessageSearch key={`search:${sessionKey}`} conversationId={activeId} onSelect={setFocusedMessage} />}
            {focusedMessage && <button type="button" onClick={() => setFocusedMessage(null)}>{t('chat.latest_messages')}</button>}
            {selectedMessages.length > 0 && <div className="p-2 flex gap-2"><button type="button" data-testid="forward-selection" className="btn btn-primary btn-sm" onClick={() => openForward(selectedMessages)}>{t('chat.forward_selected', {count:selectedMessages.length})}</button><button type="button" onClick={() => {setSelectedMessages([]);setSelectMode(false);}}>{t('common.close')}</button></div>}
            {activeReady && requestId && <RequestBrief requestId={requestId} />}
            <div className="chat-body">
              {messages.length === 0 ? (
                <EmptyState title={t('chat.no_messages')} />
              ) : (
                renderedMessages.map((item, index) => {
                  if (item.__type === 'separator') {
                    return (
                      <div key={item.key} className="date-separator">
                        <span>{dayLabel(item.date, t)}</span>
                      </div>
                    );
                  }
                  // AYK-365: in the one chat with a person, where the talk moves to another request, its title.
                  const previous = renderedMessages.slice(0, index).reverse().find(m => m.__type !== 'separator' && m.request_title);
                  const requestLabel = item.request_title && (!previous || previous.request_title !== item.request_title) ? item.request_title : null;
                  return (
                    <div key={item.id} id={`chat-message-${item.id}`} className={Number(focusedMessage) === Number(item.id) ? 'ring-2 ring-primary rounded-card' : ''}>
                    {requestLabel && <div className="chat-request-label" data-testid="chat-request-label"><span>📋 {requestLabel}</span></div>}
                    {selectMode && item.sender_id === user.id && !['system','location'].includes(item.message_type) && <label className="block px-3 text-[11px]"><input data-testid={`message-select-${item.id}`} type="checkbox" aria-label={t('chat.select_message')} checked={selectedMessages.includes(item.id)} disabled={!selectedMessages.includes(item.id) && selectedMessages.length >= 20} onChange={e => setSelectedMessages(ids => e.target.checked ? [...ids,item.id] : ids.filter(id => id !== item.id))} /></label>}
                    <MessageBubble
                      message={item}
                      isMine={item.sender_id === user.id}
                      firstInRun={index === 0 || renderedMessages[index - 1].__type === 'separator' || renderedMessages[index - 1].sender_id !== item.sender_id}
                      onReply={canSend ? setReplyTo : undefined}
                      onForward={item.sender_id === user.id && !['system','location'].includes(item.message_type) ? message => { setForwardNote(''); openForward([message.id]); } : undefined}
                      onDelete={askDelete}
                      onCallBack={canSend ? kind => startCall(Number(activeId), kind) : undefined}
                      onRetry={retrySend}
                      onDiscard={discardFailed}
                    />
                    </div>
                  );
                })
              )}
              {typingUserId && (
                <div className="typing-indicator">
                  <span /><span /><span />
                </div>
              )}
              <div ref={endRef} />
            </div>
            {canSend && replyTo && (
              <div className="reply-bar">
                <div className="reply-bar-content">
                  <div className="reply-name">↩ {replyTo.sender_name}</div>
                  <div className="reply-text">
                    {replyTo.message_type === 'location' ? '📍 ' + t('chat.shared_location')
                      : truncate(replyTo.content || '📎', 80)}
                  </div>
                </div>
                <button onClick={() => setReplyTo(null)} aria-label={t('common.close')}>✕</button>
              </div>
            )}
            {blockProblem && <p role="alert" className="text-sm text-danger p-3">{blockProblem}</p>}
            {blockDone && <p role="status" className="m-2 p-3 rounded-card bg-success-soft text-success text-sm font-bold" data-testid="block-done">{blockDone}</p>}
            {activeReady && active.can_send === false && (
              active.blocked_by_me ? (
                <div role="status" className="m-2 p-3 rounded-card bg-danger-soft text-danger text-sm flex items-center gap-2 flex-wrap" data-testid="blocked-by-me">
                  <span className="flex-1">🚫 {t('chat.you_blocked', { name: otherParticipant?.full_name || '' })}</span>
                  <button type="button" className="btn btn-primary btn-sm" onClick={toggleBlock} data-testid="unblock">✅ {t('chat.unblock')}</button>
                </div>
              ) : active.blocked_me ? (
                <p role="status" className="m-2 p-3 rounded-card bg-surface-alt text-fg-muted text-sm" data-testid="blocked-me">🚫 {t('chat.they_blocked', { name: otherParticipant?.full_name || '' })}</p>
              ) : (
                // A closed conversation stays to read; the requester starts a new one with the same
                // provider from here (AYK-221), instead of a dead end.
                <div className="m-2 p-3 rounded-card bg-surface-alt text-sm flex items-center gap-2 flex-wrap" data-testid="chat-closed">
                  <p role="status" className="flex-1 m-0 text-muted" data-testid="chat-closed-reason">{t(active.closed_reason ? `chat.closed_${active.closed_reason}` : 'chat.read_only')}</p>
                  {otherParticipant && Number(active.request_client_id) === Number(user.id) && (
                    <button type="button" className="btn btn-primary btn-sm" onClick={startFreshChat} data-testid="chat-start-new">💬 {t('chat.start_new')}</button>
                  )}
                </div>
              )
            )}
            {/* "Agreed?": the requester may talk to several providers; agreeing with one
                assigns the request and closes the other conversations about it. */}
            {/* The provider's side shows nothing here: how agreeing works is told once, where they
                set up their services (AYK-128). */}
            {activeReady && requestId && active.request_status === 'open' && canSend && otherParticipant
              && Number(active.request_client_id) === Number(user.id) && (
              <div className="chat-agree" data-testid="chat-agree">
                <span>{t('chat.agreed_question', { name: otherParticipant.full_name })}</span>
                <button type="button" className="btn btn-primary btn-sm" disabled={agreeing} onClick={handleAgree}>✅ {t('request.agreed')}</button>
              </div>
            )}
            {forwarding && <ForwardPicker key={forwarding.key} sourceId={activeId} messageIds={forwarding.ids} onClose={() => {if(forwardOwner.current.close(forwarding))setForwarding(null);}} onDone={count => {if(!forwardOwner.current.isCurrent(forwarding)||scopeRef.current!==sessionKey)return;forwardOwner.current.close(forwarding);setForwarding(null);setSelectedMessages([]);setSelectMode(false);setForwardNote(t('requester.forward_done',{count}));loadList();}} />}
            {forwardNote && <p role="status" className="chat-agree" onClick={() => setForwardNote('')}>✓ {forwardNote}</p>}
            {activeReady && canSend && (canNudge || nudgeNote) && (
              <div className="chat-agree" data-testid="chat-nudge">
                <span className="text-muted">{nudgeNote || t('chat.not_read_yet')}</span>
                {canNudge && <button type="button" className="btn btn-outline btn-sm" onClick={sendNudge} data-testid="nudge-button">🔔 {t('chat.nudge')}</button>}
              </div>
            )}
            <ChatInput
              key={`composer:${sessionKey}`}
              sessionKey={sessionKey}
              initialText={introRef.current[activeId] || ''}
              onSend={handleSend}
              onShareLocation={canShareLocation ? handleShareLocation : undefined}
              sharingLocation={sharingLocation}
              disabled={!canSend}
              onTyping={isTyping => socket?.emit('chat:typing', { conversationId: Number(activeId), isTyping })}
            />
            <p className="chat-admin-notice" data-testid="chat-admin-notice">🔒 {t('chat.admin_notice')}</p>
          </>
        )}
      </section>


      <style>{`
        .chat-page {
          position: fixed; top: var(--chat-viewport-top, 0px); left: var(--chat-viewport-left, 0px);
          width: var(--chat-viewport-width, 100%); height: var(--chat-viewport-height, 100dvh);
          display: grid; grid-template-columns: 340px minmax(0, 1fr); grid-template-rows: minmax(0, 1fr);
          overflow: hidden; padding-top: env(safe-area-inset-top); background: var(--wa-panel);
          --wa-bg: #efeae2; --wa-out: #d9fdd3; --wa-in: #ffffff; --wa-text: #111b21; --wa-meta: #667781;
          --wa-tick: #53bdeb; --wa-accent: #00a884; --wa-chip: rgba(11,20,26,.05); --wa-wave: #b4bcc0;
          --wa-system: #ffeecd; --wa-panel: #f0f2f5; --wa-action-bg: rgba(255,255,255,.85); --wa-doodle: rgba(11,20,26,.045);
        }
        [data-theme="dark"] .chat-page {
          --wa-bg: #0b141a; --wa-out: #005c4b; --wa-in: #202c33; --wa-text: #e9edef; --wa-meta: #8696a0;
          --wa-chip: rgba(255,255,255,.06); --wa-wave: #5d6a71; --wa-system: #182229; --wa-panel: #111b21;
          --wa-action-bg: rgba(32,44,51,.85); --wa-doodle: rgba(255,255,255,.03);
        }
        .chat-sidebar {
          border-inline-end: 1px solid var(--border); background: var(--bg-card);
          display: flex; flex-direction: column; min-height: 0; min-width: 0; overflow: hidden;
        }
        .sidebar-header { flex: 0 0 auto; padding: 10px 14px; border-bottom: 1px solid rgba(127,127,127,.16); }
        .chat-list-title { margin: 0; font-size: 19px; font-weight: 800; }
        /* Cards and menu entries are buttons, not text links: no underline, also in high contrast. */
        .conv-item, .conv-item *, .chat-menu > a, .back-btn { text-decoration: none !important; }
        .chat-home { padding: 6px 12px; border-radius: 999px; background: var(--bg-soft); color: var(--text); font-size: 13px; font-weight: 700; text-decoration: none; white-space: nowrap; }
        .chat-home-compact { padding: 6px 9px; font-size: 16px; }
        .chat-tabs { display: flex; gap: 6px; margin-top: 8px; }
        .chat-tabs button { flex: 1; padding: 6px 8px; border-radius: 999px; border: 1px solid var(--border); background: var(--bg-card); font: inherit; font-size: 12.5px; font-weight: 600; color: var(--text-secondary); cursor: pointer; }
        .chat-tabs button.active { background: var(--primary); color: #fff; border-color: var(--primary); }
        .conv-list { overflow-y: auto; overscroll-behavior: contain; flex: 1; min-height: 0; }
        /* The chats list (AYK-154): airy rows, a light line under the text only, as on phones. */
        .conv-list { padding: 4px 0; }
        .conv-item {
          display: flex; align-items: center; gap: 14px; padding: 0 16px;
          cursor: pointer; color: inherit; text-decoration: none; transition: background .15s;
        }
        .conv-item:hover { background: var(--bg-soft); text-decoration: none; }
        .conv-item.active { background: rgba(135,98,57,.08); }
        .conv-item .avatar, .conv-avatar-person { width: 52px; height: 52px; flex-shrink: 0; font-size: 18px; }
        .conv-avatar-person { display: grid; place-items: center; border-radius: 50%; background: var(--bg-soft); color: var(--text-secondary); }
        .conv-text { flex: 1; min-width: 0; padding: 14px 0; border-bottom: 1px solid rgba(127,127,127,.16); }
        .conv-item:last-child .conv-text { border-bottom: 0; }
        .conv-top, .conv-bottom { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
        .conv-bottom { margin-top: 3px; }
        .conv-name { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 16px; font-weight: 700; color: var(--text); }
        .conv-name-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .conv-code { flex-shrink: 0; padding: 1px 7px; border-radius: 999px; background: var(--bg-soft); font-size: 11px; font-weight: 700; color: var(--text-secondary); letter-spacing: .3px; }
        .conv-time { flex-shrink: 0; max-width: 100px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; color: var(--text-secondary); }
        .conv-preview { font-size: var(--chat-font,16px); font-weight: var(--chat-font-weight,400); flex: 1; min-width: 0; color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .conv-unread { flex-shrink: 0; min-width: 22px; height: 22px; padding: 0 6px; border-radius: 999px; display: grid; place-items: center; background: #25a244; color: #fff; font-size: 12px; font-weight: 800; }
        .conv-item.unread .conv-time { color: #25a244; font-weight: 700; }
        .conv-item.unread .conv-preview { color: var(--text); font-weight: var(--chat-unread-font-weight,600); }
        .chat-main {
          display: flex; flex-direction: column; height: 100%; min-height: 0; min-width: 0; overflow: hidden;
        }
        .chat-header {
          flex: 0 0 auto; padding: 8px 12px; background: var(--bg-card); min-height: 60px;
          border-bottom: 1px solid var(--border); display: flex; align-items: center; gap: 10px;
          box-shadow: 0 1px 3px rgba(15,23,42,.04);
        }
        .chat-peer { flex: 1; min-width: 0; line-height: 1.3; }
        .chat-peer-name { display: flex; align-items: center; gap: 6px; min-width: 0; }
        .chat-peer-name strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 16px; }
        .chat-peer-code { flex-shrink: 0; padding: 1px 7px; border-radius: 999px; background: var(--bg-soft); font-size: 11.5px; font-weight: 700; color: var(--text-secondary); }
        .chat-peer-status { font-size: 12px; color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .chat-header .chat-calls { flex-shrink: 0; }
        .chat-icon-btn {
          flex-shrink: 0; width: 40px; height: 40px; border-radius: 50%; border: 0;
          display: grid; place-items: center; background: transparent; color: var(--text);
          font-size: 22px; font-weight: 700; cursor: pointer;
        }
        .chat-icon-btn:hover, .chat-icon-btn[aria-expanded="true"] { background: var(--wa-chip, rgba(0,0,0,.06)); }
        .chat-menu { display: flex; flex-direction: column; padding: 4px 0; }
        .chat-menu > * {
          display: flex; align-items: center; gap: 10px; padding: 11px 16px; font: inherit; font-size: 14.5px;
          color: var(--text); background: transparent; border: 0; text-align: start; text-decoration: none; cursor: pointer;
        }
        .chat-menu > *:hover { background: var(--bg-soft); }
        .chat-menu > .current { font-weight: 800; color: var(--primary); background: var(--bg-soft); }
        .chat-menu > [aria-disabled="true"] { cursor: default; color: var(--text-secondary); }
        .back-arrow { display: block; }
        [dir="rtl"] .back-arrow { transform: scaleX(-1); }
        .list-home { display: inline-flex; align-items: center; gap: 6px; font-size: 19px; font-weight: 800; color: var(--text); text-decoration: none !important; }
        .back-btn {
          display: none; background: transparent; border: 0; font-size: 20px; padding: 6px; margin-inline-start: -6px;
          color: var(--text); text-decoration: none;
        }
        .track-btn {
          width: 38px; height: 38px; border-radius: 50%;
          display: grid; place-items: center;
          background: #ecfdf5; color: #047857; font-size: 18px;
          text-decoration: none; transition: transform .15s;
        }
        .track-btn:hover { transform: scale(1.08); }
        .track-btn.track-labelled { width: auto; display: flex; align-items: center; border-radius: 999px; padding: 0 10px; gap: 4px; font-size: 12px; font-weight: 700; white-space: nowrap; }
        .chat-body {
          flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 10px 4% 12px;
          background-color: var(--wa-bg);
          background-image: radial-gradient(var(--wa-doodle) 1.2px, transparent 1.3px), radial-gradient(var(--wa-doodle) 1.2px, transparent 1.3px);
          background-size: 22px 22px; background-position: 0 0, 11px 11px;
        }
        /* The chats' headers in a light tint of the chosen colour (AYK-160). */
        .chat-header, .sidebar-header { background: var(--primary-tint) !important; }
.chat-audience { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
          margin: 0 10px 6px; padding: 10px 12px; border-radius: 12px; background: var(--bg-soft); border: 1px solid var(--primary); font-size: 13px; font-weight: 600; }
        .chat-agree { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
          margin: 0 10px 6px; padding: 8px 12px; border-radius: 12px; background: var(--bg-soft); font-size: 13px; }
        .chat-admin-notice {
          margin: 0; padding: 2px 10px 4px; text-align: center; font-size: 10px; line-height: 1.4;
          color: var(--wa-meta); background: var(--wa-panel);
        }
        .date-separator {
          text-align: center; margin: 16px 0 8px;
        }
        .date-separator { position: sticky; top: 0; z-index: 2; }
        .chat-request-label { text-align: center; margin: 10px 0 6px; }
        .chat-request-label span { display: inline-block; max-width: 90%; background: var(--wa-panel); border: 1px solid var(--border, #e2e8f0);
          padding: 4px 12px; border-radius: 999px; font-size: 12px; font-weight: 700; color: var(--wa-meta);
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .date-separator span {
          display: inline-block; background: var(--wa-in);
          padding: 5px 12px; border-radius: 8px;
          font-size: 12px; color: var(--wa-meta);
          box-shadow: 0 1px .5px rgba(11,20,26,.13);
        }
        .typing-indicator {
          display: inline-flex; gap: 4px; padding: 8px 14px;
          background: var(--wa-in); border-radius: 8px; margin: 4px 6px;
          box-shadow: 0 1px 1px rgba(0,0,0,.06);
        }
        .typing-indicator span {
          width: 6px; height: 6px; border-radius: 50%;
          background: #94a3b8; animation: bounce 1.2s infinite;
        }
        .typing-indicator span:nth-child(2) { animation-delay: .15s; }
        .typing-indicator span:nth-child(3) { animation-delay: .3s; }
        @keyframes bounce {
          0%, 60%, 100% { opacity: .3; transform: translateY(0); }
          30% { opacity: 1; transform: translateY(-3px); }
        }
        .reply-bar {
          display: flex; align-items: center; gap: 8px;
          padding: 8px 12px; background: #f1f5f9;
          border-top: 1px solid var(--border);
        }
        .reply-bar-content {
          flex: 1; min-width: 0; padding: 6px 10px;
          border-inline-start: 3px solid #876239;
          background: #fff; border-radius: 8px;
        }
        .reply-bar-content .reply-name { font-size: 12px; font-weight: 700; color: #876239; }
        .reply-bar-content .reply-text { font-size: 12.5px; color: #475569; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .reply-bar button { background: transparent; border: 0; font-size: 16px; cursor: pointer; color: #64748b; }
        .chat-viewport-open, .chat-viewport-open body { overflow: hidden; overscroll-behavior: none; }
        .chat-viewport-open { height: calc(100dvh / var(--ayk-scale, 1)); }
        @media (max-width: 767.98px) {
          .chat-page { grid-template-columns: 1fr; }
          .chat-page[data-view="list"] { padding-bottom: var(--mobile-nav-clearance); }
          .conv-item { gap: 12px; padding-inline: 12px; }
          .conv-text { padding-block: 12px; }
          .conv-name { font-size: 15px; }
          .conv-preview { font-size: var(--chat-font,16px); }
          .chat-sidebar.hide-on-mobile, .chat-main.hide-on-mobile { display: none; }
          .back-btn { display: inline-block; }
        }
      `}</style>
    </div>
  );
}
