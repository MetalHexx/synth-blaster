/* The 16-part engine: MIDI messages in, notes on the OPL3's 18 voices out.
   SPDX-License-Identifier: MIT */
#include <string.h>
#include "engine.h"
#include "../common/clock.h"
#include "bank.h"
#include "fm.h"
#include "kit.h"
#include "sounds.h"

/* A 386SX has to keep up with the cable: no stack checks on the note path. */
#pragma off (check_stack)

#define PAIR_COUNT 6
#define SENSING_TICKS 6      /* active sensing times out after more than 6 BIOS ticks: 330 to 385 ms of silence */
#define MAX_BLOCK 7
#define FNUM_MAX 1023
#define PITCH_LIFT 108       /* semitones added so the pitch never goes negative: octave -4, a full bend down at the
                                widest range, the lowest interval and detune, on note 0 */
#define OCTAVE_STEPS (12 * 32)
/* The first pitch that can be over the chip's top, G of the top block: below it no octave has to be dropped. */
#define PITCH_TOP (((MAX_BLOCK + 10) * 12 + 7) * 32)
#define RANGE_DEFAULT 2      /* the pitch bend's range, in semitones each way */
#define RANGE_MAX 24
#define PARAM_NONE 127       /* both bytes of a registered parameter number that chooses none */

#define REG_KSLTL  0x40
#define REG_SLRR   0x80
#define REG_FNUMLO 0xA0
#define REG_KEYBLK 0xB0
#define REG_FBCNT  0xC0

#define RELEASE_FASTEST 0x0F   /* 80h low nibble */
#define TL_ROW 1               /* index of 40h in op_bases */
#define TL_MAX 63
#define ALL_LAYERS ((1u << LAYERS) - 1u)
#define DRUM_PART 9     /* channel 10, General MIDI's drum channel: it starts on drums */
#define NO_BANK 0xFF    /* no bank select waits */
#define ANY_KEY (-1)    /* every note of a part, not one drum's */
#define KEY_CLOSED_HAT 42
#define KEY_PEDAL_HAT 44
#define KEY_OPEN_HAT 46

enum { EV_ON = 1, EV_OFF, EV_FREE, EV_CUT };
enum { ON_REUSE, ON_FREE, ON_RELEASED, ON_HELD };
enum { OFF_KEY, OFF_PEDAL, OFF_ALL_NOTES, OFF_SENSING, OFF_EDIT, OFF_PICK };
enum { CUT_STOLEN, CUT_ALL_SOUND, CUT_CHOKE };
enum { V_HELD = 1, V_RELEASED };
/* What a refresh rewrites. R_LEVEL << k is the loudness of layer k. */
enum { R_PITCH = 1, R_PAN = 2, R_LEVEL = 4 };
#define R_LEVELS (ALL_LAYERS * R_LEVEL)

/* A note, kept at its first voice. Every voice it holds, of both layers and both halves of a pair, has that voice as
   its owner. */
typedef struct {
    unsigned char state, part, note, vel, shape, down, fade;
    unsigned char removed;   /* its layer 2 has left the program: that may be silenced, never sounded again */
    unsigned char left_behind;   /* a pick or a switch replaced its program: it is never rewritten, only silenced */
    unsigned char drum;      /* struck on a drum channel */
    unsigned char rings;     /* a drum that dies away by itself: its key stays on until it is freed */
    unsigned char first[LAYERS];   /* each layer's first voice, NO_VOICE for a layer the note lacks */
    unsigned long started, released;
    unsigned long off_tick;  /* when its key went off; of a drum that is held or rings, when it was struck. `fade` ticks
                                later the voices are free */
} note_t;

/* What a part's position, crossfader and mutes give each layer, worked out when one of them changes so that a note only
   reads it. */
typedef struct {
    unsigned char att[LAYERS];   /* the crossfader's attenuation, in TL steps */
    unsigned char out[LAYERS];   /* C0h's output bits: none while the layer is silent */
} mix_t;

/* What the two sides of a channel share. `drums` is the side that plays. */
typedef struct {
    unsigned char vol, expr, pan, sus, drums, range;
    int bend;
} channel_t;

/* What each side keeps for itself. A kit's edits are counted in its copy, so `edited` is the normal side's alone. */
typedef struct { unsigned char bank, number, edited, xfade, mute; } side_t;
enum { SIDE_NORMAL, SIDE_DRUMS };

/* A part's kit: the factory one, NULL until the channel first has one, the channel's own copy, or NULL, and the drums
   that play, the copy's while there is one. */
typedef struct {
    const kit_t *kit;
    kit_copy_t __far *own;
    const program_t __far *drums;
} drum_kit_t;

/* What CC 6 writes to: the registered parameter chosen, unless a non-registered pair has been touched since. */
typedef struct {
    unsigned char msb, lsb, nrpn;
} choice_t;

void (*engine_on_event)(const engine_event_t *e);
void (*engine_on_pick)(int part, const program_t *before, slot_t from);
void (*engine_on_kit)(int part, kit_ref_t before);
void (*engine_on_switch)(int part);

static const unsigned op_bases[5] = {0x20, REG_KSLTL, 0x60, REG_SLRR, 0xE0};
static const unsigned char lone[6] = {6, 7, 8, 15, 16, 17};
static const signed char partner[FM_VOICES] = {3, 4, 5, 0, 1, 2, -1, -1, -1, 12, 13, 14, 9, 10, 11, -1, -1, -1};
static const signed char pair_of[FM_VOICES] = {0, 1, 2, 0, 1, 2, -1, -1, -1, 3, 4, 5, 3, 4, 5, -1, -1, -1};
/* Voice x's bit in a mask of voices: a 32-bit shift by a variable is a loop here. */
static const unsigned long voice_bit[FM_VOICES] = {
    0x00001UL, 0x00002UL, 0x00004UL, 0x00008UL, 0x00010UL, 0x00020UL, 0x00040UL, 0x00080UL, 0x00100UL,
    0x00200UL, 0x00400UL, 0x00800UL, 0x01000UL, 0x02000UL, 0x04000UL, 0x08000UL, 0x10000UL, 0x20000UL
};

/* Attenuation in TL steps of 0.75 dB: round(40 * log10(127 / x) / 0.75), at most 63; att[0] = 63, att[127] = 0. */
static const unsigned char att_tab[128] = {
    63, 63, 63, 63, 63, 63, 63, 63, 63, 61, 59, 57, 55, 53, 51, 49,
    48, 47, 45, 44, 43, 42, 41, 40, 39, 38, 37, 36, 35, 34, 33, 33,
    32, 31, 31, 30, 29, 29, 28, 27, 27, 26, 26, 25, 25, 24, 24, 23,
    23, 22, 22, 21, 21, 20, 20, 19, 19, 19, 18, 18, 17, 17, 17, 16,
    16, 16, 15, 15, 14, 14, 14, 13, 13, 13, 13, 12, 12, 12, 11, 11,
    11, 10, 10, 10, 10, 9, 9, 9, 8, 8, 8, 8, 7, 7, 7, 7,
    6, 6, 6, 6, 6, 5, 5, 5, 5, 4, 4, 4, 4, 4, 3, 3,
    3, 3, 3, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 0, 0, 0
};

