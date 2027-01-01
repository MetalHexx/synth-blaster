/* SPDX-License-Identifier: MIT */
#include <stdio.h>
#include "bank.h"
#include "bankdata.h"   /* generated into build/gen: the banks and kits, their tables, bank_default */

#define BANK_LIMIT 120   /* the first reserved bank */
#define KIT_SLOT   0     /* the one filled kit slot of a factory bank */

int bank_exists(int bank)
{
    return bank >= 0 && bank < BANK_COUNT;
}

int bank_next(int bank, int dir)
{
    int step = dir < 0 ? -1 : 1;
    int b;

    for (b = bank + step; b >= 0 && b < BANK_LIMIT; b += step)
        if (bank_exists(b)) return b;
    return bank;
}

const char *bank_name(int bank)
{
    return bank_names[bank];
}

void bank_label(int bank, char out[5])
{
    sprintf(out, "%c%d", bank < BANK_USER ? 'F' : 'U', bank + 1);
}

const program_t __far *bank_program(int bank, int number)
{
    return bank_table[bank] + number;
}

const kit_t *bank_kit(int bank, int number)
{
    return number == KIT_SLOT ? &kit_table[bank_kits[bank]] : NULL;
}

int bank_kit_next(int bank, int number, int dir)
{
    int step = dir < 0 ? -1 : 1;
    int n;

    for (n = number + step; n >= 0 && n < BANK_PROGRAMS; n += step)
        if (bank_kit(bank, n) != NULL) return n;
    return number;
}
