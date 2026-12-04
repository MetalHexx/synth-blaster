/* SPDX-License-Identifier: MIT */
#include <string.h>
#include "sounds.h"

#define FADE_MAX 55

/* Per RR 0-15: a quarter of 39.3 s / 2^(RR-1), in 55 ms ticks rounded up, at most 55. RR 0 never releases. */
static const unsigned char fade_table[16] = {55, 55, 55, 45, 23, 12, 6, 3, 2, 1, 1, 1, 1, 1, 1, 1};

static const unsigned char ksl_bits[4] = {0, 2, 1, 3};

static void op_regs(const Op *o, unsigned char out[5])
{
    const unsigned char *p = o->v;

    out[0] = (unsigned char)((p[P_TREM] & 1) << 7 | (p[P_VIB] & 1) << 6 | (p[P_SUS] & 1) << 5 | (p[P_KSR] & 1) << 4 |
                             (p[P_MULT] & 15));
    out[1] = (unsigned char)(ksl_bits[p[P_KSL] & 3] << 6 | (63 - (p[P_OL] & 63)));
    out[2] = (unsigned char)((p[P_AR] & 15) << 4 | (p[P_DR] & 15));
    out[3] = (unsigned char)((15 - (p[P_SL] & 15)) << 4 | (p[P_RR] & 15));
    out[4] = (unsigned char)(p[P_WAVE] & 7);
}

void sound_regs2(const Voice *v, unsigned char rec[11])
{
    unsigned char m[5];
    unsigned char c[5];
    int r;

    op_regs(&v->op[0], m);
    op_regs(&v->op[1], c);
    for (r = 0; r < 5; r++) {
        rec[r * 2] = m[r];
        rec[r * 2 + 1] = c[r];
    }
    rec[10] = (unsigned char)((v->fb & 7) * 2 + (v->conn ? 1 : 0));
}

void sound_regs4(const Voice *v, unsigned char rec[22])
{
    unsigned char o[4][5];
    int i;
    int r;

    for (i = 0; i < 4; i++) op_regs(&v->op[i], o[i]);
    for (r = 0; r < 5; r++)
        for (i = 0; i < 4; i++) rec[r * 4 + i] = o[i][r];
    rec[20] = (unsigned char)((v->fb & 7) * 2 + (v->conn & 1));
    rec[21] = (unsigned char)((v->conn >> 1) & 1);
}

unsigned voice_carriers(const Voice *v, int ops)
{
    static const unsigned char two[2] = {0x02, 0x03};
    static const unsigned char four[4] = {0x08, 0x09, 0x0A, 0x0D};

    return ops == 4 ? four[v->conn & 3] : two[v->conn & 1];
}

unsigned sound_carriers(const sound_t *s)
{
    return voice_carriers(&s->v, s->ops);
}

unsigned sound_fade_ticks(const sound_t *s)
{
    unsigned carriers = sound_carriers(s);
    unsigned ticks = 1;
    int k;

    for (k = 0; k < 4; k++) {
        if (carriers & (1u << k)) {
            unsigned t = fade_table[s->v.op[k].v[P_RR] & 15];

            if (t > ticks) ticks = t;
        }
    }
    return ticks > FADE_MAX ? FADE_MAX : ticks;
}

/* An operator that plays nothing: the same values with attack rate 0 and output level 0. */
static void silent(Op *dst, const Op *src)
{
    *dst = *src;
    dst->v[P_AR] = 0;
    dst->v[P_OL] = 0;
}

void sound_set_ops(sound_t *s, int ops)
{
    Voice *v = &s->v;
    Voice two;

    if (s->ops == ops) return;
    if (ops == 4) {
        two = *v;
        memset(v, 0, sizeof *v);
        v->fb = two.fb;
        v->op[0] = two.op[0];
        if (two.conn == 0) {
            v->conn = 2;
            v->op[1] = two.op[1];
            silent(&v->op[2], &two.op[0]);
            silent(&v->op[3], &two.op[1]);
        } else {
            v->conn = 3;
            silent(&v->op[1], &two.op[0]);
            silent(&v->op[2], &two.op[1]);
            v->op[3] = two.op[1];
        }
    } else {
        if (v->conn == 3) v->op[1] = v->op[3];
        v->conn &= 1;
        memset(&v->op[2], 0, 2 * sizeof v->op[2]);
    }
    s->ops = (unsigned char)ops;
}

/* AR DR SL RR OL KSL MULT WAVE TREM VIB SUS KSR */
#define OP(ar, dr, sl, rr, ol, ksl, mult, wave, trem, vib, sus, ksr) \
    {{ar, dr, sl, rr, ol, ksl, mult, wave, trem, vib, sus, ksr}}