/* The gentle curve (CURVE_GENTLE), half of att_tab in dB: round(20 * log10(127 / x) / 0.75), at most 63; [0] = 63. */
static const unsigned char gentle_tab[128] = {
    63, 56, 48, 43, 40, 37, 35, 34, 32, 31, 29, 28, 27, 26, 26, 25,
    24, 23, 23, 22, 21, 21, 20, 20, 19, 19, 18, 18, 18, 17, 17, 16,
    16, 16, 15, 15, 15, 14, 14, 14, 13, 13, 13, 13, 12, 12, 12, 12,
    11, 11, 11, 11, 10, 10, 10, 10, 9, 9, 9, 9, 9, 8, 8, 8,
    8, 8, 8, 7, 7, 7, 7, 7, 7, 6, 6, 6, 6, 6, 6, 5,
    5, 5, 5, 5, 5, 5, 5, 4, 4, 4, 4, 4, 4, 4, 3, 3,
    3, 3, 3, 3, 3, 3, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2,
    1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0
};

/* C to B of MIDI octave 4, as F-numbers inside 512-1023: round(f * 2^(20 - block) / 49716) at block 3 for
   C to F#, block 4 for G to B (A = 580 at block 4, as ReBeep's fnum_tab). */
static const unsigned fnum_tab[12] = {690, 731, 774, 820, 869, 921, 975, 517, 547, 580, 615, 651};

/* round(2^(i / 384) * 32768): the F-number's growth over i/32 of a semitone. */
static const unsigned bend_tab[32] = {
    32768, 32827, 32887, 32946, 33005, 33065, 33125, 33185, 33245, 33305, 33365, 33425, 33486, 33546, 33607, 33667,
    33728, 33789, 33850, 33911, 33973, 34034, 34095, 34157, 34219, 34281, 34343, 34405, 34467, 34529, 34591, 34654
};

static channel_t channels[PARTS];
static side_t sides[PARTS][2];
static drum_kit_t kits[PARTS];
static unsigned char waiting_bank[PARTS];   /* the bank select each part's next program change uses, or NO_BANK */
static program_t working[PARTS];            /* each part's normal program */
static program_t drum_near;                 /* the drum a note needs, copied out of far memory */
static mix_t mixes[PARTS][LAYERS];          /* the playing side's, for a program of one layer and of two */
static choice_t choices[PARTS];
static int bend_steps[PARTS];   /* each part's bend at its range, in 1/32 semitones */
static note_t notes[FM_VOICES];
static unsigned char owner[FM_VOICES];   /* NO_VOICE for a free voice */
static unsigned free_voices;
static unsigned long seq;
static unsigned long note_count;
static unsigned long sensing_count;
static unsigned long last_byte;
static int sensing_seen;

static int elapsed(unsigned long now, unsigned long start, unsigned ticks)
{
    return now - start > ticks;
}

static void emit(int kind, int cause, int v)
{
    engine_event_t e;
    const note_t *n = &notes[v];

    if (!engine_on_event) return;
    e.kind = (unsigned char)kind;
    e.cause = (unsigned char)cause;
    e.part = n->part;
    e.note = n->note;
    e.voice = (unsigned char)v;
    e.shape = n->shape;
    e.voice2 = n->first[1];
    engine_on_event(&e);
}

static side_t *playing(int part)
{
    return &sides[part][channels[part].drums];
}

/* The drum on `key` in the part's kit, as the part plays it, or NULL. */
static const program_t __far *drum_of(int part, int key)
{
    const drum_kit_t *d = &kits[part];
    unsigned k;

    if (!d->kit) return NULL;
    k = (unsigned)(key - d->kit->low);
    return k < d->kit->count ? d->drums + k : NULL;
}

/* The program a note that is not left behind reads: its channel's, or on drums the drum on its key, copied near into a
   buffer the next call overwrites. */
static const program_t *note_program(const note_t *n)
{
    if (!channels[n->part].drums) return &working[n->part];
    drum_near = *drum_of(n->part, n->note);
    return &drum_near;
}

/* Works out the part's bend in 1/32 semitones, after the bend or the range changes. The product needs 32 bits. */
static void set_steps(int part)
{
    const channel_t *p = &channels[part];

    bend_steps[part] = (int)(((long)p->bend * p->range + 128) >> 8);
}

/* The F-number of pitch `p` (1/32 semitones from PITCH_LIFT below note 0, never negative) and its block, which may be
   outside the chip's. */
static unsigned pitch_fnum(int p, int *block)
{
    int semi = p / 32;
    int key = semi % 12;
    /* The product over 32768, taken as the high word of twice it: here a long shift by 15 is a 15-pass loop, and this
       runs for every bend of every sounding layer. */
    unsigned f = (unsigned)((((unsigned long)fnum_tab[key] * bend_tab[p % 32] + 16384UL) << 1) >> 16);

    *block = semi / 12 - (key < 7 ? 11 : 10);
    if (f > FNUM_MAX) {
        f = (f + 1) >> 1;
        (*block)++;
    }
    return f;
}

/* The registers of a layer's pitch: the F-number and block for the note's semitones plus the program's octave (a
   fixed-pitch program's own note instead of both), the layer's interval and detune, and the part's bend; a drum takes
   neither octave nor bend. A note that is over the chip's top without its bend drops the octaves that takes; a bend that
   then goes over stops at the top. */
static void pitch_regs(const note_t *n, const program_t *program, const Layer *l, unsigned char *lo, unsigned char *hi)
{
    int played = program->fixed ? program->fixed : (n->drum ? n->note : n->note + program->octave * 12);
    int p = (played + l->interval + PITCH_LIFT) * 32 + l->detune;
    int steps = n->drum ? 0 : bend_steps[n->part];
    int block;
    unsigned f;

    if (p >= PITCH_TOP) {
        pitch_fnum(p, &block);
        if (block > MAX_BLOCK) p -= (block - MAX_BLOCK) * OCTAVE_STEPS;
    }
    f = pitch_fnum(p + steps, &block);
    if (block > MAX_BLOCK) {
        block = MAX_BLOCK;
        f = FNUM_MAX;
    } else if (block < 0) {
        f = (f + (1U << (-block - 1))) >> -block;
        block = 0;
    }
    *lo = (unsigned char)(f & 0xFF);
    *hi = (unsigned char)(block << 2 | (int)(f >> 8));
}

