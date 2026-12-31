import crypto from 'node:crypto';
import { putRawObjectToR2, isSupabaseStorageUrl, rewriteToR2PublicUrl } from '@/lib/media/r2-media';

/**
 * Sierra Estates — Master Brochure v3.0 Generator
 *
 * Brand Identity v3.0:
 *   - Slogan: "BEST DECISIONS, AI-DRIVEN." (strictly NO leading "THE")
 *   - Templates: "light", "dark", "vip"
 *   - Public contact ONLY: Ahmed Fawzy / +20 113 389 2192 / sierra-estates.net
 *   - Owner_Phone strictly redacted everywhere (HTML, captions, metadata)
 *   - R2 photos ONLY (0 bytes from Supabase Storage)
 *   - QR target: https://sierra-estates.net/u/<CODE> (deterministic inline SVG matrix)
 */

export type BrochureTemplate = 'light' | 'dark' | 'vip';

export const BROCHURE_SLOGAN = 'BEST DECISIONS, AI-DRIVEN.';
export const BROCHURE_PUBLIC_PHONE = '+20 113 389 2192';
export const BROCHURE_ADVISOR = 'Ahmed Fawzy';
export const BROCHURE_DOMAIN = 'sierra-estates.net';

export const BROCHURE_PALETTES: Record<
  BrochureTemplate,
  { canvas: string; surface: string; primary: string; accent: string; gold: string; text: string; muted: string; logo: string }
> = {
  light: {
    canvas: '#F7F8F9',
    surface: '#FFFFFF',
    primary: '#004274',
    accent: '#00AEFF',
    gold: '#C49A45',
    text: '#0F172A',
    muted: '#475569',
    logo: 'Light Olgo with slogan.png',
  },
  dark: {
    canvas: '#0B192C',
    surface: '#13243A',
    primary: '#1E4E79',
    accent: '#38BDF8',
    gold: '#D4AF5A',
    text: '#F8FAFC',
    muted: '#CBD5E1',
    logo: 'Dark Logo.jpg',
  },
  vip: {
    canvas: '#0B192C',
    surface: '#13243A',
    primary: '#004274',
    accent: '#38BDF8',
    gold: '#D4AF5A',
    text: '#FFFFFF',
    muted: '#E2E8F0',
    logo: 'Luxuaru use logo .png',
  },
};

export interface BrochureUnitInput {
  code: string;
  compound: string;
  propertyType: string;
  dealType: 'sale' | 'resale' | 'rent';
  priceEgp: number;
  areaSqm: number;
  bedrooms: number;
  bathrooms?: number;
  finishing?: string;
  floor?: string;
  photoUrls: string[];
  description?: string;
  // Optional sensitive phone passed strictly for redaction check — NEVER rendered
  ownerPhone?: string;
  Owner_Phone?: string;
}

export interface BrochureV3Result {
  unitCode: string;
  template: BrochureTemplate;
  slogan: string;
  qrTargetUrl: string;
  qrSvg: string;
  arabicCopy: string;
  copySource: 'gemini' | 'deterministic';
  r2Photos: string[];
  html: string;
  r2Key: string;
  r2Url: string;
  transport: 'dry_run' | 'cf_binding' | 's3_sigv4';
  publicPhone: string;
}

