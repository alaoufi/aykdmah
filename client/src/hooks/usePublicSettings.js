import { useEffect, useState } from 'react';
import { getPublicSettings } from '../services/serviceService';

// In-memory cache shared across the app — public settings change rarely
// and the result is small, so a single fetch per session is enough.
let cached = null;
let inflight = null;

export function fetchPublicSettings() {
  if (cached) return Promise.resolve(cached);
  if (inflight) return inflight;
  // AYK-514: the answer asked for by theme-init.js before the main file was read, used once; else the usual request.
  const early = typeof window !== 'undefined' && window.__aykSettings;
  if (early) window.__aykSettings = null;
  inflight = (early ? early.then(data => data || getPublicSettings()) : getPublicSettings())
    .then((data) => { cached = data || {}; return cached; })
    .catch(() => ({}))
    .finally(() => { inflight = null; });
  return inflight;
}

export default function usePublicSettings() {
  const [settings, setSettings] = useState(cached || {});
  const [loading, setLoading] = useState(!cached);
  useEffect(() => {
    let alive = true;
    fetchPublicSettings().then((s) => { if (alive) { setSettings(s); setLoading(false); } });
    return () => { alive = false; };
  }, []);
  return { settings, loading };
}

// Subscriptions are switched on from the administration; while off, every subscription page and
// link is hidden (AYK-147).
export const subscriptionsOn = settings => [true, 1, '1', 'true'].includes(settings?.subscriptions_enabled);

// AYK-404: «الاشتراك بالإعلانات المدفوعة» is switched on from the administration; while off, no
// «أعلن» link nor ad request is offered (the ads themselves keep showing).
export const paidAdsOn = settings => ![false, 'false', 0, '0'].includes(settings?.ads_user_requests_enabled ?? true);

// CSV setting → array of trimmed non-empty strings
export function csvToList(value, fallback = '') {
  return String(value ?? fallback).split(',').map((s) => s.trim()).filter(Boolean);
}

// AYK-481: the administration's switches for «متصل / آخر ظهور» and «متاح للعمل» (both shown unless switched off).
export const presenceOn = settings => ![false, 'false', 0, '0'].includes(settings?.presence_visible ?? true);
export const availabilityOn = settings => ![false, 'false', 0, '0'].includes(settings?.availability_visible ?? true);

// AYK-559: the group at the bottom of every page (clients and providers, visitors, copyright and version) shows
// unless the administration hides it.
export const footerStatsOn = settings => ![false, 'false', 0, '0'].includes(settings?.footer_stats_visible ?? true);
