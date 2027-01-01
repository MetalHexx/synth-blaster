/* SPDX-License-Identifier: MIT */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "version.h"
#include "../common/isr.h"
#include "../common/parse.h"
#include "bank.h"
#include "engine.h"
#include "fm.h"
#include "input.h"
#include "roles.h"
#include "screens.h"
#include "video.h"

#define WIDTH 79   /* the last of 80 columns is never drawn */

#define ROW_HEAD 0
#define ROW_COLUMNS 1
#define ROW_FIRST 2
#define ROW_VOICES (ROW_FIRST + OVW_CHANNELS + 1)
#define ROW_NOTICE 21
#define ROW_HINTS 23
#define ROW_KEYS 24    /* the piano strip */

#define COL_MARK 0
#define COL_NUMBER 1
#define COL_BANK 4
#define COL_PROGRAM 8
#define FIELD_CELLS 3       /* the bank's and the program number's */
#define COL_NAME 12
#define COL_EDITED 28       /* the selection's reverse video covers from the channel's number up to here */
#define COL_LAYERED 30
#define COL_FOUR 31
#define COL_LIGHT 35
#define COL_METER 37        /* FM_VOICES / 2 cells, two voices a cell */
#define COL_COUNT 46
#define COL_TOTAL_LABEL 4   /* the total row's label, its bar of FM_VOICES cells and its count */
#define COL_TOTAL 28
#define COL_TOTAL_COUNT 47
#define COL_BAR 50
#define COL_VALUE 67
#define COL_POSITION 71     /* seven cells: " L C R ", with brackets in the spaces beside the current letter */
#define COL_MUTED 78        /* the last column drawn, after the position: M when a layer is muted */

#define DEPTH_X 21          /* the F4 hint, after "F1 Help" and "F3 Sounds" */
#define DEPTH_CHECK_X 28    /* and after the /CHECK line */
#define DEPTH_CELLS 17      /* "F4 Depth: Shallow"; Deep is padded to it, so that what follows stays put */
#define DRUMS_X (DEPTH_X + DEPTH_CELLS + 2)               /* the F5 hint, after F4's */
#define DRUMS_CHECK_X (DEPTH_CHECK_X + DEPTH_CELLS + 2)
#define DRUMS_CELLS 13      /* "F5 Drums: Off"; On is padded to it */

#define BAR_CELLS 16
#define VOLUME_MAX OVW_VOLUME_MAX

static int input_kind;
static unsigned input_at;
static int check_mode;
static int notice_kind;
static int selected;
static int focus;

/* `s` at (x, y) on the black ground, cut off before the last column. */
static void put(int x, int y, const char *s, Role fg)
{
    char cut[WIDTH + 1];
    unsigned room;

    if (x >= WIDTH) return;
    room = WIDTH - x;
    if (strlen(s) > room) {
        memcpy(cut, s, room);
        cut[room] = '\0';
        s = cut;
    }
    scr_put(x, y, s, role(fg), role(R_GROUND));
}

/* `v` right-aligned in `width` cells, in `out` (width + 1 bytes). */
static void number(char *out, unsigned long v, unsigned width)
{
    unsigned i;

    out[width] = '\0';
    for (i = width; i-- > 0;) {
        if (v == 0 && i + 1 < width) {
            out[i] = ' ';
        } else {
            out[i] = (char)('0' + v % 10);
            v /= 10;
        }
    }
}

/* Row `y` blank across the columns the overview draws in. */
static void clear_row(int y)
{
    scr_fill(0, y, WIDTH, 1, ' ', role(R_TEXT), role(R_GROUND));
}

