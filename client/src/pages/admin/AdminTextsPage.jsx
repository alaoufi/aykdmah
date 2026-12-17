import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import AdminPageHeader from '../../components/admin/AdminPageHeader';
import AdminButton from '../../components/admin/AdminButton';
import EmptyState from '../../components/admin/EmptyState';
import { useAdminConfirmation } from '../../components/admin/confirmAdminChange';
import { adminListTexts, adminListServerTexts, adminSaveText, adminResetText, adminListHiddenTexts, adminSetTextHidden } from '../../services/adminService';
import { apiError } from '../../services/api';
import { SUPPORTED_LANGUAGES, DEFAULT_TEXTS, applyTextOverrides, getLanguageDir } from '../../i18n';
import { flattenTexts, matchesText, samePlaceholders, textPlaceholders } from '../../utils/uiTexts';
import { textPlace } from '../../utils/textPlaces';
import { InfoButton, InfoPanel } from '../../components/common/InfoTip';

// AYK-415: a short line, and (i) for the full explanation, for the text boxes and the new-term box
// (said once above their list, since every row is the same kind of box).
const HELP = {
  text: {
    name: 'نص الواجهة',
    short: 'غيّر النص العربي ثم «حفظ»؛ يُترجم تلقائيًا إلى باقي لغات الموقع.',
    info: 'كل مربع نصٌّ يظهر للزوار في الموقع والتطبيق (حتى القوائم والرسائل والإشعارات)، وفوقه تعريف بمكانه في الموقع.\nعند «حفظ» يظهر النص الجديد فورًا، ويُترجم تلقائيًا إلى اللغات العشر الأخرى. «استرجاع» يعيد النص الأصلي في كل اللغات.\nالأجزاء بين قوسين مزدوجين مثل {{count}} يضع الموقع مكانها رقمًا أو اسمًا، فأبقِها كما هي. لا يُقبل نص فارغ، وحتى 5000 حرف.',
  },
  term: {
    name: 'المصطلح الجديد',
    short: 'اكتب الكلمة البديلة ثم «استبدال في الكل» لتغييرها في كل النصوص العربية.',
    info: 'يستبدل الصيغة المكتوبة يمينه بالكلمة التي تكتبها، في كل نص عربي يحتويها، دفعة واحدة.\nيغيّر النصوص العربية فقط ولا يترجمها إلى اللغات الأخرى. مثال: استبدال «طالب الخدمة» بـ«العميل».\nإن تُرك فارغًا لا يعمل الزر.',
  },
};

// The name of a box with its (i), the short line under it, and the opened explanation.
function HelpHead({ help }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <div>
      <span className="flex items-center gap-1.5">
        <span className="text-[12px] font-bold text-ink">{help.name}</span>
        <InfoButton open={open} onToggle={() => setOpen(v => !v)} controls={panelId} label={help.name} />
      </span>
      <div className="text-[12px] text-slate-500 mt-0.5 leading-snug" data-testid="field-short">{help.short}</div>
      <InfoPanel id={panelId} open={open}>{help.info}</InfoPanel>
    </div>
  );
}

const PAGE = 30;

