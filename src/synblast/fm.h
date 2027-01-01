/* SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_FM_H
#define SYNBLAST_FM_H

#define FM_VOICES 18
#define FM_LEFT   0x10   /* C0h output bits */
#define FM_RIGHT  0x20
#define FM_CENTRE 0x30
#define FM_KEY_ON 0x20   /* B0h */

/* Timer test at 388h: 0 none, 2 OPL2, 3 OPL3. Picks the write delays. */
int fm_detect(void);

/* Takes the OPL3 and makes the register copy match the chip. */
void fm_init(void);

/* Hands the chip back silent, at Shallow depth. */
void fm_shutdown(void);

/* reg 000h-1FFh, bit 8 = bank 1. Skips a value the copy already holds. */
void fm_write(unsigned reg, unsigned char val);

/* The copy: the last value written. */
unsigned char fm_reg(unsigned reg);

/* The chip's tremolo and vibrato depth, the two together for every voice: Deep, or Shallow as fm_init leaves it.
   fm_deep reads it from the register copy. */
void fm_set_deep(int deep);
int fm_deep(void);

/* A0h, B0h or C0h of voice 0-17 (9-17 are bank 1). */
unsigned fm_ch_reg(unsigned base, int voice);

/* 20h, 40h, 60h, 80h or E0h of voice 0-17; op 0 = the voice's first operator, 1 = its second. */
unsigned fm_op_reg(unsigned base, int voice, int op);

/* Pair p joins voice fm_pair_first[p] and fm_pair_first[p] + 3 in four-operator mode. */
extern const unsigned char fm_pair_first[6];

/* Sets or clears 104h bit `pair`, through fm_write. */
void fm_set_pair(int pair, int four);

#endif