static void draw_head(const ovw_state_t *st)
{
    char text[48];
    int x = 1;

    clear_row(ROW_HEAD);
    sprintf(text, "SYNTH-BLASTER %.30s", st->version);
    put(x, ROW_HEAD, text, R_ACCENT);
    x += (int)strlen(text) + 2;
    put(x, ROW_HEAD, "OPL3", R_TEXT);
    x += 6;
    sprintf(text, "%s at %Xh", input_name(st->route), st->port);
    put(x, ROW_HEAD, text, R_TEXT);
    x += (int)strlen(text) + 2;
    put(x, ROW_HEAD, "Dropped", R_TEXT);
    x += 8;
    ultoa(st->dropped, text, 10);
    put(x, ROW_HEAD, text, R_VALUE);
    x += (int)strlen(text) + 2;
    put(x, ROW_HEAD, "Errors", R_TEXT);
    x += 7;
    ultoa(st->errors, text, 10);
    put(x, ROW_HEAD, text, R_VALUE);
}

static void draw_columns(void)
{
    clear_row(ROW_COLUMNS);
    put(COL_NUMBER, ROW_COLUMNS, "CH BNK PGM NAME", R_TEXT);
    put(COL_METER, ROW_COLUMNS, "VOICES", R_TEXT);
    put(COL_BAR, ROW_COLUMNS, "VOLUME", R_TEXT);
    put(COL_POSITION - 1, ROW_COLUMNS, "POSITION", R_TEXT);
}

/* The volume bar: a cell for each whole eighth of 0-127, then the remainder as a block of that height (a half block
   from four eighths, where the font holds no blocks), on a track of shade. */
static void draw_bar(int y, unsigned vol)
{
    unsigned full = vol >> 3;
    unsigned part = vol & 7;
    unsigned char tip = 0;

    scr_fill(COL_BAR, y, BAR_CELLS, 1, '\xB0', role(R_DIM), role(R_GROUND));
    if (full) scr_fill(COL_BAR, y, (int)full, 1, '\xDB', role(R_LIT), role(R_GROUND));
    if (part) {
        if (video_block_lines()) tip = VIDEO_BLOCK[part * 2 - 1];
        else if (part >= 4) tip = 0xDC;
    }
    if (tip) scr_fill(COL_BAR + (int)full, y, 1, 1, (char)tip, role(R_LIT), role(R_GROUND));
}

/* The position as " L C R ": the current letter in reverse video between brackets, which a focused field makes pointers
   turned in at it. */
static void draw_position(int y, unsigned char pan, int focused)
{
    int at = pan == 'L' ? 0 : (pan == 'R' ? 2 : 1);
    int x = COL_POSITION + 1 + at * 2;
    char letter[2];

    letter[0] = (char)(pan == 'L' || pan == 'R' ? pan : 'C');
    letter[1] = '\0';
    put(COL_POSITION, y, " L C R ", R_TEXT);
    scr_put(x - 1, y, focused ? "\x10" : "[", role(R_VALUE), role(R_GROUND));
    scr_put(x + 1, y, focused ? "\x11" : "]", role(R_VALUE), role(R_GROUND));
    scr_put(x, y, letter, role(R_FOCUSTEXT), role(focused ? R_FOCUS : R_SELECT));
}

/* A focused bank or program number: its cells from column x on the focus colour, between pointers turned in at them,
   which a mono view needs, its focus colour being the selection's. */
static void draw_focused_field(int x, int y)
{
    scr_put(x - 1, y, "\x10", role(R_FOCUSTEXT), role(R_SELECT));
    scr_paint(x, y, FIELD_CELLS, 1, role(R_FOCUSTEXT), role(R_FOCUS));
    scr_put(x + FIELD_CELLS, y, "\x11", role(R_FOCUSTEXT), role(R_SELECT));
}

/* The channel's voices: a full block for each two, then a left half block for an odd one. */
static void draw_meter(int y, unsigned voices)
{
    if (voices / 2) scr_fill(COL_METER, y, (int)(voices / 2), 1, '\xDB', role(R_BODY), role(R_GROUND));
    if (voices & 1) scr_put(COL_METER + (int)(voices / 2), y, "\xDD", role(R_BODY), role(R_GROUND));
}

