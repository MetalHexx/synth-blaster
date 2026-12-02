#ifndef SYNBLAST_CHECK_H
#define SYNBLAST_CHECK_H

/*
 * /CHECK, lab only: SYNBLAST reports to the host over COM1 instead of waiting for Esc. The host replays
 * the engine's event log against its model, then checks the counters, the channel state and the screen.
 */

/* Opens COM1, allocates the 64,000-byte event log (16,000 records), the store of 32 register snapshots and the 8,000 bytes
   for the screen read-back, and hooks
   the engine's events and the input's messages into them. A control change 102 on any channel, value n, logs a MARK
   record (`5 << 4`, the channel, n, 0) and stores the register copy as snapshot tag n; a 33rd marker still logs its
   MARK but stores nothing. Returns 0, after sending FAIL, when there is no memory. */
int check_open(void);

/* Sends REFUSE with `message`: SYNBLAST would not start. */
void check_refuse(const char *message);

/* Replays the file through the input path as lab feed, 256 bytes at a time, doing the periodic work between
   chunks. A file that cannot be read sends FAIL and exits 1. */
void check_feed(const char *path);

/* Sends READY: the program, route, chip, IRQ, MPU-401 port, SBBOOT, V86 state and version. */
void check_ready(unsigned port, unsigned irq);

/* Sends COUNT (the cable bytes so far) on MIDITEST's cadence. Returns 1 when the host has asked for the report. */
int check_poll(void);

/* Sends the first half of the report: RESULT, ENGINE (`wait` is the longest MIDI wait since the loop began, in
   microseconds), CHAN for each part, SCREEN for each row as the card's text memory holds it, VIDEO (`mode` the BIOS mode,
   `mono` the mono view, `card` a mode-7 card, `blocks` the soft-font block lines 16, 14 or 0), CELLS back and CELLS card
   (the back buffer and the card's screen memory, taken together at the start of the report, 4,000 bytes each in 64-byte
   lines), DATA (the event log), then each stored snapshot as SNAP tag=<n> and 8 REGS lines of 64 bytes (registers 000h to 1FFh). */
void check_report(void);

/* Sends the second half, after the caller has silenced the chip: the register copy as it is now as SNAP tag=255 and
   8 REGS lines, then END, whose CRC covers the event log. */
void check_finish(void);

#endif
