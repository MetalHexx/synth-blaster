# How it works

How SynthBlaster turns the MIDI that reaches a Sound Blaster into sound on its OPL3, the card's FM
chip. To run it, read [getting started](../guide/getting-started.md).

## The path of a note

```mermaid
flowchart LR
  midi["Keyboard or DAW"] --> mpu["MPU-401 (interrupt)"] --> ring["Ring buffer"]
  midi --> sb["Sound Blaster MIDI (interrupt, and polled)"] --> ring
  ring --> parse["MIDI parser"] --> engine["Engine: 16 parts, 18 voices"]
  engine --> fm["FM output"] --> opl["OPL3"]
  engine -.->|reads| ui["Interface"]
  ui -.->|"edits, through the engine's calls"| engine
```

The interface sits beside the engine, never in the MIDI path: it reads the engine to draw, and its edits (a
volume, a program, a drum) go in through the engine's own calls, as MIDI's would.

| Stage | What it does |
|---|---|
| Input | The MPU-401 runs in UART mode. Each byte raises the card's interrupt, which only stores it in a ring buffer, so nothing is lost while SYNBLAST is busy. Sound Blaster MIDI takes the same path on the card's interrupt, and is also [polled](#the-two-inputs) into the same buffer |
| Parser | Handles running status, steps over clock and other real-time bytes even in the middle of a message, and skips SysEx of any length. Stray or cut-off bytes are counted, never trusted |
| Engine | Keeps 16 parts, one per MIDI channel, and shares the chip's voices between them |
| FM output | The only code that touches the chip. It keeps a copy of every register it writes |
| Interface | The overview and the channel view ([playing it](../guide/playing.md)). It reads the engine from the side and [draws](#drawing) a piece at a time, and never holds up a note. Its volume, position, drums, crossfader and mute controls send the engine the same messages MIDI does, so the last change wins; the computer keyboard's piano sends note messages the same way, and a program picked on screen takes [the same path](#banks-and-picking) as a program change |

## The two inputs

The card has two MIDI inputs, and a run plays from one: the MPU-401, or Sound Blaster MIDI, the DSP's MIDI read mode.
Both feed the same parser, so the engine sees one stream of bytes.

- **Sound Blaster MIDI runs on the card's interrupt, and is also polled.** The handler puts the DSP's bytes in the
  ring buffer, as the MPU-401's does. The card raises no interrupt for SysEx, so each pass of the main loop also
  reads the bytes the DSP holds into the ring buffer.
- **The setup screen takes turns.** It never listens on an interrupt, so it polls both inputs. With both answering,
  the DSP takes its turn in MIDI mode for about half a second (nine BIOS ticks), then leaves it for the same
  time, so the MPU-401 can be heard. In the emulator a DSP in MIDI mode keeps the MPU-401 from receiving, which is
  why the turns are needed. The setup screen then closes both before the chosen input opens.

## Voices

The OPL3 has 18 two-operator voices. Six pairs of them can each join into one four-operator voice,
which sounds richer and costs two. The other six voices never join.

A channel plays a program: one or two [layers](../guide/playing.md#layers), each two- or four-operator. A note
takes a voice for each two-operator layer and a pair for each four-operator one, so 1 to 4 voices
([what layers cost](../guide/playing.md#what-layers-cost)), and keys them on and off together.

The channels start on the Default multi, programs of the DMXOPL3 bank, and channel 10 on [drums](#drums). All but
channel 12's program have two two-operator layers:

| Channel | Program | Channel | Program |
|---|---|---|---|
| 1 | Grand Piano | 9 | Nylon Guitar |
| 2 | Finger Bass | 10 | Drums (Saw Lead with drums off) |
| 3 | Strings | 11 | Clavinet |
| 4 | Electric Piano 1 | 12 | Synth Bass 1 (one layer) |
| 5 | Drawbar Organ | 13 | Marimba |
| 6 | Vibraphone | 14 | Harp |
| 7 | Choir Aahs | 15 | Church Organ |
| 8 | Music Box | 16 | Orchestra Hit |

- **A released note keeps its voices** until its fade ends, or its ring for [a drum](#drums). The fade's length comes from the slowest release
  among the operators you hear, in either layer; one with Attack Rate 0 never sounds, so it does not count.
- **Two-operator layers take the voices that never join first**, so pairs stay free for
  four-operator layers.
- **A note beyond the chip's range** plays in the nearest octave it can.

**What a layer costs.** To the chip it is a second voice with its own operators, feedback and pitch: up to 13
register writes for a two-operator layer and 24 for a four-operator one (a register already holding the value is
skipped). The 386SX has the least to spare: two layers are about twice the work of one at note-on, and every pitch bend
recomputes the pitch of each sounding layer. The note path is built without stack checks and writes the ports
inline, so that this machine keeps up with the cable.

## Banks and picking

The three factory banks hold 128 programs each, 128 bytes a program, and each has a drum kit in its slot 1. The build
converts them from their published files into far data inside `SYNBLAST.EXE`, so nothing is read from disk:

| Bank | Source | Converted to |
|---|---|---|
| F1 DMXOPL3, with the DMXOPL3 Kit | [DMXOPL3](https://github.com/sneakernets/DMXOPL) by Sneakernets, MIT licence, Copyright (c) 2017 | One or two two-operator layers |
| F2 Fat Man 2-OP, F3 Fat Man 4-OP, sharing the Fat Man Kit | Bank files by The Fat Man (K. Weston Phelan and George Alistair Sanger), as published with [libADLMIDI](https://github.com/Wohlstand/libADLMIDI), MIT licence, Copyright (c) 1993-2025 The Fat Man (TM). The kit is the 2-OP file's | One layer, of two or four operators; a drum, of two |

A pick, from the screen or a program change, copies a bank's program into the channel's working program. The
channel's bank is the last one picked, or named by a bank select (CC 0) since. A bank that doesn't exist gives
F1's. A pick of the program the channel already has, unedited, changes nothing. Otherwise:

1. The channel's held notes, sustained ones too, are released as a key-off would.
2. **Every note of the channel keeps its sound** until it ends, whatever is picked afterwards: no edit, bend, volume,
   expression or position reaches it, and its key struck again starts a new note. It can still be silenced, by a
   mute, a crossfader end, all sound off or a new note that needs its voices.
3. The new program is copied in, the mutes are cleared and the crossfader centred. Nothing is cut.

Three programs of F1 have a fixed pitch: they play one note on every key, and the octave does not apply.

### Loudness

A bank or kit answers velocity, volume and expression on one of two curves, and is turned down by a level of its own,
in the chip's 0.75 dB steps. **Full** attenuates each of the three by `40 log10(127 / value)` dB; **gentle**, which the
Fat Man files ask for, by half as much in dB. The levels bring the banks close to equal:

| Bank or kit | Curve | Turned down by |
|---|---|---|
| F1 DMXOPL3, and the DMXOPL3 Kit | Full | Nothing |
| F2 Fat Man 2-OP | Gentle | 7.5 dB |
| F3 Fat Man 4-OP | Gentle | 8.25 dB |
| Fat Man Kit | Gentle | 4.5 dB |

The crossfader always follows the full curve.

## Drums

Each channel has two sides: a program and a kit ([playing drums](../guide/drums.md)). Each side keeps its own slot,
edits, crossfader and mutes, while volume, expression, position, pedal, bend and bend range belong to the channel. CC 83
(F5 on screen) changes the side that plays, as a pick does below: held notes are released, sounding ones keep their
sound.

- **A note's key picks the drum,** which plays at its own fixed pitch: bend, range, octave and the pedal do nothing. A
  key with no drum takes no voice.
- **A drum rings** unless a heard operator of it has Sustained on. Its key stays on when the note is let go, and its
  voices are freed a ring time after the strike, held or not: the slowest heard operator's attack, its decay to Sustain
  Level and its release from there to 48 dB down, in 55 ms ticks, at most 255 (14 s). A sustained drum fades as a note.
- **Stealing** is [a note's](#when-the-voices-run-out): a ringing drum counts as held until it is let go, then as
  released.
- **A closed or pedal hi-hat** (keys 42 and 44) first cuts every drum sounding on the open one's key, 46.
- **An edited kit** is the channel's own copy in far memory, up to about 6.8 KB, made at the first edit. The factory
  kits are never written. A drum note copies its one 128-byte drum near; nothing on the note path copies a kit.

## Working programs

Each channel has a working program, 16 in all, which its notes and sounding voices read (all but those a pick left
behind). It starts as a copy from a bank, and the channel view replaces it with `engine_set_program`. A channel on drums
reads the drum on the note's key instead, which the view edits with `engine_set_drum`.
Layer 2's Detune counts 1/32 of a semitone (about 3 cents), the pitch bend's own step, and its Interval semitones:
both are added to that layer's pitch alone.

- **An edit reaches every voice the channel owns in its current shape:** held notes, notes the sustain pedal holds
  and fading notes get the new operator values, pitch and stereo bits at once. They keep their key state and their
  loudness.
- **One rule covers shape**, which is the number of layers and each layer's two or four operators. An edit that
  changes it (a Variant switch, adding or removing layer 2, or an undo of either) releases the channel's held notes
  (sustained ones too), as a key-off would; they fade in the old shape. Nothing is cut, and the next note takes the
  new shape. A note still fading in the old shape is left alone by later edits until the shapes match again, and then
  it follows the channel's program.
- **Opening, leaving and moving between channels** touches no note. Edits live in memory: they last until
  SYNBLAST quits, and the Default multi comes back at the next start. The banks are never written.

## When the voices run out

The newest note always sounds. A key already sounding on its channel is struck again on the same voices. Otherwise
the note takes free ones, and with too few the engine keeps cutting notes until it has enough:

1. **For each pair still missing** (a four-operator layer needs one): the pair with no held note whose last release is
   oldest, otherwise the pair whose newest held note is oldest. Every note on that pair is cut.
2. **Then, for each voice still missing:** the note released longest ago, otherwise the oldest held note.

A cut takes the whole note: a layered note never plays on with one layer. So one new note can cut several, and a cut
can free more voices than the new note needs.

## What it answers to

The messages are listed in [the guide](../guide/playing.md#what-it-answers-to).

**The pitch bend's range** is each channel's: 2 semitones until registered parameter 0 sets it (CC 101 and 100 at 0,
then CC 6), up to 24. The bend is worked out in steps of 1/32 semitone, and one that goes past the chip's top stops there.

**The tremolo and vibrato depth** (F4) is one setting for the whole chip, not a channel's, so it is not part of a
program or an undo step.

**The crossfader and mutes** act on a layer's voices, and like volume and position are not part of the program. The
crossfader lowers a layer's carriers on channel volume's full curve. A level alone is not silent, so a muted or faded-out
layer also loses its output bits. It keeps its voices, and their envelopes run on. On drums both act on the whole kit.

## Drawing

The screen is a 4,000-byte back buffer in far memory, beside a copy of what the card shows. A frame is drawn
when something it shows changed (MIDI at most once per BIOS tick; keys and the mouse at once), only the rows
that differ reach the card, and the drawing is cut into small pieces: every row, every grid row of the channel
view and every row of an envelope calls back into the main loop, which serves MIDI before the next piece.

A wait meter (timer channel 0) records the longest time SYNBLAST spends away from MIDI between two services. The limit is 10 ms, and the
measured longest wait, with every channel busy and the interface being driven, is:

| Machine | Longest wait |
|---|---|
| The 386SX (`slow-386sx`) | About 6 to 7.5 ms before the key script and about 15 to 17 ms during it, over the limit: an agreed exception (see the lab guide) |
| `ega-msdos` | About 4.0 ms |
| `mirror-msdos`, `mirror-freedos` | About 1.4 ms |
| `hercules-msdos` | About 0.3 to 0.4 ms |

[The lab](../lab/86box-lab.md#the-engine-check) has the exact figures per memory manager.

## Starting and stopping

Before it touches anything, SYNBLAST reads `BLASTER`, looks for an OPL3, and stops with one line saying what
is missing. Then it takes its input from `SYNBLAST.CFG`, or from [the setup screen](../guide/playing.md#the-setup-screen). `SYNBLAST /SETUP` asks again, `/SB` and `/MPU`
choose for one run, and deleting `SYNBLAST.CFG` also makes the next run ask.

`SYNBLAST.CFG` sits in the folder that holds `SYNBLAST.EXE`, never the current folder, and is written once the
chosen input has opened. Disk errors are quiet: a failing disk call returns an error instead of DOS's Abort,
Retry, Fail prompt, so a write-protected floppy leaves a notice in the overview.

<kbd>Ctrl</kbd>+<kbd>C</kbd> and <kbd>Ctrl</kbd>+<kbd>Break</kbd> quit at once, from any screen. <kbd>Esc</kbd>
quits from the overview, after [a prompt](../guide/playing.md#quitting) if any channel's program or kit differs from the
factory one picked on it. All three clean up the same way: every voice is silenced, the OPL3 goes back to its
resting mode and its tremolo and vibrato depth to Shallow, the MPU-401 leaves UART mode, the MIDI interrupt gets its
old vector and mask back, the keyboard and <kbd>Ctrl</kbd>+<kbd>Break</kbd> vectors get their old ones, timer channel 0
goes back to its usual mode, the mouse pointer is hidden, and the screen gets its font, cursor, blink and video mode
back.

## Where it has run

| Tested | Result |
|---|---|
| Emulated PCs (86Box) with an OPL3 and an MPU-401, MS-DOS 6.22 and FreeDOS 1.4, with no memory manager, EMM386 or JEMM | Plays over the MPU-401 and over Sound Blaster MIDI |
| The slowest of them, a 386SX, under a dense stream of notes | No MIDI bytes lost |
| Emulated Sound Blaster Pro 2 (OPL3), over Sound Blaster MIDI | Plays |
| Emulated Sound Blaster 1.5 and 2.0 (OPL2) | Refused with a message |
| A real Sound Blaster Vibra 16 (Yamaha OPL3) with TexElec's [SB MIDI & Joystick Adapter](https://texelec.com/product/sb-midi-joystick-adapter/) | Plays over Sound Blaster MIDI. The card's MPU-401 acknowledges UART mode but receives no bytes from the same keyboard through the adapter, which TexElec says is not MPU-401 compatible |
| Other real cards | Not yet run |

An automated check plays the same set of MIDI into each machine and compares every note the engine
reports with a second model of these rules. It also compares the chip's registers with a model of what the
engine should write, and the screen with what the card shows, while a script plays the interface under that
load ([the 86Box lab](../lab/86box-lab.md)). A second suite compares every screen with a checked-in reference.
