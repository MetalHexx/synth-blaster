/* SPDX-License-Identifier: MIT */
#include <stdio.h>
#include "bank.h"
#include "bankdata.h"   /* generated into build/gen: the banks, bank_table, bank_names, bank_default */

#define BANK_LIMIT 120   /* the first reserved bank */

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
