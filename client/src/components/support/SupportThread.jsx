import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDate } from '../../utils/formatters';
import { apiError } from '../../services/api';
import TranslatedText from '../common/TranslatedText';
import { rateSupport } from '../../services/supportService';

// One message thread with the administration (AYK-046), shared by the writer's page
// and the admin inbox. `asAdmin` decides which side is "mine".
// `collapsedReply` (AYK-330, the admin inbox): only a «رد» button shows; pressing it opens the writing box.
export default function SupportThread({ ticket, asAdmin = false, onReply, collapsedReply = false }) {
  const { t } = useTranslation();
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState(!collapsedReply);
  const [problem, setProblem] = useState('');
  const [rating, setRating] = useState(ticket.broadcast?.rating || 0);
  const [thanks, setThanks] = useState(false);
  const send = async event => {
    event.preventDefault();
    if (!body.trim() || busy) return;
    setBusy(true); setProblem('');
    try { await onReply(body.trim()); setBody(''); if (collapsedReply) setWriting(false); } catch (err) { setProblem(apiError(err)); } finally { setBusy(false); }
  };
  // AYK-530: a message from the administration to providers: its title, the reader's rating, and no reply box when replies are off.
  const broadcast = !asAdmin ? ticket.broadcast : null;
  const rate = async value => {
    try { await rateSupport(ticket.id, value); setRating(value); setThanks(true); } catch (err) { setProblem(apiError(err)); }
  };
  return (
    <div className="space-y-3" data-testid="support-thread">
      {broadcast?.title && <h3 className="m-0 text-[16px]" data-testid="broadcast-title">{broadcast.title}</h3>}
      <div className="space-y-2">
        {ticket.messages.map(message => {
          const mine = Boolean(Number(message.from_admin)) === asAdmin;
          return (
            <div key={message.id} className={`max-w-[85%] rounded-card px-3 py-2 text-[14px] whitespace-pre-wrap ${mine ? 'ms-auto bg-primary-soft' : 'me-auto bg-surface-alt'}`}>
              {/* In the admin inbox the writer's name is in the page's heading, not on every message. */}
              {(Number(message.from_admin) || !collapsedReply) ? (
                <div className="text-[11.5px] font-bold text-fg-muted mb-0.5">
                  {Number(message.from_admin) ? `🛡️ ${t('support.from_admin')}` : (message.sender_name || ticket.full_name)}
                </div>
              ) : null}
              <TranslatedText text={message.body} translated={message.body_translated} />
              <div className="text-[10.5px] text-fg-muted mt-1">{formatDate(message.created_at, true)}</div>
            </div>
          );
        })}
      </div>
      {broadcast && (
        <div className="flex flex-wrap items-center gap-2" data-testid="broadcast-rating">
          <span className="text-[13px] font-semibold">{t('support.broadcast_rate')}</span>
          {[1, 2, 3, 4, 5].map(n => (
            <button key={n} type="button" onClick={() => rate(n)} aria-label={`${n}`} aria-pressed={rating >= n}
              className={`text-[22px] leading-none ${rating >= n ? 'text-amber-500' : 'text-fg-subtle'}`} data-testid={`broadcast-star-${n}`}>★</button>
          ))}
          {thanks && <span className="text-[12.5px] text-success">{t('support.broadcast_rated')}</span>}
        </div>
      )}
      {broadcast && !broadcast.replies_allowed
        ? <p className="text-[13px] text-fg-muted m-0" data-testid="broadcast-no-replies">{t('support.broadcast_no_replies')}</p>
        : ticket.status === 'closed' && !asAdmin
        ? <p className="text-[13px] text-fg-muted m-0">{t('support.closed_hint')}</p>
        : !writing ? (
          <button type="button" className="btn btn-primary" onClick={() => setWriting(true)} data-testid="support-open-reply">↩️ {t('review.reply')}</button>
        ) : (
          <form onSubmit={send} className="flex gap-2 items-end">
            <textarea className="input flex-1" autoFocus={collapsedReply} rows={collapsedReply ? 3 : 2} maxLength={4000} value={body} onChange={e => setBody(e.target.value)}
              placeholder={t('support.reply_ph')} data-testid="support-reply" />
            <button type="submit" className="btn btn-primary" disabled={busy || !body.trim()}>{t('support.send')}</button>
          </form>
        )}
      {problem && <p role="alert" className="form-error">{problem}</p>}
    </div>
  );
}
