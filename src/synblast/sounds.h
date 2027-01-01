/* The patch model and the rules that change a program, the voices' layout from ReBeep Studio's patch.h.
   SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_SOUNDS_H
#define SYNBLAST_SOUNDS_H

/* The order of an operator's values. SL and OL are stored so that bigger means louder. */
enum { P_AR, P_DR, P_SL, P_RR, P_OL, P_KSL, P_MULT, P_WAVE, P_TREM, P_VIB, P_SUS, P_KSR, P_COUNT };

typedef struct { unsigned char v[P_COUNT]; } Op;   /* editor values, never registers */

/* conn: 2-op 0 = FM, 1 = AM; 4-op 0 = FM-FM, 1 = AM-FM, 2 = FM-AM, 3 = AM-AM. A 2-op voice uses op[0] and op[1]. */
typedef struct { unsigned char conn, fb; Op op[4]; } Voice;

#define LAYERS 2
#define DETUNE_MIN (-16)     /* steps of 1/32 semitone, the pitch bend's own step: half a semitone each way */
#define DETUNE_MAX 16
#define INTERVAL_MIN (-24)   /* semitones */
#define INTERVAL_MAX 24
#define DETUNE_ADDED 3       /* what a layer just added is detuned by */

/* How a program answers velocity, channel volume and expression: SYNBLAST's own curve, or one half as steep in dB. */
enum { CURVE_FULL, CURVE_GENTLE };

typedef struct {
    unsigned char ops;       /* 2 or 4 */
    signed char detune;      /* both added to this layer's pitch */
    signed char interval;
    Voice v;
} Layer;

/* What a channel plays: a sound of one or two layers. */
typedef struct {
    char name[17];           /* at most 16 characters: the overview's NAME column */
    signed char octave;      /* whole octaves, -4 to +3, for both layers */
    unsigned char fixed;     /* the MIDI note (1-127) the program plays on every key, or 0 */
    unsigned char layers;    /* 1 or 2 */
    unsigned char curve;     /* how it answers velocity, volume and expression: CURVE_FULL or CURVE_GENTLE */
    unsigned char trim;      /* how far its bank is turned down, in TL steps of 0.75 dB */
    Layer layer[LAYERS];     /* layer[1] is all zero while `layers` is 1: programs are compared with memcmp */
} program_t;                 /* 128 bytes, no padding */

/* A note's shape is fixed when it starts; a note is "in shape" while what its channel plays (its program, or the drum on
   the note's key) still has it, until a pick or a switch of the drums setting replaces that. */
#define SHAPE_FOUR 1         /* layer 1 is four-operator; layer 2's bit is SHAPE_FOUR << 1 */
#define SHAPE_LAYERED 4
unsigned program_shape(const program_t *p);

/* Switches a layer between two and four operators. 2 -> 4 builds the four-op voice as ReBeep Studio's make_variant does
   (FM becomes FM-AM with operators 3 and 4 silent; AM becomes AM-AM with operator 2 moved to 4 and operators 2
   and 3 silent). 4 -> 2: AM-AM keeps operators 1 and 4 as AM; FM-AM and FM-FM keep operators 1 and 2 as FM; AM-FM
   keeps operators 1 and 2 as AM; operators 3 and 4 are then zeroed, as a two-op bank program holds them.
   Does nothing when l already has `ops` operators. */
void layer_set_ops(Layer *l, int ops);

/* Layer 2 becomes a copy of layer 1, at its interval, detuned by DETUNE_ADDED. Nothing when p has two layers. */
void program_add_layer(program_t *p);

/* Zeroes layer 2. Nothing when p has one layer. */
void program_remove_layer(program_t *p);

/* m,c of 20h 40h 60h 80h E0h, then C0h's FB*2+CNT (no output bits). */
void sound_regs2(const Voice *v, unsigned char rec[11]);

/* op[0]-op[3] of each of 20h..E0h (register-major), then C0h FB*2+CNT1, then CNT2. */
void sound_regs4(const Voice *v, unsigned char rec[22]);

/* Bit k set when op[k] of a voice of `ops` (2 or 4) operators is heard. */
unsigned voice_carriers(const Voice *v, int ops);

/* Bit k set when op[k] of the layer is heard. */
unsigned layer_carriers(const Layer *l);

/* BIOS ticks a released note takes to fade: the slowest carrier's release to 48 dB down, of either layer, 1 to 55.
   A carrier with attack rate 0 never sounds and does not count. */
unsigned program_fade_ticks(const program_t *p);

/* Does a drum with this sound die away by itself? Yes, unless a heard operator with an attack rate above 0, of either
   layer, has Sustained on. */
int program_rings(const program_t *p);

/* BIOS ticks from the strike of a ringing drum to silence, 1 to 255: for the slowest heard operator, of either layer, its
   attack, its decay to its sustain level and its release rate from there to 48 dB down, on the fade's time basis. */
unsigned program_ring_ticks(const program_t *p);

#endif
