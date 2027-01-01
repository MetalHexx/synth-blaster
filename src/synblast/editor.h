/* The channel view's editor, from ReBeep Studio's. `Editor` is what the channel view draws and the editing keys
   change: one channel's program, or on a drum channel one drum of its kit, the selected one. The functions below are
   those changes: focus, values, layers, the drum, the mouse, the keys. They draw nothing. The view shows and edits
   one layer at a time, the selected one, and the octave both layers share, or a drum's pitch in its place. Every
   edit ends in engine_set_program, or engine_set_drum for a drum, so notes already sounding follow it at once, and
   is one step of that side's undo history; undo and redo across a change of program end in engine_restore, across a
   change of kit in engine_restore_kit. Nothing here cuts a note. Notes are released by the piano letting go of its
   own and by the drum a step or the dice struck ending, by undo or redo over a change of program or kit, and by a
   change of shape (a layer added or removed, or its Variant switched). The piano, which plays through
   engine_message, is at the end. SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_EDITOR_H
#define SYNBLAST_EDITOR_H

#include "bank.h"
#include "sounds.h"

/* Rows that are not parameters. The walk: crossfader, detune, interval, variant, connection, feedback, the eleven
   parameters, waveform, octave. Detune and interval are skipped while layer 1 is selected, the crossfader while there
   is one layer. On a drum channel F_OCTAVE is Pitch, the drum's own note. */
enum { F_DETUNE = P_COUNT, F_INTERVAL, F_VARIANT, F_CONN, F_FB, F_OCTAVE, F_XFADE };

#define OCTAVE_MIN (-4)   /* whole octaves added to every note; the view shows 4 + octave, 0 to 7 */
#define OCTAVE_MAX 3
#define PITCH_MIN 1       /* a drum's own note, as the program's `fixed` holds it */
#define PITCH_MAX 127

#define STRIP_DRUMS_W 27   /* the cells the piano strip has for a drum channel's names, columns 33 to 59 */

/* The largest value of each P_* parameter. */
extern const unsigned char P_MAX[P_COUNT];

typedef struct {
    int part;                     /* the channel, 0-15 */
    program_t prog;               /* the channel's program as edited here, or on drums the selected drum: a copy */
    int drums;                    /* the channel plays a kit */
    int key;                      /* then the selected drum's key */
    int no_memory;                /* an edit of a drum was refused for lack of memory, which the bottom row says: the
                                     caller clears it at the next key or click */
    int layer;                    /* the selected layer, 0 or 1: always one the program has */
    int fk;                       /* focused row: an F_* row, or a P_* row; P_WAVE is the Waveform heading */
    int cur, lastP;               /* operator in focus; last parameter row */
    int help;                     /* the help page shown (1 or 2), 0 for none */
    unsigned last_make;           /* the last make event with no break since: a repeat of it is typematic */
    unsigned long piano;          /* the piano keys held (bit k is key k), set by the caller for drawing: not the editor's */
    unsigned char xfade, mute;    /* the channel's crossfader (0-127) and mutes (bit k for layer k + 1), set by the caller
                                     for drawing: playing controls, not part of the program or the editor's */
    slot_t slot;                  /* the bank and number the channel's program or kit came from, and whether the */
    int edited;                   /* program or the drum differs from that: set by the caller for drawing, and never read
                                     for anything else */
    char drum_names[STRIP_DRUMS_W + 1];   /* on drums, the held keys' drums: set by the caller for drawing */
} Editor;

/* What the keys and the mouse ask the caller for. EA_MUTE mutes or unmutes the selected layer; EA_FADE_LEFT and
   EA_FADE_RIGHT move the crossfader's handle one cell; EA_PGM_PREV to EA_BANK_NEXT step the channel's program or bank;
   EA_LIST opens the sound list; EA_DEPTH switches the chip's tremolo and vibrato depth; EA_DRUMS switches the channel's
   drums on or off. */
enum { EA_NONE, EA_OVERVIEW, EA_PREV, EA_NEXT, EA_MUTE, EA_FADE_LEFT, EA_FADE_RIGHT, EA_PGM_PREV, EA_PGM_NEXT, EA_BANK_PREV,
       EA_BANK_NEXT, EA_LIST, EA_DEPTH, EA_DRUMS };

