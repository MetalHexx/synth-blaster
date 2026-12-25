/* SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_ENGINE_H
#define SYNBLAST_ENGINE_H

#include "../common/parse.h"
#include "sounds.h"

#define PARTS 16

/*
 * One event per note, whatever its layers.
 * kind: ON 1 (cause 0 reuse, 1 free, 2 released, 3 held), OFF 2 (0 key, 1 pedal, 2 all-notes-off, 3 sensing, 4 edit),
 * FREE 3 (cause 0), CUT 4 (0 stolen, 1 all-sound-off).
 * part is 0-15 and note is the note as received.
 * voice: layer 1's first voice, which names the note. voice2: layer 2's, or NO_VOICE. shape: program_shape's bits.
 * Voices are 0-17; a four-op layer names its pair's first voice.
 */
#define NO_VOICE 0xFF
typedef struct { unsigned char kind, cause, part, note, voice, shape, voice2; } engine_event_t;

typedef struct { unsigned char vol, expr, pan, sus; int bend; } engine_part_t;   /* pan: 'L', 'C' or 'R' */

/* Lab only: hears every event as it happens. NULL in normal use. */
extern void (*engine_on_event)(const engine_event_t *e);

/* Parts at defaults, each with its built-in program as its working program, every voice free, every pair two-op
   (104h = 0). */
void engine_init(void);

/* The working program of a part: what its next notes and its sounding voices use. */
const program_t *engine_program(int part);

/* Replaces a part's working program and makes the chip follow at once.
   The program must be valid, as sounds.h says (1 or 2 layers, layer 2 all zero with 1, ops 2 or 4, octave -4 to +3,
   detune and interval within their limits): the engine does not check it, and whoever edits it keeps it so.
   Same shape (program_shape unchanged): every voice the part owns, held, sustained or fading, of both layers, gets every
   operator register, C0h (FB/CNT and its pan bits) and its pitch, keeping its key-on bit and its loudness (velocity,
   volume, expression); a fading note's fade time is worked out again from the new program, still counted from its
   key-off.
   New shape (a layer switched between 2 and 4 ops, or a layer added or removed): the part's held notes, sustained ones
   included, are released whole as a key-off would (OFF, cause 4) and fade with the old shape; the next note takes the
   new one. Cuts nothing; no other part is touched. A note still fading in the old shape is left alone until a later edit
   makes its shape match again; that edit then rewrites it, as an edit with the shape unchanged does. */
void engine_set_program(int part, const program_t *p);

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

/* Voices of a part held or fading; a four-op layer counts 2, and both layers count. */
unsigned engine_part_voices(int part);

/* Voices in use, 0-18. */
unsigned engine_voices_used(void);

unsigned engine_held_notes(void);

/* Note-ons with velocity above 0, the feed's included. */
unsigned long engine_notes(void);

unsigned long engine_sensing_timeouts(void);

void engine_part_state(int part, engine_part_t *out);

#endif