/* A0h and B0h of each layer's first voice, by the note's program `p`; `key` is FM_KEY_ON or 0. */
static void write_pitch(const note_t *n, const program_t *p, unsigned char key)
{
    unsigned char lo;
    unsigned char hi;
    int k;

    for (k = 0; k < LAYERS; k++) {
        int v = n->first[k];

        if (v == NO_VOICE) continue;
        pitch_regs(n, p, &p->layer[k], &lo, &hi);
        fm_write(fm_ch_reg(REG_FNUMLO, v), lo);
        fm_write(fm_ch_reg(REG_KEYBLK, v), (unsigned char)(hi | key));
    }
}

/* The key-on bit a note's voices have: its layers are keyed together. */
static unsigned char key_bit(int v)
{
    return (unsigned char)(fm_reg(fm_ch_reg(REG_KEYBLK, v)) & FM_KEY_ON);
}

/* The fading layer's level, 0 to 127 as channel volume is, `way` of the `span` crossfader steps short of its end. */
static unsigned fade_level(unsigned way, unsigned span)
{
    return (way * 127 + span / 2) / span;
}

/* The crossfader and mutes of the side that plays, for a one-layer program and for a two-layer one. */
static void set_mix(int part)
{
    const side_t *s = playing(part);
    mix_t *one = &mixes[part][0];
    mix_t *two = &mixes[part][1];
    unsigned x = s->xfade;
    int position = channels[part].pan;
    unsigned char pan = position == 'L' ? FM_LEFT : (position == 'R' ? FM_RIGHT : FM_CENTRE);

    /* The crossfader does nothing to one layer. Its second voices are a removed layer's: silent when the channel is. */
    one->att[0] = one->att[1] = 0;
    one->out[0] = one->out[1] = (s->mute & 1) ? 0 : pan;
    two->att[0] = att_tab[x > XFADE_CENTRE ? fade_level(127 - x, 127 - XFADE_CENTRE) : 127];
    two->att[1] = att_tab[x < XFADE_CENTRE ? fade_level(x, XFADE_CENTRE) : 127];
    two->out[0] = (s->mute & 1) || x == 127 ? 0 : pan;
    two->out[1] = (s->mute & 2) || x == 0 ? 0 : pan;
}

/* The mix of a program of `layers` layers on the part. */
static const mix_t *mix_of(int part, int layers)
{
    return &mixes[part][layers == LAYERS];
}

/* The layer count a note's mix goes by: its program's now, or on drums, for a note left behind, its own. */
static int mix_layers(const note_t *n)
{
    if (!channels[n->part].drums) return working[n->part].layers;
    if (n->left_behind) return n->shape & SHAPE_LAYERED ? LAYERS : 1;
    return drum_of(n->part, n->note)->layers;
}

/* One voice's operator registers from a sound record. `all` writes every register, otherwise only the
   carriers' TL, with `att` added. */
static void write_ops(int v, const unsigned char *rec, int stride, unsigned carriers, unsigned att, int all)
{
    int r;
    int op;

    for (r = 0; r < 5; r++) {
        for (op = 0; op < 2; op++) {
            unsigned char val = rec[r * stride + op];

            if (r == TL_ROW && (carriers & (1u << op))) {
                unsigned tl = (val & 0x3F) + att;

                val = (unsigned char)((val & 0xC0) | (tl > TL_MAX ? TL_MAX : tl));
            } else if (!all) {
                continue;
            }
            fm_write(fm_op_reg(op_bases[r], v, op), val);
        }
    }
}

/* One layer on its voices, from `v`: every operator register and C0h (`all`), or only its carriers' loudness. */
static void put_layer(int v, const Layer *l, unsigned att, unsigned char out, int all)
{
    unsigned char rec[22];
    unsigned carriers = layer_carriers(l);

    if (l->ops == 4) {
        int second = partner[v];

        sound_regs4(&l->v, rec);
        write_ops(v, rec, 4, carriers & 3, att, all);
        write_ops(second, rec + 2, 4, carriers >> 2, att, all);
        if (all) {
            fm_write(fm_ch_reg(REG_FBCNT, v), (unsigned char)(rec[20] | out));
            fm_write(fm_ch_reg(REG_FBCNT, second), (unsigned char)(rec[21] | out));
        }
    } else {
        sound_regs2(&l->v, rec);
        write_ops(v, rec, 2, carriers, att, all);
        if (all) fm_write(fm_ch_reg(REG_FBCNT, v), (unsigned char)(rec[10] | out));
    }
}

/* The sound of a note, by its program `p`: each layer in `layers` (bit k for layer k) on its voices, as `put_layer`
   writes it. Velocity, volume and expression read the program's curve and its trim is added; the crossfader's part is
   always the full curve. */
static void put_ops(const note_t *n, const program_t *p, int all, unsigned layers)
{
    const mix_t *m = mix_of(n->part, p->layers);
    const unsigned char *curve = p->curve == CURVE_GENTLE ? gentle_tab : att_tab;
    unsigned att = (unsigned)curve[n->vel] + curve[channels[n->part].vol] + curve[channels[n->part].expr] + p->trim;
    int k;

    for (k = 0; k < LAYERS; k++) {
        if (n->first[k] != NO_VOICE && (layers & (1u << k))) {
            put_layer(n->first[k], &p->layer[k], att + m->att[k], m->out[k], all);
        }
    }
}

/* The voices of the note at `v`, bit x for voice x: each layer's first, and its partner where that layer is
   four-operator. Read from the note, not found by scanning owner[]: this runs for every note that is cut or cuts,
   and a 386SX has to keep up with the cable. */
static unsigned long note_voices(int v)
{
    const note_t *n = &notes[v];
    unsigned long voices = 0;
    int k;

    for (k = 0; k < LAYERS; k++) {
        int x = n->first[k];

        if (x == NO_VOICE) continue;
        voices |= voice_bit[x];
        if (n->shape & (SHAPE_FOUR << k)) voices |= voice_bit[partner[x]];
    }
    return voices;
}

/* Swaps the output bits of C0h, keeping FB and CNT. */
static void set_out(int v, unsigned char out)
{
    unsigned reg = fm_ch_reg(REG_FBCNT, v);

    fm_write(reg, (unsigned char)((fm_reg(reg) & 0x0F) | out));
}

/* The output bits of layer `k`'s voices of a note: its first, and the partner where that layer is four-operator. */
static void set_layer_out(const note_t *n, int k, unsigned char out)
{
    int x = n->first[k];

    set_out(x, out);
    if (n->shape & (SHAPE_FOUR << k)) set_out(partner[x], out);
}

/* The part's position on every voice of the note at `v`, whose program has `layers` layers, none on a silent layer's. */
static void put_pan(int v, int layers)
{
    const note_t *n = &notes[v];
    const mix_t *m = mix_of(n->part, layers);
    int k;

    for (k = 0; k < LAYERS; k++) {
        if (n->first[k] != NO_VOICE) set_layer_out(n, k, m->out[k]);
    }
}

