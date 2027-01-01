# Picking programs

A program is what a channel plays: the sound of its notes. SynthBlaster comes with 384 of them. Here is how to
find one by ear, and how to ask for one from a DAW (a music program, such as Ableton Live). You need `SYNBLAST`
running: see [getting started](getting-started.md). A channel can play a kit of drums instead: see
[playing drums](drums.md).

## The three banks

A bank is a set of 128 programs. Every factory bank follows the General MIDI order, the standard list that gives
128 instruments a number each, so **the same number is the same instrument in every bank**: 34 is Finger Bass in all
three.

| `BNK` | Bank | [Layers](playing.md#layers) in a program | Voices a note takes |
|---|---|---|---|
| `F1` | DMXOPL3 | One or two | 1 or 2 |
| `F2` | Fat Man 2-OP | One, of two operators | 1 |
| `F3` | Fat Man 4-OP | One, of four operators | 2 |

All 16 channels share the chip's 18 voices ([what layers cost](playing.md#what-layers-cost)). **For a busy song,
use `F2`:** with `F1`'s two-layer programs, which are most of that bank, the voices are used up at nine notes.

The three banks are made close to equal in loudness, so changing bank does not make a program jump out. The Fat
Man's were turned down for this: they are quieter than in the release before. `F1` also has a drum kit, and `F2` and
`F3` [share another](drums.md#the-two-kits).

`F1` in the `BNK` column is a bank. The F1 key is help.

## Find a program by ear

A change takes effect at once, so play while you pick: on your MIDI keyboard, or on the
[computer keyboard's piano](playing.md#the-computer-keyboard-as-a-piano), where `Q` is C4.

### On the overview

Each channel's row starts `CH BNK PGM NAME`: the channel, its bank, its program number and the program's name.

1. Start SYNBLAST. Channel 1 is selected, with `PGM` highlighted: `F1`, `1`, `Grand Piano`.
2. Press Right. The row reads `2`, `Bright Piano`. Press `Q` to hear it.
3. Press Shift+Tab to highlight `BNK`, then Right. It reads `F2`: the same number, from the Fat Man 2-OP bank.
4. Press Left to return to `F1`, then Tab to return to `PGM`.

Up and Down choose the channel. Left and Right stop at the first and last program, and bank.

### By key

In the overview or the channel view, whatever is highlighted:

| Key | Does |
|---|---|
| PgUp and PgDn | The previous or next program, stopping at 1 and 128 |
| Ctrl+PgUp and Ctrl+PgDn | The same number in the previous or next bank, stopping at `F1` and `F3` |

### From the list

Press F3 in either view. A window titled `Sounds · Channel 1` (your channel's number) shows the bank and 48 of
its programs, with the channel's own highlighted. Every move picks at once. On a drum channel it lists the bank's
[kits](drums.md#picking-a-kit) instead.

| Key | Does |
|---|---|
| Up and Down | The previous or next program |
| Left and Right | A column back or on: 16 programs, when there are 16 that way |
| Ctrl+PgUp and Ctrl+PgDn | The previous or next bank |
| The piano keys, or your MIDI keyboard | Play the highlighted program |
| F4 | [Switch the tremolo and vibrato depth](playing.md#the-overview) |
| Enter | Keep it, and close the list |
| Esc | Cancel: the bank and program the channel had, and close |

![The sound list over channel 3's channel view: bank F1 DMXOPL3, programs 17 to 64 in three columns, with 50 Slow Strings highlighted](../images/interface/sound-list.png)

With a mouse driver loaded before `SYNBLAST` starts:

| Click | Does |
|---|---|
| A program's name, on the overview or at the top of the channel view | Open the list |
| A program in the list | Pick it. Double-click: keep it, and close the list |
| `◄` or `►` beside the bank | The previous or next bank |
| `◄` or `►` beside the columns | 16 programs back or on |
| `Esc Cancel` on the key row | Cancel, as Esc does |

Clicking anywhere else in the list does nothing.

**Esc cancels** the list: the channel goes back to the bank and program it had when the list opened, with your
edits, its mutes and its [crossfader](playing.md#mute-and-crossfader). Notes let go while you browsed stay let go.

## Your edits and the factory programs

A `*` after the name marks a channel whose program you have changed in
[the channel view](playing.md#the-channel-view). The **factory programs**, the ones in the three banks, are never
changed: picking one copies it to the channel, and you shape the copy.

So picking again, even moving away and back, replaces the copy, your edits with it. To get them back, press Esc
while the list is open, or Ctrl+Z in the channel view ([undo](playing.md#undo-and-redo): each PgUp or PgDn is a
step, and a channel keeps its last 10). Edits last until SYNBLAST quits.

## What a change of program does

From the keys, the mouse or MIDI, a change does the same to its channel, and leaves the others alone:

| On that channel | After a change |
|---|---|
| Notes held by a key or the sustain pedal | Let go: they fade, sounding as they were |
| Mutes and crossfader | Cleared and centred |
| Volume, expression, position, pitch bend, its range and the pedal | Kept |

Play again to hear the new program.

## From a DAW

A DAW or controller picks with two MIDI messages, sent on the channel you mean:

- A **program change** picks the program.
- A **bank select** before it picks the bank. It is control change 0 (CC 0); its other half, CC 32, is ignored.

With no bank select, the channel stays in its bank. A bank that doesn't exist, anything past the third, plays
`F1`'s program with the same number. On a drum channel the same two messages [pick a kit](drums.md#picking-a-kit).

Banks and programs count from 1 on screen, as Ableton Live shows them, where MIDI itself counts from 0.

**Example:** Harpsichord from the Fat Man 4-OP bank, on channel 3. Connect the DAW to the MIDI input that
SYNBLAST plays from ([choosing the input](getting-started.md#choosing-the-midi-input)), and send on channel 3:

| Send, in this order | Counting from 1, as Ableton Live does | As MIDI values, from 0 |
|---|---|---|
| Bank (CC 0) | 3 | 2 |
| Program change | 7 | 6 |

Channel 3's row then reads `F3`, `7`, `Harpsichord`. Play a note.

A program change for the program a channel already has does nothing, unless you have edited it: then the factory
program replaces your edit. So a song that sends one each time it starts undoes your shaping. Ctrl+Z brings it back.

## All 128 programs

| Family | Number and name, the same in every bank |
|---|---|
| Piano | 1 Grand Piano, 2 Bright Piano, 3 Electric Grand, 4 Honky-Tonk, 5 Electric Piano 1, 6 Electric Piano 2, 7 Harpsichord, 8 Clavinet |
| Chromatic percussion | 9 Celesta, 10 Glockenspiel, 11 Music Box, 12 Vibraphone, 13 Marimba, 14 Xylophone, 15 Tubular Bells, 16 Dulcimer |
| Organ | 17 Drawbar Organ, 18 Percussive Organ, 19 Rock Organ, 20 Church Organ, 21 Reed Organ, 22 Accordion, 23 Harmonica, 24 Tango Accordion |
| Guitar | 25 Nylon Guitar, 26 Steel Guitar, 27 Jazz Guitar, 28 Clean Guitar, 29 Muted Guitar, 30 Overdrive Guitar, 31 Distortion Gtr, 32 Guitar Harmonics |
| Bass | 33 Acoustic Bass, 34 Finger Bass, 35 Pick Bass, 36 Fretless Bass, 37 Slap Bass 1, 38 Slap Bass 2, 39 Synth Bass 1, 40 Synth Bass 2 |
| Strings | 41 Violin, 42 Viola, 43 Cello, 44 Contrabass, 45 Tremolo Strings, 46 Pizzicato, 47 Harp, 48 Timpani |
| Ensemble | 49 Strings, 50 Slow Strings, 51 Synth Strings 1, 52 Synth Strings 2, 53 Choir Aahs, 54 Voice Oohs, 55 Synth Voice, 56 Orchestra Hit |
| Brass | 57 Trumpet, 58 Trombone, 59 Tuba, 60 Muted Trumpet, 61 French Horn, 62 Brass Section, 63 Synth Brass 1, 64 Synth Brass 2 |
| Reed | 65 Soprano Sax, 66 Alto Sax, 67 Tenor Sax, 68 Baritone Sax, 69 Oboe, 70 English Horn, 71 Bassoon, 72 Clarinet |
| Pipe | 73 Piccolo, 74 Flute, 75 Recorder, 76 Pan Flute, 77 Blown Bottle, 78 Shakuhachi, 79 Whistle, 80 Ocarina |
| Synth lead | 81 Square Lead, 82 Saw Lead, 83 Calliope Lead, 84 Chiff Lead, 85 Charang Lead, 86 Voice Lead, 87 Fifths Lead, 88 Bass and Lead |
| Synth pad | 89 New Age Pad, 90 Warm Pad, 91 Polysynth Pad, 92 Choir Pad, 93 Bowed Pad, 94 Metallic Pad, 95 Halo Pad, 96 Sweep Pad |
| Synth effects | 97 Rain, 98 Soundtrack, 99 Crystal, 100 Atmosphere, 101 Brightness, 102 Goblins, 103 Echoes, 104 Sci-Fi |
| Ethnic | 105 Sitar, 106 Banjo, 107 Shamisen, 108 Koto, 109 Kalimba, 110 Bagpipe, 111 Fiddle, 112 Shanai |
| Percussive | 113 Tinkle Bell, 114 Agogo, 115 Steel Drums, 116 Woodblock, 117 Taiko Drum, 118 Melodic Tom, 119 Synth Drum, 120 Reverse Cymbal |
| Sound effects | 121 Fret Noise, 122 Breath Noise, 123 Seashore, 124 Bird Tweet, 125 Telephone, 126 Helicopter, 127 Applause, 128 Gunshot |

In `F1`, Seashore, Helicopter and Applause play one pitch on every key, and Octave does not move it.

## The Default multi

A multi is a program for each of the 16 channels. SYNBLAST starts on the Default multi, all from `F1`, with channel
10 on drums:

| Channel | Program | Channel | Program |
|---|---|---|---|
| 1 | 1 Grand Piano | 9 | 25 Nylon Guitar |
| 2 | 34 Finger Bass | 10 | DMXOPL3 Kit (82 Saw Lead with drums off) |
| 3 | 49 Strings | 11 | 8 Clavinet |
| 4 | 5 Electric Piano 1 | 12 | 39 Synth Bass 1 |
| 5 | 17 Drawbar Organ | 13 | 13 Marimba |
| 6 | 12 Vibraphone | 14 | 47 Harp |
| 7 | 53 Choir Aahs | 15 | 20 Church Organ |
| 8 | 11 Music Box | 16 | 56 Orchestra Hit |

**Channel 10 starts on drums,** at volume 100 like the rest, because songs put their drums there. Press F5 on it to
play 82 Saw Lead instead ([drums on any channel](drums.md#drums-on-any-channel)).

## Whose sounds they are

- `F1` and its drum kit: [DMXOPL3](https://github.com/sneakernets/DMXOPL) by Sneakernets, MIT licence.
- `F2`, `F3` and their drum kit: The Fat Man (K. Weston Phelan and George Alistair Sanger), from the bank files
  published with [libADLMIDI](https://github.com/Wohlstand/libADLMIDI), MIT licence.

The Fat Man's banks ask for Deep tremolo and vibrato: press `F4` to hear `F2` and `F3` as they were made.

`LICENSES.TXT` in your download has both notices. Factory programs may still change before 1.0.0.
