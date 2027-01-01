/* The banks of programs a channel can pick from, and their drum kits, converted from src/banks by the build.
   SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_BANK_H
#define SYNBLAST_BANK_H

#include "sounds.h"

/* Banks and numbers count from 0 here, as MIDI does; only the screen counts from 1. */
#define BANK_PROGRAMS 128
#define BANK_USER 64         /* the player's banks start here (U65 on screen); 120 to 127 are reserved. None exists yet */

typedef struct { unsigned char bank, number; } slot_t;

typedef struct {
    const char *name;
    unsigned char low, count;         /* its keys run from `low`, without a gap */
    const program_t __far *drums;     /* drums[k] is the drum on key low + k */
} kit_t;

int bank_exists(int bank);

/* The nearest bank that exists in direction `dir` (+1 or -1), or `bank` when there is none. */
int bank_next(int bank, int dir);

/* The bank must exist. */
const char *bank_name(int bank);

/* "F1" to "F64" for a factory bank, "U65" to "U120" for a player's. */
void bank_label(int bank, char out[5]);

/* Program `number` (0 to BANK_PROGRAMS - 1) of a bank that exists. It is far data: copy it out with _fmemcpy or a
   structure assignment, and compare it with _fmemcmp. */
const program_t __far *bank_program(int bank, int number);

/* The kit in a slot (0 to BANK_PROGRAMS - 1) of a bank that exists, or NULL for an empty one. Its drums are far data,
   as programs are. */
const kit_t *bank_kit(int bank, int number);

/* The nearest filled slot in direction `dir` (+1 or -1), or `number` when there is none. */
int bank_kit_next(int bank, int number, int dir);

/* The number in the first factory bank that each channel starts on. */
extern const unsigned char bank_default[16];

#endif
