# Playing drums

Channel 10 plays drums from the start. Here is what a kit holds, how to put drums on another channel or take them
off this one, and how to reshape a drum. You need `SYNBLAST` running: see [getting started](getting-started.md).

## What a kit is

A **kit** is a set of drums, one on each key: the key picks the drum, and each drum has a pitch of its own. A channel
(one of MIDI's 16 parts) plays either a program, one instrument across the keyboard, or a kit. General MIDI, the
standard that most song files follow, puts the drums on channel 10, and SYNBLAST starts that channel on a kit. So a
General MIDI song has its drums with nothing to set.

**Try it.** On the overview, press Down until channel 10 is selected. Its row reads `F1`, `1`, `DMXOPL3 Kit` and
`DRUM`. Press `Z` (the kick drum), `X` (the snare) and `G` (the closed hi-hat): the bottom row names each one.

## The two kits

| `BNK` | Kit, in slot 1 of its bank | Keys |
|---|---|---|
| `F1` | DMXOPL3 Kit | 35 to 81 |
| `F2` and `F3` | Fat Man Kit | 35 to 87 |

A key here is its MIDI note number: 60 is middle C, so 36, the kick, is the C two octaves below it. The same key is
the same drum in both kits. A key with no drum is silent. † marks the Fat Man Kit's alone.

| Key | Drum | Key | Drum | Key | Drum | Key | Drum |
|---|---|---|---|---|---|---|---|
| 35 | Bass Drum 2 | 49 | Crash Cymbal 1 | 63 | Open High Conga | 77 | Low Woodblock |
| 36 | Bass Drum 1 | 50 | High Tom | 64 | Low Conga | 78 | Mute Cuica |
| 37 | Side Stick | 51 | Ride Cymbal 1 | 65 | High Timbale | 79 | Open Cuica |
| 38 | Snare 1 | 52 | Chinese Cymbal | 66 | Low Timbale | 80 | Mute Triangle |
| 39 | Hand Clap | 53 | Ride Bell | 67 | High Agogo | 81 | Open Triangle |
| 40 | Snare 2 | 54 | Tambourine | 68 | Low Agogo | 82 † | Shaker |
| 41 | Low Floor Tom | 55 | Splash Cymbal | 69 | Cabasa | 83 † | Jingle Bell |
| 42 | Closed Hi-Hat | 56 | Cowbell | 70 | Maracas | 84 † | Bell Tree |
| 43 | High Floor Tom | 57 | Crash Cymbal 2 | 71 | Short Whistle | 85 † | Castanets |
| 44 | Pedal Hi-Hat | 58 | Vibraslap | 72 | Long Whistle | 86 † | Mute Surdo |
| 45 | Low Tom | 59 | Ride Cymbal 2 | 73 | Short Guiro | 87 † | Open Surdo |
| 46 | Open Hi-Hat | 60 | High Bongo | 74 | Long Guiro | | |
| 47 | Low-Mid Tom | 61 | Low Bongo | 75 | Claves | | |
| 48 | Hi-Mid Tom | 62 | Mute High Conga | 76 | High Woodblock | | |

## Drums on any channel

Any channel can play drums, and channel 10 can play a program instead.

| To switch a channel | Do |
|---|---|
| From the keys | Select it on the overview, or open it, and press F5 |
| With the mouse | Select it on the overview, then click `F5 Drums` on the bottom row |
| From MIDI | Send CC 83 on that channel: 64 or more turns drums on, less turns them off |

A `CC` (control change) is a numbered MIDI message, sent on one channel. The bottom row of the overview reads
`F5 Drums: On` or `Off` for the selected channel.

Each channel keeps both its sound and its kit, edits included, so switching back and forth loses nothing. A switch
lets the channel's held notes go. A channel's first kit is the one of the bank its program is in. With drums off,
channel 10 plays 82 Saw Lead until you [pick another program](programs.md).

## From a DAW: channel 10 as a normal channel

For a project from a DAW (a music program) that wants an instrument on channel 10:

1. At the very start of the project, send CC 83 with value 0 on channel 10.
2. After it, send the bank select and program change you want ([from a DAW](programs.md#from-a-daw)). In the other
   order the program change picks a kit, not a program.
3. Play the project from the start. Channel 10's row reads your program: `82`, `Saw Lead`, until you pick one.

Sending it at every start is harmless: CC 83 that asks for what the channel already does changes nothing, lets no
note go and loses no edit. To get the drums back, press F5 or send CC 83 with 127.

## Picking a kit

On a drum channel, a bank select (CC 0) and a program change pick a kit instead of a program. On screen:

| To | Do |
|---|---|
| Change bank, and so kit | Ctrl+PgDn or Ctrl+PgUp, or Left and Right with `BNK` highlighted on the overview |
| Step through a bank's kits | PgUp and PgDn |
| List a bank's kits | F3: a window titled `Kits · Channel 10`. Ctrl+PgUp and Ctrl+PgDn change bank, Enter keeps, Esc cancels |

Each factory bank has one kit, in slot 1, so PgUp and PgDn have nowhere to step yet.

| A program change asks for | The channel plays |
|---|---|
| An empty slot (2 to 128) | The bank's kit in slot 1 |
| A bank past `F3` | `F1`'s DMXOPL3 Kit |

## How drums play

- **They ring out.** A drum dies away by itself, so a short tap sounds like a long hold. Velocity, volume,
  expression and position work as they do on a program.
- **Sustained drums follow the key** and stop when you let go: Open Hi-Hat and Long Whistle in the DMXOPL3 Kit, and
  any drum whose carrier (the operator you hear) you turn Sustained on.
- **A closed or pedal hi-hat** (keys 42 and 44) cuts off the open one (46) on its channel.
- **Pitch bend and the sustain pedal do nothing.**
- **Voices.** A voice is one of the chip's 18 note players. The DMXOPL3 Kit's layered drums, the snares and the
  closed and open hi-hats among them, take two; every Fat Man drum takes one. For a busy song, press Ctrl+PgDn on
  channel 10 to get the Fat Man Kit.

## Editing a drum

Select channel 10 and press Enter. The [channel view](playing.md#the-channel-view) shows one drum of the kit, and its
top row names it: `Kit ◄ 1 ► ◄ 36 Bass Drum 1 ►`. It opens on the kick, and later on the drum you chose last.

![The channel view of channel 10 on 38 Snare 1 of the DMXOPL3 Kit, with its piano key held and named, and Pitch D3 on the bottom row](../images/interface/channel-drum.png)

| To choose a drum | Do |
|---|---|
| Play it on the computer keyboard | [The piano keys](playing.md#the-computer-keyboard-as-a-piano), `Z` to `P`, are drums 36 to 64: `Z` is the kick, `X` the snare |
| Step to the next or previous one, and hear it | Ctrl+Up and Ctrl+Down |
| Click | `◄` or `►` beside the drum's name |

**MIDI notes never change which drum is selected,** so a song can play while you work.

What you change in the view changes that drum alone, and you hear it at once. In place of Octave, the bottom row
has **Pitch**: the note every hit of this drum plays. A `*` marks an edited drum, and on the overview an edited kit.
F12 (Random) and F11 (Mutate) make or nudge the drum's voice and strike it; its Pitch stays. Ctrl+Z and Ctrl+Y
[undo and redo](playing.md#undo-and-redo).

The mutes and crossfader are the exception: they act on the whole kit. The crossfader and layer 2's mute touch only
drums with two layers.

## Shape the snare while a song loops

1. Loop a song with a snare on channel 10 from your DAW or sequencer. With none, tap `X` after each step.
2. On the overview, press Down until channel 10 is selected, then Enter.
3. Press `X`. The top row reads `38 Snare 1`, and stays there whatever the song plays.
4. **Tune it.** Hold Down until `Pitch`, on the bottom row, is highlighted. Right raises the snare a semitone, Left
   lowers it.
5. **Make it ring longer.** Press Alt+2 to pick operator 2, the carrier: an operator is one of the chip's tone
   makers, and the carrier is the one you hear. Press Up until `Release Rate` is highlighted, then Left three times.
   A lower rate fades more slowly.
6. **Change its colour.** Press Alt+1 to pick operator 1, the modulator, which shapes the carrier's tone. Press
   Down once to `Output Level`. Left makes the snare cleaner, Right harsher.
7. **Compare.** Ctrl+Z takes back one change at a time, and Ctrl+Y puts it back. Esc returns to the overview, where
   channel 10 has a `*`.

These keys change layer 1 of the DMXOPL3 snare. Shift+Tab shows layer 2, which has its own operators.

## Keeping your drums

- **Edits last until SYNBLAST quits.** Nothing is saved; Esc on the overview asks before it throws them away.
- **A program change on channel 10 puts the factory kit back.** A song or DAW that sends its own each time it
  starts does this. In channel 10's view, Ctrl+Z brings your edited kit back. Only the newest edited kit of a
  channel is kept for undo.
- A loop that replays the notes alone leaves the kit as it is. The project's browser MIDI player, for one, sends no
  program change on channel 10 when its Loop starts a song over.
