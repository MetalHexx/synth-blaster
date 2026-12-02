# How it works

How SynthBlaster turns the MIDI that reaches a Sound Blaster into sound on its OPL3, the card's FM
chip. To run it, read [getting started](../guide/getting-started.md).

## The path of a note

```mermaid
flowchart LR
  midi["Keyboard or DAW"] --> mpu["MPU-401 (interrupt)"] --> ring["Ring buffer"]
  ring --> parse["MIDI parser"] --> engine["Engine: 16 parts, 18 voices"]
  engine --> fm["FM output"] --> opl["OPL3"]
  engine -.-> screen["Overview"]
```

| Stage | What it does |
|---|---|
| Input | The MPU-401 runs in UART mode. Each byte raises the card's interrupt, which only stores it in a ring buffer, so nothing is lost while the program is busy |
| Parser | Handles running status, steps over clock and other real-time bytes even in the middle of a message, and skips SysEx of any length. Stray or cut-off bytes are counted, never trusted |
| Engine | Keeps 16 parts, one per MIDI channel, and shares the chip's voices between them |
| FM output | The only code that touches the chip. It keeps a copy of every register it writes |
| Overview | Reads the engine from the side, redraws only the rows that changed, a row at a time with MIDI served between rows, and never holds up a note. Its volume and position keys send the engine the same messages as MIDI's volume and pan, so the last change wins |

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
| 8 | Bell | 16 | Choir |

The sounds are built in. Channel 10 is an ordinary channel: there is no drum kit.

- **A released note keeps its voice** until its fade ends. The fade's length comes from the sound's
  release rate.
- **Two-operator notes take the voices that never join first**, so pairs stay free for
  four-operator notes.
- **A note beyond the chip's range** plays in the nearest octave it can.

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

## Starting and stopping

Before it touches anything, the program reads `BLASTER`, looks for an OPL3 and for the MPU-401, and
stops with one line saying what is missing.

<kbd>Esc</kbd>, <kbd>Ctrl</kbd>+<kbd>C</kbd> and <kbd>Ctrl</kbd>+<kbd>Break</kbd> all quit the same way:
every voice is silenced, the OPL3 goes back to its resting mode, the MPU-401 leaves UART mode, and
the interrupt gets its old vector and mask back.

## Where it has run

| Tested | Result |
|---|---|
| Emulated PCs (86Box) with an OPL3 and an MPU-401, MS-DOS 6.22 and FreeDOS 1.4, with no memory manager, EMM386 or JEMM | Plays |
| The slowest of them, a 386SX, under a dense stream of notes | No MIDI bytes lost |
| Emulated Sound Blaster 1.5, 2.0 and Pro 2 | Refused with a message |
| Real hardware | Not yet tested |

An automated check plays the same set of MIDI into each machine and compares every note the engine
reports with a second model of these rules ([the 86Box lab](../lab/86box-lab.md)).
