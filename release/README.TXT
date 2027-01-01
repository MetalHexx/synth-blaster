SynthBlaster @VERSION@
======================

1. What this is
---------------

SYNBLAST.EXE plays the FM chip of an OPL3 Sound Blaster as a 16-channel
synthesizer, played from MIDI on the card's MPU-401 or its Sound Blaster
MIDI input. It has three banks of 128 programs (what a channel plays) and two
drum kits (a drum on each key). Pick one for each channel, on screen or from a
DAW, and edit it while it plays. You cannot save your own programs or kits
yet: edits last until SYNBLAST quits.

SynthBlaster is becoming an FM synthesizer for DOS that plays the FM chip of
an OPL2 or OPL3 Sound Blaster with MIDI input, from MIDI or from streamed
register writes.

It has been tested on a real Sound Blaster Vibra 16, over Sound Blaster MIDI
with TexElec's SB MIDI & Joystick Adapter, and in the 86Box emulator, over the
MPU-401 and Sound Blaster MIDI.


2. What you need
----------------

A DOS PC or emulator with a 386 or better, and an OPL3 Sound Blaster, such as
a Sound Blaster 16. Connect a MIDI keyboard or sequencer to the card's MPU-401
or its Sound Blaster MIDI input.

A Sound Blaster takes MIDI through its joystick port, so the keyboard or
sequencer plugs into an adapter there, such as TexElec's SB MIDI & Joystick
Adapter. TexElec says it is not MPU-401 compatible, so choose Sound Blaster
MIDI with it.

  https://texelec.com/product/sb-midi-joystick-adapter/

BLASTER must have an A (base port) and an I (IRQ) field. Check it with SET:

  SET BLASTER=A220 I5 D1 P330

The P field is the MPU-401's port. Leave it out when the card has no MPU-401.


3. Running it
-------------

From the zip: copy SYNBLAST.EXE to a folder, check BLASTER with SET, and type
SYNBLAST.

From the floppy image: write it to a 1.44 MB disk, or mount it in your
emulator as drive A:, check BLASTER, then run A:\SYNBLAST.

The floppy is not a boot disk. Left in A: at startup, it hands the boot to
the hard disk.

The first run asks which MIDI input to use: see section 4.

Esc quits (Ctrl+C and Ctrl+Break also do).


4. Choosing the MIDI input
--------------------------

The card has two MIDI inputs, and SYNBLAST plays from one of them: the
MPU-401, or Sound Blaster MIDI, which works on a card with no MPU-401.

The first run shows the setup screen, MIDI input, with a row for each input
and its port. Play a note on the input you want: its row shows "heard a note",
and SYNBLAST starts on it. Or press Up or Down to choose an input, then
Enter to use it. A click on its row also works, with a mouse driver loaded.
Esc quits without starting. The overview opens, and the next run starts
straight on the same input.

The choice is saved in SYNBLAST.CFG, beside SYNBLAST.EXE. To choose again,
run SYNBLAST /SETUP, or delete SYNBLAST.CFG.

  SYNBLAST          Starts on the saved input. Asks when there is no saved
                    input or the file is damaged.
  SYNBLAST /SETUP   Asks again, and saves the answer.
  SYNBLAST /SB      Plays from Sound Blaster MIDI, for this run only.
  SYNBLAST /MPU     Plays from the MPU-401, for this run only. Refused when
                    BLASTER has no P field.
  SYNBLAST /MONO    Draws the screen as a monochrome display does.
  SYNBLAST /?       Prints the usage and exits.

/SB, /MPU and /SETUP do not combine. /SB and /MPU do not read or change
SYNBLAST.CFG.

If the saved input is the MPU-401, and it has no P field now or does not
answer, SYNBLAST plays from Sound Blaster MIDI for that run. The overview
says so, and the file is left as it was.

If the choice cannot be written, for example to a write-protected floppy, the
overview says: "Could not save the input in SYNBLAST.CFG: SYNBLAST asks again
next time."


5. The screen
-------------

While it runs, SYNBLAST shows the overview: the 16 channels on one screen, each
with its program or drum kit, the FM voices it holds, its volume and its
position. You can set a channel's volume and position by hand, and open a
channel to shape its program or a drum while it plays.

  Up, Down      Pick a channel.
  Tab           Pick a field: bank, program, volume or position.
  Left, Right   Change it.
  F3            Pick the channel's program from a list.
  F5            Switch the channel between its program and its drum kit.
  Enter         Open the channel's program, or a drum.
  F1            Show every key.
  F4            Switch the tremolo and vibrato depth, Shallow or Deep, for
                every channel. Each run starts Shallow; it is not saved.
                The Fat Man's banks, F2 and F3, were made for Deep.
  Esc           Stop SYNBLAST. Ctrl+C and Ctrl+Break stop it at once.

