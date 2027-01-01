/* Undo and redo of whole-program snapshots, one history per channel, from ReBeep Studio's. A step is a program, the
   bank and number it came from, and whether the change it records was one of program or an edit. A channel's history is
   keyed by the channel, never by the editor, so it survives moving away and back. All 16 live in one far block (10 undo
   and 10 redo steps each, 41,920 bytes). Without the block every call does nothing: the program runs without undo.
   SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_UNDO_H
#define SYNBLAST_UNDO_H

#include "bank.h"
#include "sounds.h"

#define UNDO_MAX 10   /* steps kept per channel; the oldest is dropped beyond it */

/* What undo_undo and undo_redo say they stepped over. */
#define UNDO_EDIT 1
#define UNDO_PICK 2   /* a change of program */

/* Allocates the histories, empty. Returns 1, or 0 when memory runs out: the program then runs without undo. */
int undo_init(void);

/* Releases the histories. Safe when undo_init never ran or failed. */
void undo_done(void);

/* Records an edit of channel `part` about to happen: pushes `before`, which came from slot `from`, unless `repeat` is
   set and `key` equals the last edit's key (a held key, or a drag along a bar, is one step). A push clears redo. */
void undo_edit(int part, const program_t *before, slot_t from, unsigned key, int repeat);

/* Records a change of program of channel `part`, from `before` in slot `from`, as a step of its own; redo is cleared and
   the coalescing key forgotten. It costs one copy, a full history included: a program change over MIDI records its step
   on the MIDI path. */
void undo_pick(int part, const program_t *before, slot_t from);

/* Forgets channel `part`'s last key, so its next edit starts a new step. */
void undo_break(int part);

/* Swaps `cur` and `from`, the channel's program and its slot, with the previous (undo) or next (redo) step of channel
   `part`; the coalescing key is forgotten. Returns UNDO_EDIT or UNDO_PICK for the change stepped over, or 0, with both
   untouched, when there is nothing to do. */
int undo_undo(int part, program_t *cur, slot_t *from);
int undo_redo(int part, program_t *cur, slot_t *from);

#endif
