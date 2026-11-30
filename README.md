<div align="center">

<img src="docs/images/synth-blaster-logo.png" alt="The SYNTH-BLASTER wordmark" width="400">

**Play an OPL2 or OPL3 Sound Blaster with MIDI input as an FM synthesizer, from DOS.**

[![CI](https://github.com/MetalHexx/synth-blaster/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/MetalHexx/synth-blaster/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/MetalHexx/synth-blaster?include_prereleases)](https://github.com/MetalHexx/synth-blaster/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
<!-- [![Discord](https://img.shields.io/badge/Discord-join%20the%20chat-5865F2?logo=discord&logoColor=white)](https://discord.gg/4wkPZnCfz) -->

**[Visit the SYNTH-BLASTER website →](https://metalhexx.github.io/synth-blaster/)**

</div>

---

SYNTH-BLASTER is becoming a DOS program that plays the FM chip of an OPL2 or OPL3 Sound Blaster with
MIDI input as an FM synthesizer, in two modes: **synth mode**, played from any MIDI keyboard,
controller or DAW, and **stream mode**, driven by ASID-style register streams. See the
[roadmap](docs/roadmap.md).

## Status

**Pre-release.** Nothing makes a sound yet. The first pre-release is a placeholder:
`SYNBLAST.EXE` prints its name and version and exits. It proves the build, the package and the
release path that the synthesizer will ship through.

## Get it

Download the zip or the floppy image from [Releases](https://github.com/MetalHexx/synth-blaster/releases).
Pre-releases are marked on that page. `SHA256SUMS.txt` lists the checksum of each download.

- **Zip:** copy `SYNBLAST.EXE` into a folder on your DOS machine and type `SYNBLAST`.
- **Floppy image:** write it to a 1.44 MB disk, or mount it as drive A: in your emulator, then run
  `A:\SYNBLAST`.

[Getting started](docs/guide/getting-started.md) has the steps, and what it prints.

## What you need

| Need | |
|---|---|
| CPU | A 386 or better |
| DOS | A DOS PC, or a DOS emulator |

## Documentation

**Using SYNTH-BLASTER**

| Doc | What it covers |
|---|---|
| [Getting started](docs/guide/getting-started.md) | What the pre-release is, downloading it, running it from the zip or the floppy image |

**The lab and contributing**

| Doc | What it covers |
|---|---|
| [Lab setup](docs/lab/setup.md) | From a fresh clone to a built `SYNBLAST.EXE` |
| [Setting up the 86Box lab](docs/lab/86box-setup.md) | The one-time walkthrough from a fresh clone to a passing MIDI check |
| [The 86Box lab](docs/lab/86box-lab.md) | Eight emulated DOS machines to run the program and check the MIDI that reaches it |
| [Contributing](docs/lab/contributing.md) | Workflow and checks, commits, payload rules |
| [Releasing](docs/lab/releasing.md) | The release procedure and the checks by a person |

**Where it is headed**

| Doc | What it covers |
|---|---|
| [Roadmap](docs/roadmap.md) | What is here now, what comes next, and how to help |

How it works gets its own page once there is a design to describe.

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

Questions and ideas about SYNTH-BLASTER are welcome in
[GitHub issues](https://github.com/MetalHexx/synth-blaster/issues).

<!--
Come chat on [Discord](https://discord.gg/4wkPZnCfz) about SYNTH-BLASTER, FM synthesis on real
Sound Blasters, or other ideas for DOS sound.
-->

## License

[MIT](LICENSE)