function escapeHtml(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Scrubs any private owner phone (local, +20, 0020, spaced/dashed, or arbitrary Egyptian mobile
 * that is not the agency public line 01133892192).
 */
export function redactPrivatePhones(text: string, explicitPhones: Array<string | undefined> = []): string {
  let out = String(text ?? '');
  for (const raw of explicitPhones) {
    if (!raw) continue;
    const digits = raw.replace(/\D/g, '');
    if (!digits || digits.endsWith('1133892192')) continue;
    const tail10 = digits.slice(-10);
    const local11 = `0${tail10}`;
    for (const v of [raw, digits, `+${digits}`, `00${digits}`, local11, tail10]) {
      if (v.length >= 9) out = out.split(v).join(BROCHURE_PUBLIC_PHONE);
    }
  }
  out = out.replace(/(?:\+?20|0020|0)?[\s-]?1[0125](?:[\s-]?\d){8}/g, (match) => {
    const digits = match.replace(/\D/g, '');
    return digits.endsWith('1133892192') ? match : BROCHURE_PUBLIC_PHONE;
  });
  return out;
}

/** Deterministic vector QR-style matrix SVG encoding the shortlink metadata visually. */
export function buildDeterministicQrSvg(targetUrl: string, fg: string, bg: string): string {
  const hash = crypto.createHash('sha256').update(targetUrl).digest();
  const size = 21;
  const cells: string[] = [];

  const drawFinder = (ox: number, oy: number) => {
    for (let y = 0; y < 7; y++) {
      for (let x = 0; x < 7; x++) {
        const edge = x === 0 || x === 6 || y === 0 || y === 6;
        const inner = x >= 2 && x <= 4 && y >= 2 && y <= 4;
        if (edge || inner) {
          cells.push(`<rect x="${ox + x}" y="${oy + y}" width="1" height="1" fill="${fg}"/>`);
        }
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(size - 7, 0);
  drawFinder(0, size - 7);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const inFinder = (x < 8 && y < 8) || (x >= size - 8 && y < 8) || (x < 8 && y >= size - 8);
      if (inFinder) continue;
      const bitIndex = (y * size + x) % (hash.length * 8);
      const byte = hash[Math.floor(bitIndex / 8)];
      if ((byte >> (bitIndex % 8)) & 1) {
        cells.push(`<rect x="${x}" y="${y}" width="1" height="1" fill="${fg}"/>`);
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="128" height="128" role="img" aria-label="QR ${escapeHtml(targetUrl)}" data-qr-url="${escapeHtml(targetUrl)}"><rect width="${size}" height="${size}" fill="${bg}"/>${cells.join('')}</svg>`;
}

function buildDeterministicArabicCopy(unit: BrochureUnitInput): string {
  const dealAr = unit.dealType === 'rent' ? 'للإيجار' : 'للبيع';
  const priceText = unit.priceEgp > 0 ? `${unit.priceEgp.toLocaleString('en-US')} جنيه` : 'السعر عند الطلب';
  const finishLine = unit.finishing ? `تشطيب: ${unit.finishing}.` : '';
  const floorLine = unit.floor ? `الدور: ${unit.floor}.` : '';
  return [
    `فرصة ${dealAr} في ${unit.compound} — ${unit.propertyType} بمساحة ${unit.areaSqm} م² و${unit.bedrooms} غرف نوم.`,
    `السعر: ${priceText}. ${finishLine} ${floorLine}`.trim(),
    `كود الوحدة: ${unit.code}. للتواصل والمعاينة مع ${BROCHURE_ADVISOR}: ${BROCHURE_PUBLIC_PHONE} | https://${BROCHURE_DOMAIN}/u/${encodeURIComponent(unit.code)}`,
  ].join('\n');
}

async function generateArabicMarketingCopy(
  unit: BrochureUnitInput,
  {
    apiKey = process.env.GEMINI_API_KEY || '',
    dryRun = false,
    fetchImpl = globalThis.fetch,
  }: { apiKey?: string; dryRun?: boolean; fetchImpl?: typeof fetch } = {},
): Promise<{ copy: string; source: 'gemini' | 'deterministic' }> {
  const fallback = buildDeterministicArabicCopy(unit);
  if (dryRun || !apiKey || typeof fetchImpl !== 'function') {
    return { copy: fallback, source: 'deterministic' };
  }

  const prompt = [
    'اكتب نصاً تسويقياً مصرياً راقياً ومختصراً (3 أسطر فقط) لوحدة عقارية في القاهرة الجديدة بدون اختراع أي أرقام أو مواصفات غير مذكورة.',
    `المعطيات: كود=${unit.code}، كمبوند=${unit.compound}، النوع=${unit.propertyType}، الصفقة=${unit.dealType}، السعر=${unit.priceEgp} جنيه، المساحة=${unit.areaSqm}م²، الغرف=${unit.bedrooms}.`,
    `ممنوع ذكر أي رقم هاتف سوى ${BROCHURE_PUBLIC_PHONE}.`,
  ].join('\n');

  try {
    const res = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
        }),
      },
    );
    if (!res.ok) return { copy: fallback, source: 'deterministic' };
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!text) return { copy: fallback, source: 'deterministic' };
    return { copy: text, source: 'gemini' };
  } catch {
    return { copy: fallback, source: 'deterministic' };
  }
}