// Every interface text of the site and the app, editable per language (AYK-210). The built-in
// text stays in the locale files; an edit is stored on the server and «استرجاع» deletes it.
export default function AdminTextsPage() {
  const { t } = useTranslation();
  const confirmAdminChange = useAdminConfirmation();
  // The owner edits the Arabic text only; saving translates it into every other language (AYK-220).
  const lang = 'ar';
  const cascade = true;
  const [search, setSearch] = useState('');
  const searchRef = useRef(null);
  const [editedOnly, setEditedOnly] = useState(false);
  const [hiddenOnly, setHiddenOnly] = useState(false);
  const [hidden, setHidden] = useState([]); // AYK-552: the keys of the lines hidden from the site
  const hiddenRef = useRef([]);
  const [limit, setLimit] = useState(PAGE);
  const [overrides, setOverrides] = useState({});
  // AYK-563: the server's own messages and notifications, listed after the site's texts.
  const [serverTexts, setServerTexts] = useState({});
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState(null);
  const loadVersion = useRef(0);

  useEffect(() => {
    const version = ++loadVersion.current;
    Promise.all([adminListTexts(), adminListHiddenTexts().catch(() => []), adminListServerTexts().catch(() => ({}))])
      .then(([rows, hiddenKeys, fromServer]) => {
        if (version !== loadVersion.current) return;
        const next = {};
        for (const row of rows || []) (next[row.lang] ||= {})[row.text_key] = row.text_value;
        setOverrides(next);
        setServerTexts(fromServer || {});
        hiddenRef.current = hiddenKeys || [];
        setHidden(hiddenKeys || []);
      })
      .catch(e => { if (version === loadVersion.current) setMsg({ type: 'error', text: apiError(e) }); })
      .finally(() => { if (version === loadVersion.current) setLoading(false); });
  }, []);

  useEffect(() => { setLimit(PAGE); }, [lang, search, editedOnly, hiddenOnly]);

  const all = useMemo(() => [...flattenTexts(DEFAULT_TEXTS[lang]), ...Object.entries(serverTexts).filter(([, text]) => typeof text === 'string')], [lang, serverTexts]);
  const originalOf = useMemo(() => new Map(all), [all]);
  // What the owner is asked about: the text itself, not its internal name.
  const shown = key => `«${String(langOverrides[key] ?? originalOf.get(key) ?? '').slice(0, 80)}»`;
  const langOverrides = overrides[lang] || {};
  const matches = useMemo(() => all.filter(([key, original]) =>
    (!editedOnly || key in langOverrides) && (!hiddenOnly || hidden.includes(key)) && matchesText(search, `${key} ${textPlace(key)}`, original, langOverrides[key])),
  [all, search, editedOnly, hiddenOnly, hidden, langOverrides]);

  // Applies { lang: { key: text | null } } to the page and to this admin's own screen at once.
  const applyChanges = changes => {
    setOverrides(prev => {
      const next = { ...prev };
      for (const [code, entries] of Object.entries(changes)) {
        const map = { ...(next[code] || {}) };
        for (const [key, text] of Object.entries(entries)) { if (text == null) delete map[key]; else map[key] = text; }
        next[code] = map;
        applyTextOverrides(code, { ...map, __hidden: hiddenRef.current });
      }
      return next;
    });
  };

  const languageName = code => SUPPORTED_LANGUAGES.find(l => l.code === code)?.label || code;

  const save = async (key, value) => {
    if (!(await confirmAdminChange(t, shown(key)))) return false;
    try {
      const saved = await adminSaveText(lang, key, value, cascade);
      const translations = saved?.translations || {};
      const changes = { [lang]: { [key]: value } };
      for (const [code, text] of Object.entries(translations)) changes[code] = { [key]: text };
      applyChanges(changes);
      const done = Object.keys(translations).length;
      const skipped = saved?.skipped || [];
      setMsg({
        type: skipped.length ? 'warning' : 'success',
        text: [cascade ? t('admin.texts.saved_translated', { count: done }) : t('admin.texts.saved'),
          skipped.length ? t('admin.texts.translate_skipped', { langs: skipped.map(languageName).join('، ') }) : ''].filter(Boolean).join(' '),
      });
      return true;
    } catch (e) { setMsg({ type: 'error', text: apiError(e) }); return false; }
  };

  const reset = async key => {
    if (!(await confirmAdminChange(t, shown(key), true))) return false;
    try {
      await adminResetText(lang, key, cascade);
      const codes = cascade ? SUPPORTED_LANGUAGES.map(l => l.code) : [lang];
      applyChanges(Object.fromEntries(codes.map(code => [code, { [key]: null }])));
      setMsg({ type: 'success', text: cascade ? t('admin.texts.reset_all_done') : t('admin.texts.reset_done') });
      return true;
    } catch (e) { setMsg({ type: 'error', text: apiError(e) }); return false; }
  };

  const editedCount = Object.keys(langOverrides).length;

  // AYK-552 (the owner: «في نصوص الموقع لا يوجد فيها اخفاء»): hides a line from the whole site, in every language, or shows it
  // again. The text itself is kept. This admin's own screen follows at once.
  const toggleHidden = async (key, hide) => {
    if (!(await confirmAdminChange(t, hide ? `إخفاء هذا السطر من الموقع: ${shown(key)}` : `إظهار هذا السطر في الموقع: ${shown(key)}`, hide))) return false;
    try {
      await adminSetTextHidden(key, hide);
      const next = hide ? [...new Set([...hiddenRef.current, key])] : hiddenRef.current.filter(item => item !== key);
      hiddenRef.current = next;
      setHidden(next);
      for (const code of SUPPORTED_LANGUAGES.map(l => l.code)) applyTextOverrides(code, { ...(overrides[code] || {}), __hidden: next });
      setMsg({ type: 'success', text: hide ? 'أُخفي السطر من الموقع في كل اللغات، ونصّه محفوظ. اضغط «إظهار» لإرجاعه.' : 'أُظهر السطر في الموقع من جديد.' });
      return true;
    } catch (e) { setMsg({ type: 'error', text: apiError(e) }); return false; }
  };

  const [replacing, setReplacing] = useState(false);
  // Replaces a unified term in every Arabic text that uses it (AYK-374).
  const replaceTerm = async (term, word) => {
    const targets = all.filter(([key, original]) => (langOverrides[key] ?? original).includes(term));
    if (!targets.length || !(await confirmAdminChange(t, `«${term}» ← «${word}» في ${targets.length} من النصوص`))) return false;
    setReplacing(true);
    const done = {};
    let failed = 0;
    for (const [key, original] of targets) {
      const text = (langOverrides[key] ?? original).split(term).join(word);
      try { await adminSaveText(lang, key, text, false); done[key] = text; } catch (_) { failed += 1; }
    }
    applyChanges({ [lang]: done });
    setReplacing(false);
    setSearch(word);
    setMsg({ type: failed ? 'warning' : 'success', text: `استُبدل «${term}» بـ«${word}» في ${Object.keys(done).length} من النصوص${failed ? `، وتعذّر ${failed}` : ''}.` });
    return true;
  };

  return (
    <div className="space-y-4">
      <AdminPageHeader title={t('admin.texts.title')} subtitle={t('admin.texts.subtitle')} />

      {msg && (
        <div role="status" className={`px-4 py-3 rounded-card text-[13.5px] font-semibold ${
          msg.type === 'success' ? 'bg-emerald-50 border border-emerald-200 text-emerald-700'
            : msg.type === 'warning' ? 'bg-amber-50 border border-amber-200 text-amber-800' : 'bg-rose-50 border border-rose-200 text-rose-700'
        }`}>{msg.text}</div>
      )}

      {/* AYK-390 (the owner: «ما فيه بحث»): the search first, at the top; the
          terms below it, folded until opened. */}
      <div className="bg-surface rounded-card border-2 border-primary/40 p-3 flex flex-wrap items-center gap-2">
        <input type="search" value={search} onChange={e => setSearch(e.target.value)} ref={searchRef}
          placeholder={`🔎 ${t('admin.texts.search')}`} className="input py-2 text-[14px] flex-1 min-w-[200px]" data-testid="texts-search" />
        <label className="flex items-center gap-1.5 text-[13px] text-fg">
          <input type="checkbox" checked={editedOnly} onChange={e => setEditedOnly(e.target.checked)} />
          {t('admin.texts.edited_only')} ({editedCount})
        </label>
        <label className="flex items-center gap-1.5 text-[13px] text-fg">
          <input type="checkbox" checked={hiddenOnly} onChange={e => setHiddenOnly(e.target.checked)} data-testid="texts-hidden-only" />
          المخفية فقط ({hidden.length})
        </label>
        <p className="basis-full m-0 text-[12px] text-fg-muted" data-testid="texts-translate-all">🌐 {t('admin.texts.arabic_only_hint')}</p>
      </div>

      <TermsBlock all={all} overrides={langOverrides} onShow={term => { setSearch(term); searchRef.current?.scrollIntoView({ block: 'center' }); }} onReplace={replaceTerm} busy={replacing} />

      {loading ? (
        <div className="space-y-1">
          {Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-[52px] rounded-card bg-surface border border-border animate-pulse" />)}
        </div>
      ) : matches.length === 0 ? (
        <div className="bg-surface rounded-card border border-border"><EmptyState icon="🔤" title={t('admin.texts.no_results')} /></div>
      ) : (
        <>
          <HelpHead help={HELP.text} />
          <div className="text-[12.5px] text-fg-muted">{t('admin.texts.count', { shown: Math.min(limit, matches.length), total: matches.length })}</div>
          <div className="bg-surface rounded-card border border-border divide-y divide-border overflow-hidden">
            {matches.slice(0, limit).map(([key, original]) => (
              <TextRow key={`${lang}:${key}`} lang={lang} textKey={key} original={original}
                edited={langOverrides[key]} hidden={hidden.includes(key)} onSave={save} onReset={reset} onToggleHidden={toggleHidden} />
            ))}
          </div>
          {matches.length > limit && (
            <div className="text-center">
              <AdminButton variant="secondary" onClick={() => setLimit(limit + PAGE)}>{t('admin.texts.show_more')}</AdminButton>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// AYK-503 (the owner: «اجعلها متقاربة وثلاث نقط أمام الحقل فيه تعديل / حفظ»): tight rows; each field is locked until
// «تعديل» in the ⋮ menu in front of it, and «حفظ» is in the same menu (with «تراجع» and «استرجاع الأصل» when they apply).
// The administration is Arabic only, so these words are written here and not in the language files.
function TextRow({ lang, textKey, original, edited, hidden = false, onSave, onReset, onToggleHidden }) {
  const { t } = useTranslation();
  const current = edited ?? original;
  const [value, setValue] = useState(current);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef(null);
  const fieldRef = useRef(null);
  useEffect(() => { setValue(current); }, [current]);
  useEffect(() => {
    if (!menu) return undefined;
    const close = event => { if (!menuRef.current?.contains(event.target)) setMenu(false); };
    const escape = event => { if (event.key === 'Escape') setMenu(false); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape); };
  }, [menu]);

  const changed = value !== current;
  const empty = !value.trim();
  const partsOk = samePlaceholders(original, value);
  const dir = getLanguageDir(lang);
  const canSave = changed && !empty && partsOk && !busy;

  const run = async action => {
    setBusy(true);
    try { return await action(); } finally { setBusy(false); }
  };
  const startEdit = () => { setMenu(false); setEditing(true); setTimeout(() => fieldRef.current?.focus(), 0); };
  const save = async () => { setMenu(false); if (await run(() => onSave(textKey, value))) setEditing(false); };
  const undo = () => { setMenu(false); setValue(current); setEditing(false); };
  const resetToOriginal = async () => { setMenu(false); await run(() => onReset(textKey)); };
  const toggleHidden = async () => { setMenu(false); await run(() => onToggleHidden(textKey, !hidden)); };

  const item = 'w-full text-start px-3 py-1.5 text-[13px] font-semibold bg-transparent border-0 hover:bg-slate-50 disabled:opacity-40 disabled:hover:bg-transparent cursor-pointer';
  return (
    <div className={`px-2 py-1 ${hidden ? 'bg-slate-100' : edited !== undefined ? 'bg-amber-50/60' : ''}`} data-testid="text-row" data-hidden={hidden ? 'true' : 'false'}>
      <div className="flex flex-wrap items-center gap-1.5 text-[10px] leading-tight mb-0.5">
        {/* AYK-563 (the owner: «فقط النص المعروض وتعريف بمكانه»): where the text shows, in Arabic; the internal name is not shown. */}
        <span className="flex-1 min-w-0 truncate text-fg-subtle font-semibold" title={textPlace(textKey)} data-testid="text-place" data-key={textKey}>📍 {textPlace(textKey)}</span>
        {hidden && <span className="shrink-0 whitespace-nowrap px-1.5 rounded-pill bg-slate-300 text-slate-800 font-bold" data-testid="text-hidden-badge">مخفي من الموقع</span>}
        {edited !== undefined && <span className="shrink-0 px-1.5 rounded-pill bg-amber-100 text-amber-800 font-bold">{t('admin.texts.edited')}</span>}
        {edited !== undefined && <span dir={dir} className="text-fg-muted truncate" title={original}>· {t('admin.texts.original')}: {original}</span>}
        {/* AYK-541 (the owner: «حقل الحفظ والتعديل ما هو ظاهر»): the same actions as the ⋮ menu, always in sight on the row's own line (the rows stay tight). */}
        <span className="ms-auto flex shrink-0 items-center gap-1" data-testid="text-actions">
          {!editing && <button type="button" className="px-2 py-0.5 rounded-pill border text-[11.5px] font-bold leading-none cursor-pointer disabled:opacity-40 bg-white border-slate-300 text-slate-700" onClick={startEdit} disabled={busy} data-testid="text-edit">✏️ تعديل</button>}
          {editing && <button type="button" className="px-2 py-0.5 rounded-pill border text-[11.5px] font-bold leading-none cursor-pointer disabled:opacity-40 bg-primary text-primary-fg border-primary" onClick={save} disabled={!canSave} data-testid="text-save">💾 حفظ</button>}
          {(changed || editing) && <button type="button" className="px-2 py-0.5 rounded-pill border text-[11.5px] font-bold leading-none cursor-pointer disabled:opacity-40 bg-white border-slate-300 text-slate-700" onClick={undo} disabled={busy} data-testid="text-undo">↩️ تراجع</button>}
          {edited !== undefined && !changed && !editing && <button type="button" className="px-2 py-0.5 rounded-pill border text-[11.5px] font-bold leading-none cursor-pointer disabled:opacity-40 bg-white border-amber-300 text-amber-800" onClick={resetToOriginal} disabled={busy} data-testid="text-reset">♻️ الأصل</button>}
          {!editing && !changed && <button type="button" className={`px-2 py-0.5 rounded-pill border text-[11.5px] font-bold leading-none cursor-pointer disabled:opacity-40 ${hidden ? 'bg-slate-700 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-700'}`} onClick={toggleHidden} disabled={busy} data-testid="text-hide">{hidden ? '👁️ إظهار' : '🙈 إخفاء'}</button>}
        </span>
      </div>
      <div className="flex items-start gap-1">
        <div className="relative shrink-0" ref={menuRef}>
          <button type="button" aria-label="خيارات النص" aria-haspopup="menu" aria-expanded={menu} data-testid="text-menu"
            onClick={() => setMenu(v => !v)}
            className="w-8 h-8 grid place-items-center rounded-pill bg-transparent border-0 text-[18px] leading-none text-slate-600 hover:bg-slate-100 cursor-pointer">⋮</button>
          {menu && (
            <div role="menu" className="absolute z-20 top-9 start-0 min-w-[150px] rounded-card bg-white border border-slate-200 shadow-lift py-1" data-testid="text-menu-list">
              <button type="button" role="menuitem" className={item} onClick={startEdit} disabled={editing || busy} data-testid="text-menu-edit">✏️ تعديل</button>
              <button type="button" role="menuitem" className={item} onClick={save} disabled={!canSave} data-testid="text-menu-save">💾 حفظ</button>
              {(changed || editing) && <button type="button" role="menuitem" className={item} onClick={undo} disabled={busy} data-testid="text-menu-undo">↩️ تراجع</button>}
              {edited !== undefined && !changed && <button type="button" role="menuitem" className={`${item} text-amber-800`} onClick={resetToOriginal} disabled={busy} data-testid="text-menu-reset">♻️ استرجاع الأصل</button>}
              {!editing && !changed && <button type="button" role="menuitem" className={item} onClick={toggleHidden} disabled={busy} data-testid="text-menu-hide">{hidden ? '👁️ إظهار في الموقع' : '🙈 إخفاء من الموقع'}</button>}
            </div>
          )}
        </div>
        <textarea ref={fieldRef} dir={dir} value={value} onChange={e => setValue(e.target.value)} maxLength={5000} readOnly={!editing}
          rows={Math.min(6, Math.max(1, String(value).split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 45)), 0)))}
          className={`input flex-1 min-w-0 text-[13.5px] leading-snug ${editing ? '' : 'bg-slate-50 text-slate-700 cursor-default'}`}
          style={{ minHeight: 0, height: 'auto', padding: '4px 8px', resize: editing ? 'vertical' : 'none' }} data-testid="text-field" />
      </div>
      {!partsOk && <p className="text-[11.5px] text-rose-700 mt-0.5 mb-0">{t('admin.texts.placeholders', { parts: textPlaceholders(original).join(' ') })}</p>}
      {empty && <p className="text-[11.5px] text-rose-700 mt-0.5 mb-0">{t('admin.texts.empty_value')}</p>}
    </div>
  );
}

// AYK-374 (the owner: «أضفها في نصوص الموقع: طالب الخدمة، مقدم الخدمة، المهنة، حسابي، طلباتي وأعمالي»).
// The site's unified terms (docs/TERMS.md) in one place: how many texts use each, «عرض» lists them
// below, and a new word replaces it in every Arabic text at once (each saved like a single edit).
// AYK-448 (the owner: «أضف الكلمات في نصوص الموقع»): the words of the board («اعرض لي» and its boxes,
// «تم مؤخرًا»).
const TERMS = ['طالب الخدمة', 'مقدم الخدمة', 'المهنة', 'حسابي', 'طلباتي', 'أعمالي',
  'اعرض لي', 'مهنتي', 'منطقتي', 'مشابه لطلبي', 'مشابه لطلباتي', 'تم مؤخرًا'];

function TermsBlock({ all, overrides, onShow, onReplace, busy }) {
  const [drafts, setDrafts] = useState({});
  const current = ([key, original]) => overrides[key] ?? original;
  return (
    <details className="bg-surface rounded-card border border-border p-3 space-y-2" data-testid="terms-block">
      <summary className="font-extrabold text-[15px] cursor-pointer">📘 المصطلحات الموحّدة ({TERMS.length})</summary>
      <p className="m-0 text-[12px] text-fg-muted">كل مصطلح بمعنى واحد في الموقع والتطبيق والإدارة. «عرض» يُظهر النصوص التي فيها المصطلح. والاستبدال يغيّر هذه الصيغة في كل النصوص العربية دفعة واحدة؛ صيغ الجمع (مثل «طالبو الخدمة») تظهر بالبحث وتُعدّل من سطرها.</p>
      <HelpHead help={HELP.term} />
      <div className="divide-y divide-border">
        {TERMS.map(term => {
          const uses = all.filter(entry => current(entry).includes(term)).length;
          const next = drafts[term] ?? '';
          return (
            <div key={term} className="py-2 flex flex-wrap items-center gap-2" data-testid={`term-${term}`}>
              <span className="font-bold min-w-[110px]">{term}</span>
              <span className="text-[12px] text-fg-muted">يظهر في {uses} من النصوص</span>
              <button type="button" className="text-[12.5px] font-semibold text-primary underline bg-transparent border-0 p-0" onClick={() => onShow(term)}>عرض</button>
              <input className="input py-1 text-[13px] flex-1 min-w-[140px]" placeholder="المصطلح الجديد" value={next}
                onChange={e => setDrafts(d => ({ ...d, [term]: e.target.value }))} />
              <AdminButton variant="secondary" disabled={busy || !next.trim() || next.trim() === term || !uses}
                onClick={async () => { if (await onReplace(term, next.trim())) setDrafts(d => ({ ...d, [term]: '' })); }}>استبدال في الكل</AdminButton>
            </div>
          );
        })}
      </div>
    </details>
  );
}
