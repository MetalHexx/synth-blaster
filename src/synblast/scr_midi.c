/* SPDX-License-Identifier: MIT */
#include <stdio.h>
#include <string.h>
#include "roles.h"
#include "screens.h"
#include "video.h"

#define WIDTH 79   /* the last of 80 columns is never drawn */

#define ROW_HEAD 0
#define ROW_PROMPT 10
#define ROW_FIRST 12   /* the first input's row; the inputs follow on adjacent rows */
#define ROW_HINTS 23

#define COL_MARK 5
#define COL_NAME 7
#define COL_STATUS 35
#define FOCUS_CELLS 29   /* the focus's reverse video covers the marker and the longest name, up to here */

static const Win SETUP_WIN = {2, 8, 77, 15};

static const char *const NAME[SETUP_INPUTS] = {"MPU-401", "Sound Blaster MIDI"};

static void draw_head(const setup_state_t *st)
{
    char text[48];
    int x = 1;

    sprintf(text, "SYNTH-BLASTER %.30s", st->version);
    scr_put(x, ROW_HEAD, text, role(R_ACCENT), role(R_GROUND));
    x += (int)strlen(text) + 2;
    scr_put(x, ROW_HEAD, "OPL3", role(R_TEXT), role(R_GROUND));
}

/* A key hint: the keys, then what they do. Returns the column after it, with three spaces. */
static int hint(int x, const char *keys, const char *what)
{
    scr_put(x, ROW_HINTS, keys, role(R_VALUE), role(R_GROUND));
    x += (int)strlen(keys) + 1;
    scr_put(x, ROW_HINTS, what, role(R_TEXT), role(R_GROUND));
    return x + (int)strlen(what) + 3;
}

static void draw_hints(const setup_state_t *st)
{
    int x = 1;

    if (st->check) {
        scr_put(x, ROW_HINTS, "/CHECK: reporting on COM1", role(R_TEXT), role(R_GROUND));
        return;
    }
    x = hint(x, "Up Down", st->mouse ? "choose or click one" : "choose");
    x = hint(x, "Enter", "use it");
    hint(x, "Esc", "quit");
}

/* One input's row: the marker and name (in reverse video when focused), then what the screen knows of it. */
static void draw_input(const setup_state_t *st, int i)
{
    int y = ROW_FIRST + i;
    int available = st->state[i] == SETUP_OK;
    int focused = i == st->focus;
    char text[40];

    if (st->port[i]) sprintf(text, "%s at %Xh", NAME[i], st->port[i]);
    else strcpy(text, NAME[i]);
    if (focused) {
        scr_paint(COL_MARK, y, FOCUS_CELLS, 1, role(R_FOCUSTEXT), role(R_FOCUS));
        scr_put(COL_MARK, y, "\x10", role(R_FOCUSTEXT), SCR_KEEP);
    }
    scr_put(COL_NAME, y, text, role(!available ? R_DIM : (focused ? R_FOCUSTEXT : R_VALUE)), SCR_KEEP);
    if (st->heard == i) scr_put(COL_STATUS, y, "\x0E heard a note", role(R_MIDI), SCR_KEEP);
    else if (st->state[i] == SETUP_NO_PORT) scr_put(COL_STATUS, y, "not available: BLASTER has no P field", role(R_DIM), SCR_KEEP);
    else if (st->state[i] == SETUP_SILENT) scr_put(COL_STATUS, y, "not available: it does not answer", role(R_DIM), SCR_KEEP);
}

static void draw_window(const setup_state_t *st)
{
    int i;

    window_draw(&SETUP_WIN, "MIDI input", NULL);
    scr_put(COL_MARK, ROW_PROMPT, "Play a note on your MIDI keyboard, or choose an input.", role(R_VALUE), SCR_KEEP);
    for (i = 0; i < SETUP_INPUTS; i++) draw_input(st, i);
}

/* Does the window draw differently in `st` than in `was`? The header and the hints never change while the screen is up. */
static int window_differs(const setup_state_t *st, const setup_state_t *was)
{
    int i;

    if (st->focus != was->focus || st->heard != was->heard) return 1;
    for (i = 0; i < SETUP_INPUTS; i++) {
        if (st->state[i] != was->state[i] || st->port[i] != was->port[i]) return 1;
    }
    return 0;
}

void setup_draw(const setup_state_t *st, const setup_state_t *shown, void (*yield)(void))
{
    int y;

    if (!shown) {
        for (y = 0; y < VIDEO_ROWS; y++) {
            scr_fill(0, y, WIDTH, 1, ' ', role(R_TEXT), role(R_GROUND));
            if (y == ROW_HEAD) draw_head(st);
            else if (y == ROW_HINTS) draw_hints(st);
            if (yield) yield();
        }
    }
    if (!shown || window_differs(st, shown)) {
        draw_window(st);
        if (yield) yield();
    }
}

int setup_hit(int x, int y)
{
    int i = y - ROW_FIRST;

    if (i < 0 || i >= SETUP_INPUTS || x <= SETUP_WIN.x0 || x >= SETUP_WIN.x1) return -1;
    return i;
}
