# Getting started

SynthBlaster is a program for Sound Blaster cards that runs on DOS, the command-line operating
system of early PCs. `SYNBLAST.EXE` plays the card's FM chip (the chip that makes the card's music)
as a 16-channel synthesizer, played from MIDI (the language keyboards and music software use to send
notes). Want to know how? See [how it works](../architecture/how-it-works.md).

## What you need

| You need | Why |
|---|---|
| A DOS PC, or an emulator (software that imitates one) | The program is a real-mode DOS program. Of the emulators, you can count on 86Box, where it is tested with MIDI |
| A 386 or better | The program's code is built for a 386 |
| An OPL3 Sound Blaster with an MPU-401 (a MIDI port), such as a Sound Blaster 16 | The program plays the OPL3 FM chip and takes its MIDI from the MPU-401 |
| `BLASTER` set with a `P` field, the MPU-401's port, such as `SET BLASTER=A220 I5 D1 P330` | The program reads the card from `BLASTER` |

## Download it

Open [Releases](https://github.com/MetalHexx/synth-blaster/releases) and take one of:

| File | What it is |
|---|---|
| `synth-blaster-X.Y.Z.zip` | The package: `SYNBLAST.EXE`, `README.TXT` and `CHANGES.TXT` |
| `synth-blaster-X.Y.Z-floppy.img` | The same files on a 1.44 MB floppy disk image (a whole disk saved as one file) |

`SHA256SUMS.txt` lists the checksum of both files: to
check a download on Windows, run `certutil -hashfile <file> SHA256` and compare the result. On Linux or macOS, run
`sha256sum <file>`.

## Run it from the zip

1. Unzip the package and copy `SYNBLAST.EXE` into a folder on your DOS machine.
2. Check `BLASTER`: type `SET` and look for a line such as `BLASTER=A220 I5 D1 P330`. It needs the `P` field.
3. In that folder, type:

   ```
   SYNBLAST
   ```

Connect a MIDI keyboard or sequencer to the card's MIDI input, and the program plays what it receives.

## Run it from the floppy image

A floppy image is a file that holds a whole floppy disk. Write it to a 1.44 MB disk, or mount it as
drive A: in your emulator, or in a Gotek (a floppy emulator that reads images from a USB stick). Check
`BLASTER` as in step 2 above, then type:

```
A:\SYNBLAST
```

The floppy is not a boot disk. If it is left in A: at startup, it hands the boot to the hard disk.

## The screen

While it runs, the program shows the overview: the 16 channels on one screen, each with its sound, the FM voices
it holds, its volume and its position. You can set a channel's volume and position by hand, and open a channel to
shape its sound while it plays.

| Key | Does |
|---|---|
| Up and Down | Pick a channel |
| Enter | Open the channel's sound |
| `F1` | Show every key |
| `Esc` | Stop the program. Ctrl+C and Ctrl+Break stop it at once |

[Playing it](playing.md) has every key, the piano on your computer keyboard, undo, the mouse and `/MONO`, which
draws the screen as a monochrome display does. `SYNBLAST /?` prints the usage and exits.

## When the hardware is wrong

When the program cannot start, it prints `SYNBLAST:` and the reason, then exits. The reasons you may see:

| It says | What to do |
|---|---|
| `the BLASTER variable is not set` | Set `BLASTER`, as in the table above |
| `BLASTER has no A (base port) field` or `BLASTER has no usable I (IRQ) field` | Fix `BLASTER`: it needs `A`, the base port, and `I`, the IRQ |
| `no FM chip answers at 388h` | The card's FM chip did not answer. Check the card and its setup |
| `the FM chip is an OPL2: SYNTH-BLASTER needs an OPL3 for now` | The card is an OPL2 Sound Blaster (such as a Sound Blaster 1.5 or 2.0). The program cannot run on it yet |
| `BLASTER has no P field, so there is no MPU-401: ...` | The card has no MPU-401 port, or `BLASTER` lacks the `P` field |
| `the MPU-401 at 330h does not answer: ...` | No MPU-401 answers at the `P` port. Check the port |

## The sounds

The 16 sounds are built-in test sounds, one per channel, and each channel starts with its own. You can edit
any of them while it plays ([playing it](playing.md#the-channel-view)), but there are no patches yet: edits
are lost when the program quits, and you cannot save, load or choose sounds.

## The files

| File | What it is |
|---|---|
| `SYNBLAST.EXE` | The program |
| `README.TXT` | The manual: these steps, as a text file |
| `CHANGES.TXT` | What changed in each release |
