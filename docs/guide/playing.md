# Playing it

How to use SynthBlaster's screen: see all 16 channels, set a channel's volume and position, and shape its program (what
it plays) while it plays. You need `SYNBLAST` running ([getting started](getting-started.md)). [Picking programs](programs.md)
covers the factory banks, [playing drums](drums.md) the kits, and `F1` on either screen shows its keys.

## The setup screen

The first run, and `SYNBLAST /SETUP`, first ask for the MIDI input ([choosing it](getting-started.md#choosing-the-midi-input)).

| Key | Does |
|---|---|
| Play a note | Takes the input that hears it, and starts on that input. Its row shows `heard a note` for a moment |
| Up and Down, then Enter | Choose the MPU-401 or Sound Blaster MIDI, and use it. Only an input that answers can be chosen |
| Esc | Quit without starting. Ctrl+C and Ctrl+Break quit too |
| A click | With a mouse driver loaded, uses the input whose row is clicked |

## The overview

`SYNBLAST` opens on the overview, the 16 channels on one screen. A channel is one MIDI channel: one part
of the synthesizer, with its own program, volume and position. Channel 10 starts on a [drum kit](drums.md).

| Where | Shows |
|---|---|
| Top row | SynthBlaster's name and version (`SYNTH-BLASTER X.Y.Z`), the chip, the MIDI input and its port (`MPU-401 at 330h` or `Sound Blaster MIDI at 220h`), `Dropped` (MIDI bytes lost to a full buffer) and `Errors` (malformed MIDI bytes). Both should stay at 0 |
| `CH BNK PGM NAME  VOICES  VOLUME  POSITION` | The header of the channel table |
| One row per channel, 1 to 16 | Its bank, program number and name ([picking programs](programs.md)), a `*` when you have changed the program, `≡` on a [layered](#layers) one, `4-OP` when either layer has four operators (on drums, the kit's slot and name, a `*` when a drum is edited, and `DRUM` in place of both marks), a light that is lit while it plays, its FM voices (a full block for two, a half block for one) and their number, its volume as a bar and a number from 0 to 127, its position in brackets: `L`, `C` or `R` (left, centre, right), and `M` at the end when a layer is [muted](#mute-and-crossfader) |
| `Voices` | The chip's voices in use out of 18, as a bar and `n/18`. A voice is one of the chip's note players |
| Notice row, above the keys | A notice, when there is one: `The saved MPU-401 does not answer: playing from Sound Blaster MIDI.`, or `Could not save the input in SYNBLAST.CFG: SYNBLAST asks again next time.` ([choosing the input](getting-started.md#changing-the-input)) |
| Bottom two rows | The main keys, `F1 Help  F3 Sounds  F4 Depth: Shallow  F5 Drums: Off  Esc Quit`, showing the depth and whether the selected channel is on drums; then the piano strip ([the piano](#the-computer-keyboard-as-a-piano)) |

A `►` marker and a highlighted row show the selected channel. Its row has four fields you can change: bank, program,
volume and position. Tab moves the highlight between them, starting on the program; Left and Right change that one.

| Key | Does |
|---|---|
| Up and Down | Select the previous or next channel. They stop at channel 1 and channel 16 |
| Ctrl+Left and Ctrl+Right | The same, going round: 16 follows 1 |
| Tab or Shift+Tab | The next or previous field, going round |
| Left and Right | Change the field: the bank or program one step, the volume by one, or the position toward `L` or `R` (it has three places: `L`, `C`, `R`) |
| PgUp, PgDn, F3 | [Pick a program](programs.md#find-a-program-by-ear) (on drums, a [kit](drums.md#picking-a-kit)) whichever field is highlighted; Ctrl+PgUp and Ctrl+PgDn pick a bank |
| Enter or F2 | Open the channel's program, or a drum, in [the channel view](#the-channel-view) |
| F1 | Show every key over the overview. F1 or Esc closes it |
| F4 | Switch the depth of Tremolo (volume wobble) and Vibrato (pitch wobble) for every channel: Shallow (1 dB, 7 cents) or Deep (4.8 dB, 14 cents). Each run starts Shallow; it is not saved and not an undo step |
| F5 | Switch the selected channel between its program and its [drum kit](drums.md#drums-on-any-channel) |
| Esc | Stop SYNBLAST, after [the quit prompt](#quitting) when you have edits |

Your MIDI keyboard's volume and pan set the same two values: the last change, from your hand or from MIDI, wins
([what it answers to](#what-it-answers-to)).

## The channel view

Select a channel and press Enter. You see its program: one or two [layers](#layers), each a voice made of
operators, the small oscillators (tone makers) the OPL3 chip combines. A two-operator (`2-OP`) layer has 2,
a four-operator (`4-OP`) layer has 4. The view shows one layer at a time, and opens on layer 1. On a drum channel it
shows [one drum of the kit](drums.md#editing-a-drum).

| Where | Shows |
|---|---|
| Top row | `Channel ◄ n ►`, `Bank ◄ F1 DMXOPL3 ►` and `Program ◄ n ► Name` (on drums `Kit ◄ n ►` and the drum's key and name), with a `*` when edited. Every `◄` and `►` is [clickable](#the-mouse) |
| Layer row | The tabs `Layer 1` and `Layer 2` (`Muted 1`, `Muted 2` when muted) with the [crossfader](#mute-and-crossfader) between them (`+ Layer 2` while there is one layer), the selected layer's **Variant** (`2-OP` or `4-OP`), and, with layer 2 selected, its **Detune**, its **Interval** and an `x` that removes it |
| Connection and Feedback | How the operators feed each other, and how much operator 1 feeds back into itself (0 is a pure tone, 7 is buzzy) |
| A column for each operator | `CARRIER` operators are heard; `MODULATOR` ones shape a carrier's tone. Each has Attack Rate, Decay Rate, Sustain Level and Release Rate (the envelope: how the note rises, falls, holds and fades), Output Level, Key Scale Level, Frequency Multiplier, Tremolo, Vibrato, Sustained and Key Scale Rate |
| Waveform and Envelope, under the columns | The wave shape, by name, and the envelope of the operator in focus, drawn |
| Bottom row | The piano strip with the notes you hold, **Octave** (4 plus the program's own shift; on drums, the drum's **Pitch**) and `F1 Help` |

Change any value and you hear it at once on the notes already sounding: held notes, notes kept by the
sustain pedal, and notes fading out. Opening the view, leaving it, and moving between channels never cut a note.

**Two or four operators.** Left or Right on Variant switches the selected layer between `2-OP` and `4-OP`. Held notes are
let go, and the next takes the new shape; a note still fading as it was ignores edits until you switch back.

**Octave** raises or lowers what you hear for the channel, both layers together, for your MIDI keyboard too. Each channel
starts on the [Default multi](programs.md#the-default-multi), and **edits last until SYNBLAST quits** ([limits](#limits)).

| Key | Does |
|---|---|
| Up and Down | Move through the rows, stopping at both ends: the crossfader (two layers), Detune and Interval (layer 2 only), Variant, Connection, Feedback, the operator's values, Waveform, Octave (on drums, Pitch) |
| Left and Right | Lower or raise the focused value, or move the crossfader's handle. Hold the key to repeat. A switch (Tremolo, Vibrato, Sustained, Key Scale Rate) goes off with Left and on with Right |
| Alt+1, Alt+2, Alt+3, Alt+4 | Pick operator 1 to 4 |
| Tab | The next operator, going round |
| Shift+Tab | The other layer |
| Shift+Ins and Shift+Del | [Add layer 2](#layers), and remove it while it is selected |
| Shift+Space | [Mute or unmute](#mute-and-crossfader) the selected layer |
| Ctrl+Up and Ctrl+Down | Raise or lower the octave; on drums, choose the next or previous drum and hear it |
| F5 | Switch the channel between its program and its drum kit |
| Ctrl+Left and Ctrl+Right | The previous or next channel, going round: 16 follows 1. The selected layer and focused row stay, where that program has them |
| PgUp, PgDn, F3 | [Pick a program](programs.md#find-a-program-by-ear) or [kit](drums.md#picking-a-kit); Ctrl+PgUp and Ctrl+PgDn pick a bank |
| Ctrl+Z and Ctrl+Y | [Undo and redo](#undo-and-redo) |
| F12 and F11 | [Random and Mutate](#random-and-mutate): a new voice for every layer, or a small nudge of each |
| Shift+F12 and Shift+F11 | The same two, for the selected layer only |
| F1 | Show every key; then Left and Right turn to what each control means. F1 or Esc closes it |
| F2 or Esc | Back to the overview, with this channel selected |
| F4 | Switch the depth, as [on the overview](#the-overview) |

## Layers

A layer is a second voice stacked under the same key: every note on the channel plays both. Add one for a
thicker sound, for a detuned pair (two voices a little out of tune, so they beat slowly against each other), or
to put an octave or a fifth on top. Each layer has its own operators, Connection, Feedback and Variant.

![The channel view of 49 Strings, a two-layer program: the crossfader between the two tabs, Layer 2 selected, with its Detune of +2 highlighted beside its Interval](../images/interface/channel-layers.png)

| To | Keys | Mouse |
|---|---|---|
| Add layer 2 | Shift+Ins | Click `+ Layer 2` |
| Switch between the layers | Shift+Tab | Click a tab |
| Mute or unmute a layer | Select it, then Shift+Space | Right-click its tab |
| Fade between the layers | Up to the crossfader, then Left and Right | Click or drag along the crossfader |
| Remove layer 2 | Select `Layer 2`, then Shift+Del | Select `Layer 2`, then click `x` |
| Bring a removed layer back | Ctrl+Z | |

**Try it.** In the channel view of a channel that shows `+ Layer 2` (channel 12, at the start):

1. Press Shift+Ins. `Layer 2` appears, selected: a copy of layer 1, slightly detuned (`Detune +3`). Play a
   note and you hear the two beat.
2. Press Up until `Detune` is highlighted. Left and Right tune layer 2, from -16 to +16, about 3 cents a
   step (a cent is a hundredth of a semitone). Further from 0, it beats faster.
3. Press Down once to `Interval`. Left and Right move layer 2 in semitones, from -24 to +24: +12 is an
   octave up, +7 a fifth.
4. To compare, Shift+Space mutes layer 2, and again brings it back. To remove it, press Shift+Del.

Octave moves both layers. Adding or removing a layer lets the channel's held notes go, and they fade as they
were; the next note you play takes the new program.

### Mute and crossfader

Mute a layer to hear the other alone, or to silence a one-layer channel; a muted layer still takes its voices. On the
crossfader, the line between the two tabs, the middle plays both layers in full; toward a tab the other fades, and at
the end it is off. Both are playing controls, like volume, not part of the program: Random, Mutate and undo leave them
alone, and they last until SYNBLAST quits. Removing layer 2, by Shift+Del or by undo, clears its mute and centres the
crossfader. A [change of program](programs.md#what-a-change-of-program-does) clears and centres both.

### What layers cost

Layers cost voices, and all 16 channels share the chip's 18:

| Layers | Voices a note takes | Notes at once |
|---|---|---|
| One 2-OP | 1 | 18 |
| Two 2-OP | 2 | 9 |
| One 4-OP | 2 | 6 |
| A 4-OP and a 2-OP | 3 | 6 |
| Two 4-OP | 4 | 3 |

"Notes at once" is how many fit when every note is like that. A new note always plays: with no room left,
older notes are cut off, each one whole. Want to know which? See
[how it works](../architecture/how-it-works.md#when-the-voices-run-out).

## Undo and redo

In the channel view, Ctrl+Z steps back through a channel's changes (values, layers and programs), and Ctrl+Y forward. A
channel's program and its drum kit each keep their last 10, even when you leave and come back. A held key or a drag counts
as one, but each program or kit stepped or sent by MIDI is its own ([the sound list](programs.md#from-the-list): one with
Enter, none with Esc). Undoing or redoing a program or kit change lets the channel's held notes go. A new change after an
undo drops the steps you had undone.

## The computer keyboard as a piano

In the overview, the channel view and the sound list, these keys play the channel on screen (the selected one, in the
overview) while you hold them. The piano strip on the bottom row lights them and names the notes.

| Keys | Play |
|---|---|
| `Z S X D C V G B H N J M` | C3 to B3 |
| `Q 2 W 3 E R 5 T 6 Y 7 U I 9 O 0 P` | C4 to E5 |

The channel's Octave shifts what you hear. On a drum channel the same keys play [drums](drums.md), keys 36 (`Z`) to 64
(`P`), and the bottom row names them. The piano is off while Ctrl or Alt is held, and while the help or the quit prompt is
open. Held notes are let go before the view or channel changes. A piano and a MIDI note on one channel and key are one.

## Random and Mutate

In the channel view, **F12** (Random) makes a new voice for every layer, and **F11** (Mutate) nudges each a little.
**Shift+F12** and **Shift+F11** change the selected layer only. A layer stays 2-OP or 4-OP, and Detune and Interval
stay. Both keep the note a key plays, octaves aside. Each press plays the last piano key you pressed (C4 until you press
one), or on drums the selected drum, until F11 and F12 are both up. Each is one undo step. They do nothing in the
overview.

## Quitting

Esc in the overview stops SYNBLAST: every note is silenced and the card is given back. Ctrl+C or Ctrl+Break stops
at once, from any screen, without asking.

When a program or a kit is edited, even one its channel is not playing, Esc first asks `Quit? Your edits will be lost.`
The buttons are Quit and Stay; Stay is focused. Y quits, N or Esc stays, and Left, Right, Tab or Shift+Tab move between the buttons for Enter to take.

## The mouse

The mouse works only when a mouse driver is loaded before `SYNBLAST` starts. Without one, the keys do it all.

| In | Click | Does |
|---|---|---|
| The overview | A channel row | Select it. Twice, quickly: open its program or drum |
| The overview | A bank or program number | Highlight that field |
| The overview or the channel view | The program's, kit's or drum's name | Open [the sound list](programs.md#from-the-list), which lists its own clicks |
| The overview | A volume bar, or `L`, `C` or `R` | Set the volume (drag along the bar to follow the pointer) or the position |
| The overview | `F4 Depth` or `F5 Drums` on the bottom row | Switch the depth, or the channel's drums, as F4 and F5 do |
| The channel view | A row, a bar or the crossfader | Focus it; a bar or the crossfader takes the value there, and a drag follows the pointer |
| The channel view | A focused switch, Waveform, Variant, Octave, Pitch, Detune or Interval | Step it: up one, and from the top back to the bottom. A switch or Variant flips |
| The channel view | The connection graphic, or an operator's `CARRIER` or `MODULATOR` header | Cycle the connection, or pick that operator |
| The channel view | `Layer 1` or `Layer 2` | Select that layer; a right-click mutes or unmutes it |
| The channel view | `+ Layer 2`, or `x` (shown while layer 2 is selected) | Add or remove layer 2 |
| The channel view | `◄` or `►` on the top row, or `F1 Help` | The previous or next channel, bank, program, kit or drum, or the help |
| The help | In its window (the channel view's), or outside it | Turn the page, or close it |
| The quit prompt | A button | Take it |

## What it answers to

Your MIDI keyboard, controller or DAW (a music program) sends these. A `CC` is a control change: a numbered message
from a knob, a button or a pedal, on one of the 16 channels.

| Message | Behaviour |
|---|---|
| Note on and off | Note on with velocity 0 is a note off. Release velocity is ignored. On a drum channel the note picks the [drum](drums.md) |
| Velocity | Harder is louder |
| Pitch bend | Up to the bend range each way, on sounding and new notes. Drums ignore it |
| Bend range (CC 101, 100 and 6) | Send CC 101 as 0, CC 100 as 0, then CC 6 as the semitones, 0 to 24. The range is 2 until a song asks |
| Program change | Picks the channel's program, or on drums its kit ([from a DAW](programs.md#from-a-daw)) |
| Bank select (CC 0) | The bank the next program change picks from. CC 32 is ignored |
| Sustain (CC 64) | Notes keep sounding until the pedal lifts. Drums ignore it |
| Volume (CC 7), expression (CC 11) | Both set the channel's loudness |
| Pan (CC 10) | Left, centre or right, the three places the OPL3 offers |
| [Crossfader](#mute-and-crossfader) (CC 80) | 0 is layer 1 alone, 64 both in full, 127 layer 2 alone. Ignored on a one-layer program |
| Mute layer 1 (CC 81), layer 2 (CC 82) | 64 or more mutes, less unmutes. CC 82 is ignored on a one-layer program |
| [Drums](drums.md#drums-on-any-channel) (CC 83) | 64 or more turns drums on, less turns them off. On drums, CC 80 to 82 act on the whole kit |
| All sound off (CC 120) | Silences the channel at once |
| Reset controllers (CC 121) | Bend, sustain and expression return to their defaults; the bend range, crossfader and mutes stay |
| All notes off (CC 123) | Releases the channel's notes; the sustain pedal still holds them |
| Active sensing | Once seen, about a third of a second of silence releases the held notes |
| Modulation, other messages | Ignored |

A channel starts at volume 100, expression 127, centre, no bend, a bend range of 2, the pedal up, nothing muted and the
crossfader centred.

## Options

Give one of `/SB`, `/MPU` and `/SETUP` at most: they choose the input ([what each does](getting-started.md#changing-the-input)).
`/MONO` draws the screen in greys and reverse video on any display, with nothing relying on colour. `/?` prints the usage.

## Limits

- **Older displays.** A Hercules or other monochrome card shows no colour, and draws envelopes and bars in plainer
  steps: half blocks, where a VGA or EGA draws finer ones ([what it costs](../architecture/how-it-works.md#drawing)).
- **Edits last until SYNBLAST quits.** Nothing is saved: you cannot save your own programs or kits yet, so what you
  shape is gone when you leave. Write down the values you want.
- **One input per run.** SYNBLAST plays from the MPU-401 or Sound Blaster MIDI, never both at once.
- **Needs an OPL3, tested on one real card:** a Sound Blaster Vibra 16, over Sound Blaster MIDI, and in 86Box. An OPL2
  card is refused; other cards are untried ([where it has run](../architecture/how-it-works.md#where-it-has-run)).