/* A mute or a crossfader end, on every voice of the part, those of notes fading in an old shape or left behind too. A
   voice already sounding keeps its position, and a removed layer's or a left-behind note's is only ever silenced. */
static void refresh_out(int part)
{
    int v;
    int k;

    for (v = 0; v < FM_VOICES; v++) {
        const note_t *n = &notes[v];
        const mix_t *m;

        if (owner[v] != v || n->part != part) continue;
        m = mix_of(part, mix_layers(n));
        for (k = 0; k < LAYERS; k++) {
            unsigned char out = m->out[k];
            int x = n->first[k];

            if (x == NO_VOICE) continue;
            if (out && (n->left_behind || (k && n->removed) || (fm_reg(fm_ch_reg(REG_FBCNT, x)) & FM_CENTRE))) continue;
            set_layer_out(n, k, out);
        }
    }
}

static void key_off(int v)
{
    unsigned reg = fm_ch_reg(REG_KEYBLK, v);

    fm_write(reg, (unsigned char)(fm_reg(reg) & ~FM_KEY_ON));
}

/* Key off, after release rate 15 on both operators unless `rewritten`. Pass `rewritten` only for a voice that a note
   started in the same call programs again: that writes its release rate before the old one can be heard. A cut voice
   left out of the new note, such as the rest of a stolen pair, must be damped or its old release rings on. */
static void damp_voice(int v, int rewritten)
{
    int op;

    if (!rewritten) {
        for (op = 0; op < 2; op++) {
            unsigned reg = fm_op_reg(REG_SLRR, v, op);

            fm_write(reg, (unsigned char)(fm_reg(reg) | RELEASE_FASTEST));
        }
    }
    key_off(v);
}

/* Damps every voice in `cut`; those also in `taken` are rewritten by the note starting now. */
static void damp(unsigned long cut, unsigned long taken)
{
    int v;

    for (v = 0; cut; v++, cut >>= 1, taken >>= 1) {
        if (cut & 1) damp_voice(v, (int)(taken & 1));
    }
}

/* Frees every voice of the note at `v`. */
static void evict(int v)
{
    const note_t *n = &notes[v];
    int k;

    for (k = 0; k < LAYERS; k++) {
        int x = n->first[k];

        if (x == NO_VOICE) continue;
        owner[x] = NO_VOICE;
        free_voices++;
        if (n->shape & (SHAPE_FOUR << k)) {
            owner[partner[x]] = NO_VOICE;
            free_voices++;
        }
    }
}

/* A macro: as a function it is a call, dozens of times for every note that steals. */
#define is_free(v) (owner[v] == NO_VOICE)

/* The program of a note that still has its shape and that no pick or switch has left behind, as `note_program` gives it,
   or NULL. After an edit changes the shape (a layer's operators, or the number of layers) a fading note may not have it:
   it keeps the old shape, and nothing finds it or rewrites more than its output bits (`refresh_out`) until a later edit
   makes the shapes match again, when the edit rewrites it as it does any note. A note left behind never is again. */
static const program_t *in_shape(const note_t *n)
{
    const program_t *p;

    if (n->left_behind) return NULL;
    p = note_program(n);
    return n->shape == program_shape(p) ? p : NULL;
}

/* The first voice of the note (part, note), or -1. */
static int find_note(int part, int note)
{
    int v;

    for (v = 0; v < FM_VOICES; v++) {
        if (owner[v] == v && notes[v].part == part && notes[v].note == note && in_shape(&notes[v])) return v;
    }
    return -1;
}

/* A free voice for a two-op layer, or a free pair's first voice for a four-op one; -1 when none. */
static int pick_free(int four)
{
    int i;
    int v;

    if (four) {
        for (i = 0; i < PAIR_COUNT; i++) {
            v = fm_pair_first[i];
            if (is_free(v) && is_free(partner[v])) return v;
        }
        return -1;
    }
    for (i = 0; i < 6; i++) {
        if (is_free(lone[i])) return lone[i];
    }
    for (v = 0; v < FM_VOICES; v++) {
        if (partner[v] >= 0 && is_free(v) && !is_free(partner[v])) return v;
    }
    for (v = 0; v < FM_VOICES; v++) {
        if (is_free(v)) return v;
    }
    return -1;
}

static unsigned free_pairs(void)
{
    unsigned count = 0;
    int i;

    for (i = 0; i < PAIR_COUNT; i++) {
        int v = fm_pair_first[i];

        if (is_free(v) && is_free(partner[v])) count++;
    }
    return count;
}

/* The note a single voice is taken from: the longest released, else the longest started. */
static int pick_note_victim(int *cause)
{
    int released = -1;
    int held = -1;
    int v;

    for (v = 0; v < FM_VOICES; v++) {
        if (owner[v] != v) continue;
        if (notes[v].state == V_RELEASED) {
            if (released < 0 || notes[v].released < notes[released].released) released = v;
        } else if (held < 0 || notes[v].started < notes[held].started) {
            held = v;
        }
    }
    if (released >= 0) {
        *cause = ON_RELEASED;
        return released;
    }
    *cause = ON_HELD;
    return held;
}

/* The pair a four-op layer takes: of the pairs with no held note and a released one, the latest release
   longest ago; else the pair whose newest held note started longest ago. A wholly free pair has neither and is
   passed over. Returns its first voice. */
static int pick_pair_victim(int *cause)
{
    int quiet = -1;
    int busy = -1;
    unsigned long quiet_at = 0;
    unsigned long busy_at = 0;
    int i;

    for (i = 0; i < PAIR_COUNT; i++) {
        int first = fm_pair_first[i];
        unsigned long latest_release = 0;
        unsigned long latest_start = 0;
        int has_held = 0;
        int has_released = 0;
        int k;

        for (k = 0; k < 2; k++) {
            int v = k ? partner[first] : first;
            const note_t *n;

            if (is_free(v) || (k && owner[v] == first)) continue;
            n = &notes[owner[v]];
            if (n->state == V_HELD) {
                has_held = 1;
                if (n->started > latest_start) latest_start = n->started;
            } else {
                has_released = 1;
                if (n->released > latest_release) latest_release = n->released;
            }
        }
        if (has_held) {
            if (busy < 0 || latest_start < busy_at) {
                busy = first;
                busy_at = latest_start;
            }
        } else if (has_released) {
            if (quiet < 0 || latest_release < quiet_at) {
                quiet = first;
                quiet_at = latest_release;
            }
        }
    }
    if (quiet >= 0) {
        *cause = ON_RELEASED;
        return quiet;
    }
    *cause = ON_HELD;
    return busy;
}

