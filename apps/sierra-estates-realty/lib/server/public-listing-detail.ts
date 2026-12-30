import 'server-only';
import { getSupabase } from '@sierra-estates/db';
import { publicDescription, scrubOwnerContactText } from '@/lib/server/owner-privacy';
import { listingPhotoLinks } from '@/lib/inventory/photo-links';
import { isPriceRefused } from '@/lib/server/price-sanity';
import { isClientPublished, isPublishableCode } from '@/lib/inventory/public-surface';
import { isListingExpired } from '@/lib/inventory/freshness';
import { getCuratedListingImage } from '@/lib/site/luxury-images';
import { migrateMediaUrl } from '@/lib/media/remote-media';

// A public read that hangs takes the whole request with it. On the Worker that
// surfaces as an empty 503 from Cloudflare with no page at all, which is what
// eight property pages did on 2026-12-22 while the database was saturated.
// The read is bounded instead: a slow database answers "unavailable" (503 from
// the API, the not-found state on the page) rather than nothing.
const READ_TIMEOUT_MS = 4000;

/**
 * THE DEADLINE HAS TO CANCEL THE READ, NOT ONLY STOP WAITING FOR IT (2026-12-29).
 *
 * This used to be a Promise.race against a rejecting timer: when the deadline
 * won, the caller got its error but the PostgREST request behind it kept
 * running, holding a subrequest open on an isolate that had already answered.
 * The read is handed an AbortSignal and the same timer aborts it, so the
 * deadline ends the request it is measuring. The rejection message is kept
 * exactly as before, so callers and logs read the same.
 */
function withDeadline<T>(
  work: (signal: AbortSignal) => PromiseLike<T>,
  ms: number,
  what: string,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return Promise.resolve(work(controller.signal))
    .catch((error) => {
      if (controller.signal.aborted) throw new Error(`${what} timed out after ${ms}ms`);
      throw error;
    })
    .finally(() => clearTimeout(timer));
}