static void draw_channel(const ovw_state_t *st, int i)
{
    const ovw_chan_t *c = &st->chan[i];
    int y = ROW_FIRST + i;
    int is_selected = i == st->selected;
    unsigned vol = c->vol > VOLUME_MAX ? VOLUME_MAX : c->vol;
    unsigned voices = c->voices > FM_VOICES ? FM_VOICES : c->voices;
    char text[8];
    char label[5];

    clear_row(y);
    if (is_selected) scr_put(COL_MARK, y, "\x10", role(R_ACCENT), role(R_GROUND));
    number(text, (unsigned long)i + 1, 2);
    put(COL_NUMBER, y, text, R_VALUE);
    bank_label(c->bank, label);
    put(COL_BANK, y, label, R_VALUE);
    number(text, (unsigned long)c->number + 1, FIELD_CELLS);
    put(COL_PROGRAM, y, text, R_VALUE);
    put(COL_NAME, y, c->name, R_VALUE);
    if (is_selected) {
        scr_paint(COL_NUMBER, y, COL_EDITED - COL_NUMBER, 1, role(R_FOCUSTEXT), role(R_SELECT));
        if (st->focus == OVW_FOCUS_BANK) draw_focused_field(COL_BANK, y);
        else if (st->focus == OVW_FOCUS_PROGRAM) draw_focused_field(COL_PROGRAM, y);
    }
    if (c->edited) put(COL_EDITED, y, "*", R_VALUE);
    if (c->drums) {
        put(COL_FOUR, y, "DRUM", R_BODY);
    } else {
        if (c->layered) put(COL_LAYERED, y, "\xF0", R_BODY);
        if (c->four) put(COL_FOUR, y, "4-OP", R_BODY);
    }
    if (c->active) scr_put(COL_LIGHT, y, "\x07", role(R_MIDI), role(R_GROUND));
    else scr_put(COL_LIGHT, y, "\x09", role(R_DIM), role(R_GROUND));
    draw_meter(y, voices);
    number(text, voices, 2);
    put(COL_COUNT, y, text, voices ? R_VALUE : R_DIM);
    draw_bar(y, vol);
    number(text, vol, 3);
    if (is_selected && st->focus == OVW_FOCUS_VOLUME) scr_put(COL_VALUE, y, text, role(R_FOCUSTEXT), role(R_FOCUS));
    else put(COL_VALUE, y, text, R_VALUE);
    draw_position(y, c->pan, is_selected && st->focus == OVW_FOCUS_POSITION);
    if (c->muted) put(COL_MUTED, y, "M", R_VALUE);
}

/* The voices in use as a bar of FM_VOICES segments, under the channels' own, then n/18. */
static void draw_voices(const ovw_state_t *st)
{
    unsigned n = st->voices > FM_VOICES ? FM_VOICES : st->voices;
    char text[16];

    clear_row(ROW_VOICES);
    put(COL_TOTAL_LABEL, ROW_VOICES, "Voices", R_TEXT);
    scr_fill(COL_TOTAL, ROW_VOICES, FM_VOICES, 1, '\xB0', role(R_DIM), role(R_GROUND));
    if (n) scr_fill(COL_TOTAL, ROW_VOICES, (int)n, 1, '\xDB', role(R_LIT), role(R_GROUND));
    sprintf(text, "%2u/%u", n, FM_VOICES);
    put(COL_TOTAL_COUNT, ROW_VOICES, text, R_VALUE);
}

static void draw_notice(const ovw_state_t *st)
{
    clear_row(ROW_NOTICE);
    if (st->notice == OVW_NOTICE_PASSED) {
        put(1, ROW_NOTICE, "The saved MPU-401 does not answer: playing from Sound Blaster MIDI.", R_TEXT);
    } else if (st->notice == OVW_NOTICE_UNSAVED) {
        put(1, ROW_NOTICE, "Could not save the input in SYNBLAST.CFG: SYNBLAST asks again next time.", R_TEXT);
    }
}

/* A key hint: the keys, then what they do. Returns the column after it, with two spaces. */
static int hint(int x, const char *keys, const char *what)
{
    put(x, ROW_HINTS, keys, R_VALUE);
    x += (int)strlen(keys) + 1;
    put(x, ROW_HINTS, what, R_TEXT);
    return x + (int)strlen(what) + 2;
}

/* Does the selected channel play a kit? */
static int on_drums(const ovw_state_t *st)
{
    return st->chan[st->selected].drums;
}

