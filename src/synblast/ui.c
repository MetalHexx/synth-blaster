/* SPDX-License-Identifier: MIT */
#include <stddef.h>
#include "ui.h"
#include "../common/clock.h"
#include "../common/isr.h"
#include "../common/parse.h"
#include "engine.h"
#include "input.h"
#include "kbd.h"
#include "keys.h"
#include "meter.h"
#include "mouse.h"
#include "screens.h"
#include "video.h"

#define SCAN_CTRL 0x1D
#define SCAN_C 0x2E
#define SCAN_BREAK 0x46   /* with E0: Ctrl+Break */

#define CC_VOLUME 7
#define CC_PAN 10
#define PAN_LEFT 0
#define PAN_CENTRE 64
#define PAN_RIGHT 127
#define FOCUS_VOLUME 0
#define FOCUS_POSITION 1

static int check_mode;
static ovw_state_t now;
static ovw_state_t shown;
static int have_shown;
static int help_open;
static int help_shown;
static unsigned long checked_at;
static int have_mouse;
static int button_was_down;
static int drag_chan;        /* the channel whose volume bar a held button drags, or -1 */
static int drag_column;      /* the bar's cell the drag last set */
static int pointer_was_shown;

/* Hides the pointer for a row's writes and puts it back after them, only if it was showing. */
static void pointer_hide(void)
{
    pointer_was_shown = mouse_visible();
    if (pointer_was_shown) mouse_hide();
}

static void pointer_show(void)
{
    if (pointer_was_shown) mouse_show();
    pointer_was_shown = 0;
}

void ui_open(unsigned port, int check, int mouse)
{
    int x;
    int y;

    check_mode = check;
    ovw_open(port, check);
    drag_chan = -1;
    have_mouse = mouse;
    if (have_mouse) {
        button_was_down = mouse_read(&x, &y) & 1;
        video_set_pointer_hide(pointer_hide, pointer_show);
        mouse_show();
    }
}

void ui_yield(void)
{
    input_service();
    meter_mark();
}

/* A hand change goes through the engine as the MIDI controller does, so the last change, hand or MIDI, wins. */
static void set_controller(int part, int controller, int value)
{
    parse_msg_t m;

    m.kind = PARSE_CHANNEL;
    m.status = (unsigned char)(0xB0 | part);
    m.d0 = (unsigned char)controller;
    m.d1 = (unsigned char)value;
    engine_message(&m);
}

static void set_volume(int part, int vol)
{
    engine_part_t cur;

    engine_part_state(part, &cur);
    if (cur.vol != vol) set_controller(part, CC_VOLUME, vol);
}

static void set_position(int part, int pan)
{
    engine_part_t cur;
    int letter = pan == PAN_LEFT ? 'L' : (pan == PAN_RIGHT ? 'R' : 'C');

    engine_part_state(part, &cur);
    if (cur.pan != letter) set_controller(part, CC_PAN, pan);
}

/* Left or Right on the focused value: volume one step, or the position one letter toward L or R. */
static void step_value(int dir)
{
    int part = ovw_selected();
    engine_part_t cur;
    int vol;

    engine_part_state(part, &cur);
    if (ovw_focus() == FOCUS_VOLUME) {
        vol = (int)cur.vol + dir;
        if (vol >= 0 && vol <= OVW_VOLUME_MAX) set_volume(part, vol);
    } else if (dir < 0) {
        set_position(part, cur.pan == 'R' ? PAN_CENTRE : PAN_LEFT);
    } else {
        set_position(part, cur.pan == 'L' ? PAN_CENTRE : PAN_RIGHT);
    }
}

/* Runs one binding. Returns QUIT_ESC when it quits. */
static int run_binding(int id)
{
    int at = ovw_selected();

    if (help_open) {
        if (id == KID_HELP || id == KID_ESC) help_open = 0;
        return QUIT_NONE;
    }
    switch (id) {
    case KID_UP: ovw_select(at - 1); break;
    case KID_DOWN: ovw_select(at + 1); break;
    case KID_CH_PREV: ovw_select((at + OVW_CHANNELS - 1) % OVW_CHANNELS); break;
    case KID_CH_NEXT: ovw_select((at + 1) % OVW_CHANNELS); break;
    case KID_TAB:
    case KID_BTAB: ovw_set_focus(!ovw_focus()); break;
    case KID_LEFT: step_value(-1); break;
    case KID_RIGHT: step_value(1); break;
    case KID_HELP: help_open = 1; break;
    case KID_ESC: return check_mode ? QUIT_NONE : QUIT_ESC;
    default: break;
    }
    return QUIT_NONE;
}

