---
name: midi-player
description: Play General MIDI tunes into SynthBlaster from a browser page, on a lab VM or a real DOS PC, and switch banks while they play. Use to hear the factory banks with real music, to play a .mid, Doom .mus or .wad file, to add tunes to the player, or to change the player.
---

# midi-player

[scripts/player.html](scripts/player.html) reads song files and sends their notes from the browser, over Web MIDI, to
any MIDI output the PC has. [scripts/player.mjs](scripts/player.mjs) only serves the page and the songs. For single
controllers and a live keyboard, use [test-midi](../test-midi/SKILL.md).

## Run it

1. Leave this running in the background (`--port` and `--songs <folder>` change the defaults):

   ```sh
   node .claude/skills/midi-player/scripts/player.mjs
   ```

2. Open `http://127.0.0.1:8099/` in Chrome or Edge and allow MIDI.
3. Pick **Send to**, press **Test note**, then pick a game and a theme. It starts at once.

| To play into | Do |
|---|---|
| A lab VM | `node tools/synblast.mjs vm run <vm>` without `--midi`, then **Send to** `SYNBLAST` (loopMIDI, Windows, [setup](../../../docs/lab/86box-lab.md#midi-input)) |
| A real DOS PC | **Send to** the port cabled to it. SynthBlaster there must listen to that input (`/SETUP`) |

Wait for SynthBlaster's screen before playing: program changes sent while DOS boots are lost.

## Songs

One folder a game in `~/.synblast/songs/` (or `songs/` under `SYNBLAST_HOME`):

```text
songs/
  My Game/
    1. Title.mid
    2. Boss.mus
```

- `.mid`, `.midi`, `.mus` and Doom `.wad` files. The folder is the game and the file name is the theme, sorted with
  numbers in order. A `.wad` offers its tracks in a second list.
- Reload the page after adding some. The **Or a file** box plays one without adding it.
- **Never commit a song.** Game music is not ours to put in the repo.

## What it sends

- At **Play**, on all 16 channels and before the song's first event:

  | Send | Value |
  |---|---|
  | CC 83 | 127 on channel 10 (its drum side), 0 on the others |
  | CC 0, then program change | the picked bank, then 0 (program 1; on channel 10, its kit) |
  | CC 121 | 0 |
  | CC 101, 100, 6 | 0, 0, 2: a bend range of 2 |
  | CC 101, 100 | 127, 127: no parameter left chosen |
  | CC 7, CC 10 | 100, 64 |

- The song's own bank selects are dropped. Its RPNs and program changes pass through.
- **Loop** restarts with the same table, except channel 10's bank and kit, so a drum you have shaped stays.
- Changing **Bank** mid-song sends bank select and the program again on each channel, channel 10 included. Held notes
  are struck again, since a program change lets them go; channel 10's drums ring on instead.

## What goes wrong

| Sign | Cause |
|---|---|
| The page says Playing and nothing sounds | The wrong device. A browser left open for days can also go silent: close all its windows and open it again |
| No devices in the list | MIDI was blocked for this page, or the browser is not Chrome or Edge |
| The wrong sounds until the bank is changed | The song started while the machine was booting: press Play again |
| The list is empty | No song folders yet: the page names the folder it looked in |

## Changing it

- Keep it two files with no dependency. The server answers only `GET`, on `127.0.0.1`, and only for the page, the
  bank names and the songs it listed. It never opens a MIDI device.
- Bank and program names come from [src/banks/banks.json](../../../src/banks/banks.json): don't copy them in.
- A hidden page's timers slow down, so the page queues notes further ahead while hidden.
- **Don't send to hardware the person didn't name.** Try changes on the `SYNBLAST` loop port.
