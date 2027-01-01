---
name: test-midi
description: Try SynthBlaster's MIDI input by hand on a lab VM, from a browser panel that sends controllers and notes and passes a real keyboard through. Use to check a controller by hand (the CC 80-82 crossfader and mutes), to feel for lag under a controller sweep, to reproduce a MIDI bug without the right hardware, or to add a control for a new controller to the panel.
---

# test-midi

[scripts/midi-panel.html](scripts/midi-panel.html) sends into the lab port a machine listens to, so the person can try
a controller without setting up a hardware knob. **Windows only**, with loopMIDI's `SYNBLAST` port
([MIDI input](../../../docs/lab/86box-lab.md#midi-input)). The messages SynthBlaster answers are listed in the
[player's guide](../../../docs/guide/playing.md#what-it-answers-to). To play whole songs, use
[midi-player](../midi-player/SKILL.md).

## Run it

1. `node tools/synblast.mjs build run`, then `disk deploy <vm>` if the build changed (it refuses a running machine).
2. `node tools/synblast.mjs vm run <vm>`, **without** `--midi`: the machine then listens to the lab port. `slow-386sx`
   is the one for lag.
3. Open the panel in Chrome or Edge (PowerShell: `Start-Process .claude\skills\test-midi\scripts\midi-panel.html`) and
   allow MIDI.
4. In the panel: **Send to** `SYNBLAST`; **Pass keyboard through from** the person's keyboard (remembered); **Channel**,
   which the keyboard and every control then play on.

## What to look for

| Control | Sends | On the machine |
|---|---|---|
| Bank, program, Previous, Next, Send | CC 0, then a program change | The channel's bank, number and name change; an open sound list (F3) moves to it |
| Crossfader slider and its 0, 64, 127 | CC 80 | The fader's handle moves (two-layer programs only) |
| Mute buttons | CC 81, 82: 127 mutes, 0 unmutes | The tab reads `Muted 1` or `Muted 2`; the overview shows `M` |
| Drums button | CC 83: 127 switches the channel to its drum kit, 0 back to its program | The channel plays its drums or its program, as F5 does |
| Sweep back and forth | CC 80, about 100 a second | Whether sound and screen keep up |
| Hold a test chord | C4 E4 G4 | Voices light without a keyboard |
| All notes off | CC 123 | Every note on the channel ends |

## What goes wrong

| Sign | Cause |
|---|---|
| Nothing arrives | The machine was started with `--midi` on another input: restart it without |
| The crossfader does nothing | A one-layer program ignores CC 80 and 82: add a layer, or use a two-layer program (channel 3 starts on one) |
| No keyboard notes | Wrong input picked. A USB MIDI router offers many: try them until the machine plays |
| The sweep turns slow | The browser slows a hidden page: keep it in view beside the machine |
| A button disagrees with the screen | The panel shows what it last sent, not the machine's state: press it again |

- The machine may be in someone's test: ask before restarting it. Stop it by its window or the pid in
  `~/.synblast/vms/<vm>/synblast.pid`, never by name.
- For notes and controllers from a script, with no browser, use [drive-synblast](../drive-synblast/SKILL.md)'s
  `play.mjs`.

## Adding a control

- Keep the panel one file, with no dependency and no network use.
- Send everything on the selected channel, through `cc()` or `send()`.
- Release held notes when the channel or the input changes and when the page closes.
- Never offer the lab port as a keyboard input: passing it through to itself loops for ever.
- Add the control's row to the table above.
