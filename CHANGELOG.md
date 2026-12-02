# Changelog

Changes to SynthBlaster that players notice, in [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format.

## [Unreleased]

### Added

- **Undo and redo for each channel:** Ctrl+Z and Ctrl+Y in the channel view step back and forward through the last ten
  changes to that channel's sound, and each channel keeps its own
  ([getting started](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#the-channel-view)).
- **The computer keyboard is a piano** that plays the channel on screen, with real press and release, so you can find
  and refine a sound with no MIDI keyboard attached. F12 rolls a random voice for the sound's shape and F11 nudges the
  current one, and both play on the last piano key (C4 to start with)
  ([getting started](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#the-computer-keyboard-as-a-piano)).
- **A prompt before quitting with edits:** Esc from the overview asks "Quit? Your edits will be lost." when any
  channel's sound differs from its built-in one. Y quits, N, Esc or Enter on Stay stays
  ([getting started](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#the-overview)).
- **A channel view:** press Enter on a channel to edit its sound, with every value of its operators, connection and
  feedback, and hear each change at once on the notes already sounding. F2 or Esc goes back; Ctrl+Left and Ctrl+Right
  move to another channel; F1 shows every key and what each control means
  ([getting started](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#the-channel-view)).
- **An overview of all 16 channels** replaces the status screen: each channel's sound, voices, volume and position,
  and the chip's voices in use out of 18
  ([getting started](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#the-overview)).
- **Volume and position by hand:** pick a channel and change them with the keys or the mouse, as MIDI does; the last
  change wins. F1 shows every key
  ([getting started](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#the-overview)).
- **`SYNBLAST /MONO`** shows the screen as a monochrome display does, whatever your display
  ([getting started](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#the-overview)).

## [0.1.0] - 2026-12-01

### Added

- **The program now plays** an OPL3 Sound Blaster's FM chip from MIDI on its MPU-401: all 16 channels at once,
  sharing the chip's 18 voices ([how it works](https://github.com/MetalHexx/synth-blaster/blob/main/docs/architecture/how-it-works.md#voices)).
- **Velocity, pitch bend, sustain, volume, expression and pan** work from your keyboard or DAW
  ([how it works](https://github.com/MetalHexx/synth-blaster/blob/main/docs/architecture/how-it-works.md#what-it-answers-to)).
- **16 built-in sounds**, one per channel, including two four-operator sounds
  ([getting started](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#the-sounds)).
- **A status screen** while it plays, and a plain message when the hardware is wrong. Esc quits and silences the
  card ([getting started](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#the-overview)).

### Known issues

- **Not yet tested on real hardware**, only in the 86Box emulator: please report what you find
  ([where it has run](https://github.com/MetalHexx/synth-blaster/blob/main/docs/architecture/how-it-works.md#where-it-has-run)).
- **It needs an OPL3 and an MPU-401:** OPL2 cards, and cards without an MPU-401, are refused for now
  ([getting started](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#when-the-hardware-is-wrong)).
- **No patches or interface yet:** you play the built-in sounds
  ([roadmap](https://github.com/MetalHexx/synth-blaster/blob/main/docs/roadmap.md#next)).

## [0.0.1] - 2026-11-28

### Added

- **The first pre-release**, a placeholder `SYNBLAST.EXE` that prints its name and version, as a zip and as a
  floppy image
  ([getting started](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#download-it)).
- **The product page** at `https://metalhexx.github.io/synth-blaster/`, with the download links for the
  newest release.
