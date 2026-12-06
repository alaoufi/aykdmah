import { getToken } from '../services/api';

// AYK-548: tells the server where this visit came from and how it goes, so the administration can see which sources and
// regions bring real visitors. One visit = one session that ends after 30 minutes without activity. Only the site (never the
// administration). Nothing about the person is sent: the source of the link, the page, and counts of seconds, touches and pages.
const KEY = 'ayk_vs';
const IDLE_MS = 30 * 60 * 1000;
const BEAT_MS = 20 * 1000;
const CLICK_IDS = ['ttclid', 'sccid', 'scid', 'fbclid', 'gclid', 'msclkid', 'twclid'];
const ENDPOINT = '/api/visits/track';

let state = null; // { sid, at, seconds, taps, pages }
let started = false;
let tickTimer = null;
let beatTimer = null;

const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) { return null; } };
const write = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (_) { /* storage blocked */ } };
const makeSid = () => `v${Date.now().toString(36)}${Array.from(crypto.getRandomValues(new Uint8Array(9)), b => b.toString(36).padStart(2, '0')).join('')}`.slice(0, 40);

function post(body, { beacon = false } = {}) {
  const payload = JSON.stringify({ sid: state?.sid, ...body });
  const token = (() => { try { return getToken(); } catch (_) { return null; } })();
  if (beacon && !token && navigator.sendBeacon) { try { if (navigator.sendBeacon(ENDPOINT, new Blob([payload], { type: 'application/json' }))) return; } catch (_) { /* fall back */ } }
  // keepalive only when the page is going away; a long-lived request on a normal one keeps the browser's «network busy» state up
  fetch(ENDPOINT, { method: 'POST', keepalive: beacon, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: payload })
    .then(response => response.text()) // read to the end, so the browser sees the request as finished
    .catch(() => {});
}

const beat = options => { if (!state) return; write(); post({ type: 'beat', seconds: state.seconds, taps: state.taps, pages: state.pages }, options); };

export function startVisitTracking() {
  if (started || typeof window === 'undefined' || /^\/admin(\/|$)/.test(window.location.pathname)) return;
  started = true;
  const saved = read();
  const fresh = !saved || !saved.sid || Date.now() - Number(saved.at || 0) > IDLE_MS;
  state = fresh ? { sid: makeSid(), at: Date.now(), seconds: 0, taps: 0, pages: 1 } : { ...saved, at: Date.now() };
  write();
  if (fresh) {
    const query = new URLSearchParams(window.location.search);
    const click = CLICK_IDS.find(id => query.has(id)) || '';
    post({
      type: 'start', utm_source: query.get('utm_source') || '', utm_medium: query.get('utm_medium') || '', utm_campaign: query.get('utm_campaign') || '',
      click, ref: document.referrer || '', landing: window.location.pathname, wd: navigator.webdriver ? 1 : 0,
    });
  }
  const touch = () => { state.taps += 1; state.at = Date.now(); };
  let lastScroll = 0;
  window.addEventListener('pointerdown', touch, { passive: true });
  window.addEventListener('keydown', touch, { passive: true });
  window.addEventListener('scroll', () => { const now = Date.now(); if (now - lastScroll > 1000) { lastScroll = now; touch(); } }, { passive: true });
  tickTimer = setInterval(() => { if (document.visibilityState === 'visible') { state.seconds += 1; state.at = Date.now(); } }, 1000);
  beatTimer = setInterval(() => { if (document.visibilityState === 'visible') beat(); }, BEAT_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') beat({ beacon: true }); });
  window.addEventListener('pagehide', () => beat({ beacon: true }));
}

export function trackPage() { if (state) { state.pages += 1; state.at = Date.now(); } }
// 'opened' | 'requested' | 'completed' | 'failed' (with the server's reason; the number is removed on the server too)
export function trackSignup(stage, message = '') { if (state) post({ type: 'funnel', stage, message: String(message || '').slice(0, 200) }); }
export function stopVisitTracking() { clearInterval(tickTimer); clearInterval(beatTimer); started = false; }