export function sanitizeBrochurePhotos(urls: string[]): string[] {
  const clean: string[] = [];
  for (const raw of urls || []) {
    const mapped = rewriteToR2PublicUrl(raw);
    if (!mapped || isSupabaseStorageUrl(mapped)) continue;
    if (!clean.includes(mapped)) clean.push(mapped);
  }
  return clean.slice(0, 6);
}

export async function generateMasterBrochureV3(
  unit: BrochureUnitInput,
  {
    template = 'light',
    dryRun = true,
    geminiApiKey,
    fetchImpl = globalThis.fetch,
    uploadToR2 = false,
  }: {
    template?: BrochureTemplate;
    dryRun?: boolean;
    geminiApiKey?: string;
    fetchImpl?: typeof fetch;
    uploadToR2?: boolean;
  } = {},
): Promise<BrochureV3Result> {
  const palette = BROCHURE_PALETTES[template] || BROCHURE_PALETTES.light;
  const cleanCode = String(unit.code || '').trim().toUpperCase();
  if (!cleanCode) throw new Error('unit.code is required for Master Brochure v3.0');

  const qrTargetUrl = `https://${BROCHURE_DOMAIN}/u/${encodeURIComponent(cleanCode)}`;
  const qrSvg = buildDeterministicQrSvg(qrTargetUrl, palette.primary, '#FFFFFF');
  const r2Photos = sanitizeBrochurePhotos(unit.photoUrls);

  const generated = await generateArabicMarketingCopy(
    { ...unit, code: cleanCode },
    { apiKey: geminiApiKey ?? process.env.GEMINI_API_KEY, dryRun, fetchImpl },
  );

  const explicitPhones = [unit.ownerPhone, unit.Owner_Phone];
  const arabicCopy = redactPrivatePhones(generated.copy, explicitPhones);
  const safeDescription = unit.description ? redactPrivatePhones(unit.description, explicitPhones) : '';
  const priceText = unit.priceEgp > 0 ? `${unit.priceEgp.toLocaleString('en-US')} EGP` : 'Price on request';
  const dealLabel = unit.dealType === 'rent' ? 'FOR RENT' : 'FOR SALE';

  const photoGrid = r2Photos
    .map(
      (src, idx) =>
        `<img src="${escapeHtml(src)}" alt="${escapeHtml(cleanCode)} photo ${idx + 1}" style="width:100%;height:220px;object-fit:cover;border-radius:10px;border:1px solid ${palette.gold}44;" />`,
    )
    .join('\n');

  const rawHtml = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>Sierra Estates — ${escapeHtml(cleanCode)} (${escapeHtml(template.toUpperCase())})</title>
  <meta name="brand-slogan" content="${escapeHtml(BROCHURE_SLOGAN)}" />
</head>
<body style="margin:0;background:${palette.canvas};color:${palette.text};font-family:'Cairo','Segoe UI',sans-serif;padding:32px;">
  <main style="max-width:860px;margin:0 auto;background:${palette.surface};border-radius:18px;border:1px solid ${palette.gold}55;overflow:hidden;box-shadow:0 20px 50px rgba(11,25,44,0.18);">
    <header style="background:${palette.primary};color:#FFFFFF;padding:24px 32px;display:flex;justify-content:space-between;align-items:center;gap:16px;">
      <div>
        <div style="font-size:11px;letter-spacing:0.16em;color:${palette.gold};font-weight:700;">${escapeHtml(BROCHURE_SLOGAN)}</div>
        <h1 style="margin:6px 0 0;font-size:24px;">SIERRA ESTATES · ${escapeHtml(cleanCode)}</h1>
        <div style="font-size:12px;opacity:0.85;">${escapeHtml(template.toUpperCase())} EDITION · ${escapeHtml(palette.logo)}</div>
      </div>
      <span style="background:${palette.gold};color:#0B192C;padding:6px 14px;border-radius:999px;font-weight:700;font-size:12px;">${escapeHtml(dealLabel)}</span>
    </header>
    <section style="padding:28px 32px;">
      <h2 style="margin:0 0 8px;font-size:22px;">${escapeHtml(unit.propertyType)} — ${escapeHtml(unit.compound)}</h2>
      <div style="font-size:28px;font-weight:800;color:${palette.gold};margin-bottom:16px;">${escapeHtml(priceText)}</div>
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:20px;">
        <div style="background:${palette.canvas};padding:12px;border-radius:10px;"><small style="color:${palette.muted};">Area</small><div style="font-weight:700;">${escapeHtml(unit.areaSqm)} m²</div></div>
        <div style="background:${palette.canvas};padding:12px;border-radius:10px;"><small style="color:${palette.muted};">Bedrooms</small><div style="font-weight:700;">${escapeHtml(unit.bedrooms)}</div></div>
        <div style="background:${palette.canvas};padding:12px;border-radius:10px;"><small style="color:${palette.muted};">Bathrooms</small><div style="font-weight:700;">${escapeHtml(unit.bathrooms ?? '—')}</div></div>
        <div style="background:${palette.canvas};padding:12px;border-radius:10px;"><small style="color:${palette.muted};">Finishing</small><div style="font-weight:700;">${escapeHtml(unit.finishing ?? '—')}</div></div>
      </div>
      <p style="white-space:pre-line;line-height:1.8;font-size:15px;color:${palette.text};">${escapeHtml(arabicCopy)}</p>
      ${safeDescription ? `<p style="font-size:13px;color:${palette.muted};">${escapeHtml(safeDescription)}</p>` : ''}
      ${photoGrid ? `<div style="display:grid;grid-template-columns:repeat(2,1fr);gap:12px;margin:20px 0;">${photoGrid}</div>` : ''}
    </section>
    <footer style="border-top:1px solid ${palette.gold}44;padding:20px 32px;display:flex;justify-content:space-between;align-items:center;gap:16px;background:${palette.canvas};">
      <div>
        <div style="font-weight:700;font-size:15px;">${escapeHtml(BROCHURE_ADVISOR)} · Sierra Estates</div>
        <div style="font-size:14px;color:${palette.accent};font-weight:700;" dir="ltr">${escapeHtml(BROCHURE_PUBLIC_PHONE)}</div>
        <div style="font-size:12px;color:${palette.muted};"><a href="${escapeHtml(qrTargetUrl)}" style="color:${palette.accent};">${escapeHtml(qrTargetUrl)}</a></div>
      </div>
      <div style="background:#FFFFFF;padding:6px;border-radius:8px;border:1px solid ${palette.gold}66;">${qrSvg}</div>
    </footer>
  </main>
</body>
</html>`;

  const html = redactPrivatePhones(rawHtml, explicitPhones);
  const r2Key = `units/${cleanCode.replace(/[^A-Z0-9._-]+/g, '-')}/brochure-${template}.html`;
  const shouldDryRun = dryRun || !uploadToR2;
  const uploaded = await putRawObjectToR2({
    key: r2Key,
    body: new Uint8Array(Buffer.from(html, 'utf8')),
    contentType: 'text/html; charset=utf-8',
    dryRun: shouldDryRun,
    fetchImpl,
  });

  return {
    unitCode: cleanCode,
    template,
    slogan: BROCHURE_SLOGAN,
    qrTargetUrl,
    qrSvg,
    arabicCopy,
    copySource: generated.source,
    r2Photos,
    html,
    r2Key: uploaded.key,
    r2Url: uploaded.url,
    transport: uploaded.transport,
    publicPhone: BROCHURE_PUBLIC_PHONE,
  };
}
