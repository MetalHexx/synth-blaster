/* SYNBLAST's screens. Each draws into the back buffer from a state struct and never reads the engine itself; the caller
   flushes. SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_SCREENS_H
#define SYNBLAST_SCREENS_H

#define OVW_CHANNELS 16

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

/* Draws into the back buffer the rows of `st` that differ from `shown`, or every row when `shown` is NULL. Calls
   `yield` (when not NULL) after composing each row, so the caller can serve MIDI between rows. */
void ovw_draw(const ovw_state_t *st, const ovw_state_t *shown, void (*yield)(void));

#endif
