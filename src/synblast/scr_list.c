/* The sound list: a window over either view holding a bank between two arrows and 48 of its programs, three columns of
   the eight that 128 programs make, or on a drum channel the bank's kits, each at its slot's place. The selection is the
   channel's own program or kit, read from the engine, so a program change over MIDI moves it.
   SPDX-License-Identifier: MIT */
#include <stddef.h>
#include <stdio.h>
#include <string.h>

#include "bank.h"
#include "editor.h"
#include "engine.h"
#include "roles.h"
#include "screens.h"
#include "video.h"

#define WIDTH 79              /* the last of 80 columns is never drawn */
#define COLUMNS 3             /* the columns shown */
#define LAST_FIRST (BANK_PROGRAMS / LIST_ROWS - COLUMNS)
#define CELL_X 7
#define CELL_W 22             /* a space, the number in three, a space, the name in 16, a space */
#define ROW_BANK 2
#define ROW_RULE_TOP 3
#define ROW_FIRST 4
#define ROW_ARROWS (ROW_FIRST + 8)
#define ROW_RULE_BOTTOM (ROW_FIRST + LIST_ROWS)
#define ROW_HINTS 21
#define ROW_KEYS 24           /* the piano strip */

#define BANK_LABEL_X 8
#define BANK_PREV_X 13
#define BANK_NAME_X 15
#define BANK_NAME_W 20
#define BANK_NEXT_X 36
#define RANGE_END_X 71        /* the last column of "17 to 64 of 128" */
#define RANGE_W 16
#define LEFT_X 6              /* row ROW_ARROWS: there are programs to the left */
#define RIGHT_X 73
#define HINTS_X 8

static const Win LIST_WIN = {5, 1, 74, 22};

/* The key row's hints, keys then what they do; the last, Esc, is a button too. */
static const char *const HINTS[][2] = {
    {"Arrows", "Move"}, {"Ctrl+PgUp PgDn", "Bank"}, {"Enter", "Keep"}, {"Esc", "Cancel"}
};
#define HINT_COUNT ((int)(sizeof HINTS / sizeof HINTS[0]))

static int list_part;
static int over_channel;
static int first;             /* the first column shown */

static void put(int x, int y, const char *s, Role fg)
{
    scr_put(x, y, s, role(fg), role(R_WINDOW));
}

static void step(void (*yield)(void))
{
    if (yield) yield();
}

void list_open(int part, int channel_view)
{
    engine_part_t cur;

    engine_part_state(part, &cur);
    list_part = part;
    over_channel = channel_view;
    first = (int)cur.number / LIST_ROWS - (COLUMNS - 1);
    if (first < 0) first = 0;
}

void list_fill(list_state_t *st)
{
    engine_part_t cur;
    int column;

    engine_part_state(list_part, &cur);
    column = cur.number / LIST_ROWS;
    if (column < first) first = column;
    else if (column >= first + COLUMNS) first = column - (COLUMNS - 1);
    st->part = list_part;
    st->bank = cur.bank;
    st->number = cur.number;
    st->first = (unsigned char)first;
    st->piano = piano_held();
    st->octave = engine_program(list_part)->octave;
    st->channel_view = (unsigned char)over_channel;
    st->drums = cur.drums;
    st->pitch = (unsigned char)(over_channel && cur.drums ? editor_drum_pitch(list_part) : 0);
    st->drum_names[0] = '\0';
    if (cur.drums) piano_drum_names(list_part, st->piano, st->drum_names);
}

int list_differs(const list_state_t *a, const list_state_t *b)
{
    return a->bank != b->bank || a->number != b->number || a->first != b->first || a->piano != b->piano ||
           a->octave != b->octave || a->drums != b->drums || a->pitch != b->pitch ||
           strcmp(a->drum_names, b->drum_names) != 0;
}

/* Row 2: the bank between its arrows, and which of its programs show. */
static void bank_row(const list_state_t *st)
{
    char label[5];
    char name[48];
    char text[48];

    put(BANK_LABEL_X, ROW_BANK, "Bank", R_TEXT);
    put(BANK_PREV_X, ROW_BANK, "\x11", R_ACCENT);
    bank_label(st->bank, label);
    sprintf(name, "%s %.40s", label, bank_name(st->bank));
    sprintf(text, "%-*.*s", BANK_NAME_W, BANK_NAME_W, name);
    put(BANK_NAME_X, ROW_BANK, text, R_VALUE);
    put(BANK_NEXT_X, ROW_BANK, "\x10", R_ACCENT);
    sprintf(name, "%d to %d of %d", st->first * LIST_ROWS + 1, (st->first + COLUMNS) * LIST_ROWS, BANK_PROGRAMS);
    sprintf(text, "%*s", RANGE_W, name);
    put(RANGE_END_X - (RANGE_W - 1), ROW_BANK, text, R_TEXT);
}

/* The cell of program or kit slot `number`, which must be in a column shown, the selected one on the focus colour. An
   empty kit slot's is blank. */
static void cell(const list_state_t *st, int number)
{
    int selected = number == st->number;
    const kit_t *kit = st->drums ? bank_kit(st->bank, number) : NULL;
    char name[17];
    char text[CELL_W + 1];

    if (!st->drums) {
        _fmemcpy(name, bank_program(st->bank, number)->name, sizeof name);
        sprintf(text, " %3d %-16.16s ", number + 1, name);
    } else if (kit != NULL) {
        sprintf(text, " %3d %-16.16s ", number + 1, kit->name);
    } else {
        sprintf(text, "%*s", CELL_W, "");
    }
    scr_put(CELL_X + (number / LIST_ROWS - st->first) * CELL_W, ROW_FIRST + number % LIST_ROWS, text,
            role(selected ? R_FOCUSTEXT : R_VALUE), role(selected ? R_FOCUS : R_WINDOW));
}

