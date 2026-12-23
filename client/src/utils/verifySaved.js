// AYK-573: what the server answers after a save must hold what was sent. Only the fields the answer carries
// are compared (the server may leave some out), and each by its kind: ids and flags as numbers, a map point
// to a few metres, text without outer or repeated spaces, and empty, null and missing as the same.
const POINT = new Set(['latitude', 'longitude', 'fixed_latitude', 'fixed_longitude']);
const TEXT = new Set(['address', 'full_name', 'fixed_address']);
// The server writes these in its own form (a phone with its country code), so they are not compared.
const OWN_FORM = new Set(['phone', 'email', 'password', 'whatsapp_number']);
const empty = value => value === null || value === undefined || value === '';

export function sameSaved(key, sent, got) {
  if (empty(sent) || empty(got)) return empty(sent) === empty(got);
  if (Array.isArray(sent)) return Array.isArray(got) && [...sent].map(Number).sort().join() === [...got].map(Number).sort().join();
  if (POINT.has(key)) return Math.abs(Number(sent) - Number(got)) < 0.0001;
  if (TEXT.has(key)) return String(sent).replace(/\s+/g, ' ').trim() === String(got).replace(/\s+/g, ' ').trim();
  if (typeof sent === 'boolean' || typeof got === 'boolean') return Number(Boolean(Number(sent) || sent === true)) === Number(Boolean(Number(got) || got === true));
  if (!Number.isNaN(Number(sent)) && !Number.isNaN(Number(got))) return Number(sent) === Number(got);
  return String(sent).trim() === String(got).trim();
}

// The keys that were sent and came back different (none: saved as sent).
export function unsavedKeys(sent, saved, keys = Object.keys(sent || {})) {
  if (!saved || typeof saved !== 'object') return keys;
  return keys.filter(key => !OWN_FORM.has(key) && key in saved && !sameSaved(key, sent[key], saved[key]));
}
