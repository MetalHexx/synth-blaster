#ifndef SYNBLAST_STATUS_H
#define SYNBLAST_STATUS_H

/*
 * The status screen: an 80-column BIOS text screen with no colour, one row per channel. It only reads the
 * engine's accessors and the counters; it never touches the engine or the chip.
 */

/* Draws every row once. `port` is the MPU-401's; `check` swaps the last row's hint for the /CHECK one. */
void status_open(unsigned port, int check);

/* At most once a BIOS tick: redraws the rows that changed, each from its first differing column to its last.
   Calls `service` between rows (NULL for none) so input is handled while it draws. */
void status_update(void (*service)(void));

#endif
