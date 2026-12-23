# Console inventory, 23 December 2026

**25 console pages were measured; the brief said 21.** The deployed sidebar
carries 24 links plus the page you are on, so all 25 were audited rather than
trimmed to the brief's number.

**The two results that matter, before the detail:**

1. **The console is four chrome families, not one, and the ten rules describe
   only the first.** That is why the pages nobody notices keep appearing: each
   family was built by someone who had not read the rules. The families are in
   the first table below.
2. **No page fails on width.** `scrollWidth == clientWidth` on all 25 at 1280,
   so the 21 December scrollbar fix holds. Every failure named below is
   language, chrome or rule - not overflow. "Every page is broken" would be the
   easy and wrong summary.

Measured on the deployed build at `admin.sierra-estates.net`, 15:31-15:38 EET,
viewport 1280x900, signed in as the owner's console user. One pass per page:
load, wait for hydration, measure the DOM, capture the page. Nothing was
rebuilt in this pass.

The yardstick is `docs/admin-board-rules.md` (the ten rules `/admin/tasks` was
rebuilt on, 2026-12-21).

## The headline

The console is not one chrome. It is four, and the documented rules describe
only the first:

| Chrome | Pages | What it is |
| --- | --- | --- |
| `iq-shell` (documented, gold-on-navy) | tasks, today, apps, whatsapp, pf-leads, overview | the console shell the rules were written for |
| Command-center panels (`SE` dark bar, no rail) | leads, pipeline, properties, training, bots, owners_outreach, queue, units_studio | its own header, no register/rail |
| "Sierra OS 3.0" chrome | console, settings, access_approvals, inventory_command, owner_feedback, whatsapp_outreach, workflow_ops | a second product shell inside the same nav |
| page-local, unstyled or bespoke | reports/commission, brain, system-map, keys, dashboard | one page has no stylesheet at all |

## The table

Verdicts: **follows** the documented rules, **breaks** them (rule
named), or **no design**.

