# Getting started

SynthBlaster turns a Sound Blaster card into a synthesizer. It runs on DOS, the command-line operating
system of early PCs: `SYNBLAST.EXE` plays the card's FM chip (the chip that makes the card's music)
as a 16-channel synthesizer, played from MIDI (the language keyboards and music software use to send
notes). Want to know how? See [how it works](../architecture/how-it-works.md).

## What you need

| You need | Why |
|---|---|
| A DOS PC, or an emulator (software that imitates one) | `SYNBLAST.EXE` is a real-mode DOS executable. Of the emulators, you can count on 86Box, where it is tested with MIDI |
| A 386 or better | SynthBlaster's code is built for a 386 |
| An OPL3 Sound Blaster, such as a Sound Blaster 16 | SynthBlaster plays the OPL3 FM chip |
| A MIDI keyboard or sequencer, on the card's MPU-401 (a MIDI port) or on Sound Blaster MIDI | SynthBlaster takes its notes from one of these two inputs. [The first run](#the-first-run) asks which |
| A MIDI adapter for the card's joystick port, such as TexElec's [SB MIDI & Joystick Adapter](https://texelec.com/product/sb-midi-joystick-adapter/) | A Sound Blaster takes MIDI through its joystick port, so the keyboard or sequencer plugs into an adapter there. TexElec says its adapter is not MPU-401 compatible, so use Sound Blaster MIDI with it |
| `BLASTER` set with an `A` and an `I` field, such as `SET BLASTER=A220 I5 D1 P330` | SynthBlaster reads the card from `BLASTER`. The `P` field is the MPU-401's port: leave it out when the card has none |

SynthBlaster has been tested on a real Sound Blaster Vibra 16, over Sound Blaster MIDI with TexElec's adapter, and in
86Box. See [where it has run](../architecture/how-it-works.md#where-it-has-run).

## Download it

Open [Releases](https://github.com/MetalHexx/synth-blaster/releases) and take one of:

| File | What it is |
|---|---|
| `synth-blaster-X.Y.Z.zip` | The package: `SYNBLAST.EXE`, `README.TXT`, `CHANGES.TXT` and `LICENSES.TXT` |
| `synth-blaster-X.Y.Z-floppy.img` | The same files on a 1.44 MB floppy disk image (a whole disk saved as one file) |

`SHA256SUMS.txt` lists the checksum of both files: to
check a download on Windows, run `certutil -hashfile <file> SHA256` and compare the result. On Linux or macOS, run
`sha256sum <file>`.

## Run it from the zip

1. Unzip the package and copy `SYNBLAST.EXE` into a folder on your DOS machine.
2. Check `BLASTER`: type `SET` and look for a line such as `BLASTER=A220 I5 D1 P330`. It needs an `A` and an `I` field.
3. Plug the adapter into the card's joystick port, and connect your MIDI keyboard or sequencer to the adapter's MIDI in.
4. In that folder, type:

   ```
   SYNBLAST
   ```

The first run asks which MIDI input to use: see [the first run](#the-first-run).

## Run it from the floppy image

A floppy image is a file that holds a whole floppy disk. Write it to a 1.44 MB disk, or mount it as
drive A: in your emulator, or in a Gotek (a floppy emulator that reads images from a USB stick). Check
`BLASTER` as in step 2 above, then type:

```
A:\SYNBLAST
```

The floppy is not a boot disk. If it is left in A: at startup, it hands the boot to the hard disk.

## Choosing the MIDI input

The card has two MIDI inputs, and SYNBLAST plays from one of them: the **MPU-401**, a MIDI port that
needs the `P` field in `BLASTER`, or **Sound Blaster MIDI**, which works on a card with no MPU-401.

### The first run

The first run shows the setup screen: a window titled MIDI input, with a row for each input and the prompt
*Play a note on your MIDI keyboard, or choose an input.* Each row names its port, such as `MPU-401 at 330h`.
A row that cannot be used says why: `not available: BLASTER has no P field`, or `not available: it does not answer`.

![The setup screen, with the MPU-401 and Sound Blaster MIDI listed](../images/interface/setup.png)

| To pick | Do |
|---|---|
| The input your keyboard plays | Play a note on it. Its row shows `heard a note`, and SYNBLAST starts on that input |
| Any input | Press Up or Down to move to its row, then Enter |
| Any input, with a mouse | Click its row. The mouse needs a driver loaded before `SYNBLAST` starts |

The overview opens, and the next run starts straight on the same input.

### Changing the input

The choice is saved in `SYNBLAST.CFG`, beside `SYNBLAST.EXE`. It holds `INPUT=MPU` or `INPUT=SB`. To change it:

| Run | Does |
|---|---|
| `SYNBLAST` | Starts on the saved input. Asks, and saves the answer, when there is no saved input or the file is damaged |
| `SYNBLAST /SETUP` | Asks again, and saves the answer |
| `SYNBLAST /SB` | Plays from Sound Blaster MIDI for this run only. It does not read or change `SYNBLAST.CFG` |
| `SYNBLAST /MPU` | Plays from the MPU-401 for this run only. It does not read or change `SYNBLAST.CFG`. Refused when `BLASTER` has no `P` field |

`/SB`, `/MPU` and `/SETUP` do not combine. Deleting `SYNBLAST.CFG` also makes the next run ask.

If the saved input is the MPU-401, and it has no `P` field now or does not answer, `SYNBLAST` plays from
Sound Blaster MIDI for that run. The overview says `The saved MPU-401 does not answer: playing from Sound Blaster MIDI.`
and the file is left as it was.

If the choice cannot be written, for example to a write-protected floppy, the overview says
`Could not save the input in SYNBLAST.CFG: SYNBLAST asks again next time.` and the next run asks again.

## The screen

While it runs, SYNBLAST shows the overview: the 16 channels on one screen, each with its program (what the channel
plays) or drum kit, the FM voices it holds, its volume and its position. You can set a channel's volume and position
by hand, and open a channel to shape its program or a drum while it plays.

| Key | Does |
|---|---|
| Up and Down | Pick a channel |
| Tab, then Left and Right | Pick a field (bank, program, volume or position) and change it |
| `F3` | [Pick its program from a list](programs.md#from-the-list) |
| `F5` | Switch the channel between its program and its [drum kit](drums.md) |
| Enter | Open the channel's program, or a drum |
| `F1` | Show every key |
| `F4` | Switch the tremolo and vibrato depth, Shallow or Deep, for every channel. Each run starts Shallow; it is not saved. `F2` and `F3` were made for Deep |
| `Esc` | Stop SYNBLAST. Ctrl+C and Ctrl+Break stop it at once |

[Playing it](playing.md) has every key, [layers](playing.md#layers), the piano on your computer keyboard, undo, the
mouse, the setup screen's keys and the options. [Playing drums](drums.md) has the kits. `SYNBLAST /?` prints the usage
and exits.

## When the hardware is wrong

When SYNBLAST cannot start, it prints `SYNBLAST:` and the reason, then exits. The reasons you may see, and one when notes don't arrive:

| It says | What to do |
|---|---|
| `the BLASTER variable is not set` | Set `BLASTER`, as in the table above |
| `BLASTER has no A (base port) field` or `BLASTER has no usable I (IRQ) field` | Fix `BLASTER`: it needs `A`, the base port, and `I`, the IRQ |
| `no FM chip answers at 388h` | The card's FM chip did not answer. Check the card and its setup |
| `the FM chip is an OPL2: SYNTH-BLASTER needs an OPL3 for now` | The card is an OPL2 Sound Blaster (such as a Sound Blaster 1.5 or 2.0). SynthBlaster cannot run on it yet |
| `BLASTER has no P field, so there is no MPU-401 to play from` | Only with `/MPU`: the card has no MPU-401 port, or `BLASTER` lacks the `P` field. Run `SYNBLAST /SB` to play from Sound Blaster MIDI |
| `the MPU-401 at 330h does not answer` | No MPU-401 answers at the `P` port. Check the port, or run `SYNBLAST /SB` |
| `the Sound Blaster at 220h does not answer` | No Sound Blaster MIDI answers at the card's `A` port. Check `A` in `BLASTER` and the card |
| Notes don't arrive | Run `SYNBLAST /SETUP` and play a key. The input that hears it shows `heard a note`: choose that one. An MPU-401 can answer and still hear nothing: TexElec says its adapter is not MPU-401 compatible, and on the Sound Blaster Vibra 16 it was tested on, the notes came in on Sound Blaster MIDI |

<a id="the-sounds"></a>

## The programs

SynthBlaster has three banks (sets) of 128 programs, DMXOPL3 and two from The Fat Man, and two drum kits (a drum on
each key). Each channel starts on a program of the first bank, and you can give it another, on screen or from a DAW (a
music program), and edit it while it plays ([playing it](playing.md#the-channel-view)). Channel 10 starts on drums, so
a song has its drums with nothing to set ([playing drums](drums.md)).

You cannot save your own programs or kits yet: edits last until SYNBLAST quits. [Picking programs](programs.md) has
how to choose, all 128 names, and whose sounds they are.

## The files

| File | What it is |
|---|---|
| `SYNBLAST.EXE` | SynthBlaster itself |
| `README.TXT` | The manual: these steps, as a text file |
| `CHANGES.TXT` | What changed in each release |
| `LICENSES.TXT` | The licences of other people's work in SynthBlaster |
| `SYNBLAST.CFG` | Made beside `SYNBLAST.EXE` by the first run: the saved MIDI input. Delete it to choose again |
