#ifndef SYNBLAST_CHECK_H
#define SYNBLAST_CHECK_H

/*
 * /CHECK, lab only: SYNBLAST reports to the host over COM1 instead of waiting for Esc. The host replays
 * the engine's event log against its model, then checks the counters, the channel state and the screen.
 */

/* Opens COM1, allocates the 64,000-byte event log (16,000 records) and hooks the engine's events into it.
   Returns 0, after sending FAIL, when there is no memory for the log. */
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

/* Sends the report: RESULT, ENGINE, CHAN for each part, SCREEN for each row, DATA (the event log) and END. */
void check_report(void);

#endif
