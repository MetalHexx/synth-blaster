---
name: update-site
description: Change SYNTH-BLASTER's product page (site/) and see it before the merge. Use when editing anything under site/ or its images, remaking the wordmark, favicons, social card or README logo, or when asked to preview or record the site.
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
     side. Add a section's id to open all three there: `__dev/preview#modes`.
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
   - the network shows nothing third-party;
   - the pause button stops the cursor, the scan line and the page's blinking dot (`aria-pressed` flips), and hover
     or keyboard focus on the monitor holds it;
   - reduced motion: nothing moves on its own and the pause button is gone (read the `@media (prefers-reduced-motion)`
     rules; the user can try it with Windows' animation effects off);
   - the keyboard: Tab reaches every control, with a visible focus ring.
6. **Build and check:**

   ```sh
   synblast site create --offline
   synblast site check              # 500 KB budget, links, alt text, one h1, CSP, markers
   ```

7. **Run the tools suite** if `tools/` changed: `synblast test run --suite tools`.
8. **Record it for the user** before any commit: `record.mjs` over a full loop of anything that moves (it writes an
   MP4 and a GIF), plus stills of `__dev/preview`. Keep them outside the repo. Never commit or push without the
   user's word.

## The wordmark images

`site/img/favicon-32.png`, `apple-touch-icon.png`, `og-card.png` and `docs/images/synth-blaster-logo.png` are made, not
drawn:

```sh
node .claude/skills/update-site/scripts/wordmark.mjs [--browser <path>]
```

Each is a temporary HTML page in the page's own pixel font (embedded as a data: URL, so no fallback font can sneak in)
screenshotted by a headless Chrome or Edge. The script fails loudly if the font did not load or a size is wrong. Look
at one output after a change: the letters must be the VGA pixel font. Change the wording or the sizes in the script,
never the PNGs. If an image is heavy, `ffmpeg` can re-encode it.

## Rules

- No new dependency, no library, no build step. The CSP stays: no inline `<style>`, `<script>` or `style=""`; JS
  changes classes and CSS custom properties only.
- Cyan and blue only. One pixel font (Web437 IBM VGA 8x16) at multiples of 16 px.
- Anything that moves by itself has a pause control, holds on hover and focus, stops off screen, and stays still
  under reduced motion (WCAG 2.2.2).
- Pictures are lossless (text must stay sharp), with `width`, `height` and real alt text.
- Docs links are absolute `https://github.com/MetalHexx/synth-blaster/blob/main/...`; every release link goes to
  `https://github.com/MetalHexx/synth-blaster/releases`.
