# Theme and typography — what the two decisions meet in the code

**Date:** 30 December 2026. **Task:** 11 of the recovery programme ("lock canonical
palette, default theme and verified typography"). **Status:** the default theme was
already right, the v3.0 palette is now applied to the dark block (the light block
already carried it), the gold sprawl is measured for the next change, and the Arabic
face is left alone with the conflict written down.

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

## 2. Palette — v3.0 is known now, and the light theme already carried it *(applied to the dark block)*

The decision names five values per theme:

| role | light (default) | dark |
| --- | --- | --- |
| ground | `#F7F8F9` | `#0B192C` |
| surface | `#FFFFFF` | `#13243A` |
| navy | `#004274` | `#1E4E79` |
| cyan | `#00AEFF` | `#38BDF8` |
| gold | `#C49A45` | `#D4AF5A` |

**The light block already held the v3.0 values exactly** — `--bg-canvas #F7F8F9`,
`--bg-surface #FFFFFF`, `--brand-navy #004274`, `--brand-azure #00AEFF`,
`--brand-gold #C49A45` — so the light theme needed no colour change at all. That is
also why the gold does not move: `--brand-gold` was already `#C49A45`.

**The dark block did not.** It carried `#0B1A2E` ground, `#102238` cards, `#152C48`
high surface, `#C49A45` gold and `#00AEFF` azure — the previous generation. It now
carries the five v3.0 values, mapped in the brief's own order: ground → `--bg`,
surface → `--bg-e`, navy → `--bg-e2`, cyan → `--brand-azure`, gold → `--brand-gold`
(overridden for the dark theme only, so the light theme keeps `#C49A45`). The glass
nav and the gold border/shadow were re-pointed at the new ground and gold, so the
dark theme does not carry two golds in its own chrome.

**What is deliberately not mapped:** `--bg-d` (the deepest well), `--surf-s` and the
three overlay stops have no v3.0 counterpart in the brief. They keep their values
and are named here rather than guessed at. A guess would be a colour he did not
choose, which is the one thing a palette decision exists to prevent.

### The rest of the job, measured

The decision is not finished by a token block, because the public site does not read
its tokens:

- **2,645 hardcoded hex literals across 69 files** in `app/site-styles/`,
  `app/(site)/` and `components/site/`.
- The gold family alone is **seven different golds**: `#e9c176` (250 uses),
  `#D4AF37` (107), `#c8961a` (95), `#C9A84C` (72), `#c99436` (70), `#F4D03F` (45),
  `#d4af37` (41), `#dfad3a` (37) — against one token, `--brand-gold`.
- Then `#ffffff` (74), `#0d0d0f` (45), `#94a3b8` (40) and the rest.

Collapsing those onto the v3.0 tokens is the next task-11 change, and it is
mechanical now that the destination exists. It is not in this PR because it touches
2,645 sites across 69 files and cannot be reviewed in the same breath as a decision
record.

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
