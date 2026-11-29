# Roadmap

Where SYNTH-BLASTER is headed. Nothing here is a promise or a date: ideas are talked over in
[GitHub issues](https://github.com/MetalHexx/synth-blaster/issues) before anyone builds them.
<!-- ideas are talked over on [Discord](https://discord.gg/4wkPZnCfz) before anyone builds them. -->

## Now

**The pre-release placeholder.** `SYNBLAST.EXE` prints its name and version and exits. It makes no
sound yet. It comes as a zip and as a floppy image, built and published by the project's own tools
([getting started](guide/getting-started.md)).

**A project website**, on GitHub Pages at <https://metalhexx.github.io/synth-blaster/>: what
SYNTH-BLASTER is becoming, and how to get the latest release. It shows the newest release on its own.

**A dev lab** for contributors: eight emulated DOS machines the dev CLI can start, deploy to and reset,
and an automated check that MIDI sent from the PC reaches each one
([the 86Box lab](lab/86box-lab.md)).

## Next

| Step | What it would bring |
|---|---|
| Synth mode | The FM chip of an OPL2 or OPL3 Sound Blaster with MIDI input, played as an FM synthesizer from any MIDI keyboard, controller or DAW |
| Stream mode | ASID-style register streams played straight on the FM chip (OPL2 or OPL3) |
| The text-mode interface | A full-screen way to shape and play voices from the DOS prompt |

## How you can help

- **Say what you'd use it for.** Open a
  [feature idea](https://github.com/MetalHexx/synth-blaster/issues/new?template=feature-idea.yml) and see
  [contributing](lab/contributing.md).
  <!-- Bring an idea to [Discord](https://discord.gg/4wkPZnCfz) first. Once it's agreed there, open a feature idea. -->
- **Report what breaks.** Run the pre-release on your DOS machine or emulator, and if it doesn't print its
  name and version, file a
  [bug report](https://github.com/MetalHexx/synth-blaster/issues/new?template=bug-report.yml) with your machine.
- **Try the lab.** [Lab setup](lab/setup.md) takes a clone to a built program. Add your host to its Verified-on table.
