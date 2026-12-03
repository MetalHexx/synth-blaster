/* SPDX-License-Identifier: MIT */
#include <stddef.h>
#include <string.h>
#include "ui.h"
#include "../common/clock.h"
#include "../common/isr.h"
#include "../common/parse.h"
#include "editor.h"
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
#define DOUBLE_CLICK_TICKS 9   /* two clicks on a row this close (about half a second) are a double-click */

enum { VIEW_OVERVIEW, VIEW_CHANNEL };

static int check_mode;
static int quit_allowed;     /* in check mode, Esc quits only while this is set */
static ovw_state_t now;
static ovw_state_t shown;
static int have_shown;
static int help_open;
static int help_shown;
static int prompt_open;      /* the quit prompt is up, over the overview */
static int prompt_btn;       /* its focused button: PROMPT_QUIT or PROMPT_STAY */
static int prompt_shown;
static int prompt_btn_shown;
static unsigned long checked_at;
static int have_mouse;
static int button_was_down;
static int drag_chan;        /* the channel whose volume bar a held button drags, or -1 */
static int drag_column;      /* the bar's cell the drag last set */
static int pointer_was_shown;
static int view;
static Editor ed;            /* the channel view's editor, valid while view is VIEW_CHANNEL */
static Editor ed_shown;
static int ed_have_shown;
static SynthHit drag_hit;    /* the channel view's bar a held button drags (kind SH_BAR), or SH_NONE */
static int drag_x;           /* the cell the drag last set */
static int click_chan = -1;  /* the overview row last clicked, for a double-click, or -1 */
static unsigned long click_tick;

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
    view = VIEW_OVERVIEW;
    drag_chan = -1;
    drag_hit.kind = SH_NONE;
    have_mouse = mouse;
    if (have_mouse) {
        button_was_down = mouse_read(&x, &y) & 1;
        video_set_pointer_hide(pointer_hide, pointer_show);
        mouse_show();
    }
}

void ui_allow_quit(int allowed)
{
    quit_allowed = allowed;
}

