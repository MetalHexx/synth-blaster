#ifndef COMMON_PARSE_H
#define COMMON_PARSE_H

/* Starts over: no running status, no SysEx, every count 0. */
void parse_reset(void);

/* Feeds one byte. Returns 1 when it completed a message that parse_describe can show. */
int parse_feed(unsigned char byte);

enum { PARSE_CHANNEL, PARSE_COMMON, PARSE_REALTIME, PARSE_SYSEX };

/* status: 80h-EFh with the channel, F1h-F6h, F8h-FFh, or F7h for a finished SysEx; d0 and d1 are 0 when absent */
typedef struct { unsigned char kind, status, d0, d1; } parse_msg_t;

/* The message the last parse_feed that returned 1 completed. Valid until the next parse_feed. */
const parse_msg_t *parse_message(void);

/* The text for the message the last parse_feed completed. Valid until the next call. */
const char *parse_describe(void);

unsigned long parse_messages(void);
unsigned long parse_sysex(void);

/* Stray data bytes, messages cut short by a new status byte and SysEx cut short. */
unsigned long parse_errors(void);

#endif
