/**
 * client-match.mjs — pure helpers for the Nov-30 client brief campaign.
 * No network, no writes. Used by queue-client-briefs-nov.mjs and its test.
 *
 * Rules (same as PF_Matches_2026 in the Sierra Working Copy sheet):
 *   direct match  = same deal, same compound, price within +/-20%, beds equal when known
 *   alternative   = same deal, price within +/-35%, same compound first, then others
 */

const STOCK = ['unsplash.com', 'placeholder', 'stock', 'pexels.com', 'pixabay.com', 'via.placeholder', 'dummyimage', 'lorempixel'];

/** Real hosted photo URLs only (https, not stock). Mirrors lib/inventory/photo-links.ts. */
export function realPhotos(unit, max = 3) {
  const vals = [unit.img, ...(Array.isArray(unit.images) ? unit.images : typeof unit.images === 'string' ? [unit.images] : [])];
  const out = [];
  for (const v of vals) {
    for (const part of String(v || '').split(/[|\n,]+/)) {
      const u = part.trim();
      if (!/^https:\/\//i.test(u) || /\s/.test(u) || STOCK.some((p) => u.toLowerCase().includes(p))) continue;
      if (!out.includes(u)) out.push(u);
    }
  }
  return out.slice(0, max);
}

/** Egyptian mobiles AND foreign E.164 numbers (the old script dropped 73 foreign clients). */
export function normalizePhone(raw) {
  const d = String(raw || '').replace(/\D/g, '');
  if (!d) return null;
  let n = d.replace(/^00/, '');
  if (/^20201[0125]\d{8}$/.test(n)) n = n.slice(2);
  if (/^01[0125]\d{8}$/.test(n)) return `+20${n.slice(1)}`;
  if (/^1[0125]\d{8}$/.test(n)) return `+20${n}`;
  if (/^201[0125]\d{8}$/.test(n)) return `+${n}`;
  if (String(raw).trim().startsWith('+') || String(raw).trim().startsWith('00')) {
    return n.length >= 8 && n.length <= 15 ? `+${n}` : null;
  }
  return null; // ambiguous local format: do not guess a country
}

const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const within = (price, budget, pct) => budget > 0 && price > 0 && Math.abs(price - budget) <= budget * pct;
const isAvailable = (u) => ['available', 'active'].includes(norm(u.status));

export function matchUnits(client, units, { directPct = 0.2, altPct = 0.35, maxDirect = 3, maxAlt = 3 } = {}) {
  const deal = norm(client.deal || 'rent');
  const pool = units.filter((u) => norm(u.deal || 'rent') === deal && isAvailable(u) && Number(u.price) > 0);
  const budget = Number(client.budget) || 0;
  const beds = client.beds === '' || client.beds == null ? null : Number(client.beds);
  const sameCompound = (u) => client.compound && norm(u.compound) === norm(client.compound);
  const bedsOk = (u) => beds == null || Number(u.beds) === beds;
  // closest price first, photos break ties
  const rank = (a, b) => Math.abs(a.price - budget) - Math.abs(b.price - budget) || realPhotos(b).length - realPhotos(a).length;

  const direct = pool.filter((u) => sameCompound(u) && within(u.price, budget, directPct) && bedsOk(u)).sort(rank).slice(0, maxDirect);
  const taken = new Set(direct.map((u) => u.code));
  const alternatives = pool
    .filter((u) => !taken.has(u.code) && within(u.price, budget, altPct) && bedsOk(u))
    .sort((a, b) => Number(sameCompound(b)) - Number(sameCompound(a)) || rank(a, b))
    .slice(0, maxAlt);
  return { direct, alternatives };
}

const fmt = (n) => Number(n).toLocaleString('en-US');
const unitLine = (u) =>
  `• ${u.compound}${u.beds ? `، ${u.beds} غرف` : ''}${u.area ? `، ${u.area} متر` : ''}، ${fmt(u.price)} جنيه في الشهر`;

/** First name only is not safe for mixed-script names, so use the name as given. */
export function buildMessage(client, { direct, alternatives }, { catalogUrl, requestUrl }) {
  const hello = `أهلاً ${client.name}، معاك أحمد من سيرا إستيتس للتسويق العقاري. شكراً على استفسارك على Property Finder${client.compound ? ` عن ${client.compound}` : ''}.`;
  const confirm = 'هأكد لك التوافر والسعر النهائي قبل أي حاجة.';
  if (direct.length) {
    return [hello, 'عندنا اختيارات قريبة من طلبك:', ...direct.map(unitLine), '', `${confirm} ${direct.some((u) => realPhotos(u).length) ? 'وببعتلك صور الوحدات المتاحة. ' : ''}تحب نحدد ميعاد معاينة؟`].join('\n');
  }
  if (alternatives.length) {
    return [hello, 'ملقتش تطابق مظبوط، بس عندنا بدائل قريبة:', ...alternatives.map(unitLine), '', `${confirm} تحب نحدد ميعاد معاينة؟`].join('\n');
  }
  return [
    hello,
    'ممكن تقولي الميزانية وعدد الغرف وميعاد الاستلام المطلوب عشان أرشحلك أنسب الوحدات؟',
    `وده كتالوج الوحدات المتاحة عندنا لحد ما نحدد طلبك: ${catalogUrl}`,
  ].join('\n');
}

/**
 * Catalog for clients with no match: all available units in the requested deal,
 * grouped by compound, with real photo links when they exist.
 */
export function buildCatalog(units, deal = 'rent') {
  const byCompound = {};
  for (const u of units.filter((x) => norm(x.deal || 'rent') === norm(deal) && isAvailable(x) && Number(x.price) > 0)) {
    (byCompound[u.compound || '—'] ||= []).push({ code: u.code, beds: u.beds || null, area: u.area || null, price: u.price, photos: realPhotos(u, 5) });
  }
  for (const k of Object.keys(byCompound)) byCompound[k].sort((a, b) => a.price - b.price);
  return byCompound;
}

/** Spaced slots (6-10 min, 09:00-22:00 Africa/Cairo, UTC+2 in winter). */
export function nextSlot(prev, rand = Math.random) {
  let d = new Date(prev.getTime() + (6 + Math.floor(rand() * 5)) * 60000);
  const hour = (x) => (x.getUTCHours() + 2) % 24;
  if (hour(d) >= 22 || hour(d) < 9) {
    const n = new Date(d);
    n.setUTCHours(7, 0, 0, 0);
    if (n.getTime() <= d.getTime()) n.setUTCDate(n.getUTCDate() + 1);
    d = n;
  }
  return d;
}
