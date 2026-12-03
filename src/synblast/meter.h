/* SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_METER_H
#define SYNBLAST_METER_H

/*
 * The wait meter: how long MIDI waits for the program to look at it. Every MIDI service is bracketed by meter_begin()
 * and meter_end(), and the longest gap from one meter_end() to the next meter_begin() is the wait: the time the program
 * spent away from MIDI, not the service's own run time. It reads the timer chip's channel 0 for a clock finer than the
 * BIOS tick.
 */

/* PIT channel 0 to mode 2 with the same 65536 divisor, so the BIOS tick rate is unchanged. Mode 3, the BIOS's, counts
   by two twice a period, which is why the meter switches modes. */
void meter_init(void);

/* Channel 0 back to mode 3. Does nothing when meter_init has not run. */
void meter_done(void);

/* A 1,193,182 Hz count: the BIOS tick in the high part, the latched PIT counter in the low (the tick's top bits fall off
   the 32-bit value, so use only differences). */
unsigned long meter_now(void);

/* A MIDI service is about to run: records the gap since the last meter_end(). */
void meter_begin(void);

/* The MIDI service has returned: the program is now away from MIDI until the next meter_begin(). */
void meter_end(void);

/* The next gap is not counted: the program has been somewhere that is not the main loop. */
void meter_skip(void);

/* The longest counted gap, in microseconds. */
unsigned long meter_max_us(void);

#endif
