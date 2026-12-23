# The admin board rules

The rules `/admin/tasks` was rebuilt on (2026-12-21). Every other admin screen
follows them, so the console reads as one product instead of a set of pages that
each invented a layout.

The reference implementation is `app/admin/tasks/TasksConsole.tsx` +
`app/admin/tasks/tasks.css`. Read those two files before writing a new screen.

## 1. One primary object, and it gets the width

Every screen names its primary object before it draws anything: a task, a lead, a
unit, an order. The primary object's list gets every pixel that is not a
navigation rail. Nothing else is allowed to take width from it.

At 1280 the old page gave the task register 476px of content while a column of
forms held the rest. That is the failure this rule exists to prevent.

- Rail: fixed, 288px, only for something you scan (people, counts, state).
- A person's name is never truncated. In the rail the name gets its own line and
  the counts sit under it. If a name does not fit, the row gets taller.
- Register: `minmax(0, 1fr)`. Never a fixed width, never squeezed by a sibling.
- Below 1240 the rail moves under the register. A 288px rail beside a 600px
  register is not a layout, it is a compromise that reads as a bug.

## 2. Creation is a place you go, not a panel that is always open

A form on the page is open all the time, so it competes with the work all the
time. Creation lives behind one primary button in the register's own header and
opens a sheet (440px, inline-end, Escape closes). A second mode of the same sheet
holds anything related to creation (the note reader, an import).

Nothing is lost by this: every field and every action is still there, one click
in. What is gained is that the page at rest shows work, not inputs.

## 3. Numbers are one object, not four cards

Related figures are one strip: one panel, one row of cells, a hairline between
them. Label above, number largest, one line of context under it.

- Target height 62px. If a cell is taller than its number by more than 2x, the
  card is decoration, not information.
- The number is the biggest thing in the cell, and it is monospaced/tabular so
  digits line up down the strip.
- Colour is a signal, not a fill: a non-zero overdue count is red, zero is
  neutral. Never paint the cell.

## 4. A row states its facts; its actions wait

A row carries: the object, one line of context, and the facts that qualify it
(owner, priority, type, source) as small text separated by `·`, not as a row of
bordered chips. Chips are for state that changes and that you scan for.

- Row height 56px, one or two lines of title, one truncated line of context.
- **The owner is not a column.** A fixed column either truncates a real person's
  name or steals width from the object. It is the first fact on the row, in
  full-strength text.
- One control per row at rest. On `/admin/tasks` that is the status pill: it
  states the state and opens the menu that changes it.
- Everything else is revealed on `:hover` or `:focus-within`, in a reserved
  column at the inline-end, so nothing shifts when it appears. On a touch screen
  (`@media (hover: none)`) it is always visible.
- A single checkbox may stay at rest when it is the action the screen exists for
  (marking a task done).

## 5. State is never a background colour

Overdue is a 2px accent on the row's inline-start edge plus red text in the due
cell. Due today is amber text. Closed is muted text and a strikethrough. The row
background never changes for state.

Painted state blocks (the old brown-amber overdue cards on navy) read as a fault
in the interface rather than a fact about the row, and they make every row the
same visual weight.

## 6. Filters and views are one line each

- Views are a segmented control in the register's header, with their counts.
- Filters are one bar: selects, a search box that takes the slack, and the
  toggles. One line at 1280. If they do not fit, the controls shrink; the bar
  does not become a stack of blocks.
- A "clear filters" affordance appears only when a filter is on.

## 7. RTL is a property of the stylesheet, not a second stylesheet

- Use logical properties only: `padding-inline`, `margin-inline-start`,
  `inset-inline-end`, `border-inline-start`. No `left`/`right` for layout.
- The grid template is direction-agnostic: the first column lands on the right in
  RTL because the DOM order says so. Never reorder columns for a language.
- Numbers, ids, phone numbers and roles get `direction: ltr; unicode-bidi:
  embed` inside Arabic text.
- Western digits in both languages (`18`, not `١٨`), Arabic month names in
  Arabic. Dates go through `lib/format/datetime` and `lib/tasks/cairo-time`.
- Test Arabic first. If it works in Arabic, English will.

## 8. Colour comes from the tokens

Every colour is `var(--iq-*)` or `var(--clay-*)`. A page does not define a
palette; `design/tokens.css` carries both themes and `itqane-console.css` carries
the light clay. If a value is missing, add it to the tokens, not to the page.

The only literal colours allowed in a page stylesheet are transparent overlays
(scrims, hovers) and they must be restated in the `[data-theme='dark']` block.

## 9. Empty, loading and error states say what they are

- Empty: a sentence about why it is empty and what to do, not a spinner.
- Loading: only on first load. A refresh keeps the last board on screen.
- Error: what failed and the one thing to check. Never a bare "error".

## 10. No functionality disappears in a redesign

Every action on the old screen must be reachable on the new one. If an action is
consolidated (five status buttons became one status control, because they were
five values of one field), say so in the change and say where it went. Deleting a
button quietly is a regression even when the page looks better.

## 11. The chrome a page uses when it has none of its own

Written 2026-12-23 with the first page that needed the answer,
`/admin/reports/commission` (`app/admin/reports/commission/page.tsx` +
`commission.css`). It is the reference for the 24 pages the console inventory
(`docs/admin-console-inventory-2026-12-23.md`) measured behind it.

The console had four chrome families because every page that arrived without a
design invented one. There is one answer:

- **Use the `iq-shell` family, whole**: `.iq-root` → `.iq-shell` →
  `.iq-sidebar` + `.iq-main` → `.iq-header` + `.iq-content`, from
  `app/admin/itqane-console.css`. Do not build a header, a panel or a stat strip
  of your own.
- **The rail is `components/admin/console-nav.ts`**, the single section list
  every console page reads, with the current route marked `is-active` and
  `aria-current="page"`. A page that writes its own nav list is how the console
  got four chromes; adding a section is one line in that file.
- **One `<header>` element** per page, inside `.iq-main`, carrying the page
  title and one line of what the page is. Not a div that looks like a header.
- **The page imports its own CSS graph**: `itqane-console.css`,
  `design/tokens.css`, `design/clay.css`, then one page stylesheet. The page
  stylesheet sets geometry only — every colour is `var(--iq-*)` or
  `var(--clay-*)` (§8), and it uses logical properties only (§7).
- **Both languages in the frame, at once** (`RULES.md` R28): every label is
  Arabic with its English beside it, and the frame direction follows
  `admin_lang` like every other console page. No toggle, and no page-level
  `dir` attribute.
- **A read-only page ships no client JavaScript.** The commission report reads
  its data on the server and renders it; nothing on it can write, so it cannot
  break another surface.

A page that already follows the rules is not rewritten to match this section.
It is the answer for a page with no chrome, and the yardstick for the ones the
inventory named.
