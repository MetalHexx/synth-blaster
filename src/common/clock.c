#include <bios.h>
#include <conio.h>
#include "clock.h"

unsigned long clock_now(void)
{
    long ticks = 0;

    _bios_timeofday(_TIME_GETCLOCK, &ticks);
    return (unsigned long)ticks;
}

/* The subtraction wraps at midnight, which only cuts that one wait short. */
int clock_elapsed(unsigned long start, unsigned ticks)
{
    return clock_now() - start > ticks;
}

void clock_pause(unsigned reads)
{
    while (reads--)
        inp(0x80);
}
