/* The dice dump (see dicedump.h). SPDX-License-Identifier: MIT */
#include <stdio.h>
#include <string.h>

#include "dice.h"
#include "dicedump.h"

#define DUMP_SEED   0x5B1A57E5UL
#define DUMP_ROUNDS 1000
#define DUMP_WAVMAX 7

static int put_record(FILE *out, int ops, int mutated, const Voice *before, const Voice *after)
{
    unsigned char head[2];

    head[0] = (unsigned char)ops;
    head[1] = (unsigned char)mutated;
    return fwrite(head, 1, sizeof head, out) == sizeof head && fwrite(before, 1, sizeof *before, out) == sizeof *before &&
           fwrite(after, 1, sizeof *after, out) == sizeof *after;
}

int dice_dump(const char *path)
{
    FILE *out = fopen(path, "wb");
    Voice before;
    Voice after;
    int ops;
    int mutated;
    int i;
    int ok = 1;

    if (!out) return 0;
    dice_seed(DUMP_SEED);
    for (ops = 2; ops <= 4; ops += 2) {
        for (mutated = 0; mutated < 2; mutated++) {
            memset(&after, 0, sizeof after);
            for (i = 0; i < DUMP_ROUNDS && ok; i++) {
                if (mutated) {
                    dice_roll(&after, ops, DUMP_WAVMAX);
                    before = after;
                    dice_mutate(&after, ops, DUMP_WAVMAX);
                } else {
                    before = after;
                    dice_roll(&after, ops, DUMP_WAVMAX);
                }
                ok = put_record(out, ops, mutated, &before, &after);
            }
        }
    }
    if (fclose(out) != 0) ok = 0;
    return ok;
}
