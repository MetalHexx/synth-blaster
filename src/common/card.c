#include <conio.h>
#include <ctype.h>
#include <stdlib.h>
#include "card.h"
#include "clock.h"

#define WAIT_TICKS 6

#define DSP_RESET(base)  ((base) + 0x6)
#define DSP_READ(base)   ((base) + 0xA)
#define DSP_WRITE(base)  ((base) + 0xC)
#define DSP_STATUS(base) ((base) + 0xE)

#define MPU_DATA(port)   (port)
#define MPU_STATUS(port) ((port) + 1)
#define MPU_COMMAND(port) ((port) + 1)

static int spaced(char c)
{
    return c == ' ' || c == '\t';
}

const char *blaster_parse(const char *text, blaster_t *out)
{
    const char *p = text;
    int have_base = 0;
    int have_irq = 0;

    out->base = out->irq = out->dma = out->hdma = out->port = out->type = 0;
    while (*p) {
        char field;
        char *end;
        unsigned long value;

        while (spaced(*p))
            p++;
        if (!*p)
            break;
        field = (char)toupper((unsigned char)*p);
        p++;
        value = strtoul(p, &end, field == 'A' || field == 'P' ? 16 : 10);
        if (end != p && value <= 0xFFFFUL) {
            switch (field) {
            case 'A': out->base = (unsigned)value; have_base = 1; break;
            case 'I': out->irq = (unsigned)value; have_irq = 1; break;
            case 'D': out->dma = (unsigned)value; break;
            case 'H': out->hdma = (unsigned)value; break;
            case 'P': out->port = (unsigned)value; break;
            case 'T': out->type = (unsigned)value; break;
            default: break;
            }
        }
        while (*p && !spaced(*p))
            p++;
    }
    if (!have_base)
        return "BLASTER has no A (base port) field";
    if (!have_irq || out->irq < 2 || out->irq > 15)
        return "BLASTER has no usable I (IRQ) field";
    return NULL;
}

const char *blaster_type_name(unsigned type)
{
    switch (type) {
    case 1: return "Sound Blaster 1.x";
    case 2: return "Sound Blaster Pro";
    case 3: return "Sound Blaster 2.0";
    case 4: return "Sound Blaster Pro 2";
    case 5: return "Sound Blaster Pro MCV";
    case 6: return "Sound Blaster 16";
    default: return "unknown card";
    }
}

/* Waits for a byte from the DSP. Returns it, or -1 on a timeout. */
static int dsp_read(unsigned base)
{
    unsigned long start = clock_now();

    while (!(inp(DSP_STATUS(base)) & 0x80)) {
        if (clock_elapsed(start, WAIT_TICKS))
            return -1;
    }
    return inp(DSP_READ(base));
}

/* Waits until the DSP takes a byte, then writes it. Returns 0 on a timeout. */
static int dsp_write(unsigned base, unsigned char value)
{
    unsigned long start = clock_now();

    while (inp(DSP_WRITE(base)) & 0x80) {
        if (clock_elapsed(start, WAIT_TICKS))
            return 0;
    }
    outp(DSP_WRITE(base), value);
    return 1;
}

/* The DSP's reset: 1, at least 3 us, 0, then 0xAA from the read port. Returns 0 on a timeout. */
static int dsp_reset(unsigned base)
{
    outp(DSP_RESET(base), 1);
    clock_pause(16);
    outp(DSP_RESET(base), 0);
    return dsp_read(base) == 0xAA;
}

const char *dsp_open(unsigned base, unsigned *major, unsigned *minor)
{
    int hi;
    int lo;

    if (!dsp_reset(base))
        return "the DSP did not answer a reset with 0xAA";
    if (!dsp_write(base, 0xE1))
        return "the DSP did not take the version command";
    hi = dsp_read(base);
    lo = dsp_read(base);
    if (hi < 0 || lo < 0)
        return "the DSP did not send its version";
    *major = (unsigned)hi;
    *minor = (unsigned)lo;
    return NULL;
}

const char *sb_midi_start(unsigned base)
{
    if (!dsp_write(base, 0x31))
        return "the DSP did not take the MIDI read command";
    return NULL;
}

void sb_midi_stop(unsigned base)
{
    dsp_reset(base);
    inp(DSP_STATUS(base));
}

int sb_midi_read(unsigned base)
{
    if (!(inp(DSP_STATUS(base)) & 0x80))
        return -1;
    return inp(DSP_READ(base));
}

/*
 * Sends an MPU-401 command and waits up to `ticks` for its 0xFE acknowledgement. Returns 0 when
 * none came: the card does not acknowledge a reset it gets in UART mode.
 */
static int mpu_command(unsigned port, unsigned char command, unsigned ticks)
{
    unsigned long start = clock_now();

    while (inp(MPU_STATUS(port)) & 0x40) {
        if (clock_elapsed(start, WAIT_TICKS))
            return 0;
    }
    outp(MPU_COMMAND(port), command);
    start = clock_now();
    while (!clock_elapsed(start, ticks)) {
        if (!(inp(MPU_STATUS(port)) & 0x80) && inp(MPU_DATA(port)) == 0xFE)
            return 1;
    }
    return 0;
}

const char *mpu_start(unsigned port)
{
    mpu_command(port, 0xFF, 3);
    if (!mpu_command(port, 0x3F, 18))
        return "the MPU-401 did not acknowledge UART mode";
    return NULL;
}

void mpu_stop(unsigned port)
{
    mpu_command(port, 0xFF, 3);
}

int mpu_read(unsigned port)
{
    if (inp(MPU_STATUS(port)) & 0x80)
        return -1;
    return inp(MPU_DATA(port));
}
