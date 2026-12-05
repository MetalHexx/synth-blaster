#ifndef SYNBLAST_INPUT_H
#define SYNBLAST_INPUT_H

#include "../common/parse.h"

/* Lab only: hears every completed message after the engine has acted on it, feed and cable alike. NULL in normal use. */
extern void (*input_on_message)(const parse_msg_t *m);

/* Feeds each byte to the parser, and each message it completes to the engine, then to input_on_message. `cable`
   counts them as cable bytes (1) or as lab feed (0). */
void input_bytes(const unsigned char *bytes, unsigned n, int cable);

/* Takes what the ring holds, in chunks, through input_bytes(.., 1), then does the periodic work: the engine's
   fades and sensing timeout. */
void input_service(void);

unsigned long input_cable_bytes(void);
unsigned long input_feed_bytes(void);

#endif
