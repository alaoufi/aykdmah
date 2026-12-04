// AYK-527 (the owner): the SMS provider account and its set-up from the admin panel, no code. The admin area is Arabic only,
// so these words live here and not in the locale files. Super administrator only (the server refuses everyone else with 403).
import { useEffect, useState } from 'react';
import { getSmsAccount, saveSmsAccount, removeSmsAccount, testSmsAccount, setSmsSender, sendSmsTest } from '../../services/integrationService';
import { apiError } from '../../services/api';
// The administration is Arabic only: show the server's own Arabic reason (e.g. «مفتاح الواجهة (API) مطلوب»), not a generic line.
const reasonOf = (e) => { const m = e?.response?.data?.message; return typeof m === 'string' && /[\u0600-\u06ff]/.test(m) ? m : apiError(e); };
import { askConfirm } from '../common/AppDialog';
import SmsHealthPanel from './SmsHealthPanel';

const AUTH_MODES = [['bearer', 'Bearer (Authorization)'], ['header', 'ترويسة باسم خاص'], ['field', 'حقل داخل الطلب'], ['none', 'بلا مفتاح']];
const PHONE_FORMATS = [['9665', '9665xxxxxxxx'], ['+9665', '+9665xxxxxxxx'], ['05', '05xxxxxxxx']];
const ADVANCED = ['api_url', 'auth_mode', 'auth_name', 'format', 'phone_field', 'phone_list', 'phone_format', 'message_field', 'sender_field', 'username_field', 'success_field', 'success_values', 'extra_fields'];

function Field({ label, children, hint }) {
  return <label className="block text-[13px] font-semibold text-fg">{label}{children}{hint && <span className="block text-[12px] font-normal text-fg-muted mt-0.5">{hint}</span>}</label>;
}

// AYK-540 (the owner): the sender name alone («aykdmh.sa»), and a test message with a phone, a text and a sender. It works with whatever
// sends the site's SMS now (this tab's account, or the integrations page's), saves nothing, and needs no key.
function SendTestCard({ current }) {
  const [sender, setSender] = useState(current || '');
  const [to, setTo] = useState('');
  const [text, setText] = useState('رسالة تجربة من «أي خدمة»');
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (current) setSender(s => s || current); }, [current]);
  const run = async (job, ok) => {
    setBusy(true); setNote(null);
    try { await job(); setNote({ text: ok }); } catch (e) { setNote({ bad: true, text: reasonOf(e) }); } finally { setBusy(false); }
  };
  return (
    <div className="card p-4 space-y-3" data-testid="sms-send-test">
      <h3 className="m-0 text-[15px]">تجربة الإرسال</h3>
      <p className="text-[12.5px] text-fg-muted m-0">تُرسل رسالة حقيقية عبر ما يرسل رسائل الموقع الآن، دون حفظ شيء ودون الحاجة لمفتاح. حدّها 5 رسائل في الساعة.</p>
      <label className="block text-[13px] font-semibold">عنوان الرسالة (اسم المرسل كما اعتمده المزوّد)
        <input className="input mt-1" dir="ltr" value={sender} onChange={e => setSender(e.target.value)} placeholder="aykdmh.sa" data-testid="sms-test-sender" />
      </label>
      <label className="block text-[13px] font-semibold">رقم الجوال
        <input className="input mt-1" dir="ltr" inputMode="tel" value={to} onChange={e => setTo(e.target.value)} placeholder="05xxxxxxxx" data-testid="sms-test-phone" />
      </label>
      <label className="block text-[13px] font-semibold">نص الرسالة
        <textarea className="textarea mt-1" rows={3} maxLength={300} value={text} onChange={e => setText(e.target.value)} data-testid="sms-test-text" />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" disabled={busy || !to.trim() || !text.trim()} data-testid="sms-test-go"
          onClick={() => run(() => sendSmsTest({ to, message: text, sender }), 'أُرسلت الرسالة. تأكد من وصولها على الجوال وباسم المرسل المكتوب.')}>أرسل رسالة تجربة</button>
        <button type="button" className="btn btn-outline" disabled={busy || !sender.trim()} data-testid="sms-save-sender"
          onClick={() => run(() => setSmsSender(sender), 'حُفظ اسم المرسل. تُرسل به كل الرسائل من الآن، ولم يتغير المفتاح.')}>احفظ اسم المرسل فقط</button>
      </div>
      {note && <div role="status" className={`text-[13.5px] ${note.bad ? 'text-danger' : 'text-success'}`} data-testid="sms-test-note">{note.text}</div>}
    </div>
  );
}

