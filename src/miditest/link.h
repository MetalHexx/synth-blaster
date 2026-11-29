#ifndef MIDITEST_LINK_H
#define MIDITEST_LINK_H

/* COM1 at 115200 8N1 with the FIFO on, polled, no IRQ: the link to the host's /CHECK run. */
void link_open(void);

/* Sends "SBLAB <body>" and CR LF. */
void link_line(const char *body);

/* Sends "SBLAB <label> <hex>" with up to 64 of `bytes`. */
void link_hex(const char *label, const unsigned char *bytes, unsigned count);

/* Reads what the host sent. Returns 1 if an 'S' came; any other byte is ignored. */
int link_stop_requested(void);

#endif
