#ifndef MIDITEST_CRC32_H
#define MIDITEST_CRC32_H

/* The CRC-32 of `len` bytes, the IEEE one that zip uses. */
unsigned long crc32_far(const unsigned char __far *data, unsigned len);

#endif
