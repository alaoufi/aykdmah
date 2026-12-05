import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { adminInbox, markNotificationRead } from '../../services/chatService';
import api from '../../services/api';
import { LoadingState } from '../../components/common/Spinner';
import { formatDate, formatRelativeTime } from '../../utils/formatters';

// AYK-545 (the owner: «صندوق للإشعارات في الإدارة… المصدر ومن رد عليه وتاريخه ومحتواه، وغير المقروء بالأعلى
// ومميّز حتى يتم الاطلاع أو الرد عليه»). The administration's inbox: each notice with its source, who wrote
// it, its content, its date, and — when an administrator answered — who and when. Notices that still need
// attention (unread and not answered) are marked and come first. Arabic only, as the whole administration.
const TABS = [['all', 'الكل'], ['unread', 'غير المقروء'], ['replied', 'تم الرد']];
const PAGE = 20;

function Row({ row, onOpen }) {
  const attention = Number(row.needs_attention) === 1;
  const answered = !!row.reply_id;
  return (
    <Link to={row.link || '/admin'} onClick={() => onOpen(row)} data-testid="admin-notification"
      data-state={attention ? 'new' : answered ? 'answered' : 'read'}
      className={`block px-3 py-3 no-underline hover:no-underline text-fg hover:bg-surface-alt border-s-4 ${attention ? 'border-primary bg-primary-soft/40' : 'border-transparent'}`}>
      <div className="flex items-center gap-2 flex-wrap">
        {attention && <span data-testid="admin-notification-dot" aria-label="غير مقروء" className="inline-block w-2.5 h-2.5 rounded-full bg-primary shrink-0" />}
        <span className="text-[11px] font-bold rounded-pill px-2 py-0.5 bg-surface-alt border border-border text-fg-muted" data-testid="admin-notification-source">{row.source}</span>
        <b className={`text-[14px] ${attention ? 'text-fg' : 'font-semibold text-fg-muted'}`}>{row.title}</b>
        {attention && <span className="text-[10.5px] font-bold rounded-pill px-2 py-0.5 bg-primary text-white">جديد</span>}
        {answered && <span className="text-[10.5px] font-bold rounded-pill px-2 py-0.5 bg-success-soft text-success border border-success/30">تم الرد</span>}
        <span className="ms-auto text-[11.5px] text-fg-muted shrink-0" title={formatDate(row.created_at, true)}>{formatRelativeTime(row.created_at)}</span>
      </div>
      {row.from_name && <div className="text-[12px] text-fg-muted mt-1">من: <b className="text-fg">{row.from_name}</b></div>}
      {row.body && <div className={`text-[13px] mt-1 whitespace-pre-wrap break-words ${attention ? 'text-fg' : 'text-fg-muted'}`} data-testid="admin-notification-body">{row.body}</div>}
      <div className="text-[11.5px] text-fg-subtle mt-1" data-testid="admin-notification-date">{formatDate(row.created_at, true)}</div>
      {answered && (
        <div className="mt-2 rounded-card bg-surface-alt border border-border px-2.5 py-1.5 text-[12.5px]" data-testid="admin-notification-reply">
          <div className="text-fg-muted">ردّ عليه: <b className="text-fg">{row.replied_by || 'الإدارة'}</b> · {formatDate(row.replied_at, true)}</div>
          {row.reply_body && <div className="mt-0.5 break-words">{String(row.reply_body).slice(0, 160)}{String(row.reply_body).length > 160 ? '…' : ''}</div>}
        </div>
      )}
    </Link>
  );
}

export default function AdminNotificationsPage() {
  const [filter, setFilter] = useState('all');
  const [rows, setRows] = useState(null);
  const [unread, setUnread] = useState(0);
  const [hasNext, setHasNext] = useState(false);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);

  const load = useCallback((nextFilter, nextPage = 1) => adminInbox({ filter: nextFilter, page: nextPage, limit: PAGE })
    .then(res => {
      setRows(previous => (nextPage > 1 && previous ? [...previous, ...(res.data || [])] : (res.data || [])));
      setUnread(Number(res.meta?.unread) || 0);
      setHasNext(Boolean(res.meta?.pagination?.hasNext));
      setPage(nextPage);
    })
    .catch(() => { if (nextPage === 1) setRows([]); })
    .finally(() => setMore(false)), []);

  useEffect(() => { setRows(null); load(filter, 1); }, [filter, load]);
  const open = row => { if (!row.is_read) markNotificationRead(row.id).catch(() => {}); };
  const readAll = () => api.put('/notifications/read-all', null, { params: { scope: 'admin' }, quiet: true }).then(() => load(filter, 1));

  return (
    <div className="space-y-3" data-testid="admin-notifications">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h1 className="text-xl font-extrabold text-fg m-0">🔔 صندوق إشعارات الإدارة</h1>
        {unread > 0 && (
          <button type="button" className="btn btn-outline btn-sm" data-testid="admin-notifications-read-all" onClick={readAll}>تعليم الكل كمقروء</button>
        )}
      </div>
      <div className="flex gap-2 flex-wrap" role="tablist">
        {TABS.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={filter === key} data-testid={`admin-notifications-tab-${key}`}
            onClick={() => setFilter(key)}
            className={`px-3 py-1.5 rounded-pill text-[13px] border ${filter === key ? 'bg-primary text-white border-primary' : 'bg-surface text-fg border-border'}`}>
            {label}{key === 'unread' && unread > 0 ? ` (${unread})` : ''}
          </button>
        ))}
      </div>
      {rows === null ? <LoadingState /> : rows.length === 0 ? (
        <div className="card text-[13px] text-fg-muted">{filter === 'unread' ? 'لا إشعارات غير مقروءة.' : filter === 'replied' ? 'لا إشعارات تم الرد عليها.' : 'لا إشعارات للإدارة.'}</div>
      ) : (
        <div className="card p-0 divide-y divide-border overflow-hidden">
          {rows.map(row => <Row key={row.id} row={row} onOpen={open} />)}
        </div>
      )}
      {hasNext && (
        <button type="button" className="btn btn-outline w-full" disabled={more} data-testid="admin-notifications-more"
          onClick={() => { setMore(true); load(filter, page + 1); }}>
          {more ? 'جارٍ التحميل…' : 'عرض المزيد'}
        </button>
      )}
    </div>
  );
}
