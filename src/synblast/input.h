#ifndef SYNBLAST_INPUT_H
#define SYNBLAST_INPUT_H

#include "../common/card.h"
#include "../common/isr.h"
#include "../common/parse.h"

#define INPUT_MPU ROUTE_MPU   /* the MPU-401, at BLASTER's P */
#define INPUT_SB  ROUTE_SB    /* Sound Blaster MIDI, at BLASTER's A */

/* Opens input `route` on `card`. The handler goes in first, with its IRQ masked (isr_install), then the card's input
   starts: for the MPU-401, a P field and an answer to UART mode (mpu_start); for Sound Blaster MIDI, the DSP's reset
   and version (dsp_open), then MIDI read mode (sb_midi_start). Returns NULL, or the refusal in plain words (a static
   buffer), with nothing left open. */
const char *input_open(int route, const blaster_t *card);

void input_listen(void);            /* unmasks the IRQ: bytes reach the ring (isr_listen) */

/* Mutes, takes the card out of its MIDI mode (mpu_stop or sb_midi_stop), removes the handler. Safe when nothing is open,
   and to call again. */
void input_close(void);

int input_route(void);              /* INPUT_MPU or INPUT_SB, after input_open */
unsigned input_port(void);          /* the MPU-401's port or the Sound Blaster's base */
const char *input_name(int route);  /* "MPU-401" or "Sound Blaster MIDI" */

/* "the MPU-401 at %Xh does not answer" or "the Sound Blaster at %Xh does not answer" (a static buffer): the one place
   those words are built. */
const char *input_silent(int route, unsigned port);

/* Lab only: hears every completed message after the engine has acted on it, feed and cable alike. NULL in normal use. */
extern void (*input_on_message)(const parse_msg_t *m);

/* Feeds each byte to the parser, and each message it completes to the engine, then to input_on_message. `cable`
   counts them as cable bytes (1) or as lab feed (0). */
void input_bytes(const unsigned char *bytes, unsigned n, int cable);

/* On Sound Blaster MIDI, first empties the DSP's read buffer into the ring (dsp_poll): the card raises no interrupt for
   SysEx. Then takes what the ring holds, in chunks, through input_bytes(.., 1), then does the periodic work: the
   engine's fades and sensing timeout. */
void input_service(void);

unsigned long input_cable_bytes(void);
unsigned long input_feed_bytes(void);

#endif