export default function SmsAccountTab() {
  const [state, setState] = useState(null);
  const [form, setForm] = useState({ provider: 'taqnyat', sender: '', username: '', api_key: '' });
  const [advanced, setAdvanced] = useState(false);
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState(false);
  const [testTo, setTestTo] = useState('');

  const fill = (provider, templates, config = {}) => {
    const base = templates[provider] || {};
    const next = { provider, sender: config.sender || '', username: config.username || '', api_key: '' };
    for (const key of ADVANCED) next[key] = config[key] ?? base[key] ?? '';
    setForm(next); setAdvanced(provider === 'custom');
  };
  const load = async () => {
    try {
      const data = await getSmsAccount();
      setState(data);
      fill(data.config?.provider || 'taqnyat', data.templates, data.config || {});
    } catch (e) { setNote({ bad: true, text: reasonOf(e) }); }
  };
  useEffect(() => { load(); }, []);

  const set = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const pick = (e) => {
    const provider = e.target.value;
    const keep = { sender: form.sender, username: form.username };
    fill(provider, state.templates);
    setForm(f => ({ ...f, ...keep }));
  };
  const run = async (job, ok) => {
    setBusy(true); setNote(null);
    try { const out = await job(); setNote({ text: ok }); return out; } catch (e) { setNote({ bad: true, text: reasonOf(e) }); return null; } finally { setBusy(false); }
  };
  const onSave = async () => {
    const out = await run(() => saveSmsAccount(form), 'تم حفظ الحساب. يُستعمل في كل رسالة جديدة خلال دقيقة على الأكثر.');
    if (out) { setState(out); setForm(f => ({ ...f, api_key: '' })); }
  };
  const onBack = async () => {
    if (!await askConfirm({ title: 'الرجوع لإعداد الخادم', message: 'سيُحذف حساب اللوحة (والمفتاح المحفوظ)، وتعود الرسائل للإرسال بإعداد صفحة «التكاملات». متابعة؟', tone: 'danger' })) return;
    const out = await run(removeSmsAccount, 'عاد الإرسال لإعداد الخادم.');
    if (out) { setState(out); fill('taqnyat', out.templates); }
  };
  const onTest = async () => { await run(() => testSmsAccount(testTo), 'أُرسلت رسالة التجربة. تأكد من وصولها على الجوال.'); };

  if (!state) return <div className="card p-4" data-testid="sms-tab">{note ? <span className="text-danger">{note.text}</span> : 'جارٍ التحميل…'}</div>;
  const last4 = state.key_last4;
  const provider = state.templates[form.provider]?.label;
  return (
    <div className="space-y-4">
    <SmsHealthPanel />
    <SendTestCard current={state.config?.sender} />
    <div className="card p-4 space-y-4" data-testid="sms-tab">
      <div className={`rounded-card px-3 py-2 text-[13.5px] font-semibold ${state.configured ? 'bg-success-soft text-success' : 'bg-info-soft text-info'}`} data-testid="sms-status">
        {state.configured
          ? `يعمل الآن بحساب اللوحة: ${state.templates[state.config.provider]?.label || state.config.provider}، المرسل ${state.config.sender || '—'}، والمفتاح ينتهي بـ ${last4 || '—'}`
          : 'يعمل الآن بإعداد الخادم (صفحة «التكاملات»).'}
      </div>
      <p className="text-[13px] text-fg-muted m-0">لكل موقع حسابه ومفتاحه الخاص. غيّر المزوّد أو الحساب هنا دون أي تدخل برمجي، ثم جرّب رسالة قبل الاعتماد.</p>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="مزوّد الخدمة">
          <select className="select mt-1" value={form.provider} onChange={pick} data-testid="sms-provider">
            {Object.entries(state.templates).map(([key, t]) => <option key={key} value={key}>{t.label}</option>)}
          </select>
        </Field>
        <Field label="اسم المرسل (كما اعتمده المزوّد)">
          <input className="input mt-1" dir="ltr" value={form.sender} onChange={set('sender')} data-testid="sms-sender" />
        </Field>
        <Field label="اسم المستخدم أو الحساب (إن طلبه المزوّد)">
          <input className="input mt-1" dir="ltr" value={form.username} onChange={set('username')} autoComplete="off" data-testid="sms-username" />
        </Field>
        <Field label="مفتاح الواجهة (API)" hint={last4 ? `محفوظ وينتهي بـ ${last4}. اتركه فارغًا ليبقى كما هو.` : 'لا يُعرض بعد الحفظ.'}>
          <input className="input mt-1" type="password" dir="ltr" value={form.api_key} onChange={set('api_key')} autoComplete="new-password" placeholder={last4 ? `••••••••${last4}` : ''} data-testid="sms-key" />
        </Field>
      </div>

      <details open={advanced} onToggle={(e) => setAdvanced(e.currentTarget.open)} className="rounded-card border border-border px-3 py-2" data-testid="sms-advanced">
        <summary className="cursor-pointer font-bold text-[13.5px]">تجهيزات متقدمة (من وثائق المزوّد)</summary>
        <div className="grid gap-3 sm:grid-cols-2 mt-3">
          <Field label="رابط الواجهة (API URL)"><input className="input mt-1" dir="ltr" value={form.api_url || ''} onChange={set('api_url')} data-testid="sms-url" /></Field>
          <Field label="طريقة إرسال المفتاح">
            <select className="select mt-1" value={form.auth_mode} onChange={set('auth_mode')}>{AUTH_MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          </Field>
          <Field label="اسم الترويسة أو الحقل الذي يحمل المفتاح"><input className="input mt-1" dir="ltr" value={form.auth_name || ''} onChange={set('auth_name')} /></Field>
          <Field label="صيغة الطلب">
            <select className="select mt-1" value={form.format} onChange={set('format')}><option value="json">JSON</option><option value="form">form-urlencoded</option></select>
          </Field>
          <Field label="حقل رقم الجوال"><input className="input mt-1" dir="ltr" value={form.phone_field || ''} onChange={set('phone_field')} /></Field>
          <Field label="صيغة الجوال">
            <select className="select mt-1" value={form.phone_format} onChange={set('phone_format')}>{PHONE_FORMATS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          </Field>
          <label className="flex items-center gap-2 text-[13px] font-semibold"><input type="checkbox" checked={Boolean(form.phone_list)} onChange={set('phone_list')} /> الجوال داخل قائمة</label>
          <Field label="حقل نص الرسالة"><input className="input mt-1" dir="ltr" value={form.message_field || ''} onChange={set('message_field')} /></Field>
          <Field label="حقل اسم المرسل"><input className="input mt-1" dir="ltr" value={form.sender_field || ''} onChange={set('sender_field')} /></Field>
          <Field label="حقل اسم المستخدم"><input className="input mt-1" dir="ltr" value={form.username_field || ''} onChange={set('username_field')} /></Field>
          <Field label="حقل النجاح في الرد" hint="فارغ: يكفي نجاح HTTP"><input className="input mt-1" dir="ltr" value={form.success_field || ''} onChange={set('success_field')} /></Field>
          <Field label="قيم النجاح المقبولة (مفصولة بفواصل)"><input className="input mt-1" dir="ltr" value={form.success_values || ''} onChange={set('success_values')} /></Field>
          <div className="sm:col-span-2"><Field label="حقول ثابتة إضافية" hint="سطر لكل حقل بصيغة الاسم=القيمة">
            <textarea className="textarea mt-1" dir="ltr" rows={3} value={form.extra_fields || ''} onChange={set('extra_fields')} />
          </Field></div>
        </div>
      </details>

      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={onSave} data-testid="sms-save">حفظ الحساب</button>
        {state.configured && <button type="button" className="btn btn-outline" disabled={busy} onClick={onBack} data-testid="sms-back">الرجوع لإعداد الخادم</button>}
      </div>

      {state.configured && (
        <div className="flex flex-wrap items-end gap-2 border-t border-border pt-3">
          <Field label="جوال التجربة (حد 5 في الساعة)"><input className="input mt-1" dir="ltr" inputMode="tel" value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="05xxxxxxxx" data-testid="sms-test-to" /></Field>
          <button type="button" className="btn btn-outline" disabled={busy || !testTo} onClick={onTest} data-testid="sms-test">أرسل رسالة تجربة</button>
        </div>
      )}
      {note && <div role="status" className={`text-[13.5px] ${note.bad ? 'text-danger' : 'text-success'}`} data-testid="sms-note">{note.text}</div>}
      <p className="text-[12px] text-fg-muted m-0">لم يُجرَّب إرسال حقيقي لأي مزوّد. قوالب يونيفونك ومسجات من وثائقهما العامة؛ بعد فتح الحساب الجديد قارن «التجهيزات المتقدمة» بوثائق حسابك ثم جرّب رسالة. ({provider})</p>
    </div>
    </div>
  );
}
