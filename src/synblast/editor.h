/* The channel view's editor, from ReBeep Studio's. `Editor` is one channel's sound as the channel view draws it and the
   editing keys change it; the functions below are those changes: focus, values, the mouse, the keys. They draw nothing.
   Every change that alters the sound ends in engine_set_sound, so notes already sounding follow it at once. Nothing here
   releases or cuts a note. SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_EDITOR_H
#define SYNBLAST_EDITOR_H

#include "sounds.h"

/* The focused row `fk`: a parameter row is its P_* value (0 to P_COUNT - 1), the other rows follow. */
enum { F_VARIANT = P_COUNT, F_OCTAVE, F_CONN, F_FB };

#define OCTAVE_MIN (-4)   /* whole octaves added to every note; the view shows 4 + octave, 0 to 7 */
#define OCTAVE_MAX 3

/* The largest value of each P_* parameter. */
extern const unsigned char P_MAX[P_COUNT];

typedef struct {
    int part;                     /* the channel, 0-15 */
    sound_t sound;                /* the channel's sound as edited here: a copy, taken when the channel opens */
    int fk;                       /* focused row: F_VARIANT, F_OCTAVE, F_CONN, F_FB, or a P_* row */
    int cur, lastP;               /* operator in focus; last parameter row */
    int help;                     /* the help page shown (1 or 2), 0 for none */
    unsigned last_make;           /* the last make event with no break since: a repeat of it is typematic */
} Editor;

/* What the keys and the mouse ask the caller for. */
enum { EA_NONE, EA_OVERVIEW, EA_PREV, EA_NEXT };

/* What a cell of the channel view is, from chan_hit. `k` is an operator, `key` a P_* row (an F_* row for a bar of
   Feedback); a bar covers `bw` cells from column `bx`. SH_PREV and SH_NEXT are the top row's channel arrows. */
enum { SH_NONE, SH_PREV, SH_NEXT, SH_VARIANT, SH_OCTAVE, SH_CONN, SH_CONN_CYCLE, SH_FB, SH_ROW, SH_CELL, SH_BAR,
       SH_OPHEAD, SH_HELP };

typedef struct { int kind, k, key, bx, bw; } SynthHit;

/* Starts editing channel `part` (0-15) with a copy of `s`, its working sound: focus on Attack Rate of operator 1, no
   help. Touches nothing else: the engine is not called. */
void editor_open(Editor *e, int part, const sound_t *s);

/* Moves the editor to channel `part`, loading `s` as its working sound. Of the editing state only the focused row and
   operator stay (an operator the new sound lacks becomes its last). The engine is not called. */
void editor_goto(Editor *e, int part, const sound_t *s);

/* Moves the focus up (-1) or down (1) the rows: variant, octave, connection, feedback, then the parameters. */
void editor_move(Editor *e, int d);

/* Focuses a row (F_VARIANT..F_FB or a P_* row) directly. */
void editor_focus(Editor *e, int row);

/* Selects operator `k` (ignored out of range); a focus on a non-parameter row moves to the last parameter row. */
void editor_op(Editor *e, int k);

/* Changes the focused value by `d` (-1 or 1) and gives the channel the new sound. A switch takes Left as Off and Right
   as On; Connection wraps, the others stop at their range (a value already above it is never raised). `repeat` is set
   for a typematic repeat: a held key is one edit. Variant switches between 2-OP and 4-OP. Returns 1 when something
   changed. */
int editor_change(Editor *e, int d, int repeat);

/* Sets the parameter or Feedback row `key` of operator `k` to the value a mouse position `x` over a bar (`bx`, `bw`)
   gives. `repeat` is set while dragging. Returns 1 when the value changed. */
int editor_bar(Editor *e, int k, int key, int bx, int bw, int x, int repeat);

/* One kbd event (INT 09h make or break) through the channel view's keys, or the help's while it is open (F1 and Esc
   close it, Left and Right turn the page). Ctrl+Up and Ctrl+Down change the sound's octave by one: an edit like the
   Octave row's. Returns an EA_*: EA_OVERVIEW for F2 and Esc, EA_PREV and EA_NEXT for Ctrl+Left and Ctrl+Right. */
int editor_event(Editor *e, unsigned event);

/* A click on the channel view: focus, set or step what is under it. A second click on a focused Variant, Octave,
   Waveform or switch steps it; a click on the connection graphic steps the connection. Returns an EA_*. A SH_BAR press
   is followed by editor_bar while the button stays down. */
int editor_press(Editor *e, const SynthHit *h, int x);

/* Opens the help on `page` (1 or 2), or closes it with 0. */
void editor_help(Editor *e, int page);

#endif
