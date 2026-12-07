---
name: update-site
description: Change SYNTH-BLASTER's product page (site/) and see it before the merge. Use when editing anything under site/ or its images, remaking the engine diagram, mascot, video poster, favicons, social card or README logo, or when asked to preview or record the site.
---

# update-site

The page is plain HTML, CSS and JS in `site/` ([site/AGENTS.md](../../../site/AGENTS.md) holds its rules). This is the
loop for changing it fast and seeing every width before a commit. The bar is the page as it stands: every change looks
as finished as the rest of it ([references/design.md](references/design.md)).

A release checks and republishes this page too: [docs/lab/releasing.md](../../../docs/lab/releasing.md).

## The loop

1. **Serve it.** Start the dev server in the background and leave it running:

   ```sh
   synblast site run --offline     # --offline skips the release lookup
   ```

   - `http://127.0.0.1:8087/synth-blaster/` is the page; it rebuilds and reloads on every save under `site/`.
   - `http://127.0.0.1:8087/synth-blaster/__dev/preview` shows desktop (1440), tablet (768) and phone (390) side by
     side. Add a section's id to open all three there: `__dev/preview#how`.
   - A change to `tools/lib/sitedev.mjs` or `siteserve.mjs` needs a restart of the server.
2. **Open both in Chrome.** Load the Chrome tools in one ToolSearch (tabs_context_mcp, tabs_create_mcp, navigate,
   computer, javascript_tool, read_console_messages, read_network_requests, gif_creator).
3. **Edit `site/`.** The frames reload on save.
4. **Look closely.** Screenshots lag about a second behind the page, so check timed states (the monitor's power-on)
   with `javascript_tool`: read classes and computed styles. Use the `zoom` action for detail. To see the stamped
   release line, `.release__pre` included, serve a fixture release: a tiny local server that answers
   `/repos/<owner>/<repo>/releases` with one pre-release (a `vX.Y.Z` tag, `published_at`, and the zip and floppy
   assets), then `SYNBLAST_GITHUB_API=http://127.0.0.1:<port> synblast site run`.
   For motion, record it in real time in a headless browser of its own (Chrome or Edge, and ffmpeg):

   ```sh
   node .claude/skills/update-site/scripts/record.mjs --at .monitor --crop --seconds 10 --out <folder>/monitor
   # --width 390 --height 844 for a phone, --reduced-motion; then ffmpeg -ss <t> -i monitor.mp4 -frames:v 1 f.png
   ```
5. **Check behaviour:**
   - the console has no errors (`read_console_messages`, pattern `error|warn`);
   - the network shows nothing third-party until play is pressed on the video;
   - either pause button stops the diagram, the TV's channels, the scan line, the cursor and the blinking dot (both
     `aria-pressed` flip), and hover or keyboard focus on the diagram or the monitor holds that one;
   - the TV: it switches on, then steps overview, channel view (the roll steps frame by frame) and video, with the CRT
     shrink between; the buttons in its chin go to the previous or next channel; Play on the video stops the TV there;
   - reduced motion: nothing moves on its own, the pause buttons are gone, the TV's previous and next buttons still
     change channel (at once) and the diagram shows every voice playing (`record.mjs --reduced-motion`);
   - the keyboard: Tab reaches every control, with a visible focus ring.
6. **Build and check:**

   ```sh
   synblast site create --offline
   synblast site check              # 560 KB budget, links, alt text, one h1, CSP, markers
   ```

7. **Run the tools suite** if `tools/` changed: `synblast test run --suite tools`.
8. **Record it for the user** before any commit: `record.mjs` over a full loop of anything that moves (it writes an
   MP4 and a GIF), plus stills of `__dev/preview`. Keep them outside the repo. Never commit or push without the
   user's word.

## The made parts

Change the script and run it, never the output, then look at what it made. All live in `scripts/`.

| Made | By |
|---|---|
| The engine diagram in `index.html`, and `css/flow.css` | `engineflow.mjs`: runs a phrase through the engine's reference model. Rerun it when the model changes |
| `site/img/mascot.webp` | `mascot.mjs`: cuts the black from `docs/images/synthblaster-art.webp` (`ffmpeg`) |
| `favicon-32.png`, `apple-touch-icon.png`, `og-card.png`, `docs/images/synth-blaster-logo.png` | `wordmark.mjs`: headless Chrome or Edge, then `ffmpeg` for the card. Run it after `mascot.mjs` |
| `site/img/interface/overview.webp`, `rolls.webp` | drive-synblast's `shots.mjs` from raw 86Box shots ([how](../drive-synblast/references/pictures.md)), not a script here |

```sh
node .claude/skills/update-site/scripts/engineflow.mjs
```

The TV's channels are the overview, the channel view's roll (`rolls.webp`, its frames stacked, stepped by `site.js`) and
the video. The sprite's frame count is in `index.html` (`data-frames`, the `height`): change it with the picture. Frames
cost bytes the 560 KB budget has little of; measure with `site check` before adding one.

The video poster, `site/img/demo-poster.webp`, is one frame of the screen recording cropped to the program's screen
and scaled by a whole factor with `flags=neighbor`, so its text stays sharp. The video's id is `data-video-id` in
`index.html`.

## Rules

- No new dependency, no library, no build step. The CSP stays: no inline `<style>`, `<script>` or `style=""`; JS
  changes classes and CSS custom properties only.
- CGA colours, as [site/AGENTS.md](../../../site/AGENTS.md) assigns them. One pixel font (Web437 IBM VGA 8x16) at
  multiples of 16 px.
- Anything that moves by itself has a pause control, holds on hover and focus, stops off screen, and stays still
  under reduced motion (WCAG 2.2.2).
- Pictures with text are lossless; the mascot is the lossy exception. All carry `width`, `height` and real alt text.
- Docs links are absolute `https://github.com/MetalHexx/synth-blaster/blob/main/...`; download links go to
  `https://github.com/MetalHexx/synth-blaster/releases/latest`.
