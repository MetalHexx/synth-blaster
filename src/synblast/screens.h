/* SYNBLAST's screens. Each draws into the back buffer from a state struct and never reads the engine itself; the caller
   flushes. SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_SCREENS_H
#define SYNBLAST_SCREENS_H

#include "keys.h"

#define OVW_CHANNELS 16
#define OVW_VOLUME_MAX 127

typedef struct {
    unsigned char vol, pan, voices, active, four;   /* pan 'L' 'C' 'R'; active: the channel sounds (voices > 0) */
    char name[17];
} ovw_chan_t;

typedef struct {
    const char *version;          /* SYNBLAST_VERSION in use; "X.Y.Z" in the samples */
    unsigned port;                /* the MPU-401 port */
    unsigned long dropped, errors;
    unsigned voices;              /* in use, 0-18 */
    int check;                    /* check mode: the hints row says so */
    int selected, focus;          /* channel 0-15; focus 0 = Volume, 1 = Position */
    ovw_chan_t chan[OVW_CHANNELS];
} ovw_state_t;

/* The overview, in 80x25 and never in the last column. Rows: 0 the header, 1 the column heads, 2 to 17 the channels, 19
   the voices total, 23 the key hints, 24 kept blank for the piano strip. A channel's row starts with its marker cell (the
   selection mark, or a space), then its number right-aligned in two cells, then a space. */

/* Starts the overview for the MPU-401 at `port`, in check mode or not, with channel 1 selected and Volume focused. */
void ovw_open(unsigned port, int check);

/* Fills `st` from the engine, ring_overruns() and parse_errors(), and from the overview's own port, mode, selection
   and focus. */
void ovw_fill(ovw_state_t *st);

/* Non-zero when the two states would draw differently. */
int ovw_differs(const ovw_state_t *a, const ovw_state_t *b);

/* The selected channel (0-15) and the focused field (0 = Volume, 1 = Position), which the overview owns. A selection out
   of range is clamped, and a focus is taken as 0 or 1. */
int ovw_selected(void);
void ovw_select(int channel);
int ovw_focus(void);
void ovw_set_focus(int focus);

/* What a cell of the overview is, for the mouse. */
enum { OVW_HIT_NONE, OVW_HIT_ROW, OVW_HIT_BAR, OVW_HIT_POSITION };

typedef struct {
    int kind;      /* OVW_HIT_* */
    int chan;      /* the channel of the row hit */
    int column;    /* OVW_HIT_BAR: the cell of the bar, 0 to its last */
    int value;     /* OVW_HIT_BAR: the volume it sets, 0-127; OVW_HIT_POSITION: 'L', 'C' or 'R' */
} ovw_hit_t;

/* What lies at cell (x, y): a channel's volume bar, its position letters L, C and R, or anywhere else on its row. */
int ovw_hit(int x, int y, ovw_hit_t *hit);

/* The bar's cell under column `x` (clamped to the bar's ends) and the volume that sets, rounded to the nearest. */
void ovw_bar_at(int x, int *column, int *value);

/* Draws into the back buffer the rows of `st` that differ from `shown`, or every row when `shown` is NULL. Calls
   `yield` (when not NULL) after composing each row, so the caller can serve MIDI between rows. */
void ovw_draw(const ovw_state_t *st, const ovw_state_t *shown, void (*yield)(void));

/* The help overlay over what the back buffer holds: dims it, then draws a window of `title` with the key table `rows`
   (`count` of them) and its footer. Calls `yield` (when not NULL) between pieces. */
void help_draw(const char *title, const HelpRow *rows, int count, void (*yield)(void));

/* Is cell (x, y) inside the help window? */
int help_hit(int x, int y);

/* The overview help's title: "Help", the middle dot (CP437 FAh), "Overview". */
#define OVW_HELP_TITLE "Help \xFA" " Overview"

/* Lab only (/DUMP): the reference screens, drawn from fixed sample data. Each fills a state struct and calls the same
   drawing the running program does; none reads the engine. The version shows as "X.Y.Z". */

/* Is `screen` one sample_draw knows? Names compare without regard to case. */
int sample_known(const char *screen);

/* Draws `screen` into the back buffer, every row, and returns 1; returns 0 and draws nothing for an unknown name. The
   caller flushes. */
int sample_draw(const char *screen);

#endif
