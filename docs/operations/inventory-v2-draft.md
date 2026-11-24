# Draft: paginated live public inventory

Not deployed. Merge and production deployment require the owner's decision about the changed loading behavior.

## Visitor change

The radar and catalog start showing verified listings as small pages arrive, instead of waiting for one large response. During loading, the displayed count means listings loaded so far, not the total inventory. If a later page fails, already loaded listings stay visible with an incomplete warning and a Retry button. Retry continues from the failed page. A count becomes complete only after the last page and cross-page deduplication. A live traversal is not a transactionally consistent database snapshot: listings can change while loading.

## Contract and bounds

- GET `/api/inventory/v2` uses the anonymous Supabase client, existing RLS, and explicit `status=active` / `publish_status=PUBLISHABLE` predicates.
- Stable ascending unique database `id` keyset. Default100, maximum200 rows plus one lookahead. No full read before slicing and no5,000 ceiling.
- Cursor includes protocol version, filters, page size and last row id. It is a continuation marker, not an authorization token. Tampering cannot widen the public query gates. Changing filters or page size invalidates the marker.
- Display filters apply to each bounded page. An empty filtered page can still have a continuation.
- Explicit public projection only. No row spread, owner/contact/private raw-data columns. Existing Egyptian-mobile/wa.me redaction, extra email and contact-link redaction, fixed concierge agent attribution, string-only bounded amenities, bounded display text. This is not a claim to detect arbitrary personal identities in natural language.
- Each page has schemaVersion, source, generatedAt, units, pageCount, scannedRows, nextCursor, traversalComplete, snapshotConsistent=false. No fabricated database total.
- Client drains all pages, deduplicates ids and case-insensitive codes, sorts photo-first/price-descending, preserves partial rows and retries the failed cursor. No successful-zero fallback on an unavailable first page.
- Legacy display-limit readers use the same loader and only slice after traversal. Their response includes subset and observedUniqueTotal. Existing widget-specific presentation still requires visual review before release.
- Bounded compound-coordinate lookup currently reads at most1,000 compound rows per page. Missing coordinates use the existing explicitly approximate gazetteer path.

## Existing full-feed endpoint

The v1 GET and all write endpoints remain unchanged. Migrated first-party readers use v2, so a v1 full-feed1102 no longer blocks those readers after release. External clients/bookmarks still calling v1 can still encounter its known intermittent failure. This change does not prove other routes or a cold Worker fit the Free CPU limit. No production success or1102 elimination is claimed.

## Verification and release gate

Focused tests cover synthetic4,753 and6,207 rows through both the actual v2 handler and loader, bounded database pages, gates, cursor/filter/page-size validation, empty filtered pages, duplicate codes, first/later failure, resume, truncated JSON, repeated cursor and contact/private-field negatives. These tests exercise mocked database responses and do not measure Cloudflare Free runtime CPU.

No existing branch-preview deployment was found. No new Worker, preview or production deploy is created by this draft. Before release, review the full CI at the exact head SHA, pixel-check the catalog and radar in an integrated environment, label any remaining deliberately limited widgets, then explicitly authorize a code-only deployment and live Free-runtime verification. Local visual evidence uses the actual radar and catalog components with mocked pages and disabled maps/site chrome, not a full Next/Cloudflare preview.
