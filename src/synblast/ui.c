/* SPDX-License-Identifier: MIT */
#include <stddef.h>
#include <string.h>
#include "ui.h"
#include "../common/clock.h"
#include "../common/isr.h"
#include "../common/parse.h"
#include "bank.h"
#include "editor.h"
#include "engine.h"
#include "fm.h"
#include "input.h"
#include "kbd.h"
#include "keys.h"
#include "meter.h"
#include "mouse.h"
#include "screens.h"
#include "undo.h"
#include "video.h"

#define CC_VOLUME 7
#define CC_PAN 10
#define PAN_LEFT 0
#define PAN_CENTRE 64
#define PAN_RIGHT 127
#define DOUBLE_CLICK_TICKS 9   /* two clicks on a row this close (about half a second) are a double-click */
#define BUTTON_LEFT 1          /* mouse_read's bits */
#define BUTTON_RIGHT 2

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
static int right_was_down;
static int drag_chan;        /* the channel whose volume bar a held button drags, or -1 */
static int drag_column;      /* the bar's cell the drag last set */
static int view;
static Editor ed;            /* the channel view's editor, valid while view is VIEW_CHANNEL */
static Editor ed_shown;
static int ed_have_shown;
static SynthHit drag_hit;    /* the channel view's bar or crossfader a held button drags (SH_BAR, SH_FADER), or SH_NONE */
static int drag_x;           /* the cell the drag last set */
static int drag_layer;       /* the layer and the drum that bar belongs to: selecting another ends the drag */
static int drag_key;
static int click_chan = -1;  /* the overview row last clicked, for a double-click, or -1 */
static unsigned long click_tick;
static int follow_due;       /* a pick or a switch changed what the channel on screen plays, which the editor has yet to
                                follow */
static unsigned last_make;  /* the last make with no break since, whatever took it: a repeat of it is typematic */
static int repeat;          /* the key event being taken is one */

static int list_up;          /* the sound list is open over `view` */
static struct {
    int part;                  /* the channel the list is on */
    program_t program;         /* its normal side's program and slot when the list opened */
    slot_t slot;
    unsigned char drums;       /* the side that played then, and that side's mutes and crossfader */
    unsigned char mute, xfade;
    unsigned char has_kit;     /* a pick under the list has replaced the drum side's kit: */
    kit_ref_t kit;             /* the one found, edits included, for Esc */
} found;
static list_state_t list_now;
static list_state_t list_shown;
static int list_have_shown;
static int list_by_click;    /* a click opened the list: a press within the double-click time of that one is ignored */
static unsigned long list_opened_tick;
static int list_click = -1;  /* the program last clicked in the list, for a double-click, or -1 */
static unsigned long list_click_tick;

/* Notes that what channel `part` plays is about to change, so that a view of it follows once it has. */
static void follow_later(int part)
{
    if (view == VIEW_CHANNEL && part == ed.part) follow_due = 1;
}

/* engine_on_pick, on the MIDI path too: a change of program is an undo step of its own, but for the sound list's channel,
   whose moves are one step when the list is kept and none when it is cancelled. */
static void record_pick(int part, const program_t *before, slot_t from)
{
    if (list_up && part == found.part) return;
    undo_pick(part, before, from);
    follow_later(part);
}

/* engine_on_kit, on the MIDI path too: a change of kit is an undo step of its own, but for the sound list's channel, where
   the list keeps the first kit replaced under it, the one it found, and frees those its later moves replace. */
static void record_kit(int part, kit_ref_t before)
{
    if (!list_up || part != found.part) {
        undo_kit(part, before);
        follow_later(part);
    } else if (found.has_kit) {
        engine_free_kit(&before);
    } else {
        found.kit = before;
        found.has_kit = 1;
    }
}

static void on_switch(int part);

/* Brings the channel view up to a pick or a switch of its channel. A held button's drag ends: the bar under the pointer
   may be gone. */
