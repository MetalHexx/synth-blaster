/* SPDX-License-Identifier: MIT */
#include <string.h>
#include "sounds.h"

/* A note-on builds its registers here, and a 386SX has to keep up with the cable: no stack checks. */
#pragma off (check_stack)

#define FADE_MAX 55
#define RING_MAX 255

/* Per RR 0-15: a quarter of 39.3 s / 2^(RR-1), in 55 ms ticks rounded up, at most 55. RR 0 never releases. */
static const unsigned char fade_table[16] = {55, 55, 55, 45, 23, 12, 6, 3, 2, 1, 1, 1, 1, 1, 1, 1};

/* The same basis in sixteenths of a tick, for a ring time's three phases: 48 dB at rate 1-15 takes RATE_TIME >> rate.
   Rate 0 never gets there. */
#define RATE_TIME 5716U
#define SL_STEPS 16          /* 48 dB in the sustain level's 3 dB steps */
#define RING_FOREVER 0xFFFFU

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

unsigned layer_carriers(const Layer *l)
{
    return voice_carriers(&l->v, l->ops);
}

static unsigned layer_fade_ticks(const Layer *l)
{
    unsigned carriers = layer_carriers(l);
    unsigned ticks = 1;
    int k;

    for (k = 0; k < 4; k++) {
        if ((carriers & (1u << k)) && l->v.op[k].v[P_AR]) {
            unsigned t = fade_table[l->v.op[k].v[P_RR] & 15];

            if (t > ticks) ticks = t;
        }
    }
    return ticks > FADE_MAX ? FADE_MAX : ticks;
}

unsigned program_fade_ticks(const program_t *p)
{
    unsigned ticks = layer_fade_ticks(&p->layer[0]);

    if (p->layers == 2) {
        unsigned second = layer_fade_ticks(&p->layer[1]);

        if (second > ticks) ticks = second;
    }
    return ticks;
}

int program_rings(const program_t *p)
{
    int l;
    int k;

    for (l = 0; l < p->layers; l++) {
        unsigned carriers = layer_carriers(&p->layer[l]);

        for (k = 0; k < 4; k++) {
            const unsigned char *v = p->layer[l].v.op[k].v;

            if ((carriers & (1u << k)) && v[P_AR] && v[P_SUS]) return 0;
        }
    }
    return 1;
}

/* An operator's attack, its decay to its sustain level and its release from there to 48 dB down, in sixteenths of a
   tick, or RING_FOREVER. */
static unsigned op_ring_time(const unsigned char *v)
{
    unsigned level = 15 - (v[P_SL] & 15);   /* in 3 dB steps down; 15 is the chip's 93 dB */
    unsigned time = RATE_TIME >> (v[P_AR] & 15);

    if (level == 15) level = SL_STEPS;
    if (level) {
        if (!(v[P_DR] & 15)) return RING_FOREVER;
        time += ((RATE_TIME >> (v[P_DR] & 15)) * level) >> 4;
    }
    if (level < SL_STEPS) {
        if (!(v[P_RR] & 15)) return RING_FOREVER;
        time += ((RATE_TIME >> (v[P_RR] & 15)) * (SL_STEPS - level)) >> 4;
    }
    return time;
}

unsigned program_ring_ticks(const program_t *p)
{
    unsigned longest = 1;
    int l;
    int k;

    for (l = 0; l < p->layers; l++) {
        unsigned carriers = layer_carriers(&p->layer[l]);

        for (k = 0; k < 4; k++) {
            const unsigned char *v = p->layer[l].v.op[k].v;

            if ((carriers & (1u << k)) && v[P_AR]) {
                unsigned time = op_ring_time(v);

                if (time > longest) longest = time;
            }
        }
    }
    return longest > RING_MAX * 16 ? RING_MAX : (longest + 15) >> 4;
}

unsigned program_shape(const program_t *p)
{
    unsigned shape = p->layer[0].ops == 4 ? SHAPE_FOUR : 0;

    if (p->layers == 2) shape |= SHAPE_LAYERED | (p->layer[1].ops == 4 ? SHAPE_FOUR << 1 : 0);
    return shape;
}

/* An operator that plays nothing: the same values with attack rate 0 and output level 0. */
static void silent(Op *dst, const Op *src)
{
    *dst = *src;
    dst->v[P_AR] = 0;
    dst->v[P_OL] = 0;
}

void layer_set_ops(Layer *l, int ops)
{
    Voice *v = &l->v;
    Voice two;

    if (l->ops == ops) return;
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
    l->ops = (unsigned char)ops;
}

void program_add_layer(program_t *p)
{
    if (p->layers == 2) return;
    p->layer[1] = p->layer[0];
    p->layer[1].detune = DETUNE_ADDED;
    p->layers = 2;
}

void program_remove_layer(program_t *p)
{
    if (p->layers == 1) return;
    memset(&p->layer[1], 0, sizeof p->layer[1]);
    p->layers = 1;
}