void ui_yield(void)
{
    meter_begin();
    input_service();
    meter_end();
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

/* Moves the overview's selection. The piano's held keys are released first, on the channel they started on. */
static void select_channel(int channel)
{
    if (channel >= 0 && channel < OVW_CHANNELS && channel != ovw_selected()) piano_release();
    ovw_select(channel);
}

/* Opens channel `part` in the channel view, from its working sound. The piano's held keys are released first; no other
   note is touched. */
static void open_channel(int part)
{
    piano_release();
    editor_open(&ed, part, engine_sound(part));
    view = VIEW_CHANNEL;
    ed_have_shown = 0;
    drag_hit.kind = SH_NONE;
    click_chan = -1;
}

/* Back to the overview with the channel just viewed selected. */
static void leave_channel(void)
{
    piano_release();
    ovw_select(ed.part);
    view = VIEW_OVERVIEW;
    have_shown = 0;
    drag_hit.kind = SH_NONE;
}

/* What an editor key or click asked of the view: leave, or another channel (wrapping) loaded from its working sound. */
static void channel_action(int act)
{
    int part;

    if (act == EA_OVERVIEW) {
        leave_channel();
    } else if (act == EA_PREV || act == EA_NEXT) {
        part = (ed.part + (act == EA_NEXT ? 1 : PARTS - 1)) % PARTS;
        piano_release();
        editor_goto(&ed, part, engine_sound(part));
    }
}

/* Has any channel's working sound been edited from its built-in one? */
static int edited(void)
{
    int part;

    for (part = 0; part < PARTS; part++) {
        if (memcmp(engine_sound(part), &sounds[part], sizeof sounds[part]) != 0) return 1;
    }
    return 0;
}

/* Is the help or the quit prompt up? The piano is off then: its keys go to the overlay only. */
static int overlay_open(void)
{
    return prompt_open || (view == VIEW_CHANNEL ? ed.help : help_open);
}

/* The prompt's answer: Quit returns QUIT_ESC, Stay closes it. */
static int prompt_choose(int button)
{
    if (button == PROMPT_QUIT) return QUIT_ESC;
    prompt_open = 0;
    return QUIT_NONE;
}

/* A key while the quit prompt is up: Y quits, N and Esc stay, Enter takes the focused button, and Left, Right, Tab and
   Shift+Tab move between the two. Returns QUIT_ESC when it quits. */
static int prompt_key(unsigned event)
{
    switch (key_lookup(K_PROMPT, event, key_mods())) {
    case KID_YES: return prompt_choose(PROMPT_QUIT);
    case KID_NO:
    case KID_ESC: return prompt_choose(PROMPT_STAY);
    case KID_PICK: return prompt_choose(prompt_btn);
    case KID_LEFT:
    case KID_RIGHT:
    case KID_TAB:
    case KID_BTAB: prompt_btn = !prompt_btn; break;
    default: break;
    }
    return QUIT_NONE;
}

/* Runs one overview binding. Returns QUIT_ESC when it quits. */
static int run_binding(int id)
{
    int at = ovw_selected();

    if (help_open) {
        if (id == KID_HELP || id == KID_ESC) help_open = 0;
        return QUIT_NONE;
    }
    switch (id) {
    case KID_UP: select_channel(at - 1); break;
    case KID_DOWN: select_channel(at + 1); break;
    case KID_CH_PREV: select_channel((at + OVW_CHANNELS - 1) % OVW_CHANNELS); break;
    case KID_CH_NEXT: select_channel((at + 1) % OVW_CHANNELS); break;
    case KID_TAB:
    case KID_BTAB: ovw_set_focus(!ovw_focus()); break;
    case KID_LEFT: step_value(-1); break;
    case KID_RIGHT: step_value(1); break;
    case KID_OPEN:
    case KID_VIEW: open_channel(at); break;
    case KID_HELP:
        piano_release();
        help_open = 1;
        break;
    case KID_ESC:
        if (check_mode && !quit_allowed) return QUIT_NONE;
        if (!edited()) return QUIT_ESC;
        piano_release();
        prompt_open = 1;
        prompt_btn = PROMPT_STAY;
        break;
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
        *acted = 1;
        if (piano_event(view == VIEW_CHANNEL ? ed.part : ovw_selected(), !overlay_open(), event)) continue;
        if (prompt_open) {
            if (prompt_key(event) == QUIT_ESC) quit = QUIT_ESC;
            continue;
        }
        if (view == VIEW_CHANNEL) {
            channel_action(editor_event(&ed, event));
            continue;
        }
        id = key_lookup(help_open ? K_HELP : K_OVERVIEW, event, key_mods());
        if (id == 0) continue;
        if (run_binding(id) == QUIT_ESC) quit = QUIT_ESC;
    }
    return quit;
}

/* A press of the left button at cell (x, y) in the channel view: the help turns its page, or closes when the click is
   outside it; otherwise the editor takes the click, and a bar pressed is dragged while the button stays down. */
static void press_channel(int x, int y)
{
    if (ed.help) {
        editor_help(&ed, chan_help_hit(x, y) ? 3 - ed.help : 0);
        return;
    }
    chan_hit(&ed, x, y, &drag_hit);
    channel_action(editor_press(&ed, &drag_hit, x));
    drag_x = x;
}

/* A press of the left button at cell (x, y) in the overview. Returns QUIT_ESC when it picks Quit on the prompt. */
static int press_overview(int x, int y)
{
    ovw_hit_t hit;
    int button;

    if (prompt_open) {
        button = prompt_hit(x, y);
        return button == PROMPT_QUIT || button == PROMPT_STAY ? prompt_choose(button) : QUIT_NONE;
    }
    if (help_open) {
        if (!help_hit(x, y)) help_open = 0;
        return QUIT_NONE;
    }
    if (ovw_hit(x, y, &hit) == OVW_HIT_NONE) return QUIT_NONE;
    select_channel(hit.chan);
    if (hit.kind != OVW_HIT_ROW) {
        click_chan = -1;
    } else if (hit.chan == click_chan && !clock_elapsed(click_tick, DOUBLE_CLICK_TICKS)) {
        open_channel(hit.chan);
        return QUIT_NONE;
    } else {
        click_chan = hit.chan;
        click_tick = clock_now();
    }
    if (hit.kind == OVW_HIT_BAR) {
        ovw_set_focus(FOCUS_VOLUME);
        set_volume(hit.chan, hit.value);
        drag_chan = hit.chan;
        drag_column = hit.column;
    } else if (hit.kind == OVW_HIT_POSITION) {
        ovw_set_focus(FOCUS_POSITION);
        set_position(hit.chan, hit.value == 'L' ? PAN_LEFT : (hit.value == 'R' ? PAN_RIGHT : PAN_CENTRE));
    }
    return QUIT_NONE;
}

/* The held button moves along a bar it was pressed on: only a new column sets the volume. */
static void drag_volume(int x)
{
    int column;
    int value;

    ovw_bar_at(x, &column, &value);
    if (column == drag_column) return;
    drag_column = column;
    set_volume(drag_chan, value);
}

/* Reads the mouse once. Returns 1 when it did something; `*quit` is QUIT_ESC when it answered the prompt with Quit. */
static int mouse_pass(int *quit)
{
    int x;
    int y;
    int down;
    int acted = 0;

    if (!have_mouse) return 0;
    down = mouse_read(&x, &y) & 1;
    if (down && !button_was_down) {
        if (view == VIEW_CHANNEL) press_channel(x, y);
        else *quit = press_overview(x, y);
        acted = 1;
    } else if (down && view == VIEW_OVERVIEW && drag_chan >= 0 && !help_open && !prompt_open) {
        drag_volume(x);
        acted = 1;
    } else if (down && view == VIEW_CHANNEL && drag_hit.kind == SH_BAR && !ed.help && x != drag_x) {
        editor_bar(&ed, drag_hit.k, drag_hit.key, drag_hit.bx, drag_hit.bw, x, 1);
        drag_x = x;
        acted = 1;
    }
    if (!down) {
        drag_chan = -1;
        drag_hit.kind = SH_NONE;
    }
    button_was_down = down;
    return acted;
}

/* Draws the overview, or the help over it, if what it shows differs from what was last shown. */
static void show_overview(void)
{
    const HelpRow *rows;
    int rows_count;

    ovw_fill(&now);
    if (have_shown && help_open == help_shown && prompt_open == prompt_shown && prompt_btn == prompt_btn_shown &&
        !ovw_differs(&now, &shown)) {
        return;
    }
    if (prompt_open) {
        ovw_draw(&now, NULL, ui_yield);
        prompt_draw(prompt_btn, ui_yield);
    } else if (help_open) {
        rows = key_help(K_OVERVIEW, &rows_count);
        ovw_draw(&now, NULL, ui_yield);
        help_draw(OVW_HELP_TITLE, rows, rows_count, ui_yield);
    } else {
        ovw_draw(&now, have_shown && !help_shown && !prompt_shown ? &shown : NULL, ui_yield);
    }
    video_flush(ui_yield);
    shown = now;
    help_shown = help_open;
    prompt_shown = prompt_open;
    prompt_btn_shown = prompt_btn;
    have_shown = 1;
}

/* Draws the parts of the channel view that differ from what was last shown (all of it, with the help over it, when the
   help is open). */
static void show_channel(void)
{
    ed.piano = piano_held();
    if (ed_have_shown && chan_parts(&ed_shown, &ed) == 0) return;
    chan_draw(&ed, ed_have_shown ? &ed_shown : NULL, ui_yield);
    video_flush(ui_yield);
    ed_shown = ed;
    ed_have_shown = 1;
}

int ui_pass(void)
{
    unsigned long tick;
    int quit;
    int acted = 0;

    if (isr_break_seen()) return QUIT_INTERRUPTED;
    quit = drain_keys(&acted);
    if (quit != QUIT_NONE) return quit;
    if (mouse_pass(&quit)) acted = 1;
    if (quit != QUIT_NONE) return quit;

    tick = clock_now();
    if ((view == VIEW_CHANNEL ? ed_have_shown : have_shown) && !acted && tick == checked_at) return QUIT_NONE;
    checked_at = tick;
    if (view == VIEW_CHANNEL) show_channel();
    else show_overview();
    return QUIT_NONE;
}
