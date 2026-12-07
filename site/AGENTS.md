# site

> The product page for `https://metalhexx.github.io/synth-blaster/`: plain HTML, CSS and JS, no framework.

## What's here

| Path | Role |
|---|---|
| `index.html` | The whole page. Holds the CSP meta, the release markers and the generated engine diagram |
| `css/site.css` · `css/flow.css` | All styles: CGA colours, one pixel font · the diagram's timing, generated |
| `js/site.js` | Scroll reveal, card glow, the pause buttons, the TV's channels and power-on, the diagram's start and hold, the video player. No libraries |
| `img/` | The mascot, the video poster (a frame of a recording), the favicons and the social card. `interface/`: the TV's pictures |
| `fonts/` | Web437 IBM VGA 8x16 (CC BY-SA 4.0), with its licence file beside it. The footer credits it |

`synblast site create` copies this folder to `build/site/` (never committed) and stamps the newest
release, pre-releases included, between `<!-- release:start -->` and `<!-- release:end -->`. The
Pages workflow deploys that build; [releasing](../docs/lab/releasing.md) covers the live check.

## Rules

- **No version written by hand.** The build stamps it from the newest release and keeps a plain release
  link when the lookup fails. `version check` scans this folder and fails on the current version.
- Keep the release markers: exactly one pair, with the fallback link between them. The stamp's classes
  (`release__version`, `release__pre`, `release__date`, `release__file`) are styled in `site.css`.
- **Download links go to `/releases/latest`**, the footer's "Releases" to `/releases`. GitHub's latest
  link skips pre-releases.
- **Relative URLs for the page's own files** (`css/site.css`, never `/css/site.css`).
- Docs are absolute links, `https://github.com/MetalHexx/synth-blaster/blob/main/...`: the docs are not
  on the site.
- **No third-party request before the visitor presses play.** Then only the `youtube-nocookie.com`
  frame, which is all the CSP adds to the page's own origin. No inline `<style>`, `<script>` or `style=""`.
- **CGA colours:** cyan is the main glow, and the sound coming out; magenta only means MIDI going in
  (plus "Blaster" in the name, section numbers and the floor light). Text is white and grey; beige is
  the monitor's plastic only. Accent text keeps 4.5:1 on the desk.
- The page writes the name **SynthBlaster**. Repo, URLs and file names keep their own spelling.
- The TV is a carousel: the overview, the channel view rolling random sounds, then the video (last, its poster
  `demo-poster.webp`). Real frames of the program, never a mock-up. No developer tool names in the page text.
- Claim only what was tested: the hardware it needs, and where it has run.
- Every asset under 1 MiB (the repo guard); `site check` holds the build to 560 KB, with the TV's eight frames in it: a frame costs bytes
  elsewhere. Anything that moves has a pause, holds on hover and focus, stops off screen, stays still under reduced motion.

## Pitfalls

- Pages serves the site under `/synth-blaster/`. A root-absolute URL works on a laptop and breaks live.
- The Pages trigger (`workflow_run`) uses `main`'s copy of the workflow: a PR can't try it.
- The diagram, the PNGs and the mascot are made by the `update-site` skill's scripts, the TV's pictures by
  drive-synblast's `shots.mjs`: change the script and run it, never the output.
- Live reload, the font trial and `__dev/preview` (three widths) exist only in the dev server.

## Run / test

```sh
synblast site run                 # http://127.0.0.1:8087/synth-blaster/, rebuilds and reloads on save
synblast site create [--offline]  # build and stamp build/site/
synblast site check               # weight, links, https, alt text, one h1, CSP, markers
```

`SYNBLAST_GITHUB_API` points the release lookup at a test server: serve a fixture release there to
see the stamped line. The [update-site skill](../.claude/skills/update-site/SKILL.md) holds the edit
and preview loop; [tools/AGENTS.md](../tools/AGENTS.md) covers the `site` noun.
