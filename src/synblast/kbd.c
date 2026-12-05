/* SPDX-License-Identifier: MIT */
/*
 * The keyboard handler and the queue it fills. In the handler SS is not DGROUP, so this whole file is built without
 * stack checks, touches only globals and calls no library function.
 */
#pragma off (check_stack)

#include <conio.h>
#include <dos.h>
#include <i86.h>
#include "kbd.h"

/* The build has no -oi, so ask for the port and interrupt-flag calls inline: no library call in the handler. */
#pragma intrinsic(inp, _disable, _enable)

#define QUEUE_SIZE 32
#define QUEUE_MASK (QUEUE_SIZE - 1)
#define EXT_STATE 0x80
#define SCAN_CTRL 0x1D
#define SCAN_LSHIFT 0x2A
#define SCAN_RSHIFT 0x36
#define SCAN_ALT 0x38

/* The BIOS keyboard buffer's head and tail, in its data segment; it is empty when they match. A macro, so the handler
   calls nothing but the old one. */
#define BIOS_KEY_HEAD (*(volatile unsigned __far *)MK_FP(0x40, 0x1A))
#define BIOS_KEY_TAIL (*(volatile unsigned __far *)MK_FP(0x40, 0x1C))
#define EMPTY_BIOS_BUFFER() (BIOS_KEY_HEAD = BIOS_KEY_TAIL)

typedef void (__interrupt __far *vector_t)();

static volatile unsigned char state[256];
static volatile unsigned events[QUEUE_SIZE];
static volatile unsigned char event_mods[QUEUE_SIZE];   /* the modifiers held as each event was made */
static volatile unsigned char head;
static volatile unsigned char tail;
static unsigned char taken_mods;                         /* those of the event kbd_next took last */
static unsigned char e0_seen;
static unsigned char pause_left;
static vector_t old_int09;
static int hooked;

/* The KBD_SHIFT, KBD_CTRL and KBD_ALT bits of the modifier keys the table has down, either side of each. */
static unsigned char held_mods(void)
{
    unsigned char mods = 0;

    if (state[SCAN_LSHIFT] || state[SCAN_RSHIFT]) mods |= KBD_SHIFT;
    if (state[SCAN_CTRL] || state[SCAN_CTRL | EXT_STATE]) mods |= KBD_CTRL;
    if (state[SCAN_ALT] || state[SCAN_ALT | EXT_STATE]) mods |= KBD_ALT;
    return mods;
}

/* It calls the old handler last, so the BIOS still handles every key (shift state, lock lights, Ctrl+Alt+Del and the
   INT 1Bh of Ctrl+Break), then empties the BIOS buffer: DOS must never find a key there, because it takes Ctrl+S as
   "pause". */
static void __interrupt __far on_key(void)
{
    unsigned char raw = (unsigned char)inp(0x60);
    unsigned code = raw & KBD_CODE;
    unsigned char next;

    if (pause_left != 0) {
        pause_left--;
    } else if (raw == 0xE0) {
        e0_seen = 1;
    } else if (raw == 0xE1) {
        pause_left = 5;
    } else if (raw != 0x00 && raw != 0xFF) {
        unsigned ext = e0_seen ? KBD_EXT : 0;

        e0_seen = 0;
        /* E0 2A and E0 36 are the fake shifts around Print Screen and the grey keys under Num Lock. */
        if (!(ext && (code == 0x2A || code == 0x36))) {
            state[code | (ext ? EXT_STATE : 0)] = (raw & KBD_BREAK) ? 0 : 1;
            next = (unsigned char)((head + 1) & QUEUE_MASK);
            if (next != tail) {
                events[head] = code | (raw & KBD_BREAK) | ext;
                event_mods[head] = held_mods();
                head = next;
            }
        }
    }
    old_int09();
    EMPTY_BIOS_BUFFER();
}

void kbd_init(void)
{
    if (hooked) return;
    old_int09 = _dos_getvect(0x09);
    _dos_setvect(0x09, on_key);
    hooked = 1;
    _disable();
    EMPTY_BIOS_BUFFER();   /* keys typed while the program loaded */
    _enable();
}

void kbd_done(void)
{
    if (!hooked) return;
    _dos_setvect(0x09, old_int09);
    hooked = 0;
}

int kbd_next(unsigned *event)
{
    if (tail == head) return 0;
    *event = events[tail];
    taken_mods = event_mods[tail];
    tail = (unsigned char)((tail + 1) & QUEUE_MASK);
    return 1;
}

unsigned kbd_mods(void)
{
    return taken_mods;
}

void kbd_inject(unsigned event)
{
    unsigned char next;

    _disable();
    state[(event & KBD_CODE) | ((event & KBD_EXT) ? EXT_STATE : 0)] = (event & KBD_BREAK) ? 0 : 1;
    next = (unsigned char)((head + 1) & QUEUE_MASK);
    if (next != tail) {
        events[head] = event & (KBD_CODE | KBD_BREAK | KBD_EXT);
        event_mods[head] = held_mods();
        head = next;
    }
    _enable();
}
