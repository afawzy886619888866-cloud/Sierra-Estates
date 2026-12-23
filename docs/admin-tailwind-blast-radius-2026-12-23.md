# Tailwind utilities are dead on 16 admin routes, and the build is doing what it was told

**23 December 2026.** Measured on the live build at `admin.sierra-estates.net`,
15:52-16:01 EET, signed in, 1280x900. Nothing was rebuilt for this pass.

The queue page's dead chips were not a one-page accident and not a Tailwind
misconfiguration. **The compiled utilities ship as a route-scoped chunk, and 16
of the console's 33 admin pages never load it.** Any Tailwind class written on
those pages is silently a no-op: spacing, borders, radius and colour all fall
through to whatever the page's own CSS happens to say.

## The cause, with the line that decides it

There is no single global Tailwind entry. There are two, and each is imported
by hand, by the pages that want it:

| Entry | Tailwind import | Imported by |
| --- | --- | --- |
| `apps/sierra-estates-realty/app/admin/admin-portal.css` | line 4: `@import "tailwindcss";` | `app/admin/AdminPortal.tsx:14`, `app/admin/login/LoginForm.tsx:10`, `app/admin/views/WorkflowStudioView.tsx` |
| `apps/sierra-estates-realty/app/admin/command-center.css` | line 12: `@import "tailwindcss";` | the command-center pages: `properties`, `leads`, `pipeline`, `training`, `bots`, `applicants`, `client-followup`, `client-requests`, `today`, and `app/admin/page.tsx` |

Neither layout imports either entry:

- `app/admin/layout.tsx:12-13` imports `./diagnostic-overview.css` and
  `./admin-premium.css`, nothing else.
- `app/layout.tsx:15,20,21` imports `./globals.css`, `./tokens/colors.css`,
  `./site-styles/arabic-typography.css`.

So the utilities are compiled correctly and then attached to the routes whose
module graph contains the CSS file. Everything else gets no Tailwind at all.
This is the third hypothesis in the brief, not the first two:

- **Not a content-glob miss.** The utilities the pages use are generated.
  `.flex`, `.p-6` and `.mr-1` are all present in the chunk that `/admin` and
  `/admin/properties` load.
- **Not a missing PostCSS plugin.** `apps/sierra-estates-realty/postcss.config.mjs:9`
  wires `@tailwindcss/postcss`, and `@tailwindcss/postcss` 4.3.5 is a
  devDependency. The plugin runs; it just has nothing to attach to on 16 routes.

## What was measured, per page

Method: load the route live, wait for hydration, walk every rule in every
stylesheet the document actually has (including nested `@layer` blocks), then
for each Tailwind class present in the rendered DOM check two things - does a
rule for it exist in any loaded sheet, and does the element's computed style
show its effect.

| Family | Route | Sheets | Rules | Tailwind chunk | Utilities in DOM | Dead |
| --- | --- | --- | --- | --- | --- | --- |
| control | `/admin` | 8 | 3,332 | yes | 0 | 0 |
| iq-shell | `/admin/today` | 9 | 3,343 | yes | 7 | 0 |
| iq-shell | `/admin/tasks` | 7 | 909 | no | 0 | 0 |
| iq-shell | `/admin/apps` | 4 | 644 | no | 0 | 0 |
| command-center | `/admin/properties` | 8 | 3,332 | yes | 11 | 0 |
| command-center | `/admin/queue` | 6 | 591 | no | 0 | 0 |
| command-center | `/admin/queue/needs-media` | 3 | 461 | **no** | 3 | **3** |
| command-center | `/admin/units_studio` | 6 | 637 | no | 0 | 0 |
| Sierra OS 3.0 | `/admin/console` | 7 | 3,777 | yes | 17 | 0 (5 overridden) |
| page-local | `/admin/keys` | 3 | 461 | **no** | 8 | **7** |
| page-local | `/admin/system-map` | 4 | 521 | no | 0 | 0 |
| page-local | `/admin/reports/commission` | 3 | 461 | no | 0 | 0 |

The two that fail, in the numbers:

- **`/admin/queue/needs-media`** loads 3 stylesheets and 461 rules: fonts,
  `globals.css`, `diagnostic-overview.css`. No Tailwind. `p-6` (1 element),
  `py-2` (**2,807 elements**) and `text-sm` (2) have no rule in any sheet and
  no computed effect - the 2,807 `py-2` cells all compute `padding-top: 0`.
- **`/admin/keys`** loads the same 3 sheets. Of 8 utilities in its markup, 7
  have no rule and no effect: `flex`, `p-6`, `px-4`, `text-sm`, `gap-2`,
  `items-center`, `justify-between`. The eighth, `border`, resolves to 1px from
  the page's own CSS, so the class is redundant rather than broken.

One page deserves a different label. **`/admin/console`** has Tailwind (3,777
rules) and every one of the 17 utilities it uses has a rule, but `p-6`, `p-4`,
`px-4`, `py-2` and `mr-1` compute to nothing on the elements that carry them -
they are overridden, most likely by inline styles on a page that the inventory
already counted at 39 inline literal colours. That is a page problem, not a
build problem, and it is not fixed by the change below.

## The blast radius

A static read of all 33 `app/admin/**/page.tsx` files finds 16 that reach
neither a Tailwind entry nor a shell component that pulls one in
(`AdminPageShell`, `TasksShell`, `AppsShell`, `WhatsAppShell`,
`AgentIntelligenceShell` all render `AdminPortal`, which imports
`admin-portal.css`):

`[section]`, `brain`, `dashboard`, `easy_listing`, `keys`, `owner-intakes`,
`owners_outreach`, `pf-approval`, `pf-leads`, `queue`, `queue/needs-media`,
`reports/commission`, `system-map`, `units_grid`, `units_studio`,
`whatsapp/broker-batch`.

Two of them are dead-class pages today. The other 14 currently write no
Tailwind classes, so nothing is visibly wrong on them yet - which is exactly
why this kept being found one page at a time. The defect is latent on 14 routes
and live on 2, and the next person who writes `flex items-center gap-2` on any
of the 16 will see it silently do nothing.

This also explains part of today's inventory: the pages that "break the rules"
with card grids, three-controls-per-row and literal colours are
disproportionately the pages where the utility layer was never available, so
whoever built them fell back to hand-written CSS and inline styles.

## The smallest correct fix

One line, in `apps/sierra-estates-realty/app/admin/layout.tsx`, after line 13:

```diff
 import './diagnostic-overview.css';
 import './admin-premium.css';
+import './admin-portal.css';
```

That puts the Tailwind chunk on every admin route, which is what "the admin
portal is the only surface using its utilities" (the comment at the top of
`admin-portal.css`) has always assumed.

**Why it was not applied in this run.** That one line also puts Tailwind's
preflight on the 16 routes that have never seen it. Preflight zeroes margins,
padding and borders on every element and flattens heading sizes - the reason
`globals.css` deliberately does not import Tailwind at all. Sixteen pages whose
layout was written in a world without preflight will move. That is a pixel pass
across 16 routes before merge, not a config line, and it is the repaint the
brief ruled out for this run.

If the preflight risk is not worth taking, the equivalent one-line import is a
utilities-only entry: a new `app/admin/admin-utilities.css` containing
`@import "tailwindcss/utilities.css" layer(utilities);`, imported from the same
line of the layout. That generates the classes without the reset. It is one
extra file, and it is the version to prefer if the console is not to be
re-measured page by page.

Either way the rule to hold afterwards: **a Tailwind class is only real on a
route that loads a Tailwind entry.** A guard that fails when an admin page uses
a utility class while its module graph contains no `@import "tailwindcss"` would
have caught this on the day it was written.

## Sources

- Live pages, `admin.sierra-estates.net`, 15:52-16:01 EET, 23 Dec 2026.
- `apps/sierra-estates-realty/app/admin/admin-portal.css:4`,
  `app/admin/command-center.css:12`, `app/admin/layout.tsx:12-13`,
  `app/layout.tsx:15,20,21`, `app/admin/AdminPortal.tsx:14`,
  `app/admin/login/LoginForm.tsx:10`, `postcss.config.mjs:9` (main, 23 Dec 2026).