| # | Page | Verdict | Rule broken | Evidence from the live page |
| --- | --- | --- | --- | --- |
| 1 | /admin/tasks | follows | - | reference implementation: 8 cells in one strip, 0 card blocks, no overflow, Arabic |
| 2 | /admin/today | follows | - | Arabic, `iq-shell`, one primary object |
| 3 | /admin (overview) | follows | - | Arabic, `iq-shell` |
| 4 | /admin/queue | follows | - | Arabic, one list, no card blocks |
| 5 | /admin/units_studio | follows | - | Arabic, single register |
| 6 | /admin/pf-leads | follows | - | Arabic, `iq-shell` |
| 7 | /admin/owners_outreach | follows | - | Arabic, read-only table |
| 8 | /admin/dashboard | follows | - | Arabic, 17 stat cells, no card blocks |
| 9 | /admin/brain | follows | - | Arabic, 12k chars, tables not cards |
| 10 | /admin/system-map | follows | - | Arabic, 10k chars, one table |
| 11 | /admin/keys | follows | - | Arabic, single locked panel |
| 12 | /admin/leads | follows (exception) | - | LTR English by design: it is in `ENGLISH_ONLY_ADMIN_PAGES`, so the frame is LTR too |
| 13 | /admin/reports/commission | **no design** | 7, 8, 9 | h1 computed font is `Times New Roman` (browser default, no page stylesheet); 5 unstyled tables; white page inside the dark console; 0 Arabic characters; no page header element at all |
| 14 | /admin/bots | **breaks** | 7, 1 | English page in an Arabic frame: 7,778 Latin vs 271 Arabic characters, `body` direction `rtl`, copy is English-only and the route is not in `ENGLISH_ONLY_ADMIN_PAGES`; no rail or register, just a 4x2 card grid |
| 15 | /admin/properties | **breaks** | 7, 3, 4, 8 | 30,312 Latin vs 7 Arabic characters in an `rtl` frame (title right-aligned, subtitle's full stop lands on the wrong side); five separate bordered stat cards instead of one strip; three controls per row at rest (Sold / Stale / Verify); 304 inline literal colours |
| 16 | /admin/training | **breaks** | 7 | 2,215 Latin vs 7 Arabic characters in an `rtl` frame; module table is English |
| 17 | /admin/apps | **breaks** | 7, 8, 3 | English only (4,706 Latin, 7 Arabic) inside the `iq-shell`; the page carries its own light theme inside the dark console; four stat cards |
| 18 | /admin/whatsapp | **breaks** | 7 | 3,563 Latin vs 7 Arabic characters; page renders LTR inside the Arabic console |
| 19 | /admin/pipeline | **breaks** | 3, 8 | six stat blocks and 16 card blocks where the rules want one strip and a register; 26 inline literal colours; 6 elements sit past the right edge |
| 20 | /admin/whatsapp_outreach | **breaks** | 2, 3 | a message composer form with 3+ inputs is open on the page at rest; five stat cards |
| 21 | /admin/console | **breaks** | 8, 7 | 39 inline literal colours, 25 card blocks, 16 physical `left`/`right` declarations |
| 22 | /admin/workflow_ops | **breaks** | 8 | 335 inline literal colours; the page defines its own palette |
| 23 | /admin/settings | **breaks** | 1 | "Sierra OS 3.0" chrome, no rail/register language, 8 card blocks |
| 24 | /admin/access_approvals | **breaks** | 1 | same second chrome, 9 card blocks |
| 25 | /admin/owner_feedback | **breaks** | 1 | same second chrome, no primary object named |
| 26 | /admin/inventory_command | **breaks** | 1 | same second chrome, one table and no register |

Rule numbers are `docs/admin-board-rules.md` §1-§10. Screenshots of every page
called broken were captured at 1280x900 in the same pass and read back as
pixels; the two that decided the "no design" call are `reports/commission`
(serif headings, browser-default tables) and `apps` (a white page inside the
dark console).

## What the measurement also settles

- No page overflows the viewport at 1280: `scrollWidth == clientWidth` on all
  25. The 21 December scrollbar fix holds. The failures above are language,
  chrome and rule failures, not width failures.
- The English-in-an-Arabic-frame fault is wider than the one known page. `bots`
  was the worked example; `properties`, `training`, `apps`, `whatsapp` and
  `reports/commission` have the same fault, and `properties` is the worst of
  them at 30k characters of English laid out right-to-left.
- Two pages document themselves as English-only (`bots` says so on the page).
  That is a copy decision, not a layout exemption: the frame must be LTR for
  them, exactly as `leads` already is.

## The order to fix them in

1. **`/admin/reports/commission` first.** It is the only page with no design at
   all, it is the smallest (five tables, ~660 characters of text), it is
   read-only so nothing can break, and it is in the sidebar where the owner will
   see the difference the same day. It also forces the one decision the rest of
   the work depends on: which chrome a page uses when it has no chrome of its
   own. Do that page, write the answer down in the rules file, and every later
   page has a reference.
2. **The English-in-an-Arabic-frame set as one change:** `bots`, `properties`,
   `training`, `apps`, `whatsapp`. Same fix every time - either add the route to
   `ENGLISH_ONLY_ADMIN_PAGES` so the frame turns LTR, or translate the copy.
   Decide per page and say which in the change.
3. **`properties` again on its own**, for rules 3 and 4: one stat strip, one
   control per row. It is the largest page (30k characters) and the one the
   owner uses most, so it is worth its own change rather than riding along.
4. **The second chrome** (`console`, `settings`, `access_approvals`,
   `inventory_command`, `owner_feedback`, `whatsapp_outreach`,
   `workflow_ops`): decide whether "Sierra OS 3.0" is the console or is retired,
   before touching any of the seven. Rebuilding them into `iq-shell` before that
   decision would be a fifth chrome.
5. **Rule 8 sweeps** (`workflow_ops`, `console`, `pipeline`): move literal
   colours into the tokens. Mechanical, and safe to do last because it changes
   nothing but values.
