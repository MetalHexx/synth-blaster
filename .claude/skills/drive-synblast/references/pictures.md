# Retaking the interface pictures

| Made file in `docs/images/interface/` | Shown in |
|---|---|
| `overview.png` (the overview, notes sounding) | The README and the changelog |
| `channel-2op.png`, `channel-4op.png` (a rolled sound each) | Ready for the guide and the site |
| `random.gif` (8 rolls, 2-OP and 4-OP in turn) | The README and the changelog |
| `site/img/interface/overview.webp`, `rolls.webp` (lossless; the first rolls, each frame padded with 8 black rows) | The page's TV |

**Bump the version first** (`synblast version bump`, then `build run --deploy`): the overview's header shows it, and the
picture must read the version being released. Retake the set whenever a screen changes, too.

## Shoot

1. Quit SYNBLAST, `D:\ENV\CTMOUSE /U`, `SYNBLAST` ([the pointer](86box.md#pitfalls)): every channel has its built-in sound.
2. **The overview:** hold chords on nine channels, with different volumes (controller 7) and positions (10), and shoot
   while they sound: voices lit, bars of different lengths, `15/18` voices.

   ```sh
   node .claude/skills/drive-synblast/scripts/play.mjs --hold 16 --cc 1:7=112 --cc 2:7=92 --cc 3:7=80 --cc 9:7=60 \
     --cc 2:10=28 --cc 3:10=12 --cc 4:10=100 --cc 8:10=118 1:C4,E4,G4 2:C2 3:G3,B3 4:E4 5:D4 8:C6 9:A4 11:E3 13:G4 &
   sleep 5; powershell ... vm-keys.ps1 -Vm mirror-msdos 'shot overview'
   ```

3. **The rolls:** Enter on channel 9, **Alt+2** (the carrier: its envelope draws in cyan, a modulator's in grey),
   then 30 times `down F12`, `wait 150`, `shot two-NN`, `up F12`, `wait 120`. A held F12 lights the piano key and
   shows `Random. Ctrl+Z to go back`. For 4-OP: Up four times to Variant, Right, **Alt+4** (a carrier in every
   connection), and the same loop as `four-NN`. About 45 s for 30.
4. Quit (Esc; `tap Y` if asked) and leave the VM as you found it.

## Pick

Contact sheets show what ffmpeg can crop: the envelope band, rows 297-373 and columns 205-705, three to a row:

```sh
ffmpeg -framerate 1 -i two-%02d.png -vf "crop=500:76:205:297,tile=3x10:padding=8:color=0x303030" -frames:v 1 sheet.png
```

Choose **four per shape** whose carrier envelopes differ, and whose connections and waveforms differ too: a smooth arch,
an attack then a step down to a held sustain then a release, a spike with a tail, a trapezoid, a hump with a long tail.
Not a flat full block. Put them in turn, 2-OP then 4-OP, with no two plateaus side by side. Look at the whole screens of
the picks, not only the bands. Two stills: the 2-OP and the 4-OP that read best.

## Make the files

A map of paths (absolute, or relative to it), then `shots.mjs` (Node and ffmpeg):

```json
{ "stills": { "overview": "raw/overview.png", "channel-2op": "raw/two-14.png", "channel-4op": "raw/four-13.png" },
  "rolls": ["raw/two-21.png", "raw/four-13.png", "raw/two-23.png", "raw/four-30.png"],
  "site": ["overview"], "siteRolls": 2 }
```

It refuses a shot that is not 720x400, 640x350 or 720x348. Every output is 4:3, 960x720: 4x nearest neighbour, then
box-filtered, so text stays sharp. Each GIF frame holds 1.4 s. In Git Bash write the paths as `C:/...`.

For the site it also writes lossless WebPs in `site/img/interface/`: `<name>.webp` for each still named in `"site"`, and
`rolls.webp`, the first `"siteRolls"` rolls (all, if missing) stacked in one picture with 8 black rows after each frame.
The script prints the frame count and height for `index.html` (`data-frames`, the sprite `<img>`'s `height`); the build
budget decides how many frames fit ([update-site](../../update-site/SKILL.md)).
