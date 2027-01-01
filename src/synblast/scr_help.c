/* SPDX-License-Identifier: MIT */
#include <stdio.h>
#include <string.h>

#include "roles.h"
#include "screens.h"
#include "video.h"

#define DIM_ROWS 24      /* the views' rows; the last is kept blank or holds the piano strip */
#define DIM_COLS 79      /* never the last column */
#define KEYS_X 4         /* the left column's key text; the right column starts at RIGHT_X */
#define RIGHT_X 41
#define TEXT_DX 16       /* the key text is this wide before the description ("Ctrl+Left Right" is 15) */
#define MEANING_X 26     /* the second page's text, after its longest label ("Frequency Multiplier" is 20) */
#define LEGEND_ROW 21
#define NOTE_ROW 22
#define CREDITS_ROW 20   /* the overview help's two lines on whose work the factory banks are */

static const Win OVERVIEW_WIN = {1, 3, 78, 22};   /* from column 1, where the notice starts, so none of it shows */
static const Win CHANNEL_WIN = {2, 1, 77, 23};
static const Win PROMPT_WIN = {17, 8, 62, 14};

#define PROMPT_BUTTONS 2
#define PROMPT_GAP 2        /* cells between the two buttons */
#define PROMPT_TEXT_ROW 10
static const char *const PROMPT_BUTTON[PROMPT_BUTTONS] = {"Quit", "Stay"};

static const struct {
    const char *label;
    const char *line1;
    const char *line2;
} MEANINGS[] = {
    {"Attack Rate", "Rise time: 1 is 2.8 s, 14 is 0.35 ms, 15 instant.", NULL},
    {"Decay Rate", "Fall to Sustain Level: 1 is 39 s, 15 is 2.4 ms.", NULL},
    {"Sustain Level", "Level held while the key is down; 3 dB a step.", NULL},
    {"Release Rate", "Fade after key up: 1 is 39 s, 15 is 2.4 ms.", NULL},
    {"Output Level", "Volume, 0.75 dB a step. On a modulator: more tone.", NULL},
    {"Key Scale Level", "High notes get quieter: 0, 1.5, 3 or 6 dB/octave.", NULL},
    {"Frequency Multiplier", "Pitch x\xAB" " to x15: x1 is the note, x2 an octave up.", NULL},
    {"Waveform", "The wave's shape, one of the OPL3's 8.", NULL},
    {"Tremolo", "Volume wobbles: 1 dB Shallow, 4.8 dB Deep (F4).", NULL},
    {"Vibrato", "Pitch wobbles: 7 cents Shallow, 14 Deep (F4).", NULL},
    {"Sustained", "On: holds at Sustain Level until the key is up.", NULL},
    {"Key Scale Rate", "The envelope runs faster on higher notes.", NULL},
    {"Connection", "How operators feed each other: carriers are heard,", "modulators shape them. 2-OP has 2 choices, 4-OP 4."},
    {"Feedback", "Operator 1 feeds itself: 0 is pure, 7 is noisy.", NULL},
    {"Detune", "Layer 2's fine pitch, 1/32 semitone a step.", NULL},
    {"Interval", "Layer 2's pitch in semitones: +12 is an octave up.", NULL},
    {"Pitch", "A drum's own note: every hit plays it.", NULL}
};

void dim_under(void (*yield)(void))
{
    int y;

    for (y = 0; y < DIM_ROWS; y++) {
        scr_paint(0, y, DIM_COLS, 1, role(R_DIM), role(R_GROUND));
        if (yield) yield();
    }
}

void window_draw(const Win *w, const char *title, const char *right)
{
    int win = role(R_WINDOW);
    int accent = role(R_ACCENT);
    char text[48];

    scr_fill(w->x0 + 1, w->y0 + 1, w->x1 - w->x0 - 1, w->y1 - w->y0 - 1, ' ', role(R_VALUE), win);
    scr_box(w->x0, w->y0, w->x1 - w->x0 + 1, w->y1 - w->y0 + 1, SCR_SINGLE, role(R_VALUE), win);
    sprintf(text, " %.40s ", title);
    scr_put(w->x0 + 2, w->y0, text, accent, win);
    if (right) {
        sprintf(text, " %.8s ", right);
        scr_put(w->x1 - 2 - (int)strlen(right) - 1, w->y0, text, accent, win);
    }
}

