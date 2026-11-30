#ifndef SYNBLAST_INPUT_H
#define SYNBLAST_INPUT_H

/* Feeds each byte to the parser. `cable` counts them as cable bytes (1) or as lab feed (0). */
void input_bytes(const unsigned char *bytes, unsigned n, int cable);

/* Takes what the ring holds, in chunks, through input_bytes(.., 1), then does the periodic work. */
void input_service(void);

unsigned long input_cable_bytes(void);
unsigned long input_feed_bytes(void);

/* Messages the parser completed. */
unsigned long input_messages(void);

#endif
