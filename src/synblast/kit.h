/* A channel's own, edited copy of a drum kit, and the lab's dump of the factory kits. SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_KIT_H
#define SYNBLAST_KIT_H

#include "bank.h"
#include "engine.h"

/* A copy of `kit` in far memory with no drum edited, from _fmalloc (about 6.8 KB), or NULL when memory runs out. */
kit_copy_t __far *kit_copy_new(const kit_t *kit);

void kit_copy_free(kit_copy_t __far *copy);

/* The copy's drums, laid out as the kit's: drum `k` is on key low + k. */
program_t __far *kit_copy_drums(kit_copy_t __far *copy);

/* Makes drum `k` of the copy `p`. It counts as edited while it differs from `factory`, that drum of the factory kit. */
void kit_copy_set(kit_copy_t __far *copy, unsigned k, const program_t *p, const program_t __far *factory);

/* Is drum `k` of the copy edited? */
int kit_copy_edited(const kit_copy_t __far *copy, unsigned k);

/* How many drums of the copy are edited. */
unsigned kit_copy_edits(const kit_copy_t __far *copy);

/* Lab only (/DUMP=kits): writes to `path`, for every drum of the kit in each filled slot of each bank, the 5 bytes bank,
   slot (both from 0), key, program_rings and program_ring_ticks. Returns 0 when the file cannot be written. */
int kit_dump(const char *path);

#endif
