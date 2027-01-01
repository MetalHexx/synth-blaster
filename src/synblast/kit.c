/* SPDX-License-Identifier: MIT */
#include <malloc.h>
#include <stddef.h>
#include <stdio.h>
#include <string.h>
#include "kit.h"
#include "sounds.h"

#define MIDI_KEYS 128

struct kit_copy {
    unsigned char edits;               /* how many drums differ from the factory's */
    unsigned char edited[MIDI_KEYS];   /* 1 for each of those */
    program_t drums[1];                /* the kit's `count` drums */
};

kit_copy_t __far *kit_copy_new(const kit_t *kit)
{
    unsigned bytes = kit->count * sizeof(program_t);
    kit_copy_t __far *copy = (kit_copy_t __far *)_fmalloc(offsetof(struct kit_copy, drums) + bytes);

    if (!copy) return NULL;
    _fmemset(copy, 0, offsetof(struct kit_copy, drums));
    _fmemcpy(copy->drums, kit->drums, bytes);
    return copy;
}

void kit_copy_free(kit_copy_t __far *copy)
{
    _ffree(copy);
}

program_t __far *kit_copy_drums(kit_copy_t __far *copy)
{
    return copy->drums;
}

void kit_copy_set(kit_copy_t __far *copy, unsigned k, const program_t *p, const program_t __far *factory)
{
    unsigned char differs = (unsigned char)(_fmemcmp(p, factory, sizeof *p) != 0);

    copy->drums[k] = *p;
    copy->edits = (unsigned char)(copy->edits - copy->edited[k] + differs);
    copy->edited[k] = differs;
}

int kit_copy_edited(const kit_copy_t __far *copy, unsigned k)
{
    return copy->edited[k];
}

unsigned kit_copy_edits(const kit_copy_t __far *copy)
{
    return copy->edits;
}

static int dump_kit(FILE *out, int bank, int slot, const kit_t *kit)
{
    unsigned char record[5];
    program_t drum;
    unsigned k;

    for (k = 0; k < kit->count; k++) {
        drum = kit->drums[k];
        record[0] = (unsigned char)bank;
        record[1] = (unsigned char)slot;
        record[2] = (unsigned char)(kit->low + k);
        record[3] = (unsigned char)program_rings(&drum);
        record[4] = (unsigned char)program_ring_ticks(&drum);
        if (fwrite(record, 1, sizeof record, out) != sizeof record) return 0;
    }
    return 1;
}

int kit_dump(const char *path)
{
    FILE *out = fopen(path, "wb");
    int bank;
    int slot;
    int ok = 1;

    if (!out) return 0;
    for (bank = 0; bank < BANK_USER; bank++) {
        if (!bank_exists(bank)) continue;
        for (slot = 0; slot < BANK_PROGRAMS && ok; slot++) {
            if (bank_kit(bank, slot)) ok = dump_kit(out, bank, slot, bank_kit(bank, slot));
        }
    }
    if (fclose(out) != 0) ok = 0;
    return ok;
}
