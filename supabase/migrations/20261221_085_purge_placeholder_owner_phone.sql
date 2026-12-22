-- ═══════════════════════════════════════════════════════════════════════════
-- 20261221_085 — THE PLACEHOLDER OWNER PHONE IS STILL IN LIVE LISTINGS
--
-- 01012345678 is not a broker's number. It is the placeholder that sat in
-- fixtures and in the invented vault, and it was still in three live listings
-- when this was written (2026-12-21): SE-SL-NEW-8588FA (+201012345678),
-- SE-SUB-573061 and BRK-S-1258-23205. A placeholder in a contact column is
-- worse than an empty one, because a person - or a dialler - cannot tell it
-- from a real number.
--
-- This repair was written once before, as 077 on the rules-program branch
-- (PR #482), which never landed: the rest of that branch is on main as r01-r13
-- of the guard suite, but this data change was in the part that did not. It is
-- renumbered here so it does not collide with main's own 077.
--
-- Nothing is deleted. The row, its history and its source stay; the contact
-- becomes unknown, which is what it is. Idempotent.
-- ═══════════════════════════════════════════════════════════════════════════

UPDATE public.listings
   SET owner_phone = NULL
 WHERE owner_phone IN ('01012345678', '+201012345678');

COMMENT ON COLUMN public.listings.owner_phone IS
  'Owner contact. NULL means unknown: the placeholder 01012345678 was purged from live rows on 2026-12-21 (migration 085) because a placeholder in a contact column cannot be told from a real number.';