/* The two columns of a key table, from two rows under the window's top. */
static void rows_draw(const Win *w, const HelpRow *rows, int count)
{
    int next[2];
    int i;

    next[0] = next[1] = w->y0 + 2;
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

/* Page 2: what each control means, then the pills' legend and the note on levels. */
static void meaning_page(const Win *w)
{
    int text = role(R_VALUE);
    int y = w->y0 + 2;
    int x;
    int i;

    for (i = 0; i < (int)(sizeof MEANINGS / sizeof MEANINGS[0]); i++) {
        scr_put(KEYS_X, y, MEANINGS[i].label, text, SCR_KEEP);
        scr_put(MEANING_X, y++, MEANINGS[i].line1, text, SCR_KEEP);
        if (MEANINGS[i].line2 != NULL) scr_put(MEANING_X, y++, MEANINGS[i].line2, text, SCR_KEEP);
    }
    x = pill_draw(KEYS_X, LEGEND_ROW, "2", role(R_LIT));
    scr_put(x + 1, LEGEND_ROW, "carrier: you hear it", text, SCR_KEEP);
    x += 1 + 20 + 4;
    x = pill_draw(x, LEGEND_ROW, "1", role(R_TEXT));
    scr_put(x + 1, LEGEND_ROW, "modulator: shapes a carrier's tone", text, SCR_KEEP);
    scr_put(KEYS_X, NOTE_ROW, "Sustain Level and Output Level: bigger means louder.", text, SCR_KEEP);
}

void help_draw(const char *title, const HelpRow *rows, int count, void (*yield)(void))
{
    dim_under(yield);
    window_draw(&OVERVIEW_WIN, title, NULL);
    scr_put(31, OVERVIEW_WIN.y1, " F1 or Esc closes ", role(R_ACCENT), role(R_WINDOW));
    rows_draw(&OVERVIEW_WIN, rows, count);
    scr_put(KEYS_X, CREDITS_ROW, "F1 bank: DMXOPL3 by Sneakernets.", role(R_TEXT), SCR_KEEP);
    scr_put(KEYS_X, CREDITS_ROW + 1, "F2, F3: The Fat Man (K. Weston Phelan, George Alistair Sanger).", role(R_TEXT), SCR_KEEP);
    if (yield) yield();
}

int help_hit(int x, int y)
{
    return x >= OVERVIEW_WIN.x0 && x <= OVERVIEW_WIN.x1 && y >= OVERVIEW_WIN.y0 && y <= OVERVIEW_WIN.y1;
}

void chan_help_draw(int page, const HelpRow *rows, int count, void (*yield)(void))
{
    dim_under(yield);
    window_draw(&CHANNEL_WIN, page == 1 ? "Help \xFA" " Channel" : "Help \xFA" " What the controls mean",
                page == 1 ? "1 of 2" : "2 of 2");
    scr_put(30, CHANNEL_WIN.y1, " \x11 \x10 page   F1 or Esc closes ", role(R_ACCENT), role(R_WINDOW));
    if (page == 1) rows_draw(&CHANNEL_WIN, rows, count);
    else meaning_page(&CHANNEL_WIN);
    if (yield) yield();
}

int chan_help_hit(int x, int y)
{
    return x >= CHANNEL_WIN.x0 && x <= CHANNEL_WIN.x1 && y >= CHANNEL_WIN.y0 && y <= CHANNEL_WIN.y1;
}

/* The first column of each button: a space, the text and a space, PROMPT_GAP between them, centred in the window. */
static void prompt_layout(int xs[PROMPT_BUTTONS])
{
    int total = PROMPT_GAP * (PROMPT_BUTTONS - 1);
    int x;
    int i;

    for (i = 0; i < PROMPT_BUTTONS; i++) total += (int)strlen(PROMPT_BUTTON[i]) + 2;
    x = PROMPT_WIN.x0 + 1 + (PROMPT_WIN.x1 - PROMPT_WIN.x0 - 1 - total) / 2;
    for (i = 0; i < PROMPT_BUTTONS; i++) {
        xs[i] = x;
        x += (int)strlen(PROMPT_BUTTON[i]) + 2 + PROMPT_GAP;
    }
}

void prompt_draw(int focus, void (*yield)(void))
{
    static const char LINE[] = "Quit? Your edits will be lost.";
    static const char FOOT[] = " Y quits   N or Esc stays ";
    int xs[PROMPT_BUTTONS];
    int y = PROMPT_WIN.y1 - 2;
    int inner = PROMPT_WIN.x1 - PROMPT_WIN.x0 - 1;
    int i;

    dim_under(yield);
    window_draw(&PROMPT_WIN, "Unsaved edits", NULL);
    scr_put(PROMPT_WIN.x0 + 1 + (inner - (int)strlen(LINE)) / 2, PROMPT_TEXT_ROW, LINE, role(R_VALUE), SCR_KEEP);
    scr_put(PROMPT_WIN.x0 + 1 + (inner - (int)strlen(FOOT)) / 2, PROMPT_WIN.y1, FOOT, role(R_ACCENT), role(R_WINDOW));
    prompt_layout(xs);
    for (i = 0; i < PROMPT_BUTTONS; i++) {
        int focused = i == focus;
        char text[12];

        sprintf(text, " %s ", PROMPT_BUTTON[i]);
        scr_put(xs[i], y, text, role(focused ? R_FOCUSTEXT : R_VALUE), role(focused ? R_FOCUS : R_GROUND));
    }
    if (yield) yield();
}

int prompt_hit(int x, int y)
{
    int xs[PROMPT_BUTTONS];
    int i;

    if (x < PROMPT_WIN.x0 || x > PROMPT_WIN.x1 || y < PROMPT_WIN.y0 || y > PROMPT_WIN.y1) return -1;
    if (y != PROMPT_WIN.y1 - 2) return PROMPT_BUTTONS;
    prompt_layout(xs);
    for (i = 0; i < PROMPT_BUTTONS; i++) {
        if (x >= xs[i] && x < xs[i] + (int)strlen(PROMPT_BUTTON[i]) + 2) return i;
    }
    return PROMPT_BUTTONS;
}
