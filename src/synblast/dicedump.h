/* Lab only: /DUMP=dice, the dice's output for the host to judge. SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_DICEDUMP_H
#define SYNBLAST_DICEDUMP_H

/* Seeds the dice with a fixed number and writes, for 2- and then 4-operator voices, 1,000 rolls and 1,000 mutations to
   `path`. Each record is ops (2 or 4), mutated (0 or 1), the voice before and the voice after; a voice is conn, fb and
   then 4 operators of 12 values in P_* order. A roll's voice before is the one it replaced; a mutation's is a fresh
   roll. Returns 0 when the file cannot be written. */
int dice_dump(const char *path);

#endif
