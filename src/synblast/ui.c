/* SPDX-License-Identifier: MIT */
#include <stddef.h>
#include "ui.h"
#include "../common/clock.h"
#include "../common/isr.h"
#include "input.h"
#include "kbd.h"
#include "meter.h"
#include "screens.h"
#include "video.h"

#define SCAN_ESC 0x01
#define SCAN_CTRL 0x1D
#define SCAN_C 0x2E
#define SCAN_BREAK 0x46   /* with E0: Ctrl+Break */

static int check_mode;
static ovw_state_t now;
static ovw_state_t shown;
static int have_shown;
static unsigned long checked_at;

void ui_open(unsigned port, int check)
{
    check_mode = check;
    ovw_open(port, check);
}

void ui_yield(void)
{
    input_service();
    meter_mark();
}

/* Ctrl+C is the C key made while Ctrl is down, and Ctrl+Break the E0-prefixed Break key: the BIOS buffer is always
   empty, so neither reaches DOS as a character. */
static int emergency(unsigned event)
{
    if (event == SCAN_BREAK + KBD_EXT) return 1;
    return event == SCAN_C && (kbd_down(SCAN_CTRL) || kbd_down(SCAN_CTRL | KBD_EXT));
}

/* Takes every queued key event, so a repeating key coalesces into one draw. */
static int drain_keys(void)
{
    unsigned event;
    int quit = QUIT_NONE;

    while (kbd_next(&event)) {
        if (emergency(event)) return QUIT_INTERRUPTED;
        if (event == SCAN_ESC && !check_mode) quit = QUIT_ESC;
    }
    return quit;
}

int ui_pass(void)
{
    unsigned long tick;
    int quit;

    if (isr_break_seen()) return QUIT_INTERRUPTED;
    quit = drain_keys();
    if (quit != QUIT_NONE) return quit;

    tick = clock_now();
    if (have_shown && tick == checked_at) return QUIT_NONE;
    checked_at = tick;
    ovw_fill(&now);
    if (have_shown && !ovw_differs(&now, &shown)) return QUIT_NONE;
    ovw_draw(&now, have_shown ? &shown : NULL, ui_yield);
    video_flush(ui_yield);
    shown = now;
    have_shown = 1;
    return QUIT_NONE;
}
