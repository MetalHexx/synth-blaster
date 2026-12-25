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
volume, a sound) go in through the engine's own calls, as MIDI's would.

| Stage | What it does |
|---|---|
| Input | The MPU-401 runs in UART mode. Each byte raises the card's interrupt, which only stores it in a ring buffer, so nothing is lost while the program is busy. Sound Blaster MIDI takes the same path on the card's interrupt, and is also [polled](#the-two-inputs) into the same buffer |
| Parser | Handles running status, steps over clock and other real-time bytes even in the middle of a message, and skips SysEx of any length. Stray or cut-off bytes are counted, never trusted |
| Engine | Keeps 16 parts, one per MIDI channel, and shares the chip's voices between them |
| FM output | The only code that touches the chip. It keeps a copy of every register it writes |
| Interface | The overview and the channel view ([playing it](../guide/playing.md)). It reads the engine from the side and [draws](#drawing) a piece at a time, and never holds up a note. Its volume and position keys send the engine the same messages as MIDI's volume and pan, so the last change wins; the computer keyboard's piano sends note messages the same way |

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

| Channel | Sound | Channel | Sound |
|---|---|---|---|
| 1 | Grand Piano | 9 | Pluck |
| 2 | Finger Bass | 10 | Brass |
| 3 | Warm Strings (four-operator) | 11 | Clavinet |
| 4 | Jazz Electric (four-operator) | 12 | Sub Bass |
| 5 | Drawbar Organ | 13 | Marimba |
| 6 | Square Lead | 14 | Flute |
| 7 | Soft Pad | 15 | Saw Lead |
| 8 | Bell | 16 | Choir Pad |

Channel 10 is an ordinary channel: there is no drum kit.

- **A released note keeps its voice** until its fade ends. The fade's length comes from the sound's
  release rate.
- **Two-operator notes take the voices that never join first**, so pairs stay free for
  four-operator notes.
- **A note beyond the chip's range** plays in the nearest octave it can.

## Working sounds

The 16 built-in sounds above are each channel's start. The engine copies them into 16 working sounds, which every
note and sounding voice reads, and the channel view replaces a channel's with `engine_set_program`.

- **An edit reaches every voice the channel owns in its current shape:** held notes, notes the sustain pedal holds
  and fading notes get the new operator values, pitch and stereo bits at once. They keep their key state and their
  loudness.
- **A switch between two and four operators** releases the channel's held notes (sustained ones too), as a key-off
  would; they fade in the old shape. Nothing is cut, and the next note takes the new shape. A note still fading in
  the old shape is left alone by later edits until a switch back makes its shape match again, and then it follows
  the channel's sound.
- **Opening, leaving and moving between channels** touches no note. Edits live in memory: they last until the
  program quits, and the built-ins come back at the next start.

## When the voices run out

The newest note always sounds. For each new note, the engine takes:

1. the voice already playing that key on that channel;
2. otherwise a free voice;
3. otherwise the voice of the note released longest ago;
4. otherwise the voice of the oldest held note.

A four-operator note needs a whole pair, chosen by the same order, so it can cut two notes. A
two-operator note that takes half of a four-operator note ends all of it, and frees the other half.

## What it answers to

| Message | Behaviour |
|---|---|
| Note on and off | Note on with velocity 0 is a note off. Release velocity is ignored |
| Velocity | Harder is louder |
| Pitch bend | Up to 2 semitones each way, on sounding and new notes |
| Sustain (CC 64) | Notes keep sounding until the pedal lifts |
| Volume (CC 7), expression (CC 11) | Both set the channel's loudness |
| Pan (CC 10) | Left, centre or right, the three places the OPL3 offers |
| All sound off (CC 120) | Silences the channel at once |
| Reset controllers (CC 121) | Bend, sustain and expression return to their defaults |
| All notes off (CC 123) | Releases the channel's notes; the sustain pedal still holds them |
| Active sensing | Once seen, about a third of a second of silence releases the held notes |
| Program change, modulation, other messages | Ignored |

A channel starts at volume 100, expression 127, centre, no bend and the pedal up.

## Drawing

The screen is a 4,000-byte back buffer in far memory, beside a copy of what the card shows. A frame is drawn
when something it shows changed (MIDI at most once per BIOS tick; keys and the mouse at once), only the rows
that differ reach the card, and the drawing is cut into small pieces: every row, every grid row of the channel
view and every row of an envelope calls back into the main loop, which serves MIDI before the next piece.

A wait meter (timer channel 0) records the longest time the program spends away from MIDI between two services. The limit is 10 ms, and the
measured longest wait, with every channel busy and the interface being driven, is:

| Machine | Longest wait |
|---|---|
| The 386SX (`slow-386sx`) | About 6 to 7 ms before the key script and about 15.4 to 17.5 ms during it, over the limit: an agreed exception (see the lab guide) |
| `ega-msdos` | About 4.0 ms |
| `mirror-msdos`, `mirror-freedos` | About 1.4 ms |
| `hercules-msdos` | About 0.3 ms |

[The lab](../lab/86box-lab.md#the-engine-check) has the exact figures per memory manager.

## Starting and stopping

Before it touches anything, the program reads `BLASTER`, looks for an OPL3, and stops with one line saying what
is missing. Then it takes its input from `SYNBLAST.CFG`, or from [the setup screen](../guide/playing.md#the-setup-screen). `SYNBLAST /SETUP` asks again, `/SB` and `/MPU`
choose for one run, and deleting `SYNBLAST.CFG` also makes the next run ask.

`SYNBLAST.CFG` sits in the folder that holds `SYNBLAST.EXE`, never the current folder, and is written once the
chosen input has opened. Disk errors are quiet: a failing disk call returns an error instead of DOS's Abort,
Retry, Fail prompt, so a write-protected floppy leaves a notice in the overview.

<kbd>Ctrl</kbd>+<kbd>C</kbd> and <kbd>Ctrl</kbd>+<kbd>Break</kbd> quit at once, from any screen. <kbd>Esc</kbd>
quits from the overview, after [a prompt](../guide/playing.md#quitting) if any channel's sound differs from its
built-in one. All three clean up the same way: every voice is silenced, the OPL3 goes back to its resting mode,
the MPU-401 leaves UART mode, the MIDI interrupt gets its old vector and mask back, the keyboard and
<kbd>Ctrl</kbd>+<kbd>Break</kbd> vectors get their old ones, timer channel 0 goes back to its usual mode, the mouse
pointer is hidden, and the screen gets its font, cursor, blink and video mode back.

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
