/* SPDX-License-Identifier: MIT */
#include <conio.h>
#include "fm.h"

/* A note is dozens of calls into this file, and a 386SX has to keep up with the cable: no stack checks, and port I/O
   inline. */
#pragma off (check_stack)
#pragma intrinsic(inp, outp)

#define PORT_ADDR1 0x388
#define PORT_ADDR2 0x38A

#define REG_TEST   0x01
#define REG_TIMER1 0x02
#define REG_TIMCTL 0x04
#define REG_RHYTHM 0xBD
#define DEPTH_DEEP 0xC0   /* BDh: tremolo depth 80h, vibrato depth 40h */
#define REG_PAIRS  0x104
#define REG_NEW    0x105

#define REG_FNUMLO 0xA0
#define REG_KEYBLK 0xB0
#define REG_FBCNT  0xC0
#define REG_KSLTL  0x40

#define OPERATORS  0x16   /* the offsets of one operator range, 20h-35h; 4 of the 22 are unused */
#define CHANNELS   9
#define TL_OFF     0x3F

/* Status reads after each write: after the index write, after the data write. */
#define OPL2_IDX_READS  6
#define OPL2_DATA_READS 35
#define OPL3_IDX_READS  2
#define OPL3_DATA_READS 2

const unsigned char fm_pair_first[6] = {0, 1, 2, 9, 10, 11};

static const unsigned char op_off[9] = {0, 1, 2, 8, 9, 10, 16, 17, 18};
static const unsigned op_bases[5] = {0x20, 0x40, 0x60, 0x80, 0xE0};
static const unsigned ch_bases[3] = {REG_FNUMLO, REG_KEYBLK, REG_FBCNT};

static int idx_reads = OPL2_IDX_READS;
static int data_reads = OPL2_DATA_READS;
static unsigned char copy[0x200];

static void hw_write(unsigned reg, unsigned char val)
{
    unsigned port = (reg & 0x100) ? PORT_ADDR2 : PORT_ADDR1;
    int i;

    outp(port, reg & 0xFF);
    for (i = 0; i < idx_reads; i++) inp(PORT_ADDR1);
    outp(port + 1, val);
    for (i = 0; i < data_reads; i++) inp(PORT_ADDR1);
}

/* A write that always reaches the chip, and is recorded. */
static void force_write(unsigned reg, unsigned char val)
{
    hw_write(reg, val);
    copy[reg] = val;
}

static void reset_timers(void)
{
    hw_write(REG_TIMCTL, 0x60);
    hw_write(REG_TIMCTL, 0x80);
}

int fm_detect(void)
{
    int i;
    unsigned status;

    reset_timers();
    if (inp(PORT_ADDR1) & 0xE0) return 0;
    hw_write(REG_TIMER1, 0xFF);
    hw_write(REG_TIMCTL, 0x21);
    for (i = 0; i < 200; i++) inp(PORT_ADDR1);
    status = (unsigned)inp(PORT_ADDR1) & 0xE0;
    reset_timers();
    if (status != 0xC0) return 0;
    if (inp(PORT_ADDR1) & 0x06) {
        idx_reads = OPL2_IDX_READS;
        data_reads = OPL2_DATA_READS;
        return 2;
    }
    idx_reads = OPL3_IDX_READS;
    data_reads = OPL3_DATA_READS;
    return 3;
}

void fm_init(void)
{
    unsigned bank;
    unsigned i;
    int r;

    force_write(REG_NEW, 0x01);
    force_write(REG_PAIRS, 0x00);
    for (bank = 0; bank <= 0x100; bank += 0x100) {
        for (r = 0; r < 5; r++)
            for (i = 0; i < OPERATORS; i++)
                force_write(bank + op_bases[r] + i, op_bases[r] == REG_KSLTL ? TL_OFF : 0);
        for (r = 0; r < 3; r++)
            for (i = 0; i < CHANNELS; i++) force_write(bank + ch_bases[r] + i, 0);
    }
    force_write(REG_RHYTHM, 0x00);
    force_write(0x08, 0x00);
    force_write(REG_TEST, 0x20);
}

/* Both take the bank and the voice within it by subtraction: a division here costs a 386SX dearly. */
unsigned fm_ch_reg(unsigned base, int voice)
{
    return base + (unsigned)(voice < 9 ? voice : 0x100 + voice - 9);
}

unsigned fm_op_reg(unsigned base, int voice, int op)
{
    if (voice >= 9) {
        base += 0x100;
        voice -= 9;
    }
    return base + op_off[voice] + (op ? 3 : 0);
}

void fm_write(unsigned reg, unsigned char val)
{
    reg &= 0x1FF;
    if (copy[reg] == val) return;
    force_write(reg, val);
}

unsigned char fm_reg(unsigned reg)
{
    return copy[reg & 0x1FF];
}

void fm_set_pair(int pair, int four)
{
    unsigned char bit = (unsigned char)(1 << pair);
    unsigned char val = fm_reg(REG_PAIRS);

    fm_write(REG_PAIRS, (unsigned char)(four ? (val | bit) : (val & ~bit)));
}

void fm_set_deep(int deep)
{
    fm_write(REG_RHYTHM, deep ? DEPTH_DEEP : 0x00);
}

int fm_deep(void)
{
    return (fm_reg(REG_RHYTHM) & DEPTH_DEEP) != 0;
}

void fm_shutdown(void)
{
    int v;

    for (v = 0; v < FM_VOICES; v++) fm_write(fm_ch_reg(REG_KEYBLK, v), 0);
    for (v = 0; v < FM_VOICES; v++) {
        fm_write(fm_op_reg(REG_KSLTL, v, 0), TL_OFF);
        fm_write(fm_op_reg(REG_KSLTL, v, 1), TL_OFF);
    }
    fm_set_deep(0);
    fm_write(REG_PAIRS, 0x00);
    fm_write(REG_NEW, 0x00);
}