/* Cuts the note at `v` and returns its voices, which the caller damps once it knows which of them it rewrites. */
static unsigned long cut_note(int v, int cause)
{
    unsigned long voices = note_voices(v);

    emit(EV_CUT, cause, v);
    evict(v);
    return voices;
}

/* Cuts whatever note holds voice `v`, if any. */
static unsigned long cut_voice(int v)
{
    return is_free(v) ? 0 : cut_note(owner[v], CUT_STOLEN);
}

static void key_off_note(const note_t *n)
{
    int k;

    for (k = 0; k < LAYERS; k++) {
        if (n->first[k] != NO_VOICE) key_off(n->first[k]);
    }
}

static void release_note(int v, int cause)
{
    note_t *n = &notes[v];

    n->state = V_RELEASED;
    n->down = 0;
    n->released = ++seq;
    if (!n->rings) {   /* a ringing drum keeps its key on and its time from the strike */
        n->off_tick = clock_now();
        n->fade = (unsigned char)program_fade_ticks(note_program(n));
        key_off_note(n);
    }
    emit(EV_OFF, cause, v);
}

/* A drum just struck with the sound `p`: whether it rings, and the time its ring counts from. */
static void strike(note_t *n, const program_t *p)
{
    n->off_tick = clock_now();
    n->rings = (unsigned char)program_rings(p);
    if (n->rings) n->fade = (unsigned char)program_ring_ticks(p);
}

/* Voice `x`, and its partner for a four-op layer, now belong to the note at `v`. */
static void take_voice(int v, int x, int four)
{
    owner[x] = (unsigned char)v;
    if (four) owner[partner[x]] = (unsigned char)v;
    free_voices -= four ? 2 : 1;
}

/* Starts a note of program `p` on free voices, which the caller has made sure of: layer 1's, then layer 2's. The voices
   in `cut` were cut to make the room. */
static void start_note(int part, int note, int vel, const program_t *p, unsigned long cut, int cause)
{
    unsigned shape = program_shape(p);
    int v = pick_free(shape & SHAPE_FOUR);
    note_t *n = &notes[v];
    int k;

    n->state = V_HELD;
    n->part = (unsigned char)part;
    n->note = (unsigned char)note;
    n->vel = (unsigned char)vel;
    n->shape = (unsigned char)shape;
    n->down = 1;
    n->removed = 0;
    n->left_behind = 0;
    n->drum = channels[part].drums;
    n->rings = 0;
    n->started = ++seq;
    n->released = 0;
    n->first[0] = (unsigned char)v;
    n->first[1] = NO_VOICE;
    take_voice(v, v, shape & SHAPE_FOUR);
    if (shape & SHAPE_LAYERED) {
        n->first[1] = (unsigned char)pick_free(shape & (SHAPE_FOUR << 1));
        take_voice(v, n->first[1], shape & (SHAPE_FOUR << 1));
    }
    if (cut) damp(cut, note_voices(v));
    for (k = 0; k < LAYERS; k++) {
        int x = n->first[k];

        if (x != NO_VOICE && pair_of[x] >= 0) fm_set_pair(pair_of[x], shape & (SHAPE_FOUR << k));
    }
    if (n->drum) strike(n, p);
    put_ops(n, p, 1, ALL_LAYERS);
    write_pitch(n, p, FM_KEY_ON);
    emit(EV_ON, cause, v);
}

/* The note (part, note) already owns voice `v`: sound it again, with its program `p`. */
static void retrigger(int v, int vel, const program_t *p)
{
    note_t *n = &notes[v];

    n->state = V_HELD;
    n->down = 1;
    n->vel = (unsigned char)vel;
    n->started = ++seq;
    if (n->drum) strike(n, p);
    put_ops(n, p, 0, ALL_LAYERS);
    write_pitch(n, p, 0);
    write_pitch(n, p, FM_KEY_ON);
    emit(EV_ON, ON_REUSE, v);
}

/* Makes room for a new note of program `p` and starts it: whole pairs for its four-op layers first, then enough voices
   for all of it. Every cut takes a whole note. `cut` holds the voices of notes already cut for it. */
static void new_note(int part, int note, int vel, const program_t *p, unsigned long cut)
{
    unsigned shape = program_shape(p);
    unsigned pairs = ((shape & SHAPE_FOUR) != 0) + ((shape & (SHAPE_FOUR << 1)) != 0);
    unsigned voices = p->layers + pairs;
    int cause = ON_FREE;   /* ON_HELD outranks ON_RELEASED, which outranks ON_FREE */
    int picked;
    int v;

    while (pairs && free_pairs() < pairs) {
        v = pick_pair_victim(&picked);
        cut |= cut_voice(v);
        cut |= cut_voice(partner[v]);
        if (picked > cause) cause = picked;
    }
    while (free_voices < voices) {
        v = pick_note_victim(&picked);
        cut |= cut_note(v, CUT_STOLEN);
        if (picked > cause) cause = picked;
    }
    start_note(part, note, vel, p, cut, cause);
}

/* Cuts every drum of the part sounding on the open hi-hat's key, and returns their voices. */
static unsigned long choke(int part)
{
    unsigned long cut = 0;
    int v;

    for (v = 0; v < FM_VOICES; v++) {
        if (owner[v] == v && notes[v].part == part && notes[v].note == KEY_OPEN_HAT && notes[v].drum)
            cut |= cut_note(v, CUT_CHOKE);
    }
    return cut;
}

static void note_on(int part, int note, int vel)
{
    const program_t *p = &working[part];
    unsigned long cut = 0;
    int v;

    note_count++;
    if (channels[part].drums) {
        const program_t __far *drum = drum_of(part, note);

        if (!drum) return;
        drum_near = *drum;
        p = &drum_near;
        if (note == KEY_CLOSED_HAT || note == KEY_PEDAL_HAT) cut = choke(part);
    }
    v = find_note(part, note);   /* may copy this same drum into drum_near again */
    if (v >= 0) {
        damp(cut, 0);
        retrigger(v, vel, p);
    } else {
        new_note(part, note, vel, p, cut);
    }
}

static void note_off(int part, int note)
{
    int v = find_note(part, note);

    if (v < 0 || notes[v].state != V_HELD) return;
    if (channels[part].sus && !channels[part].drums) notes[v].down = 0;   /* the pedal does nothing on drums */
    else release_note(v, OFF_KEY);
}

/* Rewrites what `what` names for every voice of the part, fading ones included but not those out of shape. */
static void refresh_part(int part, unsigned what)
{
    int v;

    if (channels[part].drums) what &= ~R_PITCH;   /* bend and range do nothing on drums */
    if (!what) return;
    for (v = 0; v < FM_VOICES; v++) {
        const program_t *p;

        if (owner[v] != v || notes[v].part != part) continue;
        p = in_shape(&notes[v]);
        if (!p) continue;
        if (what & R_PITCH) write_pitch(&notes[v], p, key_bit(v));
        if (what & R_LEVELS) put_ops(&notes[v], p, 0, what / R_LEVEL);
        if (what & R_PAN) put_pan(v, p->layers);
    }
}