const sound_t sounds[SOUNDS] = {
    {"Grand Piano", 2, 0, {0, 3, {
        OP(15, 6, 8, 6, 40, 1, 1, 0, 0, 0, 0, 1),
        OP(15, 4, 4, 6, 63, 1, 1, 0, 0, 0, 0, 1)}}},
    {"Finger Bass", 2, 0, {0, 4, {
        OP(15, 7, 6, 7, 34, 0, 1, 0, 0, 0, 0, 0),
        OP(15, 5, 5, 8, 58, 0, 1, 0, 0, 0, 0, 0)}}},
    {"Warm Strings", 4, 0, {1, 2, {
        OP(7, 2, 13, 4, 45, 0, 1, 0, 0, 1, 1, 0),
        OP(8, 3, 12, 4, 28, 0, 1, 0, 0, 1, 1, 0),
        OP(8, 3, 12, 5, 30, 0, 2, 0, 0, 0, 1, 0),
        OP(8, 2, 14, 4, 58, 0, 1, 0, 0, 1, 1, 0)}}},
    {"Jazz Electric", 4, 0, {2, 5, {
        OP(12, 11, 0, 13, 3, 0, 3, 0, 0, 0, 0, 1),
        OP(10, 2, 14, 1, 62, 0, 1, 0, 0, 1, 0, 1),
        OP(11, 5, 7, 4, 32, 2, 5, 5, 0, 0, 1, 1),
        OP(13, 8, 14, 12, 57, 2, 0, 0, 1, 0, 0, 0)}}},
    {"Drawbar Organ", 2, 0, {1, 1, {
        OP(15, 0, 15, 6, 50, 0, 1, 0, 0, 0, 1, 0),
        OP(15, 0, 15, 6, 50, 0, 2, 0, 0, 1, 1, 0)}}},
    {"Square Lead", 2, 0, {0, 0, {
        OP(15, 0, 15, 7, 20, 0, 1, 0, 0, 0, 1, 0),
        OP(15, 0, 15, 7, 52, 0, 1, 6, 0, 1, 1, 0)}}},
    {"Soft Pad", 2, 0, {0, 1, {
        OP(5, 3, 12, 4, 22, 0, 1, 0, 0, 1, 1, 0),
        OP(5, 2, 14, 4, 56, 0, 1, 0, 0, 1, 1, 0)}}},
    {"Bell", 2, 0, {1, 4, {
        OP(15, 4, 5, 8, 53, 1, 6, 3, 0, 0, 0, 0),
        OP(13, 2, 11, 5, 51, 2, 1, 6, 1, 0, 0, 1)}}},
    {"Pluck", 2, 0, {0, 2, {
        OP(15, 9, 0, 8, 36, 0, 2, 0, 0, 0, 0, 0),
        OP(15, 7, 0, 8, 60, 0, 1, 0, 0, 0, 0, 0)}}},
    {"Brass", 2, 0, {0, 5, {
        OP(12, 2, 12, 7, 40, 0, 1, 0, 0, 0, 1, 0),
        OP(10, 1, 14, 7, 60, 0, 1, 0, 0, 0, 1, 0)}}},
    {"Clavinet", 2, 0, {0, 4, {
        OP(15, 8, 4, 9, 44, 0, 3, 2, 0, 0, 0, 0),
        OP(15, 8, 3, 9, 58, 0, 1, 0, 0, 0, 0, 0)}}},
    {"Sub Bass", 2, -1, {1, 1, {
        OP(9, 0, 3, 6, 51, 0, 0, 0, 0, 0, 1, 1),
        OP(6, 6, 5, 8, 58, 0, 1, 5, 1, 0, 1, 0)}}},
    {"Marimba", 2, 0, {0, 0, {
        OP(15, 10, 0, 9, 30, 0, 4, 0, 0, 0, 0, 0),
        OP(15, 6, 0, 8, 62, 0, 1, 0, 0, 0, 0, 0)}}},
    {"Flute", 2, 0, {0, 0, {
        OP(9, 0, 15, 6, 12, 0, 1, 0, 0, 0, 1, 0),
        OP(10, 0, 15, 6, 56, 0, 1, 0, 0, 1, 1, 0)}}},
    {"Saw Lead", 2, 0, {0, 7, {
        OP(15, 0, 15, 7, 40, 0, 1, 0, 0, 0, 1, 0),
        OP(15, 0, 15, 7, 58, 0, 1, 0, 0, 1, 1, 0)}}},
    {"Choir", 2, 0, {0, 0, {
        OP(6, 1, 13, 5, 18, 0, 2, 0, 0, 1, 1, 0),
        OP(6, 1, 14, 5, 54, 0, 1, 0, 0, 1, 1, 0)}}}
};