// Public-safe columns only. Never read owner contacts or raw_data on this path.
const PUBLIC_COLUMNS = 'id,code,sbr_code,ref_id,title,compound,location_area,property_type,bedrooms,bathrooms,area_sqm,price,price_currency,deal_type,img,images,description,finishing_type,furnishing_status,publish_to_client,published_at,reconfirmed_at,virtual_tour_url';
export async function readPublicListing(identifier: string): Promise<Record<string, unknown> | null> {
  const supabase = getSupabase(); // anonymous public reader, never the service-role client
  const key = identifier.trim();
  if (!key || key.length > 200) return null;
  const columns = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(key) ? ['id', 'code', 'sbr_code', 'ref_id'] : ['code', 'sbr_code', 'ref_id'];
  // CODES WITH A PLUS SIGN (2026-12-22). Four of the 365 units on the public
  // surface carry a '+' in their code ("MI-S-4F-38M+G+P"). A '+' in a URL path
  // may arrive as '+' or as a space depending on which layer decoded it, and a
  // space never matches the stored code, so the sitemap advertised four pages
  // that answered 404 while /api/listings/[id] answered 200 for the same id.
  // Both readings are tried; the stored value decides.
  const keys = [key];
  if (key.includes('+')) keys.push(key.replace(/\+/g, ' '));
  if (key.includes(' ')) keys.push(key.replace(/ /g, '+'));
  for (const candidate of keys) for (const column of columns) {
    const { data, error } = await withDeadline(
      (signal) => supabase.from('listings').select(PUBLIC_COLUMNS)
        .eq('publish_status', 'PUBLISHABLE').in('status', ['active', 'available']).eq(column, candidate)
        .abortSignal(signal).limit(1),
      READ_TIMEOUT_MS,
      'public listing read',
    );
    if (error) throw new Error('Public listing lookup unavailable');
    const row = data?.[0];
    if (!row) continue;
    // The publish gate keeps impossible prices out of the table on the way in,
    // but a row that was already live when the gate arrived stays live. Serving
    // it here would put 700,000,000 EGP for 38 sqm behind a working link, so an
    // impossible price answers exactly like a missing listing: 404, no page.
    // The same answer covers a rent below the 1,000 EGP floor (2026-12-27): the
    // gate refuses those rows, and six of them were still reachable by direct
    // link because this reader only asked the per-sqm question.
    if (
      isPriceRefused({
        price: row.price,
        areaSqm: row.area_sqm,
        currency: row.price_currency,
        mode: row.deal_type,
      })
    )
      return null;
    // THE PUBLIC SURFACE (owner decision, 2026-12-18 3:41pm): the site carries
    // only units that are available now and have a real photo. A row without a
    // photo is not published here — it is served as a compound sheet instead.
    // Same answer as a missing listing: 404, no page. Serving it unindexed was
    // rejected on purpose: a page that still carries the unit is the catalogue
    // he asked us to stop carrying, only quieter, and it still costs a read.
    // A code that cannot be a URL has no page either (owner report 2026-12-22):
    // the sitemap advertised 22 of them and every one answered 404. Now the rule
    // is applied on both sides, so the sitemap stops listing them and the page
    // answers the same way if one is reached by hand.
    if (!isPublishableCode(row.code || row.sbr_code || row.ref_id || row.id)) return null;
    // STAFF MODERATION (2026-12-22): `publish_to_client` false is a person's
    // decision not to show this row to a client. The column was stored and read
    // by nothing, so three live pages served rows that had been switched off.
    if (!isClientPublished(row)) return null;
    // THE 30-DAY CLOCK (2026-12-25). A listing stops being served 30 days
    // after the later of "went live" and "a person last confirmed it is still
    // available" — see lib/inventory/freshness.ts for why those two dates and
    // no other. An expired unit answers exactly like a missing one: 404, no
    // page. Nothing is deleted and the row is not touched; the next
    // re-confirmation puts it back on the site.
    if (isListingExpired(row)) return null;
    const images = listingPhotoLinks(row.img, row.images);
    // THE PHOTO RULE, APPLIED AFTER THE FALLBACK (2026-12-24). The rule is that
    // a listing is served with a real photo. It used to be checked on the raw
    // row before anything else ran, which was fine while every stored URL was
    // presumed alive: once a dead URL stopped counting as a photo, a listing
    // whose only photo was dead answered 404 instead of falling back, and
    // /property/OSA540-D2 went from 200 to 404 on deploy. The check now runs on
    // the resolved list, after the curated compound photo has had its chance.
    if (images.length === 0) {
      const curated = getCuratedListingImage({
        id: row.id ?? undefined,
        code: row.code || row.sbr_code || row.ref_id || row.id || undefined,
        compound: row.compound || row.location_area || '',
        type: row.property_type ?? undefined,
      });
      const migrated = migrateMediaUrl(curated);
      if (migrated) images.push(migrated);
    }
    // No stored photo and no curated photo for this compound: not a page.
    if (images.length === 0) return null;
    return { id: row.id, code: row.code || row.sbr_code || row.ref_id || row.id,
      title: scrubOwnerContactText(row.title), compound: row.compound || row.location_area || '', locationArea: row.location_area || '',
      propertyType: row.property_type, type: row.property_type, bedrooms: row.bedrooms, beds: row.bedrooms,
      bathrooms: row.bathrooms, bath: row.bathrooms, areaSqm: row.area_sqm, area: row.area_sqm,
      price: [999, 5_000_000].includes(Number(row.price)) ? 0 : Number(row.price) || 0,
      priceCurrency: row.price_currency || null, dealType: row.deal_type, mode: row.deal_type,
      img: images[0] || '', images, description: publicDescription(row.description) || '',
      // The date the page prints. `listedAt` is when the ad went live;
      // `reconfirmedAt` is the last human confirmation, printed only when it
      // exists (never a fabricated "checked today").
      listedAt: row.published_at || null,
      reconfirmedAt: row.reconfirmed_at || null,
      finishing: row.finishing_type || '', furnishing: row.furnishing_status || '',
      // The 3D tour a unit already has stored. Nothing rendered it before;
      // the property page now hands it to components/virtual-tour/VirtualTourViewer.
      virtualTourUrl: typeof row.virtual_tour_url === 'string' && /^https?:\/\//i.test(row.virtual_tour_url) ? row.virtual_tour_url : null };
  }
  return null;
}
