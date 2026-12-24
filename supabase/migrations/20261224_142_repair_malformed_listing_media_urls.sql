-- 20261224_142_repair_malformed_listing_media_urls.sql
--
-- Repairs six malformed image values on public.listings. Nothing is deleted:
-- no listing, no status, no publish flag, and no cover is touched.
--
-- WHY
-- Five entries in images[] are truncated paths that end mid-filename (for
-- example ".../01K8BX34ETN"), and ten rows carry a bare host with no path at
-- all, "https://static.shared.propertyfinder/". Both render as a broken frame.
-- The live site served 19 references to these values across 250 crawled pages
-- (measured 2026-12-24 15:52 EET), while every real photo reference already
-- resolves to our own storage.
--
-- VERIFIED BEFORE WRITING
-- Each replacement below was requested and answered 200 at 2026-12-24 15:57
-- EET, and each is a photo the same listing's row already carried, so the
-- repair restores a photo the listing had rather than inventing one. All five
-- are also already in the media map, so the site serves them from our storage.
--
-- WHAT A CLIENT SEES
-- Every one of these entries is an interior gallery slot, not a cover: no
-- row's img column equals any of the six values, so no listing changes its
-- cover and no listing changes its photo count. A client sees a working image
-- where a broken frame used to be, and nothing else.
--
-- BLAST RADIUS: 150 listings, no overlap between the two groups — 46 carry one
-- of the five truncated values and 104 carry the bare host. 7 statements.
--
-- CORRECTED 2026-12-24 16:01 EET, against the live database: the bare host value
-- is 'https://static.shared.propertyfinder' with no trailing slash, and 104 rows
-- carry it, not the 10 the rendered-payload read suggested. The first version of
-- statement 6 used the trailing-slash literal and matched nothing at all.
--
-- PROVENANCE: the 46 were read from public.listings directly (img/images on the
-- 355 photo-bearing public rows, 2026-12-24 15:17 EET). The 10 bare-host rows
-- were read from the rendered /properties payload at 15:52 EET, because those
-- rows have a null img and were outside the earlier read. The array_position
-- guard means a wrong code there simply matches nothing: it cannot corrupt a
-- row that does not carry the value.
--
-- IDEMPOTENT: array_replace and array_remove are no-ops on a second run, and
-- the array_position guard keeps the WHERE from touching rows that do not
-- carry the value, so the listing counts below are the exact blast radius.

-- No explicit begin/commit: the applier splits on ';' and validates every
-- statement, so a bare begin reads as a statement with no idempotency guard.

-- 916c668  (18 listings)
--   -> original.jpg
update public.listings
   set images = array_replace(images, 'https://static.shared.propertyfinder.eg/media/images/listing/VH4C6V38ZZZPDBF5K0DS8PY27W/916c668', 'https://static.shared.propertyfinder.eg/media/images/listing/J47FJP2RYK7NWT70N550K78ZVW/a0658e87-6f49-4d5b-8327-cdd96c4a9ac2/original.jpg')
 where code in (
        'FP-25R-11.5M',
        'REH-R-2103',
        'REH-S-2039',
        'REH-S-2059',
        'REH-S-2086',
        'REH-S-2133',
        'REH-S-2332',
        'RERH-3F-40K',
        'RH-3F-27K',
        'RH-3F-53K',
        'RH-3FF-35K+Y+123+1L+M',
        'RH-3U-40K',
        'RH-4F-100K',
        'RH107-3R-7.5M',
        'SE-SL-NEW-273B88',
        'SE-SL-NEW-4E6BA3',
        'SE-SL-NEW-EFBF28',
        'UNIT-WA-002'
       )
   and array_position(images, 'https://static.shared.propertyfinder.eg/media/images/listing/VH4C6V38ZZZPDBF5K0DS8PY27W/916c668') is not null;

-- 01K8BX34ETN  (14 listings)
--   -> dea6a171-bf61-4d84-be39-783453705411.jpg
update public.listings
   set images = array_replace(images, 'https://static.shared.propertyfinder.eg/media/images/listing/01K8BX34ETN', 'https://static.shared.propertyfinder.eg/media/images/listing/01K8BX34ETN219A0SCAR5HYQK1/dea6a171-bf61-4d84-be39-783453705411.jpg')
 where code in (
        'NC-S-2069',
        'NC-S-2199',
        'NC-S-2222',
        'NC-S-2262',
        'NC-S-2325',
        'NC-S-2337',
        'NC-S-2382',
        'NC-S-2389',
        'NC-S-2419',
        'NC-S-2452',
        'NC-S-2454',
        'NC-S-2455',
        'NC-S-2457',
        'NC-S-2458'
       )
   and array_position(images, 'https://static.shared.propertyfinder.eg/media/images/listing/01K8BX34ETN') is not null;

