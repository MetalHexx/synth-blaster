/* SPDX-License-Identifier: MIT */
#include <stdio.h>
#include <string.h>

#include "roles.h"
#include "screens.h"
#include "video.h"

#define DIM_ROWS 24      /* the overview's rows; the last is kept blank */
#define DIM_COLS 79      /* never the last column */
#define WIN_X0 2
#define WIN_Y0 4
#define WIN_X1 77
#define WIN_Y1 14
#define KEYS_X 4         /* the left column's key text; the right column starts at RIGHT_X */
#define RIGHT_X 41
#define TEXT_DX 16       /* the key text is this wide before the description ("Ctrl+Left Right" is 15) */
#define FIRST_ROW (WIN_Y0 + 2)

/* The view dimmed to one quiet colour on black, a row at a time. */
static void dim_under(void (*yield)(void))
{
    int y;

    for (y = 0; y < DIM_ROWS; y++) {
        scr_paint(0, y, DIM_COLS, 1, role(R_DIM), role(R_GROUND));
        if (yield) yield();
    }
}

static void window_draw(const char *title)
{
    int win = role(R_WINDOW);
    int accent = role(R_ACCENT);
    char text[48];

    scr_fill(WIN_X0 + 1, WIN_Y0 + 1, WIN_X1 - WIN_X0 - 1, WIN_Y1 - WIN_Y0 - 1, ' ', role(R_VALUE), win);
    scr_box(WIN_X0, WIN_Y0, WIN_X1 - WIN_X0 + 1, WIN_Y1 - WIN_Y0 + 1, SCR_SINGLE, role(R_VALUE), win);
    sprintf(text, " %.40s ", title);
    scr_put(WIN_X0 + 2, WIN_Y0, text, accent, win);
}

/* The two columns of a key table, from FIRST_ROW. */
static void rows_draw(const HelpRow *rows, int count)
{
    int next[2];
    int i;

    next[0] = next[1] = FIRST_ROW;
    for (i = 0; i < count; i++) {
        const HelpRow *r = &rows[i];
        int x = r->col ? RIGHT_X : KEYS_X;
        int y = next[r->col ? 1 : 0]++;

        if (r->kind == HR_HEADING) {
            scr_put(x, y, r->keys, role(R_ACCENT), SCR_KEEP);
        } else {
            scr_put(x, y, r->keys, role(R_VALUE), SCR_KEEP);
            scr_put(x + TEXT_DX, y, r->text, role(R_VALUE), SCR_KEEP);
        }
    }
}

void help_draw(const char *title, const HelpRow *rows, int count, void (*yield)(void))
{
    dim_under(yield);
    window_draw(title);
    scr_put(31, WIN_Y1, " F1 or Esc closes ", role(R_ACCENT), role(R_WINDOW));
    rows_draw(rows, count);
    if (yield) yield();
}

int help_hit(int x, int y)
{
    return x >= WIN_X0 && x <= WIN_X1 && y >= WIN_Y0 && y <= WIN_Y1;
}