static void draw_hints(const ovw_state_t *st)
{
    const char *depth = st->deep ? "Depth: Deep   " : "Depth: Shallow";
    const char *drums = on_drums(st) ? "Drums: On " : "Drums: Off";
    int x = 1;

    clear_row(ROW_HINTS);
    if (st->check) {
        put(x, ROW_HINTS, "/CHECK: reporting on COM1", R_TEXT);
        x = hint(DEPTH_CHECK_X, "F4", depth);
        hint(x, "F5", drums);
        return;
    }
    x = hint(x, "F1", "Help");
    x = hint(x, "F3", "Sounds");
    x = hint(x, "F4", depth);
    x = hint(x, "F5", drums);
    hint(x, "Esc", "Quit");
}

static void draw_piano(const ovw_state_t *st)
{
    clear_row(ROW_KEYS);
    piano_draw(ROW_KEYS, st->piano, st->octave, on_drums(st) ? st->drum_names : NULL);
}

static void draw_row(const ovw_state_t *st, int y)
{
    if (y == ROW_HEAD) draw_head(st);
    else if (y == ROW_COLUMNS) draw_columns();
    else if (y >= ROW_FIRST && y < ROW_FIRST + OVW_CHANNELS) draw_channel(st, y - ROW_FIRST);
    else if (y == ROW_VOICES) draw_voices(st);
    else if (y == ROW_NOTICE) draw_notice(st);
    else if (y == ROW_HINTS) draw_hints(st);
    else if (y == ROW_KEYS) draw_piano(st);
    else clear_row(y);
}

/* Does row `y` draw differently in `st` than in `was`? Only the rows that depend on a field can. */
static int row_differs(const ovw_state_t *st, const ovw_state_t *was, int y)
{
    int i;

    if (y == ROW_HEAD) {
        return st->version != was->version || st->route != was->route || st->port != was->port || st->dropped != was->dropped ||
               st->errors != was->errors;
    }
    if (y >= ROW_FIRST && y < ROW_FIRST + OVW_CHANNELS) {
        i = y - ROW_FIRST;
        if (memcmp(&st->chan[i], &was->chan[i], sizeof st->chan[i]) != 0) return 1;
        if (st->selected != was->selected && (i == st->selected || i == was->selected)) return 1;
        return i == st->selected && st->focus != was->focus;
    }
    if (y == ROW_VOICES) return st->voices != was->voices;
    if (y == ROW_NOTICE) return st->notice != was->notice;
    if (y == ROW_HINTS) return st->check != was->check || st->deep != was->deep || on_drums(st) != on_drums(was);
    if (y == ROW_KEYS) {
        return st->piano != was->piano || st->octave != was->octave || on_drums(st) != on_drums(was) ||
               strcmp(st->drum_names, was->drum_names) != 0;
    }
    return 0;
}

void ovw_open(int route, unsigned port, int check, int notice)
{
    input_kind = route;
    input_at = port;
    check_mode = check;
    notice_kind = notice;
    selected = 0;
    focus = OVW_FOCUS_PROGRAM;
}

int ovw_selected(void)
{
    return selected;
}

void ovw_select(int channel)
{
    selected = channel < 0 ? 0 : (channel >= OVW_CHANNELS ? OVW_CHANNELS - 1 : channel);
}

int ovw_focus(void)
{
    return focus;
}

void ovw_set_focus(int f)
{
    focus = f < 0 ? 0 : (f >= OVW_FOCUS_COUNT ? OVW_FOCUS_COUNT - 1 : f);
}

void ovw_bar_at(int x, int *column, int *value)
{
    int at = x < COL_BAR ? 0 : (x >= COL_BAR + BAR_CELLS ? BAR_CELLS - 1 : x - COL_BAR);
    int span = BAR_CELLS - 1;

    *column = at;
    *value = (int)((2L * at * VOLUME_MAX + span) / (2L * span));
}

