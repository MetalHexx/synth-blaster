# Roadmap

Where SynthBlaster is headed. Nothing here is a promise or a date: ideas are talked over in
[GitHub issues](https://github.com/MetalHexx/synth-blaster/issues) before anyone builds them.
<!-- ideas are talked over on [Discord](https://discord.gg/4wkPZnCfz) before anyone builds them. -->

## Now

**Synth mode's engine.** `SYNBLAST.EXE` plays an OPL3 Sound Blaster from MIDI on its MPU-401: 16
channels with a built-in test sound each, sharing 18 voices, with an overview screen where you set each one's volume and position
([getting started](guide/getting-started.md), [how it works](architecture/how-it-works.md)). It
comes as a zip and as a floppy image, built and published by the project's own tools.

**A project website**, on GitHub Pages at <https://metalhexx.github.io/synth-blaster/>: what
SynthBlaster is, and how to get the latest release. It shows the newest release on its own.

**A dev lab** for contributors: eight emulated DOS machines the dev CLI can start, deploy to and reset,
and an automated check that MIDI sent from the PC reaches each one
([the 86Box lab](lab/86box-lab.md)).

## Next

| Step | What it would bring |
|---|---|
| The text-mode interface | A full-screen way to shape and play voices from the DOS prompt |
| Patches | Your own sounds, edited, saved and loaded, in place of the built-in sixteen |
| Stream mode | ASID-style register streams played straight on the FM chip (OPL2 or OPL3) |
| More cards | OPL2 Sound Blasters, and MIDI input on cards without an MPU-401 |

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
