---
name: arabic-egyptian-proptech-parser
description: Parse and normalize Egyptian Arabic & Franco-Arabic real estate WhatsApp listings, owner replies, New Cairo compound names, E.164 +20 phone numbers, and EGP sale vs monthly rent rules for Sierra Estates. Activate when modifying harvesters, PropertyParserAgent, unit coding, or outreach reply classification.
---

# Egyptian Arabic PropTech Parser & Normalizer · Sierra Estates

Use this skill whenever handling WhatsApp group scrapes, owner DM outreach replies, or manual listing ingestion for New Cairo & Egypt real estate.

## Core Parsing & Normalization Contracts

1. **Canonical Compound Resolution:**
   - Map Arabic, Franco-Arabic, and English spelling variants through `workflows/lib/compound-canonical.js` and `apps/sierra-estates-realty/lib/server/unit-codes.ts` (e.g., `هايد بارك` / `HydePark` → `Hyde Park` / `HYD`, `ميفيدا` / `Emaar Mivida` → `Mivida` / `MVD`, `ايست تاون` → `Eastown`, `ماونتن فيو اي سيتي` → `Mountain View iCity` / `MVI`, `فيفث سكوير` → `Fifth Square`, `بالم هيلز` → `Palm Hills`, `فيليت` → `Villette`).
2. **Deal Mode (`sale` vs `rent`) & Price Guard:**
   - Detect rental intent (`للايجار`, `ايجار`, `إيجار`, `شهري`, `rent`, `monthly`) vs resale (`للبيع`, `بيع`, `تمليك`, `resale`, `sale`).
   - Enforce the **Rent Ceiling Invariant**: monthly rentals store positive EGP <= `400,000 EGP/mo` (flag or split annual/sale figures like `مليون` / `M` appropriately). Never fabricate prices when missing.
   - Normalize compact price notations (`3.5م` / `3.5M` → `3,500,000`, `25 الف` / `25k` → `25,000`).
3. **Egyptian Phone Normalization & Privacy Lock:**
   - Convert Eastern Arabic numerals (`٠١٢٣٤٥٦٧٨٩`) first, then validate strictly to Egyptian mobile E.164 (`+201[0125]\d{8}`) via `normalizeEgyptianPhone` (`apps/sierra-estates-realty/lib/utils/phone.ts`) or `harvester.js`.
   - **Never** leak raw owner/broker numbers into public APIs, website copy, or group WhatsApp replies — route confidential contacts privately to `<agency-whatsapp>`.
4. **Owner Reply Classification & Structured Follow-up:**
   - Respect silent `opt_out` without further messages.
   - Track `Last_Contact_Date`, `Next_Available_Date` (for rented units `Rented for [X] months`), and Broker routing into `Feedback_Status` / `automation` JSONB.
5. **Deterministic Unit Coding & Zero-Duplication:**
   - Canonical codes (`SE-SL` / `SE-RNT-[AREA]-[SERIAL]`) and dedup keys (`phone` + canonical compound + area bucket / unit number) ensure re-ingesting never mints duplicate identities.
