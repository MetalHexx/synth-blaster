# Playing it

How to use SynthBlaster's screen: see all 16 channels, set a channel's volume and position, and shape
its program (what the channel plays) while it plays. You need `SYNBLAST` running: see
[getting started](getting-started.md).

Press `F1` on either screen to see its keys.

## The setup screen

The first run, and `SYNBLAST /SETUP`, open on the setup screen before the overview: the MIDI input to play
from. [Choosing the input](getting-started.md#choosing-the-midi-input) explains when it shows.

| Key | Does |
|---|---|
| Play a note | Takes the input that hears it, and starts on that input. Its row shows `heard a note` for a moment |
| Up and Down | Choose the MPU-401 or Sound Blaster MIDI. Only an input that answers can be chosen |
| Enter | Use the chosen input |
| Esc | Quit without starting. Ctrl+C and Ctrl+Break quit too |
| A click | With a mouse driver loaded, uses the input whose row is clicked |

## The overview

`SYNBLAST` opens on the overview, the 16 channels on one screen. A channel is one MIDI channel: one part
of the synthesizer, with its own program, volume and position.

| Where | Shows |
|---|---|
| Top row | SynthBlaster's name and version (`SYNTH-BLASTER X.Y.Z`), the chip, the MIDI input and its port (`MPU-401 at 330h` or `Sound Blaster MIDI at 220h`), `Dropped` (MIDI bytes lost to a full buffer) and `Errors` (malformed MIDI bytes). Both should stay at 0 |
| `CH  PROGRAM  VOICES  VOLUME  POSITION` | The header of the channel table |
| One row per channel, 1 to 16 | Its program (`≡` marks a [layered](#layers) one, `4-OP` one where either layer has four operators), a light that is lit while it plays, a block for each FM voice it holds and their number, its volume as a bar and a number from 0 to 127, and its position in brackets: `L`, `C` or `R` (left, centre, right) |
| `Voices` | The chip's voices in use out of 18, as a bar and `n/18`. A voice is one of the chip's note players |
| Notice row, above the keys | A notice, when there is one: `The saved MPU-401 does not answer: playing from Sound Blaster MIDI.`, or `Could not save the input in SYNBLAST.CFG: SYNBLAST asks again next time.` ([choosing the input](getting-started.md#changing-the-input)) |
| Bottom two rows | The main keys of this screen, then the piano strip ([the piano](#the-computer-keyboard-as-a-piano)) |

A `►` marker and a highlighted row show the selected channel. Select one, then set its volume or position by
hand. Left and Right change the focused one of the two, shown highlighted.

| Key | Does |
|---|---|
| Up and Down | Select the previous or next channel. They stop at channel 1 and channel 16 |
| Ctrl+Left and Ctrl+Right | The same, going round: 16 follows 1 |
| Tab or Shift+Tab | Focus Volume or Position |
| Left and Right | Lower or raise the focused volume by one, or move the position toward `L` or `R` (it has three places: `L`, `C`, `R`) |
| Enter or F2 | Open the channel's program in [the channel view](#the-channel-view) |
| F1 | Show every key over the overview. F1 or Esc closes it |
| Esc | Stop SYNBLAST, after [the quit prompt](#quitting) when a program differs from its built-in one |
| Mouse | See [the mouse](#the-mouse) |

Your MIDI keyboard's volume and pan messages set the same two values: the last change, from your hand or from
MIDI, wins. When MIDI sends a new value for a channel you set by hand, it takes over from there. The letter
and number keys play the selected channel, as [a piano](#the-computer-keyboard-as-a-piano).

## The channel view

Select a channel and press Enter. You see its program: one or two [layers](#layers), each a voice made of
operators, the small oscillators (tone makers) the OPL3 chip combines. A two-operator (`2-OP`) layer has 2,
a four-operator (`4-OP`) layer has 4. The view shows one layer at a time, and opens on layer 1.

| Where | Shows |
|---|---|
| Top row | `Channel ◄ n ►` and the program's name |
| Layer row | The tabs `Layer 1` and `Layer 2` (`+ Layer 2` while there is one layer), the selected layer's **Variant** (`2-OP` or `4-OP`), and, with layer 2 selected, its **Detune**, its **Interval** and an `x` that removes it |
| Connection and Feedback | How the operators feed each other, and how much operator 1 feeds back into itself (0 is a pure tone, 7 is buzzy) |
| A column for each operator | `CARRIER` operators are heard; `MODULATOR` ones shape a carrier's tone. Each has Attack Rate, Decay Rate, Sustain Level and Release Rate (the envelope: how the note rises, falls, holds and fades), Output Level, Key Scale Level, Frequency Multiplier, Tremolo, Vibrato, Sustained and Key Scale Rate |
| Waveform and Envelope, under the columns | The wave shape, by name, and the envelope of the operator in focus, drawn |
| Bottom row | The piano strip with the notes you hold, **Octave** (4 plus the program's own shift) and `F1 Help` |

Change any value and you hear it at once on the notes already sounding: held notes, notes kept by the
sustain pedal, and notes fading out. Opening the view, leaving it, and moving between channels never cut a note.

**Two or four operators.** Move to Variant and press Left or Right: the selected layer switches between `2-OP`
and `4-OP`. The channel's held notes are let go and fade as they were; the next note you play takes the new shape.
A note still fading as it was ignores edits; switch back while it fades and it follows the channel's program again.

**Octave** raises or lowers what you hear for the channel, both layers together, for your MIDI keyboard too. Each
channel starts with its built-in program, and **edits last until SYNBLAST quits**: nothing is saved ([limits](#limits)).

| Key | Does |
|---|---|
| Up and Down | Move through the rows, stopping at both ends: Detune and Interval (layer 2 only), Variant, Connection, Feedback, the operator's values, Waveform, Octave |
| Left and Right | Lower or raise the focused value. Hold the key to repeat. A switch (Tremolo, Vibrato, Sustained, Key Scale Rate) goes off with Left and on with Right |
| Alt+1, Alt+2, Alt+3, Alt+4 | Pick operator 1 to 4 |
| Tab | The next operator, going round |
| Shift+Tab | The other layer |
| Shift+Ins | [Add layer 2](#layers) |
| Shift+Del | Remove layer 2, while it is selected |
| Ctrl+Up and Ctrl+Down | Raise or lower the octave |
| Ctrl+Left and Ctrl+Right | The previous or next channel, going round: 16 follows 1. The focused row stays, where that program has it |
| Ctrl+Z and Ctrl+Y | [Undo and redo](#undo-and-redo) |
| F12 | [Random](#random-and-mutate): a new voice for every layer |
| F11 | [Mutate](#random-and-mutate): a small nudge of every layer |
| Shift+F12 and Shift+F11 | The same two, for the selected layer only |
| F1 | Show every key; then Left and Right turn to what each control means. F1 or Esc closes it |
| F2 or Esc | Back to the overview, with this channel selected |
| Mouse | See [the mouse](#the-mouse) |

The letter and number keys play this channel, as [a piano](#the-computer-keyboard-as-a-piano).

## Layers

A layer is a second voice stacked under the same key: every note on the channel plays both. Add one for a
thicker sound, for a detuned pair (two voices a little out of tune, so they beat slowly against each other), or
to put an octave or a fifth on top. Each layer has its own operators, Connection, Feedback and Variant.

![The channel view of Warm Strings, a two-layer program: Layer 2 selected, with its Detune of +4 highlighted beside its Interval](../images/interface/channel-layers.png)

| To | Keys | Mouse |
|---|---|---|
| Add layer 2 | Shift+Ins | Click `+ Layer 2` |
| Switch between the layers | Shift+Tab | Click a tab |
| Remove layer 2 | Select `Layer 2`, then Shift+Del | Select `Layer 2`, then click `x` |
| Bring a removed layer back | Ctrl+Z | |

**Try it.** In the channel view of a channel that shows `+ Layer 2`:

1. Press Shift+Ins. `Layer 2` appears, selected: a copy of layer 1, slightly detuned (`Detune +3`). Play a
   note and you hear the two beat.
2. Press Up until `Detune` is highlighted. Left and Right tune layer 2, from -16 to +16, about 3 cents a
   step (a cent is a hundredth of a semitone). Further from 0, it beats faster.
3. Press Down once to `Interval`. Left and Right move layer 2 in semitones, from -24 to +24: +12 is an
   octave up, +7 a fifth.
4. To go back, press Shift+Del.

Octave moves both layers. Adding or removing a layer lets the channel's held notes go, and they fade as they
were; the next note you play takes the new program.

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

In the channel view, Ctrl+Z steps back through the changes to that channel's program, adding and removing a
layer included, and Ctrl+Y steps forward again. Each channel keeps its last 10 changes, and keeps them when you
leave it and come back. A key you hold, or a drag along a bar, counts as one change. A new change after an undo
drops the steps you had undone.

## The computer keyboard as a piano

In the overview and the channel view, these keys play the channel on screen (in the overview, the selected one).
A note sounds while you hold the key. The piano strip on the bottom row lights the keys and names the notes you hold.

| Keys | Play |
|---|---|
| `Z S X D C V G B H N J M` | C3 to B3 |
| `Q 2 W 3 E R 5 T 6 Y 7 U I 9 O 0 P` | C4 to E5 |

The channel's Octave shifts what you hear. The piano is off while Ctrl or Alt is held, and while the help or the
quit prompt is open. Notes you hold are let go before the view or the channel changes. A piano note and a MIDI note on the
same channel and key are one note.

## Random and Mutate

In the channel view, **F12** (Random) makes a new voice for every layer, and **F11** (Mutate) nudges each a little.
**Shift+F12** and **Shift+F11** change the selected layer only. A layer stays 2-OP or 4-OP, and Detune and Interval
stay. Each press plays the last piano key you pressed (C4 until you press one) until F11 and F12 are both up, so you
hear the result. Each is one undo step. They do nothing in the overview.

## Help

F1 shows the keys of the screen you are on, over that screen, with a PLAYING section for the piano's keys. In the
channel view the help has two pages: the keys, then what each control means. Left and Right turn the page. F1 or Esc
closes it.

## Quitting

| Key | Does |
|---|---|
| Esc in the overview | Stop SYNBLAST. Every note is silenced and the card is given back |
| Ctrl+C or Ctrl+Break | Stop at once, from any screen, without asking |

When any channel's program differs from its built-in one, Esc first asks `Quit? Your edits will be lost.`
The two buttons are Quit and Stay; Stay is focused when it opens.

| Key | Does |
|---|---|
| Y | Quit |
| N or Esc | Stay |
| Enter | Take the focused button |
| Left, Right, Tab or Shift+Tab | Move between the buttons |

## The mouse

The mouse works only when a mouse driver is loaded before `SYNBLAST` starts. Without one, the keys do it all.

| In | Click | Does |
|---|---|---|
| The overview | A channel row | Select it. Twice, quickly: open its program |
| The overview | A volume bar | Set the volume there; drag along it to follow the pointer |
| The overview | `L`, `C` or `R` | Set the position |
| The channel view | A row | Focus it |
| The channel view | A bar | Set the value there; drag along it to follow the pointer |
| The channel view | A focused switch, Waveform, Variant, Octave, Detune or Interval | Step it: up one, and from the top back to the bottom. A switch or Variant flips |
| The channel view | The connection graphic | Cycle the connection |
| The channel view | An operator's `CARRIER` or `MODULATOR` header | Pick that operator |
| The channel view | `Layer 1` or `Layer 2` | Select that layer |
| The channel view | `+ Layer 2` | Add layer 2 |
| The channel view | `x`, shown while layer 2 is selected | Remove layer 2 |
| The channel view | `◄` or `►` | The previous or next channel |
| The channel view | `F1 Help` | Open the help |
| The help | Inside its window, in the channel view | Turn the page |
| The help | Outside its window | Close it |
| The quit prompt | A button | Take it |

## Options

`SYNBLAST` takes these options. `/SB`, `/MPU` and `/SETUP` choose the MIDI input: give one of them, not two.
[Changing the input](getting-started.md#changing-the-input) has what each does to `SYNBLAST.CFG`.

| Option | Does |
|---|---|
| `/SB` | Plays from Sound Blaster MIDI, for this run |
| `/MPU` | Plays from the MPU-401, for this run |
| `/SETUP` | Asks which MIDI input to use, and saves the answer |
| `/MONO` | Draws the screen as a monochrome display does ([below](#mono)) |
| `/?` | Prints the usage and exits |

## `/MONO`

`SYNBLAST /MONO` draws the screen as a monochrome display does, whatever your display: shades of grey, with the
selection and the focused value in reverse video. Nothing relies on colour alone: the selection, the focused value
and the activity light are marked another way too. `SYNBLAST /?` prints the usage.

## Limits

- **Older displays.** A Hercules or other monochrome card shows no colour, and draws envelopes and bars in
  plainer steps (half blocks, where a VGA or an EGA draws finer ones). [How it works](../architecture/how-it-works.md#drawing)
  has the measured cost.
- **Edits last until SYNBLAST quits.** Nothing is saved: you cannot save your own programs yet, so one you shape
  is gone when you leave. Write down the values you want.
- **One input per run.** SYNBLAST plays from the input it opened, the MPU-401 or Sound Blaster MIDI. It does not
  merge the two.
- **OPL3 only.** An OPL2 card is refused: SYNBLAST needs an OPL3.
- **Tested on one real card.** SYNBLAST has been tested in the 86Box emulator and on a real Sound Blaster Vibra 16,
  over Sound Blaster MIDI. Other cards are untried ([where it has run](../architecture/how-it-works.md#where-it-has-run)).
- **PgUp, PgDn, Ctrl+PgUp, Ctrl+PgDn and Ctrl+S** do nothing now.