int ovw_hit(int x, int y, ovw_hit_t *hit)
{
    int offset = x - (COL_POSITION + 1);
    int depth_x = check_mode ? DEPTH_CHECK_X : DEPTH_X;
    int drums_x = check_mode ? DRUMS_CHECK_X : DRUMS_X;

    hit->kind = OVW_HIT_NONE;
    hit->chan = 0;
    hit->column = 0;
    hit->value = 0;
    if (y == ROW_HINTS && x >= depth_x && x < depth_x + DEPTH_CELLS) return hit->kind = OVW_HIT_DEPTH;
    if (y == ROW_HINTS && x >= drums_x && x < drums_x + DRUMS_CELLS) return hit->kind = OVW_HIT_DRUMS;
    if (y < ROW_FIRST || y >= ROW_FIRST + OVW_CHANNELS || x < 0 || x >= WIDTH) return OVW_HIT_NONE;
    hit->chan = y - ROW_FIRST;
    hit->kind = OVW_HIT_ROW;
    if (x >= COL_BANK && x < COL_BANK + FIELD_CELLS) {
        hit->kind = OVW_HIT_BANK;
    } else if (x >= COL_PROGRAM && x < COL_PROGRAM + FIELD_CELLS) {
        hit->kind = OVW_HIT_PROGRAM;
    } else if (x >= COL_NAME && x < COL_EDITED) {
        hit->kind = OVW_HIT_NAME;
    } else if (x >= COL_BAR && x < COL_BAR + BAR_CELLS) {
        hit->kind = OVW_HIT_BAR;
        ovw_bar_at(x, &hit->column, &hit->value);
    } else if (offset >= 0 && offset <= 4 && offset % 2 == 0) {
        hit->kind = OVW_HIT_POSITION;
        hit->value = offset == 0 ? 'L' : (offset == 2 ? 'C' : 'R');
    }
    return hit->kind;
}

void ovw_fill(ovw_state_t *st)
{
    engine_part_t part;
    ovw_chan_t *c;
    unsigned shape;
    int i;

    st->version = SYNBLAST_VERSION;
    st->route = input_kind;
    st->port = input_at;
    st->dropped = ring_overruns();
    st->errors = parse_errors();
    st->voices = engine_voices_used();
    st->check = check_mode;
    st->notice = notice_kind;
    st->selected = selected;
    st->focus = focus;
    st->deep = fm_deep();
    st->piano = piano_held();
    st->octave = engine_program(selected)->octave;
    for (i = 0; i < OVW_CHANNELS; i++) {
        c = &st->chan[i];
        engine_part_state(i, &part);
        c->vol = part.vol;
        c->pan = part.pan;
        c->drums = part.drums;
        c->muted = part.mute != 0;
        c->bank = part.bank;
        c->number = part.number;
        c->edited = part.edited;
        c->voices = (unsigned char)engine_part_voices(i);
        c->active = c->voices > 0;
        shape = part.drums ? 0 : program_shape(engine_program(i));   /* the marks are a program's: a kit's row has none */
        c->four = (shape & (SHAPE_FOUR | SHAPE_FOUR << 1)) != 0;
        c->layered = (shape & SHAPE_LAYERED) != 0;
        strncpy(c->name, part.drums ? engine_kit(i)->name : engine_program(i)->name, sizeof c->name - 1);
        c->name[sizeof c->name - 1] = '\0';
    }
    st->drum_names[0] = '\0';
    if (on_drums(st)) piano_drum_names(selected, st->piano, st->drum_names);
}

int ovw_differs(const ovw_state_t *a, const ovw_state_t *b)
{
    int y;

    for (y = 0; y < VIDEO_ROWS; y++) {
        if (row_differs(a, b, y)) return 1;
    }
    return 0;
}

void ovw_draw_dimmed_hints(const ovw_state_t *st)
{
    draw_hints(st);
    scr_paint(0, ROW_HINTS, WIDTH, 1, role(R_DIM), role(R_GROUND));
}

void ovw_draw(const ovw_state_t *st, const ovw_state_t *shown, void (*yield)(void))
{
    int y;

    for (y = 0; y < VIDEO_ROWS; y++) {
        if (shown && !row_differs(st, shown, y)) continue;
        draw_row(st, y);
        if (yield) yield();
    }
}
