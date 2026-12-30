# Theme and typography — what the two decisions meet in the code

**Date:** 30 December 2026. **Task:** 11 of the recovery programme ("lock canonical
palette, default theme and verified typography"). **Status:** two of its three parts
are already true in the code, one is blocked on a value nobody has written down, and
one is a conflict that must not be resolved by a swap.

Every claim below was checked against `main` at `ce4ab3ab` and the files named.

---

## 1. Default theme — already light, in three places *(verified, no change needed)*

Decision 1 was "light mode default". The site already does that, and it does it in
the way that avoids a flash:

| Where | What it does |
| --- | --- |
| `app/layout.tsx:165` | `<html data-theme="light">` — the server-rendered attribute is light, so the first paint is light with no JavaScript |
| `app/layout.tsx:200` | an inline script runs before paint, reads `hzp-theme` from localStorage, writes the attribute, and **seeds `hzp-theme` to `light` when the key is absent** |
| `app/layout.tsx:151` | `themeColor` is `#F7F8F9` for both `prefers-color-scheme: light` and `dark`, so a phone in dark mode does not paint navy chrome over a light page |

`app/tokens/colors.css` states the same thing at the token layer: "Light is the
theme. `:root` carries the light canvas, and the dark block applies only when
`<html data-theme="dark">` is set by an explicit choice."

**So task 11's theme half is done.** Nothing here needs a change, and changing it
would be the only way to break it.

## 2. Palette — the destination is not written down anywhere I can find *(blocked)*

The decision is "the v3.0 palette". What exists:

- `app/tokens/colors.css` is **brand identity v2.0**, "owner handover 2026-12-29":
  `--brand-navy #004274`, `--brand-azure #00AEFF`, `--brand-gold #C49A45`,
  `--bg-canvas #F7F8F9`, `--text-primary #1E293B`, `--text-muted #64748B`,
  `--border-subtle #E2E8F0`.
- A case-insensitive search of the repository for `v3.0`, `V3.0`, `version 3.0` and
  `identity 3` returns **no palette**. The words appear in a Cloudflare migration
  announcement, an old session log, and three code files — none of them a colour
  system.
- The recovery programme's own text (task 11, "Decision 2") says "depending on the
  winning palette: map the single canonical palette into semantic CSS custom
  properties" — it names the *act*, never the values.

**So I did not change a single colour.** Inventing a v3.0 palette would put colours
Ahmed never chose onto his live site, and the whole point of the decision is that he
chose them. What is needed to unblock: the v3.0 token values (or the document that
holds them). With those in hand the work below is mechanical.

### The size of the job, measured

The palette decision is not cosmetic housekeeping, because the public site does not
read its tokens:

- **2,645 hardcoded hex literals across 69 files** in `app/site-styles/`,
  `app/(site)/` and `components/site/`.
- The gold family alone is **seven different golds**: `#e9c176` (250 uses),
  `#D4AF37` (107), `#c8961a` (95), `#C9A84C` (72), `#c99436` (70), `#F4D03F` (45),
  `#d4af37` (41), `#dfad3a` (37) — against one token, `--brand-gold: #C49A45`.
- Then `#ffffff` (74), `#0d0d0f` (45), `#94a3b8` (40) and the rest.

That sprawl is why a palette decision keeps getting deferred: today there is no
single place where "the brand gold" is defined. Any v3.0 palette lands as a mapping
of those literals onto tokens, and that mapping is the deliverable — not a token
block that nothing reads.

## 3. Typography — a real conflict, and it is not the one the brief expected *(do not swap)*

The brief asks to "explicitly preserve the verified font stack (Playfair Display +
Inter for Latin; Alexandria + IBM Plex Sans Arabic for Arabic)". The live site does
serve that Arabic stack — and it also carries two older Arabic systems that say
something different. Three layers, three answers:

| Layer | Arabic faces | Where |
| --- | --- | --- |
| **What the site renders** | **Alexandria** (display, variable 400–700) + **IBM Plex Sans Arabic** (body) — self-hosted `@font-face` from `/fonts/*.woff2` | `app/site-styles/arabic-typography.css`; used 21 times across 7 site-stylesheets, e.g. `[dir="rtl"] .hero h1 { font-family: var(--display-ar,'Alexandria','IBM Plex Sans Arabic',sans-serif) }` |
| **The token layer** | **Cairo** — `--font-ar: 'Cairo', sans-serif`, consumed at `tokens/typography.css:129` | `app/tokens/typography.css` |
| **The font loader** | Cairo, Tajawal, Noto Kufi Arabic, Noto Sans Arabic all loaded through `next/font` | `app/layout.tsx` |

So the site is not "using Cairo with Alexandria as a fallback" — it is the reverse
in the stylesheet that actually paints, and Cairo-first only in the token layer,
which the public site largely bypasses. Any change that "aligns the tokens to the
brief" by pointing `--font-ar` at Cairo would swap the Arabic face on every surface
that does read the token, which is precisely the silent swap that must not happen.

**Options, with the visible cost of each:**

1. **Leave rendering untouched; make the token layer tell the truth.** Point
   `--font-ar` at the stack the site serves (`'Alexandria', 'IBM Plex Sans Arabic',
   'Cairo', sans-serif`) so the token stops claiming a face the site does not use.
   *Visible cost:* surfaces that read `var(--font-ar)` today render Cairo; after the
   change they render Alexandria/IBM Plex. That is a real change on those surfaces
   and needs a before/after screenshot in both languages before it ships.
2. **Leave both alone and delete the dead loaders.** Drop the `next/font` imports
   the site never uses (Cairo, Tajawal, Noto Kufi, Noto Sans Arabic, if the audit
   confirms nothing references them). *Visible cost:* none if nothing references
   them; it is a build-time saving, not a design change.
3. **Swap to the brief's Cairo/Tajawal pair.** *Visible cost:* every RTL page's
   headings and body change face — the hero, cards, filters, the inquiry panel, the
   map labels. On a live site whose Arabic was chosen and self-hosted deliberately,
   this is the option that needs Ahmed's eyes on a rendered page first, not a
   description of it.

**Recommendation:** 2 now (no rendering change), 1 next with screenshots, 3 only if
Ahmed asks for it after seeing both.

---

## What this document does not do

It does not change a colour, a face or a default. It records what the two decisions
meet, so that whichever way they are answered the change is a mapping rather than a
redesign — and so the next person does not "align the tokens to the brief" and
silently repaint the Arabic site.
