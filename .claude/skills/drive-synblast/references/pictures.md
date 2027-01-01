# Retaking the interface pictures

| Made file in `docs/images/interface/` | Shown in |
|---|---|
| `overview.png` (the overview, notes sounding) | The README and the changelog |
| `setup.png` (the setup screen, both inputs, the MPU-401 chosen) | The changelog and the guide |
| `sound-list.png` (the F3 list), `channel-layers.png` (a layered program, layer 2 selected), `channel-drum.png` (channel 10 on 38 Snare 1) | The changelog and the guide |
| `channel-2op.png`, `channel-4op.png` (a rolled voice each) | Ready for the guide and the site |
| `random.gif` (8 rolls, 2-OP and 4-OP in turn) | The README and the changelog |
| `site/img/interface/overview.webp`, `rolls.webp` (lossless; the first rolls, frames padded with 8 black rows) | The page's TV |

**Bump the version first** (`synblast version bump`, then `build run --deploy`): the overview and setup headers show it,
so they must read the version being released; the other shots show none. Retake the set whenever a screen changes.

## Shoot

1. Quit SYNBLAST, `D:\ENV\CTMOUSE /U`, `SYNBLAST` ([the pointer](86box.md#pitfalls)). A fresh deploy has no
   `SYNBLAST.CFG`, so the setup screen answers: `shot setup` (MPU-401 chosen, no pointer, no "or click one" hint), then
   Enter: every channel has its program of the Default multi (`default` in `src/banks/banks.json`), channel 10 drums.
2. **The overview:** hold a note on each of nine channels, 10 with 46 Open Hi-Hat (sustained: its light, voices and `DRUM` show),
   at different volumes (controller 7) and positions (10), and shoot while they sound (`17/18` voices):
   ```sh
   node .claude/skills/drive-synblast/scripts/play.mjs --hold 16 --cc 1:7=112 --cc 2:7=92 --cc 3:7=80 --cc 9:7=60 \
     --cc 2:10=28 --cc 3:10=12 --cc 4:10=100 --cc 8:10=118 1:C4 2:C2 3:G3 4:E4 5:D4 8:C6 9:A4 10:46 12:C2 &
   sleep 5; powershell ... vm-keys.ps1 -Vm mirror-msdos 'shot overview'
   ```
3. **The list and the layers:** Enter on channel 3 (`F1` 49 Strings, two layers), F3, Down (50 Slow Strings),
   `shot sound-list`, Esc (Strings is back). Shift+Tab, Up five times to Detune, `shot channel-layers`, Esc.
4. **The drum:** Enter on channel 10, Ctrl+Up twice (`38 Snare 1`), then `down X`, `wait 150`, `shot channel-drum`, `up X`,
   Esc. The held key lights the piano strip and names the drum; a MIDI note shows nothing in the channel view.
5. **The rolls:** Enter on channel 9, Ctrl+PgDn (`F2`, two operators), **Alt+2** (the carrier: cyan, a modulator is
   grey), then 30 times `down F12`, `wait 150`, `shot two-NN`, `up F12`, `wait 120`. For 4-OP: Ctrl+PgDn (`F3`),
   **Alt+4** (a carrier in every connection), the same as `four-NN`. Quit (Esc twice, `tap Y` if asked).

## Pick

Contact sheets of the envelope band (rows 304-383, columns 205-705), three to a row:
```sh
ffmpeg -framerate 1 -i two-%02d.png -vf "crop=500:80:205:304,tile=3x10:padding=8:color=0x303030" -frames:v 1 sheet.png
```

Choose **four per shape** whose carrier envelopes, connections and waveforms differ (an arch, an attack then a step
to a held sustain, a spike with a tail, a trapezoid, a long-tail hump; not a flat block), in turn 2-OP then 4-OP, with
no two plateaus side by side. Look at the whole screens. Two stills: the 2-OP and the 4-OP that read best.

## Make the files

A map beside the raw shots (paths relative to it, or absolute), then `shots.mjs` (Node and ffmpeg):

```json
{ "stills": { "setup": "setup.png", "overview": "overview.png", "sound-list": "sound-list.png", "channel-layers": "channel-layers.png",
              "channel-drum": "channel-drum.png", "channel-2op": "two-14.png", "channel-4op": "four-13.png" }, "site": ["overview"],
  "rolls": ["two-21.png", "four-13.png", "two-23.png", "four-30.png", "two-25.png", "four-07.png", "two-28.png", "four-18.png"] }
```

It refuses a shot that is not 720x400, 640x350 or 720x348. Every output is 4:3, 960x720 (4x nearest neighbour, then box-filtered).
Each GIF frame holds 1.4 s. In Git Bash write the paths as `C:/...`. For the site it also writes lossless WebPs in
`site/img/interface/`: `<name>.webp` for each still in `"site"`, and `rolls.webp`, the first `"siteRolls"` rolls (all, if missing)
stacked, 8 black rows after each. It prints the frame count and height for `index.html` (`data-frames`, the sprite's `height`);
the budget caps the frames ([update-site](../../update-site/SKILL.md)).