static void follow(void)
{
    if (!follow_due) return;
    follow_due = 0;
    editor_follow(&ed);
    drag_hit.kind = SH_NONE;
}

void ui_open(int route, unsigned port, int check, int mouse, int notice)
{
    int x;
    int y;
    int buttons;

    check_mode = check;
    ovw_open(route, port, check, notice);
    view = VIEW_OVERVIEW;
    drag_chan = -1;
    drag_hit.kind = SH_NONE;
    engine_on_pick = record_pick;
    engine_on_kit = record_kit;
    engine_on_switch = on_switch;
    have_mouse = mouse;
    if (have_mouse) {
        buttons = mouse_read(&x, &y);
        button_was_down = buttons & BUTTON_LEFT;
        right_was_down = buttons & BUTTON_RIGHT;
        video_set_pointer_hide(mouse_pause, mouse_resume);
        mouse_show();
    }
}

void ui_close(void)
{
    if (found.has_kit) engine_free_kit(&found.kit);
    found.has_kit = 0;
    list_up = 0;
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

/* Mutes layer `k` (0 or 1) of the channel, or unmutes it. */
static void toggle_mute(int part, int k)
{
    engine_part_t cur;

    engine_part_state(part, &cur);
    set_controller(part, CC_MUTE1 + k, (cur.mute >> k & 1) ? 0 : 127);
}

/* The crossfader to the value of cell `cell` of its line. */
static void set_fader(int part, int cell)
{
    engine_part_t cur;
    int value = chan_fader_value(cell);

    engine_part_state(part, &cur);
    if (cur.xfade != value) set_controller(part, CC_XFADE, value);
}

/* Left or Right on the focused crossfader: the handle one cell over, from wherever MIDI or the hand last left it. */
static void step_fader(int part, int dir)
{
    engine_part_t cur;

    engine_part_state(part, &cur);
    set_fader(part, chan_fader_cell(cur.xfade) + dir);
}

/* The program `dir` along from channel `part`'s. On drums a step of one goes to the next filled kit slot that way, and a
   longer one only to a slot that is filled. With none there the channel keeps what it has: a pick of the slot it is on
   would put the factory sound back over its edits. */
static void step_program(int part, int dir)
{
    engine_part_t cur;
    int number;

    engine_part_state(part, &cur);
    number = cur.drums && (dir == 1 || dir == -1) ? bank_kit_next(cur.bank, cur.number, dir) : (int)cur.number + dir;
    if (number == cur.number || number < 0 || number >= BANK_PROGRAMS) return;
    if (!cur.drums || bank_kit(cur.bank, number) != NULL) engine_pick(part, cur.bank, number);
}

/* The same number in the bank before or after on channel `part`, and nothing when there is none. */
static void step_bank(int part, int dir)
{
    engine_part_t cur;
    int bank;

    engine_part_state(part, &cur);
    bank = bank_next(cur.bank, dir);
    if (bank != cur.bank) engine_pick(part, bank, cur.number);
}

/* Left or Right on the focused field: the bank, program or volume one step, or the position one letter toward L or R. */
static void step_value(int dir)
{
    int part = ovw_selected();
    int focus = ovw_focus();
    engine_part_t cur;
    int vol;

    engine_part_state(part, &cur);
    if (focus == OVW_FOCUS_BANK) {
        step_bank(part, dir);
    } else if (focus == OVW_FOCUS_PROGRAM) {
        step_program(part, dir);
    } else if (focus == OVW_FOCUS_VOLUME) {
        vol = (int)cur.vol + dir;
        if (vol >= 0 && vol <= OVW_VOLUME_MAX) set_volume(part, vol);
    } else if (dir < 0) {
        set_position(part, cur.pan == 'R' ? PAN_CENTRE : PAN_LEFT);
    } else {
        set_position(part, cur.pan == 'L' ? PAN_CENTRE : PAN_RIGHT);
    }
}

/* Brings the channel view's Editor up to the channel's controllers and the program's or kit's slot, which it holds for
   drawing. */
static void fill_channel(void)
{
    engine_part_t cur;

    engine_part_state(ed.part, &cur);
    ed.xfade = cur.xfade;
    ed.mute = cur.mute;
    ed.piano = piano_held();
    if (ed.drums) {   /* the side that plays is the kit's */
        ed.slot.bank = cur.bank;
        ed.slot.number = cur.number;
        ed.edited = engine_drum_edited(ed.part, ed.key);
        piano_drum_names(ed.part, ed.piano, ed.drum_names);
    } else {
        ed.edited = engine_normal_slot(ed.part, &ed.slot);
    }
}

/* F4, and a click on its hint: the whole chip's tremolo and vibrato depth, which is no program's and no undo step. */
static void toggle_depth(void)
{
    fm_set_deep(!fm_deep());
}

/* The F4 key, in every view: a held key switches once. */
static void depth_key(void)
{
    if (!repeat) toggle_depth();
}

/* F5, and a click on its hint: the other side of channel `part` plays, its drums or its program. The piano's held keys
   are let go first, and the change goes as CC 83 does. */
static void toggle_drums(int part)
{
    engine_part_t cur;

    piano_release();
    engine_part_state(part, &cur);
    set_controller(part, CC_DRUMS, cur.drums ? 0 : 127);
}

/* The F5 key, in either view: a held key switches once. */
static void drums_key(int part)
{
    if (!repeat) toggle_drums(part);
}

/* Opens the sound list on the selected channel, over the view showing. It changes nothing, and a held piano key keeps
   sounding. Any drag ends: a bar still held would edit the program under the list and write the old one back. */
static void open_list(int by_click)
{
    engine_part_t cur;

    found.part = view == VIEW_CHANNEL ? ed.part : ovw_selected();
    engine_part_state(found.part, &cur);
    found.program = *engine_program(found.part);
    engine_normal_slot(found.part, &found.slot);
    found.drums = cur.drums;
    found.has_kit = 0;
    found.mute = cur.mute;
    found.xfade = cur.xfade;
    if (view == VIEW_CHANNEL) fill_channel();
    list_open(found.part, view == VIEW_CHANNEL);
    list_up = 1;
    list_have_shown = 0;
    list_by_click = by_click;
    list_opened_tick = clock_now();
    list_click = -1;
    drag_chan = -1;
    drag_hit.kind = SH_NONE;
    click_chan = -1;
}

/* Gives the side the sound list found its mutes and crossfader back, through the controllers while it plays, as a hand's
   do. The other side's are left alone. */
static void restore_mix(void)
{
    engine_part_t cur;
    int part = found.part;
    int k;

    engine_part_state(part, &cur);
    if (cur.drums != found.drums) {
        engine_restore_idle_mix(part, found.mute, found.xfade);
        return;
    }
    if (cur.xfade != found.xfade) set_controller(part, CC_XFADE, found.xfade);
    for (k = 0; k < LAYERS; k++) {
        if ((cur.mute ^ found.mute) >> k & 1) set_controller(part, CC_MUTE1 + k, (found.mute >> k & 1) ? 127 : 0);
    }
}

/* Whether keeping the kit the list moved to loses the one it found: that one is in another slot than the channel's now, or
   it was edited. Coming back to an unedited kit changes nothing. */
static int kit_replaced(int part)
{
    engine_part_t cur;

    engine_part_state(part, &cur);
    return found.kit.own != NULL || cur.bank != found.kit.slot.bank || cur.number != found.kit.slot.number;
}

/* Closes the sound list. `keep` records one undo step for what is no longer as found: the normal side's program or slot, or
   the drum side's kit, which the step takes over, edits included. Otherwise the list is cancelled: that program and slot
   return, and the kit a pick replaced, then the crossfader and mutes; a kit list that never moved touches nothing. The
   view underneath then follows the program once, and is drawn again. */
static void close_list(int keep)
{
    int part = found.part;
    slot_t slot;
    int moved;

    engine_normal_slot(part, &slot);
    moved = slot.bank != found.slot.bank || slot.number != found.slot.number ||
            memcmp(engine_program(part), &found.program, sizeof found.program) != 0;
    if (keep) {
        if (moved) undo_pick(part, &found.program, found.slot);
        if (found.has_kit && kit_replaced(part)) {
            undo_kit(part, found.kit);
            found.has_kit = 0;
        }
    } else {
        /* The sounds first: they clear the mutes and centre the crossfader, and a one-layer one ignores some of them. */
        if (moved) engine_restore(part, &found.program, found.slot);
        if (found.has_kit) engine_restore_kit(part, &found.kit);
        if (!found.drums || found.has_kit) restore_mix();
    }
    if (found.has_kit) engine_free_kit(&found.kit);   /* after a restore, the kit the list had moved to */
    found.has_kit = 0;
    list_up = 0;
    if (view == VIEW_CHANNEL) {
        editor_follow(&ed);
        ed_have_shown = 0;
    } else {
        have_shown = 0;
    }
}

/* engine_on_switch, on the MIDI path too: a switch of the sound list's channel closes the list as Enter does, while the
   side it showed still plays. A view of the channel follows once the other side does. */
static void on_switch(int part)
{
    if (list_up && part == found.part) close_list(1);
    follow_later(part);
}

/* A key with the sound list open; every one but those of K_LIST does nothing. */
static void list_key(unsigned event)
{
    switch (key_lookup(K_LIST, event, key_mods())) {
    case KID_UP: step_program(found.part, -1); break;
    case KID_DOWN: step_program(found.part, 1); break;
    case KID_LEFT: step_program(found.part, -LIST_ROWS); break;
    case KID_RIGHT: step_program(found.part, LIST_ROWS); break;
    case KID_PGM_PREV: if (found.drums) step_program(found.part, -1); break;   /* the kit list's alone */
    case KID_PGM_NEXT: if (found.drums) step_program(found.part, 1); break;
    case KID_BANK_PREV: step_bank(found.part, -1); break;
    case KID_BANK_NEXT: step_bank(found.part, 1); break;
    case KID_PICK: close_list(1); return;
    case KID_ESC: close_list(0); return;
    case KID_DEPTH: depth_key(); return;
    default: return;
    }
    list_fill(&list_now);   /* so that keys queued together scroll the columns as they would one at a time */
}

/* A press of the left button at cell (x, y) with the sound list open: a click on a program moves to it and a double-click
   keeps it, and the bank's arrows, the columns' and "Esc Cancel" do what their keys do. Anywhere else does nothing, so
   that no click keeps or loses a program by accident. */
static void press_list(int x, int y)
{
    engine_part_t cur;
    int number;
    int hit;

    if (list_by_click && !clock_elapsed(list_opened_tick, DOUBLE_CLICK_TICKS)) return;
    if (!list_have_shown) return;
    hit = list_hit(&list_shown, x, y, &number);
    if (hit == LIST_HIT_CANCEL) {
        close_list(0);
        return;
    }
    if (hit == LIST_HIT_PROGRAM) {
        engine_part_state(found.part, &cur);
        /* MIDI may have changed the bank since the list was drawn, and a pick of an empty slot is one of slot 1. */
        if (number != cur.number && (!cur.drums || bank_kit(cur.bank, number) != NULL)) engine_pick(found.part, cur.bank, number);
        if (number == list_click && !clock_elapsed(list_click_tick, DOUBLE_CLICK_TICKS)) {
            close_list(1);
            return;
        }
        list_click = number;
        list_click_tick = clock_now();
    } else {
        list_click = -1;
        if (hit == LIST_HIT_BANK_PREV) step_bank(found.part, -1);
        else if (hit == LIST_HIT_BANK_NEXT) step_bank(found.part, 1);
        else if (hit == LIST_HIT_LEFT) step_program(found.part, -LIST_ROWS);
        else if (hit == LIST_HIT_RIGHT) step_program(found.part, LIST_ROWS);
    }
    list_fill(&list_now);
}

/* Moves the overview's selection. The piano's held keys are released first, on the channel they started on. */
static void select_channel(int channel)
{
    if (channel >= 0 && channel < OVW_CHANNELS && channel != ovw_selected()) piano_release();
    ovw_select(channel);
}

/* Opens channel `part` in the channel view, from its working program or, on drums, its drum. The piano's held keys are
   released first; no other note is touched. */
static void open_channel(int part)
{
    piano_release();
    editor_open(&ed, part, engine_program(part));
    editor_follow(&ed);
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

/* What an editor key or click asked of the view: leave, another channel (wrapping) loaded from what it plays, a
   mute, crossfader, program (on drums, kit) or bank step of this one, or the chip's depth. EA_LIST from the keyboard
   opens the sound list. */
static void channel_action(int act)
{
    int part;

    if (act == EA_OVERVIEW) {
        leave_channel();
    } else if (act == EA_PREV || act == EA_NEXT) {
        part = (ed.part + (act == EA_NEXT ? 1 : PARTS - 1)) % PARTS;
        piano_release();
        editor_goto(&ed, part);
        drag_hit.kind = SH_NONE;   /* a held button was dragging a bar or the crossfader of the other channel */
    } else if (act == EA_MUTE) {
        toggle_mute(ed.part, ed.layer);
    } else if (act == EA_FADE_LEFT || act == EA_FADE_RIGHT) {
        step_fader(ed.part, act == EA_FADE_LEFT ? -1 : 1);
    } else if (act == EA_PGM_PREV || act == EA_PGM_NEXT) {
        step_program(ed.part, act == EA_PGM_PREV ? -1 : 1);
    } else if (act == EA_BANK_PREV || act == EA_BANK_NEXT) {
        step_bank(ed.part, act == EA_BANK_PREV ? -1 : 1);
    } else if (act == EA_LIST) {
        open_list(0);
    } else if (act == EA_DEPTH) {
        depth_key();
    } else if (act == EA_DRUMS) {
        drums_key(ed.part);
    }
}

/* Does either side of any channel differ from what is picked on it? */
static int edited(void)
{
    engine_part_t cur;
    int part;

    for (part = 0; part < PARTS; part++) {
        engine_part_state(part, &cur);
        if (cur.unsaved) return 1;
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
    case KID_TAB: ovw_set_focus((ovw_focus() + 1) % OVW_FOCUS_COUNT); break;
    case KID_BTAB: ovw_set_focus((ovw_focus() + OVW_FOCUS_COUNT - 1) % OVW_FOCUS_COUNT); break;
    case KID_LEFT: step_value(-1); break;
    case KID_RIGHT: step_value(1); break;
    case KID_PGM_PREV: step_program(at, -1); break;
    case KID_PGM_NEXT: step_program(at, 1); break;
    case KID_BANK_PREV: step_bank(at, -1); break;
    case KID_BANK_NEXT: step_bank(at, 1); break;
    case KID_OPEN:
    case KID_VIEW: open_channel(at); break;
    case KID_LIST: open_list(0); break;
    case KID_DEPTH: depth_key(); break;
    case KID_DRUMS: drums_key(at); break;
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

/* One key event: the piano takes it (in the channel view of a drum channel, selecting the drum it plays), else the
   sound list, the quit prompt, the channel view's editor or the overview. Returns QUIT_ESC when it quits. */
static int take_key(unsigned event)
{
    int id;

    repeat = !(event & KBD_BREAK) && event == last_make;
    if (!(event & KBD_BREAK)) {
        last_make = event;
        ed.no_memory = 0;
    } else if ((event & ~KBD_BREAK) == last_make) {
        last_make = 0;
    }
    if (piano_event(view == VIEW_CHANNEL ? ed.part : ovw_selected(), !overlay_open(), event)) {
        /* The sound list's channel follows nothing while it is open. */
        if (view == VIEW_CHANNEL && !list_up && !repeat) editor_select_drum(&ed, piano_note(key_piano(event)));
        return QUIT_NONE;
    }
    if (list_up) {
        list_key(event);
        return QUIT_NONE;
    }
    if (prompt_open) return prompt_key(event);
    if (view == VIEW_CHANNEL) {
        channel_action(editor_event(&ed, event));
        return QUIT_NONE;
    }
    id = key_lookup(help_open ? K_HELP : K_OVERVIEW, event, key_mods());
    return id == 0 ? QUIT_NONE : run_binding(id);
}

/* Takes every queued key event, so a repeating key coalesces into one draw. `*acted` is set when one was a binding. */
static int drain_keys(int *acted)
{
    unsigned event;
    int quit = QUIT_NONE;

    while (kbd_next(&event)) {
        if (key_is_break(event)) return QUIT_INTERRUPTED;
        *acted = 1;
        if (take_key(event) == QUIT_ESC) quit = QUIT_ESC;
        follow();   /* the next key is for what this one may have picked or switched to */
    }
    return quit;
}

/* A press of the left button at cell (x, y) in the channel view: the help turns its page, or closes when the click is
   outside it; the program's name opens the sound list; otherwise the editor takes the click, and a bar or the crossfader
   pressed is dragged while the button stays down. */
static void press_channel(int x, int y)
{
    int act;

    if (ed.help) {
        editor_help(&ed, chan_help_hit(x, y) ? 3 - ed.help : 0);
        return;
    }
    chan_hit(&ed, x, y, &drag_hit);
    act = editor_press(&ed, &drag_hit, x);
    if (act == EA_LIST) {
        open_list(1);
        return;
    }
    channel_action(act);
    if (drag_hit.kind == SH_FADER) set_fader(ed.part, x - drag_hit.bx);
    drag_x = x;
    drag_layer = ed.layer;
    drag_key = ed.key;
}

/* A press of the right button at cell (x, y) in the channel view: on a layer's tab it mutes or unmutes that layer, and
   anywhere else, or with the help open, it does nothing. */
static void right_press_channel(int x, int y)
{
    SynthHit hit;

    if (ed.help) return;
    chan_hit(&ed, x, y, &hit);
    if (hit.kind == SH_LAYER) toggle_mute(ed.part, hit.k);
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
    if (hit.kind == OVW_HIT_DEPTH || hit.kind == OVW_HIT_DRUMS) {
        if (hit.kind == OVW_HIT_DEPTH) toggle_depth();
        else toggle_drums(ovw_selected());
        click_chan = -1;
        return QUIT_NONE;
    }
    select_channel(hit.chan);
    if (hit.kind == OVW_HIT_NAME) {
        open_list(1);
        return QUIT_NONE;
    }
    if (hit.kind == OVW_HIT_BAR || hit.kind == OVW_HIT_POSITION) {
        click_chan = -1;
    } else if (hit.chan == click_chan && !clock_elapsed(click_tick, DOUBLE_CLICK_TICKS)) {
        open_channel(hit.chan);
        return QUIT_NONE;
    } else {
        click_chan = hit.chan;
        click_tick = clock_now();
    }
    if (hit.kind == OVW_HIT_BANK) {
        ovw_set_focus(OVW_FOCUS_BANK);
    } else if (hit.kind == OVW_HIT_PROGRAM) {
        ovw_set_focus(OVW_FOCUS_PROGRAM);
    } else if (hit.kind == OVW_HIT_BAR) {
        ovw_set_focus(OVW_FOCUS_VOLUME);
        set_volume(hit.chan, hit.value);
        drag_chan = hit.chan;
        drag_column = hit.column;
    } else if (hit.kind == OVW_HIT_POSITION) {
        ovw_set_focus(OVW_FOCUS_POSITION);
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
    int buttons;
    int down;
    int right;
    int listed;
    int acted = 0;

    if (!have_mouse) return 0;
    buttons = mouse_read(&x, &y);
    down = buttons & BUTTON_LEFT;
    right = buttons & BUTTON_RIGHT;
    listed = list_up;
    if ((drag_hit.kind == SH_BAR && ed.layer != drag_layer) || ed.key != drag_key) drag_hit.kind = SH_NONE;
    if ((down && !button_was_down) || (right && !right_was_down)) ed.no_memory = 0;
    if (down && !button_was_down) {
        if (listed) press_list(x, y);
        else if (view == VIEW_CHANNEL) press_channel(x, y);
        else *quit = press_overview(x, y);
        acted = 1;
    } else if (down && view == VIEW_OVERVIEW && drag_chan >= 0 && !help_open && !prompt_open) {
        drag_volume(x);
        acted = 1;
    } else if (down && view == VIEW_CHANNEL && drag_hit.kind == SH_BAR && !ed.help && x != drag_x) {
        editor_bar(&ed, drag_hit.k, drag_hit.key, drag_hit.bx, drag_hit.bw, x, 1);
        drag_x = x;
        acted = 1;
    } else if (down && view == VIEW_CHANNEL && drag_hit.kind == SH_FADER && !ed.help && x != drag_x) {
        set_fader(ed.part, x - drag_hit.bx);
        drag_x = x;
        acted = 1;
    }
    if (right && !right_was_down && view == VIEW_CHANNEL && !listed && !list_up) {
        right_press_channel(x, y);
        acted = 1;
    }
    if (!down) {
        drag_chan = -1;
        drag_hit.kind = SH_NONE;
        editor_button_up();
    }
    button_was_down = down;
    right_was_down = right;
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
    fill_channel();
    if (ed_have_shown && chan_parts(&ed_shown, &ed) == 0) return;
    chan_draw(&ed, ed_have_shown ? &ed_shown : NULL, ui_yield);
    video_flush(ui_yield);
    ed_shown = ed;
    ed_have_shown = 1;
}

/* Draws the sound list if what it shows has changed. When it opens, the view under it is drawn once, then the window;
   after that the view is left as it was until the list closes, so MIDI cannot make it redraw. F4 alone changes a row of
   it: the overview's hints. */
static void show_list(void)
{
    int stale;   /* the overview's hints row under the list names a depth F4 has since switched */

    list_fill(&list_now);
    stale = list_have_shown && view == VIEW_OVERVIEW && now.deep != fm_deep();
    if (list_have_shown && !stale && !list_differs(&list_now, &list_shown)) return;
    if (!list_have_shown) {
        if (view == VIEW_CHANNEL) {
            chan_draw(&ed, NULL, ui_yield);
        } else {
            ovw_fill(&now);
            ovw_draw(&now, NULL, ui_yield);
        }
    }
    if (stale) {
        now.deep = fm_deep();
        ovw_draw_dimmed_hints(&now);
        ui_yield();
    }
    list_draw(&list_now, list_have_shown ? &list_shown : NULL, ui_yield);
    video_flush(ui_yield);
    list_shown = list_now;
    list_have_shown = 1;
}

int ui_pass(void)
{
    unsigned long tick;
    int quit;
    int drawn;
    int acted = 0;

    if (isr_break_seen()) return QUIT_INTERRUPTED;
    follow();   /* what MIDI picked or switched since the last pass, in the main loop or between the rows of a draw */
    quit = drain_keys(&acted);
    if (quit != QUIT_NONE) return quit;
    if (mouse_pass(&quit)) {
        follow();
        acted = 1;
    }
    if (quit != QUIT_NONE) return quit;

    tick = clock_now();
    drawn = list_up ? list_have_shown : view == VIEW_CHANNEL ? ed_have_shown : have_shown;
    if (drawn && !acted && tick == checked_at) return QUIT_NONE;
    checked_at = tick;
    if (list_up) show_list();
    else if (view == VIEW_CHANNEL) show_channel();
    else show_overview();
    return QUIT_NONE;
}
