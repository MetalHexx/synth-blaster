/* Undo and redo, from ReBeep Studio's, one history per side of a channel, so that a switch of sides is never a step. A
   step of the normal side is a whole program, the bank and number it came from, and whether the change it records was one
   of program or an edit. A step of the drum side is one drum of the kit, or a whole kit that was changed away from. A
   history is keyed by the channel, never by the editor, so it survives moving away and back. Each side's 16 live in one
   far block (10 undo and 10 redo steps each: 41,920 bytes of programs, 43,520 of drums). Without its block a side's calls
   do nothing, but that undo_kit frees the kit it is handed: the program runs without that side's undo.
   SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_UNDO_H
#define SYNBLAST_UNDO_H

#include "bank.h"
#include "engine.h"
#include "sounds.h"

#define UNDO_MAX 10   /* steps kept per channel and side; the oldest is dropped beyond it */

/* What a step changed: what undo_undo and undo_redo say they stepped over, and a drum step's kind. */
#define UNDO_EDIT 1
#define UNDO_PICK 2   /* a change of program, or of kit */

/* Allocates the histories, empty. Returns 1, or 0 when memory runs out for either side. */
int undo_init(void);

/* Releases the histories and the kits they own. Safe when undo_init never ran or failed. */
void undo_done(void);

/* Records an edit of channel `part` about to happen: pushes `before`, which came from slot `from`, unless `repeat` is
   set and `key` equals the last edit's key (a held key, or a drag along a bar, is one step). A push clears redo. */
void undo_edit(int part, const program_t *before, slot_t from, unsigned key, int repeat);

/* Records a change of program of channel `part`, from `before` in slot `from`, as a step of its own; redo is cleared and
   the coalescing key forgotten. It costs one copy, a full history included: a program change over MIDI records its step
   on the MIDI path. */
void undo_pick(int part, const program_t *before, slot_t from);

/* Forgets channel `part`'s last keys, so its next edit starts a new step. */
void undo_break(int part);

/* Swaps `cur` and `from`, the channel's program and its slot, with the previous (undo) or next (redo) step of channel
   `part`; the coalescing key is forgotten. Returns UNDO_EDIT or UNDO_PICK for the change stepped over, or 0, with both
   untouched, when there is nothing to do. */
int undo_undo(int part, program_t *cur, slot_t *from);
int undo_redo(int part, program_t *cur, slot_t *from);

/* One step of a drum history. kind: UNDO_EDIT (`key` and `prog`, the drum) or UNDO_PICK (`kit`, whose `own` the step's
   holder owns). */
typedef struct { unsigned char kind, key; program_t prog; kit_ref_t kit; } drum_step_t;

/* A drum edit that has just been made: the drum on `key` as it was before. Pushed unless `repeat` is set and `key` and
   `row` are the last drum edit's, so two drums are never one step. A push clears redo. */
void undo_drum(int part, int key, const program_t *before, unsigned row, int repeat);

/* A change of kit: takes ownership of before.own. A step of its own, which clears redo. It writes no drum: a program
   change over MIDI records it on the MIDI path. A channel's history holds one edited kit, the newest: when another
   arrives, here or through undo_drum_put, the steps at and beyond the older one go. */
void undo_kit(int part, kit_ref_t before);

/* Takes the last change (`redo` 0) or the next one (1) of channel `part`'s drums out of the history, into the caller's
   hands, with any kit it owns. Returns its kind, or 0 when there is none. */
int undo_drum_take(int part, int redo, drum_step_t *s);

/* Gives a step that was taken back to the history, which owns its kit again: onto the other side once it is applied, now
   holding what it replaced, or back where it was. `onto_redo` is 0 for the undo side, 1 for the redo side. */
void undo_drum_put(int part, int onto_redo, const drum_step_t *s);

#endif
