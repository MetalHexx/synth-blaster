# Roadmap

Where SynthBlaster is headed. Nothing here is a promise or a date: ideas are talked over in
[GitHub issues](https://github.com/MetalHexx/synth-blaster/issues) before anyone builds them.
<!-- ideas are talked over on [Discord](https://discord.gg/4wkPZnCfz) before anyone builds them. -->

## Now

**Synth mode.** `SYNBLAST.EXE` plays an OPL3 Sound Blaster from MIDI on its MPU-401 or on Sound Blaster MIDI, so a
card with no MPU-401 plays too: 16 channels sharing 18 voices, each with a program from a library of three banks
of 128, [picked on screen or from a DAW](guide/programs.md). Channel 10 starts on one
of two [drum kits](guide/drums.md), any channel can play them, and each drum can be reshaped. The first run asks
which input; `SYNBLAST /SETUP` changes it
([choosing the input](guide/getting-started.md#choosing-the-midi-input)). Its text-mode
interface shows every channel, sets each one's volume and position, and lets you edit any channel's program while it
plays, with [layers](guide/playing.md#layers) (two voices under one key), undo, a piano on the computer keyboard,
Random and Mutate, and the mouse. It runs on colour, EGA and Hercules displays
([playing it](guide/playing.md), [how it works](architecture/how-it-works.md)). Edits last until SYNBLAST quits. It
comes as a zip and as a floppy image, built and published by the project's own tools.

**A project website**, on GitHub Pages at <https://metalhexx.github.io/synth-blaster/>: what
SynthBlaster is, and how to get the latest release. It shows the newest release on its own.

**A dev lab** for contributors: eight emulated DOS machines the dev CLI can start, deploy to and reset,
and automated checks that MIDI sent from the PC reaches each one, and that the engine and the interface
hold up ([the 86Box lab](lab/86box-lab.md)).

## Next

| Step | What it would bring |
|---|---|
| Your own programs | Saving and loading them, and the drum kits you shape: edits are lost at quit today |
| Stream mode | ASID-style register streams played straight on the FM chip (OPL2 or OPL3) |
| More cards | OPL2 Sound Blasters |

## How you can help

- **Say what you'd use it for.** Open a
  [feature idea](https://github.com/MetalHexx/synth-blaster/issues/new?template=feature-idea.yml) and see
  [contributing](lab/contributing.md).
  <!-- Bring an idea to [Discord](https://discord.gg/4wkPZnCfz) first. Once it's agreed there, open a feature idea. -->
- **Report what breaks.** Run it on your DOS machine or emulator, real hardware most of all, and if it
  doesn't play as it should, file a
  [bug report](https://github.com/MetalHexx/synth-blaster/issues/new?template=bug-report.yml) with your
  machine and card.
- **Try the lab.** [Lab setup](lab/setup.md) takes a clone to a built program. Add your host to its Verified-on table.
