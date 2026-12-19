// AYK-572: the browser tab's title from the page's own heading: «<heading> — <brand>», without emoji.
const EMOJI = /\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]|\u{FE0F}|\u{200D}/gu;

export function headingTitle(text, brand) {
  const heading = String(text || '').replace(EMOJI, '').replace(/\s+/g, ' ').trim();
  return heading && heading !== brand ? `${heading} — ${brand}` : null;
}