/* Ctrl+C is the C key made while Ctrl is down, and Ctrl+Break the E0-prefixed Break key: the BIOS buffer is always
   empty, so neither reaches DOS as a character. */
static int emergency(unsigned event)
{
    if (event == SCAN_BREAK + KBD_EXT) return 1;
    return event == SCAN_C && (kbd_down(SCAN_CTRL) || kbd_down(SCAN_CTRL | KBD_EXT));
}

/* Takes every queued key event, so a repeating key coalesces into one draw. `*acted` is set when one was a binding. */
static int drain_keys(int *acted)
{
    unsigned event;
    int quit = QUIT_NONE;
    int id;

    while (kbd_next(&event)) {
        if (emergency(event)) return QUIT_INTERRUPTED;
        id = key_lookup(help_open ? K_HELP : K_OVERVIEW, event, key_mods());
        if (id == 0) continue;
        *acted = 1;
        if (run_binding(id) == QUIT_ESC) quit = QUIT_ESC;
    }
    return quit;
}

/* A press of the left button at cell (x, y). */
static void press(int x, int y)
{
    ovw_hit_t hit;

    if (help_open) {
        if (!help_hit(x, y)) help_open = 0;
        return;
    }
    if (ovw_hit(x, y, &hit) == OVW_HIT_NONE) return;
    ovw_select(hit.chan);
    if (hit.kind == OVW_HIT_BAR) {
        ovw_set_focus(FOCUS_VOLUME);
        set_volume(hit.chan, hit.value);
        drag_chan = hit.chan;
        drag_column = hit.column;
    } else if (hit.kind == OVW_HIT_POSITION) {
        ovw_set_focus(FOCUS_POSITION);
        set_position(hit.chan, hit.value == 'L' ? PAN_LEFT : (hit.value == 'R' ? PAN_RIGHT : PAN_CENTRE));
    }
}

/* The held button moves along a bar it was pressed on: only a new column sets the volume. */
static void drag(int x)
{
    int column;
    int value;

    ovw_bar_at(x, &column, &value);
    if (column == drag_column) return;
    drag_column = column;
    set_volume(drag_chan, value);
}

/* Reads the mouse once. Returns 1 when it did something. */
static int mouse_pass(void)
{
    int x;
    int y;
    int down;
    int acted = 0;

    if (!have_mouse) return 0;
    down = mouse_read(&x, &y) & 1;
    if (down && !button_was_down) {
        press(x, y);
        acted = 1;
    } else if (down && drag_chan >= 0 && !help_open) {
        drag(x);
        acted = 1;
    }
    if (!down) drag_chan = -1;
    button_was_down = down;
    return acted;
}

int ui_pass(void)
{
    unsigned long tick;
    const HelpRow *rows;
    int rows_count;
    int quit;
    int acted = 0;

    if (isr_break_seen()) return QUIT_INTERRUPTED;
    quit = drain_keys(&acted);
    if (quit != QUIT_NONE) return quit;
    if (mouse_pass()) acted = 1;

    tick = clock_now();
    if (have_shown && !acted && tick == checked_at) return QUIT_NONE;
    checked_at = tick;
    ovw_fill(&now);
    if (have_shown && help_open == help_shown && !ovw_differs(&now, &shown)) return QUIT_NONE;
    if (help_open) {
        rows = key_help(K_OVERVIEW, &rows_count);
        ovw_draw(&now, NULL, ui_yield);
        help_draw("Help ú Overview", rows, rows_count, ui_yield);
    } else {
        ovw_draw(&now, have_shown && !help_shown ? &shown : NULL, ui_yield);
    }
    video_flush(ui_yield);
    shown = now;
    help_shown = help_open;
    have_shown = 1;
    return QUIT_NONE;
}
