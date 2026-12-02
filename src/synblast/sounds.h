/* The patch model and the 16 sounds, from ReBeep Studio's patch.h.
   SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_SOUNDS_H
#define SYNBLAST_SOUNDS_H

/* The order of an operator's values. SL and OL are stored so that bigger means louder. */
enum { P_AR, P_DR, P_SL, P_RR, P_OL, P_KSL, P_MULT, P_WAVE, P_TREM, P_VIB, P_SUS, P_KSR, P_COUNT };

typedef struct { unsigned char v[P_COUNT]; } Op;   /* editor values, never registers */

/* conn: 2-op 0 = FM, 1 = AM; 4-op 0 = FM-FM, 1 = AM-FM, 2 = FM-AM, 3 = AM-AM. A 2-op voice uses op[0] and op[1]. */
typedef struct { unsigned char conn, fb; Op op[4]; } Voice;

#define SOUNDS 16

typedef struct {
    char name[17];            /* at most 16 characters: the overview's SOUND column */
    unsigned char ops;        /* 2 or 4 */
    signed char octave;       /* whole octaves added to every note, -4 to +3 */
    Voice v;
} sound_t;

/* The built-in sounds: channel n (0-15) starts with sounds[n], which the engine copies into its working sounds. */
extern const sound_t sounds[SOUNDS];

/* Switches s between two and four operators. 2 -> 4 builds the four-op voice as ReBeep Studio's make_variant does
   (FM becomes FM-AM with operators 3 and 4 silent; AM becomes AM-AM with operator 2 moved to 4 and operators 2
   and 3 silent). 4 -> 2: AM-AM keeps operators 1 and 4 as AM; FM-AM and FM-FM keep operators 1 and 2 as FM; AM-FM
   keeps operators 1 and 2 as AM; operators 3 and 4 are then zeroed, as a two-op built-in holds them.
   Does nothing when s already has `ops` operators. */
void sound_set_ops(sound_t *s, int ops);

/* m,c of 20h 40h 60h 80h E0h, then C0h's FB*2+CNT (no output bits). */
void sound_regs2(const Voice *v, unsigned char rec[11]);

/* op[0]-op[3] of each of 20h..E0h (register-major), then C0h FB*2+CNT1, then CNT2. */
void sound_regs4(const Voice *v, unsigned char rec[22]);

/* Bit k set when op[k] of a voice of `ops` (2 or 4) operators is heard. */
unsigned voice_carriers(const Voice *v, int ops);

/* Bit k set when op[k] is heard. */
unsigned sound_carriers(const sound_t *s);

/* BIOS ticks a released note takes to fade: the slowest carrier's release to 48 dB down, 1 to 55. */
unsigned sound_fade_ticks(const sound_t *s);

#endif
