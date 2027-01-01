#ifndef SYNBLAST_CHECK_H
#define SYNBLAST_CHECK_H

#include "screens.h"

/*
 * /CHECK, lab only: SYNBLAST reports to the host over COM1 instead of waiting for Esc. The host replays
 * the engine's event log against its model, then checks the counters, the channel state and the screen.
 * With a key script (/KEYS=) the run has two phases: report A as above (without the quit snapshot), then phase B, in which
 * the script drives the interface until it quits and report B judges what it did.
 */

/* The most shots a key script may take. */
#define CHECK_MAX_SHOTS 24

/* Opens COM1, allocates the 64,000-byte event log (12,800 records of 5 bytes), the store of 120 register snapshots, the
   quit snapshot's slot and the 8,000 bytes for the screen read-back, and hooks the engine's events and the input's messages into them. A control change
   102 on any channel, value n, logs a MARK record (`5 << 4`, the channel, n, 0, FFh) and stores the register copy as
   snapshot tag n; a 121st marker still logs its MARK but stores nothing. A 103 applies scripted edit n to that channel's
   program, or on a drum channel to one drum, whose key a 104 names (36 until then). Returns 0, after sending FAIL, when
   there is no memory. */
int check_open(void);

/* Sends REFUSE with `message`: SYNBLAST would not start. */
void check_refuse(const char *message);

/* /CHECK /SETUP, whose host side is the lab's setup check. Sends SETUP once the setup screen listens: the P port in hex (0 when
   none) and whether the MPU-401 answers, the A base and whether Sound Blaster MIDI answers, SBBOOT, V86 state and version. */
void check_setup_ready(const setup_state_t *st);

/* Sends CHOSE after the choice opened its input and was saved: the route (MPU or SB), how it was chosen (`by`, one of
   SETUP_BY_NOTE, SETUP_BY_KEY and SETUP_BY_MOUSE) and whether SYNBLAST.CFG was written (`saved`, 1 or 0). */
void check_setup_chose(int route, int by, int saved);

/* Replays the file through the input path as lab feed, 256 bytes at a time, doing the periodic work between
   chunks. A file that cannot be read sends FAIL and exits 1. */
void check_feed(const char *path);

/* Sends READY: the program, the input's route (INPUT_MPU or INPUT_SB), chip, IRQ, the input's port (the MPU-401's, or the
   Sound Blaster's base), SBBOOT, V86 state and version. */
void check_ready(int route, unsigned port, unsigned irq);

/* Sends COUNT (the cable bytes so far) on MIDITEST's cadence. Returns 1 when the host has asked for the report. In phase
   B an S only adds to the count check_take_stop uses, and this returns 0. */
int check_poll(void);

/* Sends the first half of the report: RESULT, ENGINE (`wait` is the longest MIDI wait since the loop began, in
   microseconds; `four`, `four2` and `layered` are masks, bit p for part p: its layer 1 is four-operator, its layer 2 is,
   it has two layers; all three of the normal sides' programs), CHAN for each part (its controllers, bend range,
   crossfader and mutes, then `bank`, `pgm` and `edited`: the program or kit picked on the side that plays, both from 0, and
   whether that side differs from it, then `drums`: the channel plays a kit, and `unsaved`: either side is edited), DRUM
   <ch>.<key>.<layer> <hex> for each layer of each edited drum, in PROGRAM's form, SCREEN for each row as the card's
   text memory holds it, VIDEO (`mode` the BIOS mode, `mono` the mono view, `card` a mode-7 card, `blocks` the soft-font
   block lines 16, 14 or 0), CELLS back and CELLS card (the back buffer and the card's screen memory, taken together at
   the start of the report, 4,000 bytes each in 64-byte lines), DATA (the event log), then each stored snapshot as
   SNAP tag=<n> and 8 REGS lines of 64 bytes (registers 000h to 1FFh). */
void check_report(void);

/* Sends the second half, after the caller has silenced the chip: the register copy as it is now as SNAP tag=255 and
   8 REGS lines, then END, whose CRC covers the event log. */
void check_finish(void);

/* Sends END alone, its CRC over the event log: the end of report A when a key script follows, with the chip still
   playing and no quit snapshot. */
void check_end(void);

/* Starts phase B, once report A is sent: unhooks the engine's events and the input's messages, so that nothing more is
   logged, marked or edited by script, and frees the event log and the snapshot store, all but the quit snapshot's slot,
   for the shots. From now on check_poll counts S instead of reporting. */
void check_begin_keys(void);

/* One S the host sent in phase B, if one is waiting: takes it off the count and returns 1. An S that came before
   the script asked is not lost. */
int check_take_stop(void);

/* Captures the back buffer and the card's screen memory now as shot `name` (up to 8 of a-z and 0-9), for report B. Keeps
   it run-length packed, so a text screen takes a fraction of its 8,000 bytes, and serves MIDI while it packs. When
   _fmalloc has no room, sends FAIL not enough memory for shot <name> and returns 0. At most CHECK_MAX_SHOTS. */
int check_shot(const char *name);

/* Sends report B's first half, before the caller silences the chip: RESULT and ENGINE (the counters since start; held,
   voices and keyon as they are now), CHAN, DRUM and then PROGRAM <ch>.<layer> <hex> for each layer of each part's normal
   program (layer 1 or 2, 58 bytes: octave, fixed, layers, curve, trim, ops, detune, interval, conn, fb, then the 12
   values of each of 4 operators in P_* order), and for each shot CELLS <name>.back and CELLS <name>.card. check_finish then sends the quit
   snapshot and END with the CRC of an empty log. */
void check_report_keys(void);

#endif