static void release_sustained(int part)
{
    int v;

    for (v = 0; v < FM_VOICES; v++) {
        if (owner[v] == v && notes[v].part == part && notes[v].state == V_HELD && !notes[v].down)
            release_note(v, OFF_PEDAL);
    }
}

static void all_notes_off(int part)
{
    int v;

    for (v = 0; v < FM_VOICES; v++) {
        if (owner[v] != v || notes[v].part != part || notes[v].state != V_HELD) continue;
        notes[v].down = 0;
        if (!channels[part].sus || channels[part].drums) release_note(v, OFF_ALL_NOTES);
    }
}

static void all_sound_off(int part)
{
    int v;

    for (v = 0; v < FM_VOICES; v++) {
        if (owner[v] == v && notes[v].part == part) damp(cut_note(v, CUT_ALL_SOUND), 0);
    }
}

/* The crossfader of a two-layer program, or of a drum channel. */
static void crossfade(int part, int value)
{
    mix_t before = mixes[part][1];
    const mix_t *m = &mixes[part][1];
    unsigned what = 0;

    playing(part)->xfade = (unsigned char)value;
    set_mix(part);
    /* Neighbouring positions often attenuate alike: only the layers whose loudness moved are rewritten. */
    if (m->att[0] != before.att[0]) what |= R_LEVEL;
    if (m->att[1] != before.att[1]) what |= R_LEVEL << 1;
    if (what) refresh_part(part, what);
    if (m->out[0] != before.out[0] || m->out[1] != before.out[1]) refresh_out(part);
}

/* Mutes or unmutes layer `k` of the part: nothing for a layer its program lacks, while a drum channel takes both. */
static void mute_layer(int part, int k, int mute)
{
    unsigned char bit = (unsigned char)(1 << k);
    side_t *s = playing(part);

    if (!channels[part].drums && k >= working[part].layers) return;
    s->mute = (unsigned char)(mute ? s->mute | bit : s->mute & ~bit);
    set_mix(part);
    refresh_out(part);
}

/* CC 6 sets the bend range while registered parameter 0 is the one chosen, and changes nothing otherwise. */
static void data_entry(int part, int value)
{
    const choice_t *c = &choices[part];

    if (c->nrpn || c->msb || c->lsb) return;
    channels[part].range = (unsigned char)(value > RANGE_MAX ? RANGE_MAX : value);
    set_steps(part);
    refresh_part(part, R_PITCH);
}

static void choose_none(int part)
{
    choices[part].msb = PARAM_NONE;
    choices[part].lsb = PARAM_NONE;
    choices[part].nrpn = 0;
}

static void controller(int part, int number, int value)
{
    channel_t *p = &channels[part];

    switch (number) {
    case 0:
        waiting_bank[part] = (unsigned char)value;
        break;
    case 6:
        data_entry(part, value);
        break;
    case 7:
        p->vol = (unsigned char)value;
        refresh_part(part, R_LEVELS);
        break;
    case 10:
        p->pan = (unsigned char)(value < 32 ? 'L' : value < 96 ? 'C' : 'R');
        set_mix(part);
        refresh_part(part, R_PAN);
        break;
    case 11:
        p->expr = (unsigned char)value;
        refresh_part(part, R_LEVELS);
        break;
    case 98:
    case 99:
        choices[part].nrpn = 1;
        break;
    case 100:
        choices[part].lsb = (unsigned char)value;
        choices[part].nrpn = 0;
        break;
    case 101:
        choices[part].msb = (unsigned char)value;
        choices[part].nrpn = 0;
        break;
    case 64:
        p->sus = (unsigned char)(value >= 64);
        if (!p->sus) release_sustained(part);
        break;
    case 120:
        all_sound_off(part);
        break;
    case 121:
        p->bend = 0;
        p->expr = 127;
        p->sus = 0;
        choose_none(part);
        set_steps(part);
        release_sustained(part);
        refresh_part(part, R_PITCH | R_LEVELS);
        break;
    case CC_XFADE:
        if (p->drums || working[part].layers == LAYERS) crossfade(part, value);
        break;
    case CC_MUTE1:
    case CC_MUTE2:
        mute_layer(part, number - CC_MUTE1, value >= 64);
        break;
    case CC_DRUMS:
        engine_set_drums(part, value >= 64);
        break;
    case 123:
        all_notes_off(part);
        break;
    default:
        break;
    }
}

/* Puts the kit of `slot`, a filled one, on the part's drum side, playing `own` when not NULL. */
static void put_kit(int part, slot_t slot, kit_copy_t __far *own)
{
    drum_kit_t *d = &kits[part];

    d->kit = bank_kit(slot.bank, slot.number);
    d->own = own;
    d->drums = own ? kit_copy_drums(own) : d->kit->drums;
    sides[part][SIDE_DRUMS].bank = slot.bank;
    sides[part][SIDE_DRUMS].number = slot.number;
}

/* The slot a pick of `number` in a bank that exists ends on: an empty one gives slot 1. */
static slot_t kit_slot(int bank, int number)
{
    slot_t slot;

    slot.bank = (unsigned char)bank;
    slot.number = (unsigned char)(bank_kit(bank, number) ? number : 0);
    return slot;
}

/* A channel that has had no kit yet takes the one in slot 1 of the bank its normal side is on. */
static void ensure_kit(int part)
{
    if (!kits[part].kit) put_kit(part, kit_slot(sides[part][SIDE_NORMAL].bank, 0), NULL);
}

static int kit_edited(int part)
{
    return kits[part].own && kit_copy_edits(kits[part].own) != 0;
}

/* Frees the part's copy when no drum of it is edited: the part is on the factory kit. */
static void drop_unedited_copy(int part)
{
    drum_kit_t *d = &kits[part];

    if (d->own && !kit_copy_edits(d->own)) {
        kit_copy_free(d->own);
        d->own = NULL;
        d->drums = d->kit->drums;
    }
}

/* The part's kit as it is handed over, `own` NULL when no drum of it is edited. The part keeps nothing of the copy. */
static kit_ref_t take_kit(int part)
{
    kit_ref_t ref;

    drop_unedited_copy(part);
    ref.slot.bank = sides[part][SIDE_DRUMS].bank;
    ref.slot.number = sides[part][SIDE_DRUMS].number;
    ref.own = kits[part].own;
    kits[part].own = NULL;
    kits[part].drums = kits[part].kit->drums;
    return ref;
}