The guide "Playing it", docs/guide/playing.md, has every key, layers, the piano
on your computer keyboard, undo, the mouse and /MONO, which draws the screen as
a monochrome display does. "Playing drums", docs/guide/drums.md, has the kits.
Both are in the source, at:
https://github.com/MetalHexx/synth-blaster

SYNBLAST /? prints its usage and exits.


6. The programs
---------------

A bank is a set of 128 programs. All three follow General MIDI, a standard list
of 128 instruments, so the same number is the same instrument in every bank.

  F1  DMXOPL3        One or two layers, 1 or 2 voices a note.
  F2  Fat Man 2-OP   1 voice a note.
  F3  Fat Man 4-OP   2 voices a note.

All 16 channels share the chip's 18 voices: use F2 for a busy song. F1 in the
BNK column is a bank; the F1 key is help.

To find a program by ear, press F3 and move with the arrows while you play.
Ctrl+PgUp and Ctrl+PgDn change bank, Enter keeps the program, and Esc cancels:
the channel goes back to what it had. PgUp and PgDn step through programs
without the list.

From a DAW (a music program), send a program change on the channel, with a bank
select (CC 0) before it to change bank. Counting from 1, as Ableton Live does,
banks 1 to 3 are F1 to F3 and programs are 1 to 128.

A * beside a name marks a program you have edited. Picking a program copies the
factory one to the channel, so the factory programs are never changed.

Channel 10 plays drums from the start, so a song has its drums with nothing to
set. There are two kits: F1 has the DMXOPL3 Kit, and F2 and F3 the Fat Man
Kit. F5 switches any channel between its program and its drums, and so does
CC 83 (64 or more is drums). To change kit on a drum channel, change bank.
With drums off, channel 10 plays 82 Saw Lead. Every channel starts at volume
100.

The guide "Picking programs", docs/guide/programs.md, in the source, has all
128 names and the programs each channel starts on.


7. When the hardware is wrong
-----------------------------

When SYNBLAST cannot start, it prints SYNBLAST: and the reason, then
exits. The reasons you may see, and one when notes don't arrive:

  the BLASTER variable is not set
      Set BLASTER, as in section 2.

  BLASTER has no A (base port) field
  BLASTER has no usable I (IRQ) field
      Fix BLASTER: it needs A, the base port, and I, the IRQ.

  no FM chip answers at 388h
      The card's FM chip did not answer. Check the card and its setup.

  the FM chip is an OPL2: SYNTH-BLASTER needs an OPL3 for now
      The card is an OPL2 Sound Blaster, such as a Sound Blaster 1.5 or
      2.0. SynthBlaster cannot run on it yet.

  BLASTER has no P field, so there is no MPU-401 to play from
      Only with /MPU: the card has no MPU-401 port, or BLASTER lacks the
      P field. Run SYNBLAST /SB to play from Sound Blaster MIDI.

  the MPU-401 at 330h does not answer
      No MPU-401 answers at the P port. Check the port, or run SYNBLAST /SB.

  the Sound Blaster at 220h does not answer
      No Sound Blaster MIDI answers at the card's A port. Check A in
      BLASTER, and the card.

  Notes don't arrive
      Run SYNBLAST /SETUP and play a key. The input that hears it shows
      "heard a note": choose that one. An MPU-401 can answer and still hear
      nothing: TexElec says its adapter is not MPU-401 compatible, and on the
      Sound Blaster Vibra 16 it was tested on, the notes came in on Sound
      Blaster MIDI.


8. The files
------------

  SYNBLAST.EXE   SynthBlaster itself.
  README.TXT     This file.
  CHANGES.TXT    What changed in each release.
  LICENSES.TXT   The licences of other people's work in SynthBlaster.
  SYNBLAST.CFG   Made by the first run, beside SYNBLAST.EXE: the saved MIDI
                 input. Delete it to choose again.


9. More
-------

Source and releases: https://github.com/MetalHexx/synth-blaster

SynthBlaster is released under the MIT licence.

The F1 bank and its drum kit are adapted from DMXOPL3 by Sneakernets,
https://github.com/sneakernets/DMXOPL, MIT licence, Copyright (c) 2017.

The F2 and F3 banks and their drum kit are by The Fat Man (K. Weston Phelan
and George Alistair Sanger), MIT licence, Copyright (c) 1993-2025 The Fat Man
(TM). LICENSES.TXT has both notices.
