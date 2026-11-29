#ifndef MIDITEST_CLOCK_H
#define MIDITEST_CLOCK_H

/* The BIOS tick count: 18.2 ticks a second, so one tick is about 55 ms. */
unsigned long clock_now(void);

/* True once more than `ticks` ticks have passed since `start` (a clock_now() value). */
int clock_elapsed(unsigned long start, unsigned ticks);

/* Burns at least `reads` ISA port reads, about a microsecond each. */
void clock_pause(unsigned reads);

#endif
