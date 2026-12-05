/* SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_ENGINE_H
#define SYNBLAST_ENGINE_H

#include "../common/parse.h"
#include "sounds.h"

#define PARTS 16

/*
 * kind: ON 1 (cause 0 reuse, 1 free, 2 released, 3 held), OFF 2 (0 key, 1 pedal, 2 all-notes-off, 3 sensing, 4 edit),
 * FREE 3 (cause 0), CUT 4 (0 stolen, 1 all-sound-off).
 * part is 0-15 and note is the note as received. voice is 0-17; a four-op note names its pair's first voice.
 */
typedef struct { unsigned char kind, cause, part, note, voice, four; } engine_event_t;

typedef struct { unsigned char vol, expr, pan, sus; int bend; } engine_part_t;   /* pan: 'L', 'C' or 'R' */

/* Lab only: hears every event as it happens. NULL in normal use. */
extern void (*engine_on_event)(const engine_event_t *e);

/* Parts at defaults, each with its built-in sound as its working sound, every voice free, every pair two-op
   (104h = 0). */
void engine_init(void);

/* The working sound of a part: what its next notes and its sounding voices use. */
const sound_t *engine_sound(int part);

/* Replaces a part's working sound and makes the chip follow at once.
   The sound must be valid, as sounds.h says (ops 2 or 4, octave -4 to +3): the engine does not check it, and the
   editor keeps it so.
   Same shape (ops unchanged): every voice the part owns, held, sustained or fading, gets every operator register,
   C0h (FB/CNT and its pan bits) and its pitch, keeping its key-on bit and its loudness (velocity, volume, expression);
   a fading note's fade time is worked out again from the new sound, still counted from its key-off.
   New shape (2 <-> 4 ops): the part's held notes, sustained ones included, are released as a key-off would
   (OFF, cause 4) and fade with the old shape; the next note takes the new one. Cuts nothing; no other part is touched.
   A note still fading in the old shape is left alone until a later switch makes its shape match again; that switch
   then rewrites it, as an edit with the shape unchanged does. */
void engine_set_sound(int part, const sound_t *s);

/* A completed message from the parser. */
void engine_message(const parse_msg_t *m);

/* Input bytes arrived, cable or feed: restarts the sensing timer. */
void engine_bytes_seen(unsigned long now);

/* Ends the fades whose time has come, then the sensing timeout. The only place FREE and sensing OFF happen. Once
   active sensing has been seen, 330 to 385 ms without a byte releases the held notes: a sender may leave 300 ms. */
void engine_poll(unsigned long now);

/* Every voice damped and keyed off at once, for quitting. */
void engine_silence(void);

/* Held notes of a part, sustained ones included. */
unsigned engine_part_notes(int part);

/* Voices of a part held or fading; a four-op note counts 2. */
unsigned engine_part_voices(int part);

/* Voices in use, 0-18. */
unsigned engine_voices_used(void);

unsigned engine_held_notes(void);

/* Note-ons with velocity above 0, the feed's included. */
unsigned long engine_notes(void);

unsigned long engine_sensing_timeouts(void);

void engine_part_state(int part, engine_part_t *out);

#endif