void engine_init(void)
{
    int i;

    for (i = 0; i < PARTS; i++) {
        channels[i].vol = 100;
        channels[i].expr = 127;
        channels[i].pan = 'C';
        channels[i].sus = 0;
        channels[i].drums = i == DRUM_PART;
        channels[i].bend = 0;
        channels[i].range = RANGE_DEFAULT;
        choose_none(i);
        set_steps(i);
        memset(sides[i], 0, sizeof sides[i]);
        sides[i][SIDE_NORMAL].number = bank_default[i];
        sides[i][SIDE_NORMAL].xfade = XFADE_CENTRE;
        sides[i][SIDE_DRUMS].xfade = XFADE_CENTRE;
        waiting_bank[i] = NO_BANK;
        working[i] = *bank_program(0, bank_default[i]);
        memset(&kits[i], 0, sizeof kits[i]);
        if (channels[i].drums) ensure_kit(i);
        set_mix(i);
    }
    for (i = 0; i < FM_VOICES; i++) owner[i] = NO_VOICE;
    free_voices = FM_VOICES;
    for (i = 0; i < PAIR_COUNT; i++) fm_set_pair(i, 0);
    seq = 0;
    note_count = 0;
    sensing_count = 0;
    sensing_seen = 0;
    last_byte = clock_now();
}

const program_t *engine_program(int part)
{
    return &working[part];
}

static unsigned char differs_from_bank(int part)
{
    const side_t *s = &sides[part][SIDE_NORMAL];

    return (unsigned char)(_fmemcmp(&working[part], bank_program(s->bank, s->number), sizeof working[part]) != 0);
}

/* What a change of what a part plays does before the new thing is put in: the held notes are released, each by what it
   was playing, and every note of the part is left behind. Nothing gives a voice its output bits back. */
static void leave_notes(int part)
{
    int v;

    for (v = 0; v < FM_VOICES; v++) {
        if (owner[v] != v || notes[v].part != part) continue;
        if (notes[v].state == V_HELD) release_note(v, OFF_PICK);
        notes[v].left_behind = 1;
    }
}

/* A pick or a restore starts its side's mix afresh. */
static void reset_mix(side_t *s)
{
    s->mute = 0;
    s->xfade = XFADE_CENTRE;
}

/* A pick on a drum channel, of a bank that exists. */
static void pick_kit(int part, int bank, int number)
{
    side_t *s = &sides[part][SIDE_DRUMS];
    slot_t slot = kit_slot(bank, number);
    kit_ref_t before;

    if (s->bank == slot.bank && s->number == slot.number && !kit_edited(part)) return;
    leave_notes(part);
    before = take_kit(part);
    if (engine_on_kit) engine_on_kit(part, before);
    else engine_free_kit(&before);
    put_kit(part, slot, NULL);
    reset_mix(s);
    set_mix(part);
}

void engine_pick(int part, int bank, int number)
{
    side_t *s = &sides[part][SIDE_NORMAL];
    slot_t from;

    if (!bank_exists(bank)) bank = 0;
    waiting_bank[part] = NO_BANK;
    if (channels[part].drums) {
        pick_kit(part, bank, number);
        return;
    }
    if (s->bank == bank && s->number == number && !s->edited) return;
    if (engine_on_pick) {
        from.bank = s->bank;
        from.number = s->number;
        engine_on_pick(part, &working[part], from);
    }
    leave_notes(part);
    working[part] = *bank_program(bank, number);
    s->bank = (unsigned char)bank;
    s->number = (unsigned char)number;
    s->edited = 0;
    reset_mix(s);
    set_mix(part);
}

void engine_restore(int part, const program_t *p, slot_t from)
{
    side_t *s = &sides[part][SIDE_NORMAL];

    waiting_bank[part] = NO_BANK;
    if (s->bank == from.bank && s->number == from.number && memcmp(&working[part], p, sizeof *p) == 0) return;
    if (!channels[part].drums) leave_notes(part);
    working[part] = *p;
    s->bank = from.bank;
    s->number = from.number;
    s->edited = differs_from_bank(part);
    reset_mix(s);
    set_mix(part);
}

int engine_normal_slot(int part, slot_t *slot)
{
    const side_t *s = &sides[part][SIDE_NORMAL];

    slot->bank = s->bank;
    slot->number = s->number;
    return s->edited;
}

void engine_restore_idle_mix(int part, unsigned char mute, unsigned char xfade)
{
    side_t *s = &sides[part][channels[part].drums ? SIDE_NORMAL : SIDE_DRUMS];

    s->mute = mute;
    s->xfade = xfade;
}

void engine_restore_kit(int part, kit_ref_t *kit)
{
    side_t *s = &sides[part][SIDE_DRUMS];
    kit_ref_t before;

    waiting_bank[part] = NO_BANK;
    ensure_kit(part);
    if (!kit->own && s->bank == kit->slot.bank && s->number == kit->slot.number && !kit_edited(part)) return;
    if (channels[part].drums) leave_notes(part);
    before = take_kit(part);
    put_kit(part, kit->slot, kit->own);
    reset_mix(s);
    set_mix(part);
    *kit = before;
}

void engine_free_kit(kit_ref_t *kit)
{
    if (kit->own) kit_copy_free(kit->own);
    kit->own = NULL;
}

void engine_set_drums(int part, int on)
{
    channel_t *c = &channels[part];

    on = on != 0;
    if (c->drums == on) return;
    if (engine_on_switch) engine_on_switch(part);
    leave_notes(part);
    if (on) ensure_kit(part);
    else drop_unedited_copy(part);
    c->drums = (unsigned char)on;
    set_mix(part);
}

const kit_t *engine_kit(int part)
{
    return kits[part].kit;
}

int engine_drum(int part, int key, program_t *out)
{
    const program_t __far *drum = drum_of(part, key);

    if (!drum) return 0;
    *out = *drum;
    return 1;
}

int engine_drum_edited(int part, int key)
{
    const drum_kit_t *d = &kits[part];

    return d->own && drum_of(part, key) && kit_copy_edited(d->own, (unsigned)(key - d->kit->low));
}

/* Releases the held notes an edit takes the shape from: every one of the part, or with a `key` that drum's. */
static void release_held(int part, int key)
{
    int v;

    for (v = 0; v < FM_VOICES; v++) {
        if (owner[v] != v || notes[v].part != part || (key != ANY_KEY && notes[v].note != key)) continue;
        if (notes[v].state == V_HELD) release_note(v, OFF_EDIT);
    }
}

/* Writes a note's edited program `p` over it, keeping its key-on bit and its loudness, and works out its time again. */
static void rewrite_note(int v, const program_t *p)
{
    note_t *n = &notes[v];
    int rings = n->drum && program_rings(p);

    if (n->state == V_HELD) {
        n->rings = (unsigned char)rings;
    } else if (n->rings && !rings) {   /* let go with its key still on: a sound that now holds would never end */
        key_off_note(n);
        n->off_tick = clock_now();
        n->rings = 0;
    }
    n->removed = 0;
    put_ops(n, p, 1, ALL_LAYERS);
    write_pitch(n, p, key_bit(v));
    if (n->rings) n->fade = (unsigned char)program_ring_ticks(p);
    else if (n->state == V_RELEASED) n->fade = (unsigned char)program_fade_ticks(p);
}

