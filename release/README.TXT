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
  Mouse         With a mouse driver loaded: click a row to pick it, click or
                drag along a volume bar, click L, C or R.
  F1            Show every key over the overview. F1 or Esc closes it.
  Esc           Stop the program. Ctrl+C and Ctrl+Break also stop it.

Your keyboard's volume and pan messages set the same values: the last change,
from your hand or from MIDI, wins.

SYNBLAST /MONO draws the screen as a monochrome display does, whatever your
display. SYNBLAST /? prints its usage and exits.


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
