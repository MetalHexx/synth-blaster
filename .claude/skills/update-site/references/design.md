# The page's design language

The page is a late-80s PC on a dark desk, in CGA colours: a cyan phosphor glow, magenta where MIDI comes in, one
pixel font. Every change should look as if it was always there. Read `site/css/site.css`'s `:root` before adding a
colour or a size.

## Tokens

| Token | Use |
|---|---|
| `--bg` `#101010`, `--surface`, `--line` | The desk, panels and hairlines: neutral, never warm |
| `--cyan` `#18d0f0`, `--cyan-2`, `--blue-deep` | The main glow, links, buttons, focus; the chip and the sound out of it. Blue is for gradients and glows, never text |
| `--magenta` `#fa1cfd`, `--magenta-2` | MIDI going in (keys, packets, the port), "Blaster" in the name, section numbers, the floor light. Nothing else |
| `--white`, `--grey` `#aaaaaa` | Text and quiet labels |
| `--glow-soft`, `--glow-hot` | Box-shadow glows; hot for hover and "on" moments |
| `--font-display` | Web437 IBM VGA 8x16: headlines, labels, the wordmark. Crisp only at 16, 32, 48, 64 px; never bold |
| `--font-body` | System sans for paragraphs |

Accent text keeps 4.5:1 or more on `#101010`. A new tint is one of these hues at another alpha, never a new hue.

## Parts to reuse

- **The mascot** (`.mascot`, `__img`, `__halo`, `__floor`): three drop shadows follow its outline, a halo behind,
  magenta light under the keyboard. It powers on once.
- **The monitor** (`.monitor`, `__bezel`, `__screen`, `__picture`, `__chin`, `__stand`): beige plastic, a 4:3 CRT with
  its power-on, scan line, pause button and LED. The picture is a real frame of the program, never a mock-up.
- **The engine diagram** (`.flow`): one 16 s loop shared by every part, a wide and a phone SVG. Its voices follow the
  engine's reference model, so it stays true to the program.
- **Cards** (`.card` with `data-glow`), **tags** (`.tags`), **locked disks** (`.lock`), **panels** (`.panel`, `.spec`,
  `.steps`), **captions** (`.steps3`), **banner** (`.banner`), **buttons**, **`.link-arrow`**, **section heads**
  (`.sechead`, an eyebrow number `01`..).
- **The release stamp** (`.release`): the version badge, the date, the files.
- **Pixel icons**: inline SVG, `shape-rendering="crispEdges"`, drawn on a small grid and shown at a whole multiple.

## Motion

- Only `transform`, `opacity` and `filter` animate (smooth on a phone).
- Entrances are fades and short rises (`power-on`, `[data-reveal]`), never bounces or flicker.
- Physical feel: a slight overshoot and a bloom to switch on, a phosphor afterglow.
- Every loop starts only once site.js says so, holds on hover and focus, stops off screen, and none runs under
  reduced motion, where the picture left standing still reads well on its own.

## Rules of the page

- CSP meta in `index.html`: no inline style or script, everything from the page's own origin except the video frame.
- Relative URLs for the page's own files; absolute GitHub URLs for docs and releases.
- One `<h1>`; every `<img>` has real alt text and `width`/`height` (no layout shift).

## The bar

The page stands level with ReBeep's (`https://metalhexx.github.io/rebeep/`) in finish, motion and phone layout.
Check at three widths, watch every animation through a full loop, and record it before calling it done.