/* Makes the chip follow an edit of what the part plays, every note's or with a `key` that drum's. `dropped` says layer 2
   has just left: its voices are marked, so that nothing sounds them again. */
static void follow_edit(int part, int key, int dropped)
{
    int v;

    if (dropped) {
        for (v = 0; v < FM_VOICES; v++) {
            if (owner[v] != v || notes[v].part != part || (key != ANY_KEY && notes[v].note != key)) continue;
            if (notes[v].first[1] != NO_VOICE) notes[v].removed = 1;
        }
        refresh_out(part);   /* a muted channel silences the removed layer's voices too */
    }
    /* After a change of shape the notes just released are out of shape and skipped; a note that has faded since an earlier
       change and matches again is brought to the new program, or a note-on for its key would find it with the old one. */
    for (v = 0; v < FM_VOICES; v++) {
        const program_t *p;

        if (owner[v] != v || notes[v].part != part || (key != ANY_KEY && notes[v].note != key)) continue;
        p = in_shape(&notes[v]);
        if (p) rewrite_note(v, p);
    }
}

void engine_set_program(int part, const program_t *p)
{
    side_t *s = &sides[part][SIDE_NORMAL];
    int plays = !channels[part].drums;
    int dropped = working[part].layers == LAYERS && p->layers < LAYERS;

    if (plays && program_shape(&working[part]) != program_shape(p))
        release_held(part, ANY_KEY);   /* before the swap: each fades by the old program */
    working[part] = *p;
    s->edited = differs_from_bank(part);
    if (dropped) {   /* a layer that appears later must be heard, so layer 2's mute and the crossfader go back */
        s->mute &= 1;
        s->xfade = XFADE_CENTRE;
    }
    if (!plays) return;
    set_mix(part);
    follow_edit(part, ANY_KEY, dropped);
}

int engine_set_drum(int part, int key, const program_t *p)
{
    drum_kit_t *d = &kits[part];
    const program_t __far *now = drum_of(part, key);
    int plays = channels[part].drums;
    int dropped;
    unsigned k;

    if (!now) return 0;
    if (!d->own) {
        if (_fmemcmp(p, now, sizeof *p) == 0) return 1;   /* no edit: no copy to make */
        d->own = kit_copy_new(d->kit);
        if (!d->own) return 0;
        d->drums = kit_copy_drums(d->own);
        now = drum_of(part, key);
    }
    drum_near = *now;
    dropped = drum_near.layers == LAYERS && p->layers < LAYERS;
    if (plays && program_shape(&drum_near) != program_shape(p)) release_held(part, key);
    k = (unsigned)(key - d->kit->low);
    kit_copy_set(d->own, k, p, d->kit->drums + k);
    if (plays) follow_edit(part, key, dropped);
    else drop_unedited_copy(part);
    return 1;
}

void engine_message(const parse_msg_t *m)
{
    int part;

    if (m->kind == PARSE_REALTIME) {
        if (m->status == 0xFE) sensing_seen = 1;
        return;
    }
    if (m->kind != PARSE_CHANNEL) return;
    part = m->status & 0x0F;
    switch (m->status & 0xF0) {
    case 0x80:
        note_off(part, m->d0);
        break;
    case 0x90:
        if (m->d1) note_on(part, m->d0, m->d1);
        else note_off(part, m->d0);
        break;
    case 0xB0:
        controller(part, m->d0, m->d1);
        break;
    case 0xC0:
        engine_pick(part, waiting_bank[part] != NO_BANK ? waiting_bank[part] : playing(part)->bank, m->d0);
        break;
    case 0xE0:
        channels[part].bend = ((m->d1 << 7) | m->d0) - 8192;
        set_steps(part);
        refresh_part(part, R_PITCH);
        break;
    default:
        break;
    }
}

void engine_bytes_seen(unsigned long now)
{
    last_byte = now;
}

void engine_poll(unsigned long now)
{
    int v;
    int p;

    for (v = 0; v < FM_VOICES; v++) {
        const note_t *n = &notes[v];

        if (owner[v] != v || (!n->rings && n->state != V_RELEASED) || !elapsed(now, n->off_tick, n->fade)) continue;
        if (n->rings) key_off_note(n);
        emit(EV_FREE, 0, v);
        evict(v);
    }
    if (!sensing_seen || !elapsed(now, last_byte, SENSING_TICKS)) return;
    sensing_seen = 0;
    sensing_count++;
    for (v = 0; v < FM_VOICES; v++) {
        if (owner[v] == v && notes[v].state == V_HELD) release_note(v, OFF_SENSING);
    }
    for (p = 0; p < PARTS; p++) channels[p].sus = 0;
}

void engine_silence(void)
{
    int v;

    for (v = 0; v < FM_VOICES; v++) damp_voice(v, 0);
}

unsigned engine_part_notes(int part)
{
    unsigned count = 0;
    int v;

    for (v = 0; v < FM_VOICES; v++) {
        if (owner[v] == v && notes[v].part == part && notes[v].state == V_HELD) count++;
    }
    return count;
}

unsigned engine_part_voices(int part)
{
    unsigned count = 0;
    int v;

    for (v = 0; v < FM_VOICES; v++) {
        if (!is_free(v) && notes[owner[v]].part == part) count++;
    }
    return count;
}

unsigned engine_voices_used(void)
{
    unsigned count = 0;
    int v;

    for (v = 0; v < FM_VOICES; v++) {
        if (!is_free(v)) count++;
    }
    return count;
}

unsigned engine_held_notes(void)
{
    unsigned count = 0;
    int v;

    for (v = 0; v < FM_VOICES; v++) {
        if (owner[v] == v && notes[v].state == V_HELD) count++;
    }
    return count;
}

unsigned long engine_notes(void)
{
    return note_count;
}

unsigned long engine_sensing_timeouts(void)
{
    return sensing_count;
}

void engine_part_state(int part, engine_part_t *out)
{
    const channel_t *c = &channels[part];
    const side_t *s = playing(part);
    int edited = kit_edited(part);

    out->vol = c->vol;
    out->expr = c->expr;
    out->pan = c->pan;
    out->sus = c->sus;
    out->xfade = s->xfade;
    out->mute = s->mute;
    out->bend = c->bend;
    out->range = c->range;
    out->bank = s->bank;
    out->number = s->number;
    out->edited = (unsigned char)(c->drums ? edited : s->edited);
    out->drums = c->drums;
    out->unsaved = (unsigned char)(edited || sides[part][SIDE_NORMAL].edited);
}