/* Row `r` of the columns, and on the middle row the arrows to the programs beside them. */
static void program_row(const list_state_t *st, int r)
{
    int k;

    for (k = 0; k < COLUMNS; k++) cell(st, (st->first + k) * LIST_ROWS + r);
    if (ROW_FIRST + r == ROW_ARROWS) {
        put(LEFT_X, ROW_ARROWS, st->first > 0 ? "\x11" : " ", R_ACCENT);
        put(RIGHT_X, ROW_ARROWS, st->first < LAST_FIRST ? "\x10" : " ", R_ACCENT);
    }
}

/* A rule across the window, joined to its frame. */
static void rule(int y)
{
    put(LIST_WIN.x0, y, "\xC3", R_VALUE);
    scr_fill(LIST_WIN.x0 + 1, y, LIST_WIN.x1 - LIST_WIN.x0 - 1, 1, '\xC4', role(R_VALUE), role(R_WINDOW));
    put(LIST_WIN.x1, y, "\xB4", R_VALUE);
}

/* The column hint `i` starts at. */
static int hint_x(int i)
{
    int x = HINTS_X;
    int k;

    for (k = 0; k < i; k++) x += (int)strlen(HINTS[k][0]) + 1 + (int)strlen(HINTS[k][1]) + 2;
    return x;
}

static void hint_row(void)
{
    int i;

    for (i = 0; i < HINT_COUNT; i++) {
        put(hint_x(i), ROW_HINTS, HINTS[i][0], R_ACCENT);
        put(hint_x(i) + (int)strlen(HINTS[i][0]) + 1, ROW_HINTS, HINTS[i][1], R_TEXT);
    }
}

/* Row 24, which stays lit: the piano strip, and over the channel view the rest of its bottom row. */
static void keys_row(const list_state_t *st)
{
    const char *drums = st->drums ? st->drum_names : NULL;

    if (st->channel_view) {
        chan_list_row(st->piano, st->octave, drums, st->pitch);
        return;
    }
    scr_fill(0, ROW_KEYS, WIDTH, 1, ' ', role(R_TEXT), role(R_GROUND));
    piano_draw(ROW_KEYS, st->piano, st->octave, drums);
}

static void draw_all(const list_state_t *st, void (*yield)(void))
{
    char title[24];
    int r;

    dim_under(yield);
    sprintf(title, "%s \xFA" " Channel %d", st->drums ? "Kits" : "Sounds", st->part + 1);
    window_draw(&LIST_WIN, title, NULL);
    step(yield);
    bank_row(st);
    step(yield);
    rule(ROW_RULE_TOP);
    step(yield);
    for (r = 0; r < LIST_ROWS; r++) {
        program_row(st, r);
        step(yield);
    }
    rule(ROW_RULE_BOTTOM);
    step(yield);
    hint_row();
    step(yield);
    keys_row(st);
    step(yield);
}

void list_draw(const list_state_t *st, const list_state_t *shown, void (*yield)(void))
{
    int cells;   /* every cell has changed */
    int r;

    if (shown == NULL) {
        draw_all(st, yield);
        return;
    }
    /* Every bank has the same program names (banks.json), so among programs a change of bank is row 2's alone. Its kits
       are its own. */
    cells = st->first != shown->first || (st->drums && st->bank != shown->bank);
    if (st->bank != shown->bank || st->first != shown->first) {
        bank_row(st);
        step(yield);
    }
    if (cells) {
        for (r = 0; r < LIST_ROWS; r++) {
            program_row(st, r);
            step(yield);
        }
    } else if (st->number != shown->number) {
        cell(st, shown->number);
        step(yield);
        cell(st, st->number);
        step(yield);
    }
    if (st->piano != shown->piano || st->octave != shown->octave || st->pitch != shown->pitch ||
        strcmp(st->drum_names, shown->drum_names) != 0) {
        keys_row(st);
        step(yield);
    }
}

int list_hit(const list_state_t *st, int x, int y, int *number)
{
    int cancel_x = hint_x(HINT_COUNT - 1);
    int cancel_w = (int)strlen(HINTS[HINT_COUNT - 1][0]) + 1 + (int)strlen(HINTS[HINT_COUNT - 1][1]);

    if (y == ROW_HINTS && x >= cancel_x && x < cancel_x + cancel_w) return LIST_HIT_CANCEL;
    if (y == ROW_BANK) {
        if (x == BANK_PREV_X) return LIST_HIT_BANK_PREV;
        if (x == BANK_NEXT_X) return LIST_HIT_BANK_NEXT;
    }
    if (y == ROW_ARROWS) {
        if (x == LEFT_X && st->first > 0) return LIST_HIT_LEFT;
        if (x == RIGHT_X && st->first < LAST_FIRST) return LIST_HIT_RIGHT;
    }
    if (y >= ROW_FIRST && y < ROW_FIRST + LIST_ROWS && x >= CELL_X && x < CELL_X + COLUMNS * CELL_W) {
        *number = (st->first + (x - CELL_X) / CELL_W) * LIST_ROWS + y - ROW_FIRST;
        return st->drums && bank_kit(st->bank, *number) == NULL ? LIST_HIT_NONE : LIST_HIT_PROGRAM;
    }
    return LIST_HIT_NONE;
}
