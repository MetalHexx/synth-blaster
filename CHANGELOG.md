# Changelog

Changes to SynthBlaster that players notice, in [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format.

## [Unreleased]

## [0.5.0] - 2027-01-01

<p align="center">
<a href="https://github.com/MetalHexx/synth-blaster/blob/main/docs/images/interface/overview.png"><img src="https://raw.githubusercontent.com/MetalHexx/synth-blaster/main/docs/images/interface/overview.png" width="360" alt="The overview: 16 channels, each with its bank, program or drum kit, voices, volume and position, with channel 10 on its drum kit"></a>
<a href="https://github.com/MetalHexx/synth-blaster/blob/main/docs/images/interface/channel-drum.png"><img src="https://raw.githubusercontent.com/MetalHexx/synth-blaster/main/docs/images/interface/channel-drum.png" width="360" alt="The channel view of channel 10's drum kit on 38 Snare 1, with its piano key held and its Pitch on the bottom row"></a>
</p>

### Added

- **Drum kits on channel 10:** it plays drums from the start, so a General MIDI song has them with nothing to set. There
  are two kits, F1's and the Fat Man's ([playing drums](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/drums.md#what-a-kit-is)).
- **Drums on any channel,** by F5 or MIDI controller 83. Each channel keeps both its program and its kit
  ([drums on any channel](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/drums.md#drums-on-any-channel)).
- **Edit each drum** in the channel view: its sound and its pitch
  ([editing a drum](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/drums.md#editing-a-drum)).
- **A song's own pitch bend range,** from 0 to 24 semitones
  ([what it answers to](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/playing.md#what-it-answers-to)).

### Changed

- **The three banks are close to equally loud,** so the Fat Man's play quieter than before
  ([the three banks](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/programs.md#the-three-banks)).
- **Bank F1 is called DMXOPL3** ([the three banks](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/programs.md#the-three-banks)).
- **Channel 10 starts on drums at full volume,** 100 like the rest. For a normal channel there, press F5 or send
  controller 83 with 0 ([from a DAW](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/drums.md#from-a-daw-channel-10-as-a-normal-channel)).

### Fixed

- **Pitch bends wider than two semitones** now reach as far as the song asks
  ([what it answers to](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/playing.md#what-it-answers-to)).
- **Random and Mutate** no longer change the note a key plays, octaves aside
  ([random and mutate](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/playing.md#random-and-mutate)).

### Known issues

- **Programs and kits cannot be saved:** edits are lost when SYNBLAST quits
  ([playing it](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/playing.md#limits)).
- **No OPL2 support yet:** SYNBLAST needs an OPL3 card
  ([getting started](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#when-the-hardware-is-wrong)).
- **Tested on one real card:** a Sound Blaster Vibra 16, over Sound Blaster MIDI. Please report what you find on other
  cards ([where it has run](https://github.com/MetalHexx/synth-blaster/blob/main/docs/architecture/how-it-works.md#where-it-has-run)).

## [0.4.0] - 2026-12-31

<p align="center">
<a href="https://github.com/MetalHexx/synth-blaster/blob/main/docs/images/interface/overview.png"><img src="https://raw.githubusercontent.com/MetalHexx/synth-blaster/main/docs/images/interface/overview.png" width="360" alt="The overview: 16 channels, each with its bank, program number and name, the voices it is using, its volume and its position"></a>
<a href="https://github.com/MetalHexx/synth-blaster/blob/main/docs/images/interface/sound-list.png"><img src="https://raw.githubusercontent.com/MetalHexx/synth-blaster/main/docs/images/interface/sound-list.png" width="360" alt="The sound list opened over the channel view: 48 programs of the DMXOPL3 bank, with Slow Strings highlighted"></a>
<a href="https://github.com/MetalHexx/synth-blaster/blob/main/docs/images/interface/channel-layers.png"><img src="https://raw.githubusercontent.com/MetalHexx/synth-blaster/main/docs/images/interface/channel-layers.png" width="360" alt="The channel view of a two-layer program, with Layer 2 selected and its Detune and Interval showing"></a>
<a href="https://github.com/MetalHexx/synth-blaster/blob/main/docs/images/interface/random.gif"><img src="https://raw.githubusercontent.com/MetalHexx/synth-blaster/main/docs/images/interface/random.gif" width="360" alt="The new channel view rolling random voices with F12, two-operator and four-operator in turn, each with its own envelope"></a>
</p>

### Added

- **Three banks of 128 programs,** all in General MIDI order: DMXOPL3 by Sneakernets, and The Fat Man's two-operator
  and four-operator banks ([picking programs](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/programs.md#the-three-banks)).
- **A list of programs on F3,** to choose a bank and a program. You can hear each one as you move to it
  ([picking programs](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/programs.md#from-the-list)).
- **PgUp and PgDn change the program,** and with Ctrl the bank
  ([picking programs](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/programs.md#by-key)).
- **Program and bank changes over MIDI:** a program change picks the program, and a bank select (CC 0) picks the bank
  used from the next program change ([picking programs](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/programs.md#from-a-daw)).
- **Layers:** a program can have a second one, detuned or at an interval. Mute and crossfade them from the keys, the
  mouse or MIDI controllers 80 to 82 ([playing it](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/playing.md#layers)).
- **F4 switches tremolo and vibrato depth** between Shallow and Deep, for all channels. The Fat Man's banks were made
  for Deep ([playing it](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/playing.md#the-overview)).

### Changed

- **The overview shows each channel's bank and program number,** with `*` on an edited program
  ([playing it](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/playing.md#the-overview)).
- **Undo and redo cover program changes** ([playing it](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/playing.md#undo-and-redo)).
- **The 16 built-in programs are gone.** Channels start on programs from the General MIDI bank, and channel 10 starts
  at volume 0 ([picking programs](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/programs.md#the-default-multi)).
- **The channel view has a new layout,** with clickable arrows for channel, bank and program
  ([playing it](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/playing.md#the-channel-view)).
- **New Shift keys for layers:** Shift+Tab switches layers instead of going to the previous operator, Shift+Ins and
  Shift+Del add and remove layer 2, and Shift+F12 and Shift+F11 run Random and Mutate on the selected layer only
  ([playing it](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/playing.md#layers)).

### Known issues

- **No drum kit yet:** channel 10 plays an ordinary program, so a song's drum notes sound as pitched notes. Mute the
  drum part in your DAW ([picking programs](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/programs.md#the-default-multi)).
- **Programs cannot be saved:** edits are lost when SYNBLAST quits
  ([playing it](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/playing.md#limits)).
- **No OPL2 support yet:** SYNBLAST needs an OPL3 card
  ([getting started](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#when-the-hardware-is-wrong)).
- **Tested on one real card:** a Sound Blaster Vibra 16, over Sound Blaster MIDI. Please report what you find on other
  cards ([where it has run](https://github.com/MetalHexx/synth-blaster/blob/main/docs/architecture/how-it-works.md#where-it-has-run)).

## [0.3.0] - 2026-12-12

<p align="center">
<a href="https://github.com/MetalHexx/synth-blaster/blob/main/docs/images/interface/overview.png"><img src="https://raw.githubusercontent.com/MetalHexx/synth-blaster/main/docs/images/interface/overview.png" width="360" alt="The overview: 16 channels with their sounds, voices, volume bars and positions, with the MIDI input in use named in the top row"></a>
<a href="https://github.com/MetalHexx/synth-blaster/blob/main/docs/images/interface/setup.png"><img src="https://raw.githubusercontent.com/MetalHexx/synth-blaster/main/docs/images/interface/setup.png" width="360" alt="The setup screen, asking which MIDI input to play from: the MPU-401 or Sound Blaster MIDI"></a>
</p>

### Added

- **It plays from Sound Blaster MIDI** as well as the MPU-401, so OPL3 cards with no MPU-401, such as the
  Sound Blaster Pro 2, play now
  ([choosing the input](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#choosing-the-midi-input)).
- **The first run asks which input** to play from: play a key on your MIDI keyboard, or choose by hand. It
  remembers the answer in `SYNBLAST.CFG`
  ([the first run](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#the-first-run)).
- **`SYNBLAST /SETUP` asks again,** and `/SB` and `/MPU` choose an input for one run only
  ([changing the input](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#changing-the-input)).

### Changed

- **The overview names the input in use,** and says when a saved MPU-401 was passed over
  ([playing it](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/playing.md#the-overview)).

### Known issues

- **Edits are lost when the program quits:** there are no patches yet, so nothing is saved
  ([playing it](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/playing.md#limits)).
- **OPL2 cards are refused for now:** the program needs an OPL3
  ([getting started](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#when-the-hardware-is-wrong)).
- **Tried on one real card only:** a Sound Blaster Vibra 16, over Sound Blaster MIDI with TexElec's
  SB MIDI & Joystick Adapter, which TexElec says is not MPU-401 compatible: the card's MPU-401 heard nothing
  through it. Please report what
  you find on other cards
  ([where it has run](https://github.com/MetalHexx/synth-blaster/blob/main/docs/architecture/how-it-works.md#where-it-has-run)).

## [0.2.0] - 2026-12-06

<p align="center">
<a href="https://github.com/MetalHexx/synth-blaster/blob/main/docs/images/interface/overview.png"><img src="https://raw.githubusercontent.com/MetalHexx/synth-blaster/main/docs/images/interface/overview.png" width="360" alt="The overview: 16 channels with their sounds, voices, volume bars and positions, nine of them playing"></a>
<a href="https://github.com/MetalHexx/synth-blaster/blob/main/docs/images/interface/random.gif"><img src="https://raw.githubusercontent.com/MetalHexx/synth-blaster/main/docs/images/interface/random.gif" width="360" alt="The channel view rolling new random sounds with F12, two-operator and four-operator in turn, each with its own envelope"></a>
</p>

### Added

- **An overview of all 16 channels** replaces the status screen: each channel's sound, voices, volume and position.
  Set a channel's volume and position by hand, with the keys or the mouse; the last change, yours or MIDI's, wins
  ([playing it](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/playing.md#the-overview)).
- **A channel view:** press Enter on a channel to edit any value of its sound while it plays, and hear each change at
  once on the notes already sounding, held ones included. Switch it between two and four operators
  ([playing it](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/playing.md#the-channel-view)).
- **Undo and redo** with Ctrl+Z and Ctrl+Y: each channel keeps its last ten changes
  ([playing it](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/playing.md#undo-and-redo)).
- **The computer keyboard is a piano** that plays the channel on screen, so you can find and refine a sound with no
  MIDI keyboard attached ([playing it](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/playing.md#the-computer-keyboard-as-a-piano)).
- **Random and Mutate:** F12 rolls a new voice for the sound's shape and F11 nudges the current one
  ([playing it](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/playing.md#random-and-mutate)).
- **Colour, EGA and Hercules displays,** and `SYNBLAST /MONO` for a monochrome look on any display
  ([playing it](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/playing.md#limits)).
- **A prompt before quitting** with edited sounds, so a slip of Esc does not lose them
  ([playing it](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/playing.md#quitting)).

### Known issues

- **Edits are lost when the program quits:** there are no patches yet, so nothing is saved
  ([playing it](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/playing.md#limits)).
- **It needs an OPL3 and an MPU-401:** OPL2 cards, and cards without an MPU-401, are refused for now
  ([getting started](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#when-the-hardware-is-wrong)).
- **Not yet tested on real hardware**, only in the 86Box emulator: please report what you find
  ([where it has run](https://github.com/MetalHexx/synth-blaster/blob/main/docs/architecture/how-it-works.md#where-it-has-run)).

## [0.1.0] - 2026-12-01

### Added

- **The program now plays** an OPL3 Sound Blaster's FM chip from MIDI on its MPU-401: all 16 channels at once,
  sharing the chip's 18 voices ([how it works](https://github.com/MetalHexx/synth-blaster/blob/main/docs/architecture/how-it-works.md#voices)).
- **Velocity, pitch bend, sustain, volume, expression and pan** work from your keyboard or DAW
  ([how it works](https://github.com/MetalHexx/synth-blaster/blob/main/docs/architecture/how-it-works.md#what-it-answers-to)).
- **16 built-in sounds**, one per channel, including two four-operator sounds
  ([getting started](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#the-programs)).
- **A status screen** while it plays, and a plain message when the hardware is wrong. Esc quits and silences the
  card ([getting started](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#the-screen)).

### Known issues

- **Not yet tested on real hardware**, only in the 86Box emulator: please report what you find
  ([where it has run](https://github.com/MetalHexx/synth-blaster/blob/main/docs/architecture/how-it-works.md#where-it-has-run)).
- **It needs an OPL3 and an MPU-401:** OPL2 cards, and cards without an MPU-401, are refused for now
  ([getting started](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#when-the-hardware-is-wrong)).
- **No patches or interface yet:** you play the built-in sounds
  ([roadmap](https://github.com/MetalHexx/synth-blaster/blob/main/docs/roadmap.md#next)).

## [0.0.1] - 2026-11-28

### Added

- **The first pre-release**, a placeholder `SYNBLAST.EXE` that prints its name and version, as a zip and as a
  floppy image
  ([getting started](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#download-it)).
- **The product page** at `https://metalhexx.github.io/synth-blaster/`, with the download links for the
  newest release.
