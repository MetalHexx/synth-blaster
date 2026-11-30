#include "input.h"
#include "../common/clock.h"
#include "../common/isr.h"
#include "../common/parse.h"
#include "engine.h"

static unsigned long cable_bytes;
static unsigned long feed_bytes;
static unsigned long messages;

void input_bytes(const unsigned char *bytes, unsigned n, int cable)
{
    unsigned i;

    if (cable) cable_bytes += n;
    else feed_bytes += n;
    engine_bytes_seen(clock_now());
    for (i = 0; i < n; i++) {
        if (parse_feed(bytes[i])) {
            messages++;
            engine_message(parse_message());
        }
    }
}

void input_service(void)
{
    unsigned char chunk[64];
    unsigned n;

    while ((n = ring_take(chunk, sizeof chunk)) != 0) input_bytes(chunk, n, 1);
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

unsigned long input_messages(void)
{
    return messages;
}
