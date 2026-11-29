#include <conio.h>
#include <stdio.h>
#include "clock.h"
#include "link.h"

#define COM   0x3F8
#define DLL   COM
#define DLM   (COM + 1)
#define IER   (COM + 1)
#define FCR   (COM + 2)
#define IIR   (COM + 2)
#define LCR   (COM + 3)
#define MCR   (COM + 4)
#define LSR   (COM + 5)

#define SEND_WAIT_TICKS 4
#define FIFO_DEPTH 16

static int dead;
static unsigned depth = 1;
static char line[256];

void link_open(void)
{
    unsigned n;

    outp(IER, 0);
    outp(LCR, 0x80);
    outp(DLL, 1);
    outp(DLM, 0);
    outp(LCR, 0x03);
    outp(FCR, 0xC7);
    depth = (inp(IIR) & 0xC0) == 0xC0 ? FIFO_DEPTH : 1;
    outp(MCR, 0x03);
    for (n = 0; n < 64 && (inp(LSR) & 1); n++)
        inp(COM);
}

/*
 * Sends `count` bytes, a FIFO's worth at a time, or one at a time when the UART has no FIFO (a
 * 16450 holds one byte and drops the rest of a burst). Gives up for good when the transmitter stalls.
 */
static void send(const char *bytes, unsigned count)
{
    unsigned at = 0;
    unsigned n;
    unsigned long start;

    while (at < count && !dead) {
        start = clock_now();
        while (!(inp(LSR) & 0x20)) {
            if (clock_elapsed(start, SEND_WAIT_TICKS)) {
                dead = 1;
                return;
            }
        }
        for (n = 0; n < depth && at < count; n++)
            outp(COM, bytes[at++]);
    }
}

static void send_line(unsigned length)
{
    line[length++] = '\r';
    line[length++] = '\n';
    send(line, length);
}

void link_line(const char *body)
{
    send_line((unsigned)sprintf(line, "SBLAB %s", body));
}

void link_hex(const char *label, const unsigned char *bytes, unsigned count)
{
    static const char digits[] = "0123456789ABCDEF";
    unsigned length = (unsigned)sprintf(line, "SBLAB %s ", label);
    unsigned i;

    for (i = 0; i < count && i < 64; i++) {
        line[length++] = digits[bytes[i] >> 4];
        line[length++] = digits[bytes[i] & 15];
    }
    send_line(length);
}

int link_stop_requested(void)
{
    unsigned n;
    int stop = 0;

    for (n = 0; n < 32 && (inp(LSR) & 1); n++) {
        if (inp(COM) == 'S')
            stop = 1;
    }
    return stop;
}
