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
    char name[17];            /* at most 16 characters: the status screen's SOUND column */
    unsigned char ops;        /* 2 or 4 */
    signed char transpose;    /* semitones added to every note */
    Voice v;
} sound_t;

/* Channel n (0-15) plays sounds[n]. */
extern const sound_t sounds[SOUNDS];

/* m,c of 20h 40h 60h 80h E0h, then C0h's FB*2+CNT (no output bits). */
void sound_regs2(const Voice *v, unsigned char rec[11]);

/* op[0]-op[3] of each of 20h..E0h (register-major), then C0h FB*2+CNT1, then CNT2. */
void sound_regs4(const Voice *v, unsigned char rec[22]);

/* Bit k set when op[k] is heard. */
unsigned sound_carriers(const sound_t *s);

/* BIOS ticks a released note takes to fade: the slowest carrier's release to 48 dB down, 1 to 55. */
unsigned sound_fade_ticks(const sound_t *s);

#endif
