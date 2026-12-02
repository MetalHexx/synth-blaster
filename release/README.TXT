SynthBlaster @VERSION@
======================

1. What this is
---------------

SYNBLAST.EXE plays the FM chip of an OPL3 Sound Blaster as a 16-channel
synthesizer, played from MIDI on the card's MPU-401. Its 16 sounds are
built-in test sounds, one per channel: there are no patches yet.

SynthBlaster is becoming an FM synthesizer for DOS that plays the FM chip of
an OPL2 or OPL3 Sound Blaster with MIDI input, from MIDI or from streamed
register writes.

It has been tested in the 86Box emulator, not yet on real hardware.


2. What you need
----------------

A DOS PC or emulator with a 386 or better, and an OPL3 Sound Blaster with an
MPU-401 (a MIDI port). Set BLASTER with a P field, the MPU-401's port:

  SET BLASTER=A220 I5 D1 P330


3. Running it
-------------

From the zip: copy SYNBLAST.EXE to a folder, check BLASTER with SET, and type
SYNBLAST.

From the floppy image: write it to a 1.44 MB disk, or mount it in your
emulator as drive A:, check BLASTER, then run A:\SYNBLAST.

The floppy is not a boot disk. Left in A: at startup, it hands the boot
to the hard disk.

Connect a MIDI keyboard or sequencer to the card's MIDI input, and the
program plays what it receives. Esc quits (Ctrl+C and Ctrl+Break also do).
SYNBLAST /? prints its usage and exits.


4. The overview
---------------

While it runs, the program shows the overview, the 16 channels on one screen:

  Top row       The version, the chip, the MPU-401's port from BLASTER, MIDI
                bytes lost to a full buffer (Dropped), and malformed MIDI
                bytes (Errors).
  CH SOUND ...  The header of the channel table.
  1 to 16       One row per channel: its sound (4-OP marks a four-operator
                sound), a light that is lit while it sounds, a block for each
                FM voice it holds and their number, its volume as a bar and a
                number from 0 to 127, and its position, L, C or R (left,
                centre or right), in brackets.
  Voices        The FM voices in use out of 18, as a bar and n/18.
  Bottom row    The keys.

An arrow marker and a highlighted row show the selected channel. To set its
volume or position by hand:

  Up, Down      Pick a channel.
  Tab           Move between Volume and Position.
  Left, Right   Lower or raise the volume by one, or move the position toward
                L or R.
  Enter, F2     Open the channel's sound in the channel view (section 4a).
  Mouse         With a mouse driver loaded: click a row to pick it (twice,
                quickly, to open its sound), click or drag along a volume bar,
                click L, C or R.
  F1            Show every key over the overview. F1 or Esc closes it.
  Esc           Stop the program. When any channel's sound has been edited,
                it first asks "Quit? Your edits will be lost.": Y quits; N, Esc
                or Enter on Stay stays; Left, Right and Tab move between the
                buttons. Ctrl+C and Ctrl+Break stop it at once, without asking.

Your keyboard's volume and pan messages set the same values: the last change,
from your hand or from MIDI, wins.

SYNBLAST /MONO draws the screen as a monochrome display does, whatever your
display. SYNBLAST /? prints its usage and exits.


4a. The channel view
--------------------

Enter (or F2, or a double-click on a row) opens one channel's sound. Change
any value and you hear it at once on the notes already sounding: nothing is
cut when you open, leave or move between channels. The top row shows the
channel, the sound's name, its Variant (2-OP or 4-OP) and its Octave. Under it
are the connection and feedback, a column for each operator with its twelve
values, and the waveform and envelope of the operator in focus.

  Up, Down      Move between rows.
  Left, Right   Change the focused value (hold to repeat). A switch goes off
                with Left and on with Right.
  Alt+1 to 4,   Pick the operator.
  Tab, Shift+Tab
  Ctrl+Up, Down Raise or lower the octave.
  Ctrl+Left,    The previous or next channel, 16 to 1 and back.
  Ctrl+Right
  Ctrl+Z, Y     Undo and redo: each channel keeps its last ten changes.
  F12, F11      Random: a new voice for the sound's shape. Mutate: a small
                nudge of the current one. Each is one undo step and plays the
                last piano key.
  Mouse         Click a row to focus it, click or drag a bar to set it, click
                a focused switch, variant or octave to step it, click the
                connection graphic to cycle it, click the arrows to change
                channel.
  F1            Show every key, then what each control means (Left and Right
                turn the page). F1 or Esc closes it.
  F2, Esc       Back to the overview, with this channel selected.


4b. The computer keyboard as a piano
-----------------------------------

In the overview and the channel view these keys play the channel on screen (in
the overview, the selected one), held while pressed. The piano strip on the
bottom row lights them and names the notes held. The channel's Octave shifts
what you hear. The piano is off while Ctrl or Alt is held, and while the help or
the quit prompt is open.

  Z S X D C V G B H N J M              C3 to B3.
  Q 2 W 3 E R 5 T 6 Y 7 U I 9 O 0 P    C4 to E5.

F12 and F11 in the channel view play the last piano key (C4 until you play
one), and hold it until both keys are up.


5. When the hardware is wrong
-----------------------------

When the program cannot start, it prints SYNBLAST: and the reason, then
exits. The reasons you may see:

  the BLASTER variable is not set
      Set BLASTER, as in section 2.

  BLASTER has no A (base port) field
  BLASTER has no usable I (IRQ) field
      Fix BLASTER: it needs A, the base port, and I, the IRQ.

  no FM chip answers at 388h
      The card's FM chip did not answer. Check the card and its setup.

  the FM chip is an OPL2: SYNTH-BLASTER needs an OPL3 for now
      The card is an OPL2 Sound Blaster, such as a Sound Blaster 1.5 or
      2.0. The program cannot run on it yet.

  BLASTER has no P field, so there is no MPU-401: ...
      The card has no MPU-401 port, or BLASTER lacks the P field.

  the MPU-401 at 330h does not answer: ...
      No MPU-401 answers at the P port. Check the port.


6. The files
------------

  SYNBLAST.EXE   The program.
  README.TXT     This file.
  CHANGES.TXT    What changed in each release.


7. More
-------

Source and releases: https://github.com/MetalHexx/synth-blaster

SynthBlaster is released under the MIT licence.
