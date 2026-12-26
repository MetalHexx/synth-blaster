#include <stdio.h>
#include "input.h"
#include "../common/clock.h"
#include "../common/parse.h"
#include "engine.h"

void (*input_on_message)(const parse_msg_t *m);

static unsigned long cable_bytes;
static unsigned long feed_bytes;
static char refusal[64];
static int open_route;
static unsigned open_port;
static int installed;
static int card_on;

const char *input_name(int route)
{
    return route == INPUT_SB ? "Sound Blaster MIDI" : "MPU-401";
}

const char *input_silent(int route, unsigned port)
{
    sprintf(refusal, "the %s at %Xh does not answer", route == INPUT_SB ? "Sound Blaster" : "MPU-401", port);
    return refusal;
}

const char *input_open(int route, const blaster_t *card)
{
    unsigned port = route == INPUT_SB ? card->base : card->port;
    unsigned major, minor;
    const char *problem;

    if (route == INPUT_MPU && !card->port) return "BLASTER has no P field, so there is no MPU-401 to play from";
    open_route = route;
    open_port = port;
    isr_install(route, port, card->irq);
    installed = 1;
    if (route == INPUT_MPU) {
        problem = mpu_start(port);
    } else {
        problem = dsp_open(card->base, &major, &minor);
        if (!problem) {
            card_on = 1;   /* the DSP is out of reset: close must put it back */
            problem = sb_midi_start(port);
        }
    }
    if (problem) {
        input_close();
        return input_silent(route, port);
    }
    card_on = 1;
    return NULL;
}

void input_listen(void)
{
    isr_listen();
}

void input_close(void)
{
    isr_mute();
    if (card_on) {
        if (open_route == INPUT_SB) sb_midi_stop(open_port);
        else mpu_stop(open_port);
        card_on = 0;
    }
    if (installed) {
        isr_remove();
        installed = 0;
    }
}

int input_route(void)
{
    return open_route;
}

unsigned input_port(void)
{
    return open_port;
}

void input_bytes(const unsigned char *bytes, unsigned n, int cable)
{
    unsigned i;

    if (cable) cable_bytes += n;
    else feed_bytes += n;
    engine_bytes_seen(clock_now());
    for (i = 0; i < n; i++) {
        if (parse_feed(bytes[i])) {
            const parse_msg_t *m = parse_message();

            engine_message(m);
            if (input_on_message) input_on_message(m);
        }
    }
}

void input_service(void)
{
    unsigned char chunk[64];
    unsigned n;

    if (open_route == INPUT_SB && installed) dsp_poll();
    /* Poll between chunks too: while the engine is behind the cable the ring never empties, and faded notes that keep
       their voices make every bend and controller rewrite more of them. */
    while ((n = ring_take(chunk, sizeof chunk)) != 0) {
        input_bytes(chunk, n, 1);
        engine_poll(clock_now());
    }
    engine_poll(clock_now());
}

unsigned long input_cable_bytes(void)
{
    return cable_bytes;
}

unsigned long input_feed_bytes(void)
{
    return feed_bytes;
}
