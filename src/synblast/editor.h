/* The channel view's editor, from ReBeep Studio's. `Editor` is one channel's sound as the channel view draws it and the
   editing keys change it; the functions below are those changes: focus, values, the mouse, the keys. They draw nothing.
   The sound is the channel's program; the view shows and edits its layer 1, and the octave both layers share.
   Every change that alters the sound ends in engine_set_program, so notes already sounding follow it at once, and is one
   step of the channel's undo history. Nothing here cuts a note; the only releases are the piano's own. The piano, which
   plays through engine_message, is at the end. SPDX-License-Identifier: MIT */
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
    program_t prog;               /* the channel's program as edited here: a copy, taken when the channel opens */
    int fk;                       /* focused row: F_VARIANT, F_OCTAVE, F_CONN, F_FB, or a P_* row */
    int cur, lastP;               /* operator in focus; last parameter row */
    int help;                     /* the help page shown (1 or 2), 0 for none */
    unsigned last_make;           /* the last make event with no break since: a repeat of it is typematic */
    unsigned long piano;          /* the piano keys held (bit k is key k), set by the caller for drawing: not the editor's */
    char msg[40];                 /* the bottom row's message, empty for none */
} Editor;

/* What the keys and the mouse ask the caller for. */
enum { EA_NONE, EA_OVERVIEW, EA_PREV, EA_NEXT };

/* What a cell of the channel view is, from chan_hit. `k` is an operator, `key` a P_* row (an F_* row for a bar of
   Feedback); a bar covers `bw` cells from column `bx`. SH_PREV and SH_NEXT are the top row's channel arrows. */
enum { SH_NONE, SH_PREV, SH_NEXT, SH_VARIANT, SH_OCTAVE, SH_CONN, SH_CONN_CYCLE, SH_FB, SH_ROW, SH_CELL, SH_BAR,
       SH_OPHEAD, SH_HELP };

typedef struct { int kind, k, key, bx, bw; } SynthHit;

/* Starts editing channel `part` (0-15) with a copy of `p`, its working program: focus on Attack Rate of operator 1, no
   help. Touches nothing else: the engine is not called. */
void editor_open(Editor *e, int part, const program_t *p);

/* Moves the editor to channel `part`, loading `p` as its working program. Of the editing state only the focused row and
   operator stay (an operator the new sound lacks becomes its last). The engine is not called. */
void editor_goto(Editor *e, int part, const program_t *p);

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

/* Opens the help on `page` (1 or 2), or closes it with 0. Opening releases the piano's held keys first. */
void editor_help(Editor *e, int page);

/* Ctrl+Z and Ctrl+Y: restores the channel's previous or next sound from its own history through engine_set_program, and
   says so in `msg` ("Nothing to undo" when there is none, or that undo is unavailable when the history has no memory). */
void editor_undo(Editor *e);
void editor_redo(Editor *e);

/* Random (`mutate` 0, F12) or Mutate (1, F11): a new voice for the sound's shape, or a nudge of it, as one undo step
   through engine_set_program; the number of operators stays. Then plays the last piano key struck (C4 until one is): a
   key the piano holds is struck again (note-off, note-on) and stays the piano's, any other is struck and held until
   F11 and F12 are both up. Returns 1 when the sound changed. */
int editor_dice(Editor *e, int mutate);

/* The piano: 29 keys, from C3, that play through engine_message with velocity 100 and are held until released. A key
   already down is ignored (typematic). Every note-off goes to the channel the key started on; a normal release, never
   a cut. */
unsigned long piano_held(void);                 /* the keys down, bit k for key k */
void piano_down(int part, int key);             /* key 0-28 down on channel `part` */
void piano_up(int key);                         /* key 0-28 up */
void piano_release(void);                       /* every held key up: before the channel or view changes, or an overlay opens */

/* One kbd event, before anything else sees it, whatever the view or overlay: a break releases its piano key and, when
   F11 and F12 are both up, the note Random or Mutate holds. A make plays its piano key on `part` when `playing` (no
   help or prompt open) and neither Ctrl nor Alt is held, and returns 1 then (a typematic repeat sends nothing); any other
   event returns 0 for the view or overlay to take. */
int piano_event(int part, int playing, unsigned event);

#endif