/* What a cell of the channel view is, from chan_hit. `k` is an operator (the layer for SH_LAYER), `key` a P_* or F_*
   row; a bar covers `bw` cells from column `bx`. SH_PREV and SH_NEXT are the top row's channel arrows, SH_BANK_PREV
   to SH_PGM_NEXT its bank and program arrows (on drums the kit's), SH_DRUM_PREV and SH_DRUM_NEXT the drum's, and
   SH_NAME the program's or the drum's name; SH_LAYER is a layer's tab, SH_ADD the tab that adds layer 2 and
   SH_REMOVE the x that removes it. SH_FADER is the crossfader's line, a bar. SH_FIELD is Detune, Interval, Variant,
   Octave or Pitch, or the Waveform heading or picture: a click focuses it and the next one steps it. */
enum { SH_NONE, SH_PREV, SH_NEXT, SH_LAYER, SH_ADD, SH_REMOVE, SH_FIELD, SH_CONN, SH_CONN_CYCLE, SH_FB, SH_ROW, SH_CELL,
       SH_BAR, SH_OPHEAD, SH_HELP, SH_FADER, SH_NAME, SH_BANK_PREV, SH_BANK_NEXT, SH_PGM_PREV, SH_PGM_NEXT,
       SH_DRUM_PREV, SH_DRUM_NEXT };

typedef struct { int kind, k, key, bx, bw; } SynthHit;

/* Starts editing channel `part` (0-15) with a copy of `p`, its working program: layer 1, focus on Attack Rate of
   operator 1, no help, the crossfader at its centre and nothing muted. Touches nothing else: the engine is not
   called, so on a drum channel editor_follow comes next. */
void editor_open(Editor *e, int part, const program_t *p);

/* Moves the editor to channel `part` and loads what it plays, as editor_follow does. Of the editing state only the
   selected layer, the focused row and the operator stay. */
void editor_goto(Editor *e, int part);

/* Loads what the editor's channel plays now, its program or on drums the drum it remembers: 36, the kick, until the
   view has shown another, and whenever the kit has no drum there the kick, or the kit's first key. The selected
   layer, the focused row and the operator are put right for it: a layer it lacks becomes layer 1, an operator past
   the end its last, and Detune or Interval on layer 1, or the crossfader on a one-layer program, becomes Variant.
   Everything else stays, the help and the last key among them. */
void editor_follow(Editor *e);

/* Selects the drum on `key`, on a drum channel whose kit has one there: an undo_break, the selection put right as
   editor_follow does. Nothing is sounded. */
void editor_select_drum(Editor *e, int key);

/* The note the editor's drum plays on every hit, 1 to 127: its `fixed`, or its key. */
int editor_pitch(const Editor *e);

/* The same for the drum the view of drum channel `part` would show now. Selects and remembers nothing. */
int editor_drum_pitch(int part);

/* The mouse button is up: ends the drum a click on its arrows struck. */
void editor_button_up(void);

/* Moves the focus up (-1) or down (1) one row, stopping at both ends: crossfader, detune, interval, variant, connection,
   feedback, the parameters, waveform, octave. Detune and interval are skipped while layer 1 is selected, the crossfader
   while there is one layer. */
void editor_move(Editor *e, int d);

/* Focuses a row (an F_* or P_* row) directly. */
void editor_focus(Editor *e, int row);

/* Selects operator `k` of the selected layer (ignored out of range); a focus on a non-parameter row moves to the last
   parameter row. */
void editor_op(Editor *e, int k);

/* Selects a layer the program has (0 or 1); ignored otherwise. The next edit starts a new undo step, the focus and the
   operator are put right for the layer as editor_goto does, and the engine is not called. */
void editor_layer(Editor *e, int layer);

/* Adds layer 2, a slightly detuned copy of layer 1, as one undo step, and selects it. Nothing when the program has
   two layers. Like every edit below, on drums it is refused when memory runs out: nothing changes, and `no_memory`
   is set. */
void editor_add_layer(Editor *e);

/* Removes layer 2 as one undo step and selects layer 1. Only while layer 2 is selected. */
void editor_remove_layer(Editor *e);

/* Changes the focused value by `d` (-1 or 1) and gives the channel the new sound. Octave is the program's and Pitch
   the drum's, every other value the selected layer's. A switch takes Left as Off and Right as On; Connection wraps,
   the others stop at their range (a value already above it is never raised). `repeat` is set for a typematic repeat:
   a held key is one edit. Variant switches between 2-OP and 4-OP. Returns 1 when something changed; the crossfader,
   which is not in the program, never does. */
