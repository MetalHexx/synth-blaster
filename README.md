<div align="center">

<img src="docs/images/synth-blaster-logo.png" alt="SynthBlaster: an OPL sound chip above a purple MIDI keyboard" width="400">

**Play an OPL3 Sound Blaster from any MIDI keyboard or DAW: a 16-channel FM synth for DOS.**

[![CI](https://github.com/MetalHexx/synth-blaster/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/MetalHexx/synth-blaster/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/MetalHexx/synth-blaster)](https://github.com/MetalHexx/synth-blaster/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
<!-- [![Discord](https://img.shields.io/badge/Discord-join%20the%20chat-5865F2?logo=discord&logoColor=white)](https://discord.gg/4wkPZnCfz) -->

**[Visit the SynthBlaster website →](https://metalhexx.github.io/synth-blaster/)**

</div>

---

SynthBlaster is becoming a DOS synthesizer that plays the FM chip of an OPL2 or OPL3 Sound Blaster with
MIDI input, in two modes: **synth mode**, played from any MIDI keyboard,
controller or DAW, and **stream mode**, driven by ASID-style register streams. See the
[roadmap](docs/roadmap.md).

## Status

`SYNBLAST.EXE` turns an OPL3 Sound Blaster into a synthesizer: 16
channels sharing the chip's 18 voices, each playing a program (what a channel plays) from three banks of 128,
[picked on screen or from a DAW](docs/guide/programs.md), or one of [two drum kits](docs/guide/drums.md), as channel
10 does from the start. A screen sets each channel's volume and position
and edits its program or a drum while it plays, with a second voice stacked under the same key if you like
([layers](docs/guide/playing.md#layers)). It has been tested on a real Sound
Blaster Vibra 16, over Sound Blaster MIDI with TexElec's
[SB MIDI & Joystick Adapter](https://texelec.com/product/sb-midi-joystick-adapter/), and in the 86Box
emulator, over the MPU-401 and Sound Blaster MIDI. Edits last until SYNBLAST quits: you cannot save your
own programs or kits yet, and there is no OPL2 support.

## See it

The overview shows all 16 channels at once. Press Enter on one to edit its program, or a drum, while it plays: press
F12 for a random voice, in two or four operators, and watch its envelope change. **[Play it →](docs/guide/playing.md)**

<table align="center"><tr>
<td><a href="docs/images/interface/overview.png"><img src="docs/images/interface/overview.png" width="300" alt="The overview: 16 channels with their programs, the voices each is using, their volume bars and their positions, nine of them playing, channel 10 on its drum kit"></a></td>
<td><a href="docs/images/interface/random.gif"><img src="docs/images/interface/random.gif" width="300" alt="The channel view rolling new random voices with F12, two-operator and four-operator in turn: the connection, the waveforms, the bars and the envelope drawing all change"></a></td></tr></table>

## Get it

Download the zip or the floppy image from [Releases](https://github.com/MetalHexx/synth-blaster/releases).
`SHA256SUMS.txt` lists the checksum of each download.

- **Zip:** copy `SYNBLAST.EXE` into a folder on your DOS machine and type `SYNBLAST`. The first run asks which MIDI input to use. `SYNBLAST /SETUP` asks again.
- **Floppy image:** write it to a 1.44 MB disk, or mount it as drive A: in your emulator, then run
  `A:\SYNBLAST`.

[Getting started](docs/guide/getting-started.md) has the steps, and what it shows.

## What you need

| Need | |
|---|---|
| CPU | A 386 or better |
| DOS | A DOS PC, or an emulator: it is tested on real hardware and in 86Box |
| Sound | An OPL3 Sound Blaster, such as a Sound Blaster 16 |
| MIDI | A keyboard, controller or DAW on the card's MPU-401 or its Sound Blaster MIDI input |
| Adapter | A MIDI adapter for the card's joystick port, such as TexElec's [SB MIDI & Joystick Adapter](https://texelec.com/product/sb-midi-joystick-adapter/), which is not MPU-401 compatible: use Sound Blaster MIDI with it |

## Documentation

**Using SynthBlaster**

| Doc | What it covers |
|---|---|
| [Getting started](docs/guide/getting-started.md) | What you need, downloading it, running it, the screen |
| [Playing it](docs/guide/playing.md) | The overview, the channel view, layers, every key, the piano, the mouse, the MIDI it answers |
| [Picking programs](docs/guide/programs.md) | The three banks, finding a program by ear, asking for one from a DAW, all 128 names |
| [Playing drums](docs/guide/drums.md) | The two kits and every drum's key, drums on any channel, picking a kit, shaping a drum |
| [How it works](docs/architecture/how-it-works.md) | The path of a note, the 18 voices, layers, drums, stealing, banks and drawing |

**The lab and contributing**

| Doc | What it covers |
|---|---|
| [Lab setup](docs/lab/setup.md) | From a fresh clone to a built `SYNBLAST.EXE` |
| [Setting up the 86Box lab](docs/lab/86box-setup.md) | The one-time walkthrough from a fresh clone to a passing MIDI check |
| [The 86Box lab](docs/lab/86box-lab.md) | Eight emulated DOS machines to run SYNBLAST and check the MIDI that reaches it |
| [Contributing](docs/lab/contributing.md) | Workflow and checks, commits, payload rules |
| [Releasing](docs/lab/releasing.md) | The release procedure and the checks by a person |

**Where it is headed**

| Doc | What it covers |
|---|---|
| [Roadmap](docs/roadmap.md) | What is here now, what comes next, and how to help |

## Build it yourself

The dev CLI, `synblast`, fetches the pinned Open Watcom compiler, builds `SYNBLAST.EXE`, packages the
release and previews the product page. Start at [lab setup](docs/lab/setup.md).

## Contributing

[![Report a bug](https://img.shields.io/badge/Report_a_bug-d73a4a?style=for-the-badge)](https://github.com/MetalHexx/synth-blaster/issues/new?template=bug-report.yml)
[![Suggest a feature](https://img.shields.io/badge/Suggest_a_feature-0969da?style=for-the-badge)](https://github.com/MetalHexx/synth-blaster/issues/new?template=feature-idea.yml)

- **Found a bug?** File a [bug report](https://github.com/MetalHexx/synth-blaster/issues/new?template=bug-report.yml).
- **Planning a feature?** Talk it over first in a
  [feature idea](https://github.com/MetalHexx/synth-blaster/issues/new?template=feature-idea.yml), so it fits the
  [roadmap](docs/roadmap.md).

Start with [contributing](docs/lab/contributing.md); AI agents start at [AGENTS.md](AGENTS.md).

## Community

Questions and ideas about SynthBlaster are welcome in
[GitHub issues](https://github.com/MetalHexx/synth-blaster/issues).

<!--
Come chat on [Discord](https://discord.gg/4wkPZnCfz) about SynthBlaster, FM synthesis on real
Sound Blasters, or other ideas for DOS sound.
-->

## License

[MIT](LICENSE)

The `F1` bank and its drum kit are adapted from DMXOPL3 by Sneakernets, <https://github.com/sneakernets/DMXOPL>,
MIT licence, Copyright (c) 2017. The two Fat Man banks and their drum kit are by The Fat Man (K. Weston Phelan and
George Alistair Sanger), MIT licence, Copyright (c) 1993-2025 The Fat Man (TM) ([both notices](release/LICENSES.TXT)).
