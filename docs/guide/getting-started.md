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

## The overview

While it runs, the program shows the overview, the 16 channels on one screen:

| Where | Shows |
|---|---|
| Top row: `SYNTH-BLASTER X.Y.Z  OPL3  MPU-401 at 330h  Dropped n  Errors n` | The version, the chip, the MPU-401's port from `BLASTER`, MIDI bytes lost to a full buffer, and malformed MIDI bytes |
| `CH  SOUND  VOICES  VOLUME  POSITION` | The header of the channel table |
| One row per channel, 1 to 16 | The channel's sound (`4-OP` marks a four-operator sound), a light that is lit while it sounds, a block for each FM voice it holds and their number, its volume as a bar and a number from 0 to 127, and its position, `L`, `C` or `R` (left, centre or right), in brackets |
| `Voices` | The FM voices in use out of 18, as a bar and `n/18` |
| Bottom row | The keys: `F1 Help  Up Down Channel  Tab Field  Left Right Change  Enter Edit  Esc Quit` |

A `►` marker and a highlighted row show the selected channel. To set its volume or position by hand:

| Key | Does |
|---|---|
| Up and Down | Pick a channel |
| Tab | Move between Volume and Position |
| Left and Right | Lower or raise the volume by one, or move the position toward `L` or `R` |
| Enter or F2 | Open the channel's sound in [the channel view](#the-channel-view) |
| Mouse | When a mouse driver is loaded: click a row to pick it (twice, quickly, to open its sound), click or drag along a volume bar, click `L`, `C` or `R` |
| `F1` | Show every key over the overview. F1 or Esc closes it |
| `Esc` | Stop the program. When any channel's sound has been edited, it first asks `Quit? Your edits will be lost.`: Y quits; N, Esc, or Enter on Stay stays; Left, Right and Tab move between the buttons (or click one). Ctrl+C and Ctrl+Break stop it at once, without asking |

Your keyboard's volume and pan messages set the same values: the last change, from your hand or from MIDI, wins.

`SYNBLAST /MONO` draws the screen as a monochrome display does, whatever your display. `SYNBLAST /?` prints
its usage and exits.

## The channel view

Enter (or F2, or a double-click on a row) opens one channel's sound. Change any value and you hear it at once on
the notes already sounding: nothing is cut when you open, leave or move between channels. The top row shows
`Channel ◄ n ►`, the sound's name, its Variant (2-OP or 4-OP) and its Octave (shown as 4 plus the sound's own
octave shift). Under it are the sound's connection and feedback, a column for each operator with its twelve values
(attack, decay, sustain and release, output level, key scale, frequency multiplier, waveform, tremolo, vibrato,
sustained and key scale rate), and the waveform and envelope of the operator in focus.

| Key | Does |
|---|---|
| Up and Down | Move between rows: Variant, Octave, Connection, Feedback, then the parameters |
| Left and Right | Change the focused value (hold to repeat). A switch goes off with Left and on with Right |
| Alt+1 to Alt+4, Tab, Shift+Tab | Pick the operator |
| Ctrl+Up and Ctrl+Down | Raise or lower the octave |
| Ctrl+Left and Ctrl+Right | The previous or next channel, 16 to 1 and back |
| Ctrl+Z and Ctrl+Y | Undo and redo: each channel keeps its last ten changes, and a held key or a drag along a bar counts as one |
| F12 and F11 | Random: a new voice for the sound's shape (2-OP or 4-OP). Mutate: a small nudge of the current one. Each is one undo step and plays the last piano key |
| Mouse | Click a row to focus it, click or drag a bar to set it, click a focused switch, variant or octave to step it, click the connection graphic to cycle it, click `◄` or `►` to change channel |
| `F1` | Show every key, then what each control means (Left and Right turn the page). F1 or Esc closes it |
| `F2` or `Esc` | Back to the overview, with this channel selected |

### The computer keyboard as a piano

In the overview and the channel view the keys below play the channel on screen (in the overview, the selected one),
held while you press them. The piano strip on the bottom row lights the keys and names the notes you hold; the
channel's Octave shifts what you hear, as it does for MIDI.

| Keys | Play |
|---|---|
| `Z S X D C V G B H N J M` | C3 to B3 |
| `Q 2 W 3 E R 5 T 6 Y 7 U I 9 O 0 P` | C4 to E5 |

The piano is off while Ctrl or Alt is held, and while the help or the quit prompt is open. F12 and F11 in the channel
view play the last piano key (C4 until you play one), and hold it until both keys are up.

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

The 16 sounds are built-in test sounds, one per channel. There are no patches yet: you cannot load
or choose your own sounds.

## The files

| File | What it is |
|---|---|
| `SYNBLAST.EXE` | The program |
| `README.TXT` | The manual: these steps, as a text file |
| `CHANGES.TXT` | What changed in each release |