int editor_change(Editor *e, int d, int repeat);

/* Sets the parameter or Feedback row `key` of operator `k` to the value a mouse position `x` over a bar (`bx`, `bw`)
   gives; nothing for an operator the selected layer lacks. `repeat` is set while dragging. Returns 1 when the value
   changed. */
int editor_bar(Editor *e, int k, int key, int bx, int bw, int x, int repeat);

/* One kbd event (INT 09h make or break) through the channel view's keys, or the help's while it is open (F1 and Esc
   close it, Left and Right turn the page). Ctrl+Up and Ctrl+Down change the program's octave by one: an edit like
   the Octave row's. On drums they select the next drum up or down instead, stopping at the kit's ends, and strike it
   until the key goes up. Shift+Tab selects the other layer, Shift+Ins adds layer 2 and Shift+Del removes it. Returns
   an EA_*: EA_OVERVIEW for F2 and Esc, EA_PREV and EA_NEXT for Ctrl+Left and Ctrl+Right, EA_MUTE for Shift+Space (a
   repeat of it does nothing), EA_FADE_LEFT or EA_FADE_RIGHT for Left or Right on the focused crossfader, EA_PGM_PREV
   and EA_PGM_NEXT for PgUp and PgDn, EA_BANK_PREV and EA_BANK_NEXT for Ctrl+PgUp and Ctrl+PgDn, EA_LIST for F3,
   EA_DEPTH for F4 and EA_DRUMS for F5. */
int editor_event(Editor *e, unsigned event);

/* A click on the channel view: focus, set or step what is under it, or select, add or remove a layer. A second click
   on a focused field (SH_FIELD) or switch steps it; a click on the connection graphic steps the connection. A drum
   arrow selects the next drum that way and strikes it until editor_button_up. Returns an EA_*. A SH_BAR press is
   followed by editor_bar while the button stays down; a SH_FADER press only focuses the crossfader, whose value is
   the caller's to set. */
int editor_press(Editor *e, const SynthHit *h, int x);

/* Opens the help on `page` (1 or 2), or closes it with 0. Opening releases the piano's held keys first. */
void editor_help(Editor *e, int page);

/* Ctrl+Z and Ctrl+Y: restores the channel's previous or next program from its own history, putting the selection right
   for it: through engine_restore when the step was a change of program, else through engine_set_program. On drums it is
   the drum side's history: a step of a drum puts it back through engine_set_drum and selects it (refused for lack of
   memory, the step stays where it was), a step of a kit through engine_restore_kit.
   Nothing when there is none. */
void editor_undo(Editor *e);
void editor_redo(Editor *e);

/* Random (`mutate` 0, F12) or Mutate (1, F11): a new voice for each layer's shape, or a nudge of each, as one undo
   step; with `selected_only` (Shift+F12, Shift+F11) the selected layer's alone. The number of layers and of
   operators, Detune, Interval and a drum's pitch stay. Then plays the last piano key struck (C4 until one is), or on
   drums the selected drum: a note the piano holds is struck again (note-off, note-on) and stays the piano's, any
   other is struck and held until F11 and F12 are both up. Returns 1 when the sound changed. */
int editor_dice(Editor *e, int mutate, int selected_only);

/* The piano: 29 keys, from C3, or on a drum channel from key 36 (the kick), that play through engine_message with
   velocity 100 and are held until released. A key already down is ignored (typematic). Every note-off goes to the channel
   and the note the key started, whatever the channel is by then; a normal release, never a cut. */
unsigned long piano_held(void);                 /* the keys down, bit k for key k */
int piano_note(int key);                        /* the MIDI note that held key 0-28 started */
void piano_down(int part, int key);             /* key 0-28 down on channel `part` */
void piano_up(int key);                         /* key 0-28 up */
/* Every held key up, and the drum a step or the dice struck: before the channel or view changes, or an overlay
   opens. */
void piano_release(void);

/* One kbd event, before anything else sees it, whatever the view or overlay: a break releases its piano key, the
   drum its Ctrl+Up or Ctrl+Down struck and, when F11 and F12 are both up, the note Random or Mutate holds. A make
   plays its piano key on `part` when `playing` (no help or prompt open) and neither Ctrl nor Alt is held, and
   returns 1 then (a typematic repeat sends nothing); any other event returns 0 for the view or overlay to take. */
int piano_event(int part, int playing, unsigned event);

#endif
