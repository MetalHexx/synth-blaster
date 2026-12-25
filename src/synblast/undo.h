/* Undo and redo of whole-program snapshots, one history per channel, from ReBeep Studio's. A channel's history is keyed
   by the channel, never by the editor, so it survives moving away and back. All 16 live in one far block (10 undo and 10
   redo snapshots each, 40,000 bytes). Without the block every call does nothing: the program runs without undo.
   SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_UNDO_H
#define SYNBLAST_UNDO_H

#include "sounds.h"

#define UNDO_MAX 10   /* steps kept per channel; the oldest is dropped beyond it */

/* Allocates the histories, empty. Returns 1, or 0 when memory runs out: the program then runs without undo. */
int undo_init(void);

/* Releases the histories. Safe when undo_init never ran or failed. */
void undo_done(void);

/* Is there a history to record in (undo_init returned 1)? */
int undo_ready(void);

/* Records an edit of channel `part` about to happen: pushes `before` unless `repeat` is set and `key` equals the last
   edit's key (a held key, or a drag along a bar, is one step). A push clears redo. */
void undo_edit(int part, const program_t *before, unsigned key, int repeat);

/* Forgets channel `part`'s last key, so its next edit starts a new step. */
void undo_break(int part);

/* Swaps `cur` with the previous (undo) or next (redo) snapshot of channel `part`; the coalescing key is forgotten.
   Returns 0 when there is nothing to do. */
int undo_undo(int part, program_t *cur);
int undo_redo(int part, program_t *cur);

#endif
