#ifndef MIDITEST_PARSE_H
#define MIDITEST_PARSE_H

/* Starts over: no running status, no SysEx, every count 0. */
void parse_reset(void);

/* Feeds one byte. Returns 1 when it completed a message that parse_describe can show. */
int parse_feed(unsigned char byte);

/* The text for the message the last parse_feed completed. Valid until the next call. */
const char *parse_describe(void);

unsigned long parse_messages(void);
unsigned long parse_sysex(void);

/* Stray data bytes, messages cut short by a new status byte and SysEx cut short. */
unsigned long parse_errors(void);

#endif
