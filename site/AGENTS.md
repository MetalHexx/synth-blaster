# site

> The product page for `https://metalhexx.github.io/synth-blaster/`: plain HTML, CSS and JS, no generator.

## What's here

| Path | Role |
|---|---|
| `index.html` | The whole page. Holds the CSP meta, the release markers and the hero's monitor |
| `css/site.css` | All styles. Cyan and blue glow, one pixel font |
| `js/site.js` | Scroll reveal, the cards' glow, and the monitor's power-on and pause. No libraries |
| `img/` | The favicons and the social card, made by the `update-site` skill's `wordmark.mjs` |
| `fonts/` | Web437 IBM VGA 8x16 (CC BY-SA 4.0), with its licence file beside it. The footer credits it |

`synblast site create` copies this folder to `build/site/` (never committed) and stamps the newest
release, pre-releases included, between `<!-- release:start -->` and `<!-- release:end -->`. The
Pages workflow deploys that build; [releasing](../docs/lab/releasing.md) covers the live check.

## Rules

- **No version written by hand.** The build stamps it from the newest release and keeps a plain releases
  link when the lookup fails. `version check` scans this folder and fails on the current version.
- Keep the release markers: exactly one pair, with the fallback link between them. The stamp's classes
  (`release__version`, `release__pre`, `release__date`, `release__file`) are styled in `site.css`.
- **Every release link goes to `/releases`**, never to GitHub's latest-release link: that one skips
  pre-releases, so while every release is a pre-release it would never reach the first.
- **Relative URLs for the page's own files** (`css/site.css`, never `/css/site.css`).
- Docs are absolute links, `https://github.com/MetalHexx/synth-blaster/blob/main/...`: the docs are not
  on the site.
- **No third-party request before the visitor interacts.** The CSP allows the page's own origin only.
- Keep the CSP meta in `index.html`, and no inline `<style>`, `<script>` or `style=""`.
- Cyan and blue only: no other accent hue, no pink or purple. Accent text keeps 4.5:1 on the desk.
- The monitor shows HTML text, never a screenshot of a screen that does not exist. No lab tool names
  in the page text: the page is for players.
- Every asset under 1 MiB (the repo guard); `site check` holds the build to 500 KB. Anything that
  moves has a pause, holds on hover and focus, stops off screen and stays still under reduced motion.
- The font's licence file stays beside the font.

## Pitfalls

- Pages serves the site under `/synth-blaster/`. A root-absolute URL works on a laptop and breaks live.
  `site run` serves under `/synth-blaster/` too, so you see it before you deploy.
- `workflow_run` and `workflow_dispatch` use the copy of the workflow on `main`, so the Pages trigger
  can't be tried from a PR. The first real run is the merge. Pages' source is already "GitHub Actions".
- The wordmark is HTML text in the pixel font at a multiple of 16 px; the monitor's title steps from
  32 to 48 px by a container query, never in between. The PNGs come from `wordmark.mjs`: remake
  them, don't edit them.
- Live reload, the font trial and `__dev/preview` (three widths) exist only in the dev server.

## Run / test

```sh
synblast site run                 # http://127.0.0.1:8087/synth-blaster/, rebuilds and reloads on save
synblast site create [--offline]  # build and stamp build/site/
synblast site check               # weight, links, https, alt text, one h1, CSP, markers
```

`SYNBLAST_GITHUB_API` points the release lookup at a test server: serve a fixture release there to
see the stamped line, `.release__pre` included. The [update-site skill](../.claude/skills/update-site/SKILL.md)
holds the edit and preview loop; [tools/AGENTS.md](../tools/AGENTS.md) covers the `site` noun.
