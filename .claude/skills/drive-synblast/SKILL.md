---
name: drive-synblast
description: Drive SYNBLAST on a lab VM in 86Box with real keystrokes, hold MIDI notes on its channels, and take pixel-exact screenshots of it. Use to look at the interface on the real machine (flows the headless screen check cannot reach), to retake the interface pictures in docs/images/interface (the README and changelog), or to roll random voices and pick the ones with the best envelopes.
---

# drive-synblast

SYNBLAST runs in a lab VM's visible 86Box window. Keys go in as real scan codes, notes through the lab MIDI port,
and pictures come out of 86Box's own **raw** screenshot: the card's pixels, not the host's scaled window.
**Windows only.** The lab and its machines: [86box-lab.md](../../../docs/lab/86box-lab.md).

| Need | Where |
|---|---|
| Start the VM, send keys, hold notes, take a shot, and what goes wrong | [references/86box.md](references/86box.md) |
| Retake the interface pictures: the set, the rolls, picking, making the files | [references/pictures.md](references/pictures.md) |

**Always:**

- **Say it before the first key.** The scripts take the keyboard and the mouse for seconds at a time and bring the 86Box
  window to the front. The desktop must be unlocked, and the person at it must not type meanwhile.
- **Look before you press.** The VM may be in someone's test: its edits are lost at the quit prompt. Ask first, and
  take a [look](references/86box.md#look-at-the-window) to see where it stands.
- **Raw shots only** (`shot`). Never Ctrl+F11: it is scaled and blended. Keep raw shots outside the repo, where
  86Box writes them; only the made pictures in `docs/images/interface/` are committed.
- **Never end 86Box by name or pattern.** Close its window, or stop the pid in `~/.synblast/vms/<vm>/synblast.pid`.
- **Version first.** The overview's header shows the version, so pictures for a release are taken after
  `synblast version bump` and `build run --deploy`, never before: they must read the version being released.
- Take pictures on `mirror-msdos` (ET4000 VGA, 720x400).

## The loop

1. `synblast build run --deploy`, then `synblast vm run mirror-msdos`: a hand run opens SYNBLAST on boot. A fresh deploy has no
   `SYNBLAST.CFG`, so it opens the setup screen: Enter takes the MPU-401, Esc quits.
2. Keys, and the raw shots, with one PowerShell call (`MSYS_NO_PATHCONV=1` in Git Bash, or `\` is rewritten):

   ```sh
   powershell -NoProfile -File .claude/skills/drive-synblast/scripts/vm-keys.ps1 -Vm mirror-msdos \
     'tap Enter' 'wait 300' 'chord Alt+4' 'down F12' 'wait 150' 'shot roll-01' 'up F12'
   ```

3. Notes held on channels, for a lively overview (the scripts' own headers say the rest):

   ```sh
   node .claude/skills/drive-synblast/scripts/play.mjs --hold 14 --cc 1:7=112 1:C4,E4,G4 2:C2 3:G3,B3
   ```

4. Made files: `node .claude/skills/drive-synblast/scripts/shots.mjs --map <map.json>`
   ([pictures](references/pictures.md#make-the-files)).

## Related

- [synblast-dev](../synblast-dev/SKILL.md): the CLI, the build and the lab
- [test-midi](../test-midi/SKILL.md): controllers and notes by hand, from a browser panel
- [update-site](../update-site/SKILL.md): the product page, which may show the same pictures
- [release](../release/SKILL.md): the pictures are retaken after the bump
