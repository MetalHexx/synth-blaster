/* SPDX-License-Identifier: MIT */
#include <conio.h>
#include <i86.h>
#include "meter.h"
#include "../common/clock.h"

#define PIT_CONTROL 0x43
#define PIT_CHANNEL0 0x40
#define PIT_LATCH_0 0x00
#define PIT_MODE2 0x34   /* channel 0, low then high byte, mode 2, binary */
#define PIT_MODE3 0x36
#define PIT_HZ 1193182UL
#define PERIOD 65536UL
/* A difference above this is a clock that jumped (midnight, a tick read mid-update), not a wait. */
#define MAX_GAP 0x7FFFFFFFUL

static int on;
static int ended;
static int skipped;
static unsigned long last;
static unsigned long longest;

static void program(unsigned char control)
{
    _disable();
    outp(PIT_CONTROL, control);
    outp(PIT_CHANNEL0, 0);
    outp(PIT_CHANNEL0, 0);
    _enable();
}

void meter_init(void)
{
    if (on) return;
    program(PIT_MODE2);
    on = 1;
}

void meter_done(void)
{
    if (!on) return;
    program(PIT_MODE3);
    on = 0;
}

unsigned long meter_now(void)
{
    unsigned long tick;
    unsigned count;

    do {
        tick = clock_now();
        _disable();
        outp(PIT_CONTROL, PIT_LATCH_0);
        count = (unsigned)inp(PIT_CHANNEL0);
        count |= (unsigned)inp(PIT_CHANNEL0) << 8;
        _enable();
    } while (clock_now() != tick);
    return (tick << 16) + (PERIOD - count);
}

void meter_begin(void)
{
    unsigned long now = meter_now();
    unsigned long gap = now - last;

    if (ended && !skipped && gap <= MAX_GAP && gap > longest) longest = gap;
    skipped = 0;
}

void meter_end(void)
{
    last = meter_now();
    ended = 1;
}

void meter_skip(void)
{
    skipped = 1;
}

unsigned long meter_max_us(void)
{
    unsigned long rest = longest % PIT_HZ;

    return (longest / PIT_HZ) * 1000000UL + (rest / 1193) * 1000UL + ((rest % 1193) * 1000UL) / 1193;
}
