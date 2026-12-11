#ifndef COMMON_CARD_H
#define COMMON_CARD_H

/* The fields of the BLASTER variable. `port` is P, 0 when the card has no MPU-401. */
typedef struct {
    unsigned base;
    unsigned irq;
    unsigned dma;
    unsigned hdma;
    unsigned port;
    unsigned type;
} blaster_t;

/* Parses BLASTER (A and P in hex, the rest decimal). Returns NULL, or what is wrong with it. */
const char *blaster_parse(const char *text, blaster_t *out);

/* The card's name for a BLASTER T value. */
const char *blaster_type_name(unsigned type);

/* Resets the DSP and reads its version. Returns NULL, or what failed. */
const char *dsp_open(unsigned base, unsigned *major, unsigned *minor);

/* Puts the DSP in MIDI read, interrupt mode (command 0x31). Returns NULL, or what failed. */
const char *sb_midi_start(unsigned base);

/* Resets the DSP, which leaves the card as found. */
void sb_midi_stop(unsigned base);

/* Resets the MPU-401 and puts it in UART mode. Returns NULL, or what failed. */
const char *mpu_start(unsigned port);

/* Takes the MPU-401 out of UART mode. */
void mpu_stop(unsigned port);

/* The two polls the setup screen listens with. Neither involves an interrupt. */

/* The DSP's next MIDI byte (base+0Eh bit 7 set: read base+0Ah), or -1 when its read buffer is empty. */
int sb_midi_read(unsigned base);

/* The next byte the MPU-401 holds (status bit 7 clear), or -1. */
int mpu_read(unsigned port);

#endif