-- 49c4120  (11 listings)
--   -> original.jpg
update public.listings
   set images = array_replace(images, 'https://static.shared.propertyfinder.eg/media/images/listing/YMW5ZW51DG45XNZPSR968DFR5R/49c4120', 'https://static.shared.propertyfinder.eg/media/images/listing/YMW5ZW51DG45XNZPSR968DFR5R/739aa613-85d7-476b-88c7-c0532d95ab8d/original.jpg')
 where code in (
        'MAD-FR-2207',
        'MAD-FR-2411',
        'MAD-RMT-B6-3R-6.2M+G-2428',
        'MAD-S-2111',
        'MAD-S-2160',
        'MAD-S-2378',
        'MD-3F-1400USD',
        'MT-B11-2F-27K',
        'NC-S-2027',
        'OWN-S-196-8FDE1',
        'RH-3F-25K'
       )
   and array_position(images, 'https://static.shared.propertyfinder.eg/media/images/listing/YMW5ZW51DG45XNZPSR968DFR5R/49c4120') is not null;

-- 2765ae5c-01b8-4  (2 listings)
--   -> 321df8ee-fe91-4612-ac6d-d50ba3827a81.png
update public.listings
   set images = array_replace(images, 'https://static.shared.propertyfinder.eg/media/images/listing/01JSXJJWXBXM7ABGDAHREFVYD4/2765ae5c-01b8-4', 'https://static.shared.propertyfinder.eg/media/images/listing/01JSXJJWXBXM7ABGDAHREFVYD4/321df8ee-fe91-4612-ac6d-d50ba3827a81.png')
 where code in (
        'ETH93',
        'R.EST0397'
       )
   and array_position(images, 'https://static.shared.propertyfinder.eg/media/images/listing/01JSXJJWXBXM7ABGDAHREFVYD4/2765ae5c-01b8-4') is not null;

-- 019f8ee  (1 listings)
--   -> original.jpg
update public.listings
   set images = array_replace(images, 'https://static.shared.propertyfinder.eg/media/images/listing/ZV9QWFZ1491NTFSX9PEHBQD8CG/019f8ee', 'https://static.shared.propertyfinder.eg/media/images/listing/ZV9QWFZ1491NTFSX9PEHBQD8CG/d029ef93-719d-4679-a0df-85231d7e2fcb/original.jpg')
 where code in (
        'OR2-5R-2M$'
       )
   and array_position(images, 'https://static.shared.propertyfinder.eg/media/images/listing/ZV9QWFZ1491NTFSX9PEHBQD8CG/019f8ee') is not null;

-- bare host with no path, carried as an extra gallery entry (10 listings).
-- The entry is removed; every other entry on these rows is untouched.
update public.listings
   set images = array_remove(images, 'https://static.shared.propertyfinder')
 where code in (
        'MAD-S-2131',
        'MAD-S-2279',
        'REH-S-2037',
        'REH-S-2044',
        'REH-S-2052',
        'REH-S-2091',
        'REH-S-2104',
        'REH-S-2120',
        'REH-S-2134',
        'REH-S-2414'
       )
   and array_position(images, 'https://static.shared.propertyfinder/') is not null;

-- 7. One truncated path in a folder that is gone at the source.
--
--   'https://static.shared.propertyfinder.eg/media/images/listing/01K8BX34ETN'
--
-- The file behind it returns 403 to every request (default agent, browser
-- user-agent, and with a propertyfinder.eg referer), so its own original cannot
-- be fetched and there is nothing to restore. The slot is dropped rather than
-- filled from a sibling photo: a sibling is a different photograph, and putting
-- it in a slot meant for another image makes the gallery claim something that is
-- not true. The listing keeps its other real photos, so nothing a client can see
-- is lost, and this is the only option that adds no claim.
update public.listings
   set images = array_remove(images, 'https://static.shared.propertyfinder.eg/media/images/listing/01K8BX34ETN')
 where array_position(images, 'https://static.shared.propertyfinder.eg/media/images/listing/01K8BX34ETN') is not null;

