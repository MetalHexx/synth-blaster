# The page's design language

The page is a late-80s PC on a dark desk: beige plastic, a cyan phosphor glow, one pixel font. Every change should
look as if it was always there. Read `site/css/site.css`'s `:root` before adding a colour or a size.

## Tokens

| Token | Use |
|---|---|
| `--bg` `#101010`, `--surface`, `--line` | The desk, panels and hairlines |
| `--cyan` `#18d0f0`, `--cyan-2` `#5ce0f6`, `--blue-deep` `#1060d0` | The glow, links, accents. **Cyan and blue only: no other accent hue, no pink, no purple.** Blue is for gradients and glows, never text |
| `--cream`, `--beige`, `--khaki` | Text, the monitor's plastic, quiet labels |
| `--glow-soft`, `--glow-hot` | Box-shadow glows; hot for hover and "on" moments |
| `--font-display` | Web437 IBM VGA 8x16: headlines, labels, the wordmark. Crisp only at 16, 32, 48, 64 px; never bold |
| `--font-body` | System sans for paragraphs |

Text in the accent keeps 4.5:1 or more on `#101010`. A new tint is one of these hues at another alpha, never a new hue.

## Parts to reuse

- **The monitor** (`.monitor`, `__bezel`, `__screen`, `__picture`, `__chin`, `__stand`): beige gradient plastic, a 4:3
  screen with an inner cyan glow. The screen (`.soon`) is HTML text, never a screenshot of a screen that does not exist.
  Its title steps from 32 to 48 px by a container query on the picture.
- **The CRT power-on** (`.is-dark` until the monitor is on screen, then `.is-on`, keyframes `crt-on-*`), the glass with
  its scan line, the chin's pause button, the LED. site.js runs it; without JS the screen shows, still.
- **Cards** (`.card` with `data-glow`, a cursor-following glow, `.card__flag` for "coming soon"), **tags** (`.tags`),
  **locked disks** (`.lock`), **panels** (`.panel`, `.spec`, `.steps`), **buttons** (`.btn--primary`, `.btn--ghost`),
  **`.link-arrow`** for "more" links, **section heads** (`.sechead`, an eyebrow number `01`..).
- **The release stamp** (`.release`): the version badge, `.release__pre` beside it for a pre-release, the date, the files.
- **Pixel icons**: inline SVG, `shape-rendering="crispEdges"`, drawn on a small grid and shown at a whole multiple.

## Motion

- Only `transform`, `opacity` and `filter` animate (smooth on a phone).
- Entrances are fades and short rises (`power-on`, `[data-reveal]`), never bounces or flicker.
- Physical feel: a slight overshoot and a bloom to switch on, a phosphor afterglow.
- Every loop (the blinking cursor and dot, the scan line) starts only once site.js has added the pause button, holds on
  hover and focus, stops off screen, and none runs under reduced motion.

## Rules of the page

- CSP meta in `index.html`: no inline style or script, everything from the page's own origin.
- Relative URLs for the page's own files; absolute GitHub URLs for docs; every release link to `/releases`.
- One `<h1>`; every `<img>` has real alt text and `width`/`height` (no layout shift).

## The bar

Every change looks as finished as the rest of the page. Check at three widths, watch every animation through a full
loop, and record it before calling it done.
