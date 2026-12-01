# Changelog

Changes to SynthBlaster that players notice, in [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format.

## [Unreleased]

### Added

- **The program now plays** an OPL3 Sound Blaster's FM chip from MIDI on its MPU-401: all 16 channels at once,
  sharing the chip's 18 voices ([how it works](https://github.com/MetalHexx/synth-blaster/blob/main/docs/architecture/how-it-works.md#voices)).
- **Velocity, pitch bend, sustain, volume, expression and pan** work from your keyboard or DAW
  ([how it works](https://github.com/MetalHexx/synth-blaster/blob/main/docs/architecture/how-it-works.md#what-it-answers-to)).
- **16 built-in sounds**, one per channel, including two four-operator sounds
  ([getting started](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#the-sounds)).
- **A status screen** while it plays, and a plain message when the hardware is wrong. Esc quits and leaves the card
  as it was ([getting started](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#the-status-screen)).

### Changed

- **SynthBlaster now names its hardware:** an OPL2 or OPL3 Sound Blaster with MIDI input
  ([roadmap](https://github.com/MetalHexx/synth-blaster/blob/main/docs/roadmap.md#next)).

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
