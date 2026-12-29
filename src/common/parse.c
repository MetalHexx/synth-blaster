#include <stdio.h>
#include "parse.h"

/* Every byte of the cable comes through here, and a 386SX has to keep up with it: no stack checks. */
#pragma off (check_stack)

#define SX_HEAD 6
#define SX_TAIL 3

static unsigned char status;
static unsigned char need;
static unsigned char got;
static unsigned char data[2];
static int in_sysex;

static unsigned long sx_len;
static unsigned char sx_first[SX_HEAD];
static unsigned char sx_last[SX_TAIL];

static parse_msg_t last;

static unsigned long messages;
static unsigned long sysex;
static unsigned long errors;

static char text[96];

static const char *const NOTES[12] = {
    "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"
};

void parse_reset(void)
{
    status = need = got = 0;
    in_sysex = 0;
    sx_len = 0;
    messages = sysex = errors = 0;
}

static void sx_add(unsigned char byte)
{
    unsigned i;

    if (sx_len < SX_HEAD)
        sx_first[sx_len] = byte;
    for (i = 0; i + 1 < SX_TAIL; i++)
        sx_last[i] = sx_last[i + 1];
    sx_last[SX_TAIL - 1] = byte;
    sx_len++;
}

static int complete(int kind, unsigned char s, unsigned char d0, unsigned char d1)
{
    last.kind = (unsigned char)kind;
    last.status = s;
    last.d0 = d0;
    last.d1 = d1;
    messages++;
    return 1;
}

static int status_byte(unsigned char byte)
{
    if (in_sysex) {
        if (byte == 0xF7) {
            sx_add(byte);
            in_sysex = 0;
            sysex++;
            return complete(PARSE_SYSEX, byte, 0, 0);
        }
        in_sysex = 0;
        errors++;
    }
    if (got)
        errors++;
    got = 0;

    switch (byte) {
    case 0xF0:
        in_sysex = 1;
        sx_len = 0;
        sx_add(byte);
        status = 0;
        return 0;
    case 0xF7:
        errors++;
        status = 0;
        return 0;
    case 0xF1:
    case 0xF3:
        status = byte;
        need = 1;
        return 0;
    case 0xF2:
        status = byte;
        need = 2;
        return 0;
    case 0xF4:
    case 0xF5:
    case 0xF6:
        status = 0;
        return complete(PARSE_COMMON, byte, 0, 0);
    default:
        status = byte;
        need = (unsigned char)(byte >= 0xC0 && byte < 0xE0 ? 1 : 2);
        return 0;
    }
}

static int data_byte(unsigned char byte)
{
    if (in_sysex) {
        sx_add(byte);
        return 0;
    }
    if (!status) {
        errors++;
        return 0;
    }
    data[got++] = byte;
    if (got < need)
        return 0;
    got = 0;
    if (status >= 0xF0) {
        unsigned char s = status;

        status = 0;
        return complete(PARSE_COMMON, s, data[0], need == 2 ? data[1] : 0);
    }
    return complete(PARSE_CHANNEL, status, data[0], need == 2 ? data[1] : 0);
}

int parse_feed(unsigned char byte)
{
    if (byte >= 0xF8)
        return complete(PARSE_REALTIME, byte, 0, 0);
    if (byte & 0x80)
        return status_byte(byte);
    return data_byte(byte);
}

static void describe_channel(void)
{
    unsigned ch = (last.status & 0x0F) + 1u;
    unsigned note = last.d0;

    switch (last.status & 0xF0) {
    case 0x80:
        sprintf(text, "Note Off ch %u %s%d vel %u", ch, NOTES[note % 12], (int)(note / 12) - 1, last.d1);
        break;
    case 0x90:
        sprintf(text, "Note On ch %u %s%d vel %u", ch, NOTES[note % 12], (int)(note / 12) - 1, last.d1);
        break;
    case 0xA0:
        sprintf(text, "Key Pressure ch %u %s%d = %u", ch, NOTES[note % 12], (int)(note / 12) - 1, last.d1);
        break;
    case 0xB0:
        sprintf(text, "Controller ch %u #%u = %u", ch, last.d0, last.d1);
        break;
    case 0xC0:
        sprintf(text, "Program Change ch %u #%u", ch, last.d0);
        break;
    case 0xD0:
        sprintf(text, "Channel Pressure ch %u = %u", ch, last.d0);
        break;
    default:
        sprintf(text, "Pitch Bend ch %u %+d", ch, (int)((last.d1 << 7) | last.d0) - 8192);
        break;
    }
}

static void describe_common(void)
{
    switch (last.status) {
    case 0xF1:
        sprintf(text, "MTC Quarter Frame %02X", last.d0);
        break;
    case 0xF2:
        sprintf(text, "Song Position %u", (last.d1 << 7) | last.d0);
        break;
    case 0xF3:
        sprintf(text, "Song Select %u", last.d0);
        break;
    case 0xF6:
        sprintf(text, "Tune Request");
        break;
    default:
        sprintf(text, "Undefined %02X", last.status);
        break;
    }
}

static void describe_realtime(void)
{
    switch (last.status) {
    case 0xF8: sprintf(text, "Timing Clock"); break;
    case 0xFA: sprintf(text, "Start"); break;
    case 0xFB: sprintf(text, "Continue"); break;
    case 0xFC: sprintf(text, "Stop"); break;
    case 0xFE: sprintf(text, "Active Sensing"); break;
    case 0xFF: sprintf(text, "System Reset"); break;
    default: sprintf(text, "Undefined %02X", last.status); break;
    }
}

static void describe_sysex(void)
{
    char *p = text + sprintf(text, "SysEx %lu bytes", sx_len);
    unsigned head = sx_len < SX_HEAD ? (unsigned)sx_len : SX_HEAD;
    unsigned tail;
    unsigned i;

    for (i = 0; i < head; i++)
        p += sprintf(p, " %02X", sx_first[i]);
    if (sx_len <= SX_HEAD)
        return;
    if (sx_len > SX_HEAD + SX_TAIL) {
        p += sprintf(p, " ...");
        tail = SX_TAIL;
    } else {
        tail = (unsigned)(sx_len - SX_HEAD);
    }
    for (i = SX_TAIL - tail; i < SX_TAIL; i++)
        p += sprintf(p, " %02X", sx_last[i]);
}

const char *parse_describe(void)
{
    switch (last.kind) {
    case PARSE_CHANNEL: describe_channel(); break;
    case PARSE_COMMON: describe_common(); break;
    case PARSE_REALTIME: describe_realtime(); break;
    default: describe_sysex(); break;
    }
    return text;
}

const parse_msg_t *parse_message(void)
{
    return &last;
}

unsigned long parse_messages(void)
{
    return messages;
}

unsigned long parse_sysex(void)
{
    return sysex;
}

unsigned long parse_errors(void)
{
    return errors;
}
