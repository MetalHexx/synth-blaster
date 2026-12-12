/*
 * The interrupt handler and the ring it fills. In the handler SS is not DGROUP, so this whole file
 * is built without stack checks, touches only globals and calls no library function.
 */
#pragma off (check_stack)

#include <conio.h>
#include <dos.h>
#include <i86.h>
#include "isr.h"

/* The build has no -oi, so ask for the port and interrupt-flag calls inline: no library call in the handler. */
#pragma intrinsic(inp, outp, _disable, _enable)

#define RING_SIZE  8192u
#define RING_MASK  (RING_SIZE - 1u)
#define HANDLER_BUDGET 512u

typedef void (__interrupt __far *vector_t)();

static volatile unsigned char ring[RING_SIZE];
static volatile unsigned head;
static volatile unsigned tail;
static volatile unsigned long overruns;
static volatile unsigned long polled;
static volatile int break_flag;

static int route;
static unsigned port;
static int slave;
static unsigned char vector;
static unsigned char mask_port;
static unsigned char mask_bit;
static unsigned char cascade_was_masked;
static unsigned char was_masked;
static int installed;
static vector_t old_vector;
static vector_t old_ctrl_c;
static vector_t old_ctrl_break;
static int broke_in;

static void push(unsigned char byte)
{
    unsigned next = (head + 1u) & RING_MASK;

    if (next == tail) {
        overruns++;
        return;
    }
    ring[head] = byte;
    head = next;
}

static void __interrupt __far on_irq(void)
{
    unsigned budget = HANDLER_BUDGET;

    if (route == ROUTE_MPU) {
        while (budget-- && (inp(port + 1) & 0x80) == 0)
            push((unsigned char)inp(port));
    } else {
        while (budget-- && (inp(port + 0xE) & 0x80))
            push((unsigned char)inp(port + 0xA));
    }
    if (slave)
        outp(0xA0, 0x20);
    outp(0x20, 0x20);
}

static void __interrupt __far on_break(void)
{
    break_flag = 1;
}

void isr_install(int which_route, unsigned io_port, unsigned irq)
{
    if (irq == 2)
        irq = 9;
    route = which_route;
    port = io_port;
    slave = irq >= 8;
    vector = (unsigned char)(slave ? 0x70 + irq - 8 : 0x08 + irq);
    mask_port = (unsigned char)(slave ? 0xA1 : 0x21);
    mask_bit = (unsigned char)(1u << (irq & 7));

    _disable();
    was_masked = (unsigned char)(inp(mask_port) & mask_bit);
    cascade_was_masked = (unsigned char)(inp(0x21) & 0x04);
    outp(mask_port, inp(mask_port) | mask_bit);
    _enable();
    old_vector = _dos_getvect(vector);
    _dos_setvect(vector, on_irq);
    installed = 1;
}

void isr_listen(void)
{
    _disable();
    if (slave)
        outp(0x21, inp(0x21) & ~0x04);
    outp(mask_port, inp(mask_port) & ~mask_bit);
    _enable();
}

void isr_mute(void)
{
    if (!installed)
        return;
    _disable();
    outp(mask_port, inp(mask_port) | mask_bit);
    _enable();
}

void isr_remove(void)
{
    if (!installed)
        return;
    isr_mute();
    _dos_setvect(vector, old_vector);
    _disable();
    if (!was_masked)
        outp(mask_port, inp(mask_port) & ~mask_bit);
    if (slave && cascade_was_masked)
        outp(0x21, inp(0x21) | 0x04);
    _enable();
    installed = 0;
}

void isr_hook_break(void)
{
    if (broke_in)
        return;
    old_ctrl_c = _dos_getvect(0x23);
    old_ctrl_break = _dos_getvect(0x1B);
    _dos_setvect(0x23, on_break);
    _dos_setvect(0x1B, on_break);
    broke_in = 1;
}

void isr_unhook_break(void)
{
    if (!broke_in)
        return;
    _dos_setvect(0x23, old_ctrl_c);
    _dos_setvect(0x1B, old_ctrl_break);
    broke_in = 0;
}

int isr_break_seen(void)
{
    return break_flag;
}

unsigned ring_take(unsigned char *out, unsigned max)
{
    unsigned stop;
    unsigned at = tail;
    unsigned n = 0;

    _disable();
    stop = head;
    _enable();
    while (at != stop && n < max) {
        out[n++] = ring[at];
        at = (at + 1u) & RING_MASK;
    }
    tail = at;
    return n;
}

unsigned ring_pending(void)
{
    unsigned stop;

    _disable();
    stop = head;
    _enable();
    return (stop - tail) & RING_MASK;
}

unsigned long ring_overruns(void)
{
    unsigned long n;

    _disable();
    n = overruns;
    _enable();
    return n;
}

unsigned dsp_poll(void)
{
    unsigned n = 0;

    _disable();
    while (n < HANDLER_BUDGET && (inp(port + 0xE) & 0x80)) {
        push((unsigned char)inp(port + 0xA));
        polled++;
        n++;
    }
    _enable();
    return n;
}

unsigned mpu_poll(void)
{
    unsigned n = 0;
    unsigned seen = 0;

    /* Interrupts stay on for the first look, so a working interrupt takes the byte before the _disable. */
    while (seen++ < HANDLER_BUDGET && (inp(port + 1) & 0x80) == 0) {
        _disable();
        if ((inp(port + 1) & 0x80) == 0) {
            push((unsigned char)inp(port));
            polled++;
            n++;
        }
        _enable();
    }
    return n;
}

unsigned long ring_polled(void)
{
    unsigned long n;

    _disable();
    n = polled;
    _enable();
    return n;
}
