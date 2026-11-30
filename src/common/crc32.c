#include "crc32.h"

static unsigned long table[256];
static int table_ready;

static void build_table(void)
{
    unsigned long c;
    unsigned n;
    unsigned k;

    for (n = 0; n < 256; n++) {
        c = n;
        for (k = 0; k < 8; k++)
            c = (c & 1) ? 0xEDB88320UL ^ (c >> 1) : c >> 1;
        table[n] = c;
    }
    table_ready = 1;
}

unsigned long crc32_far(const unsigned char __far *data, unsigned len)
{
    unsigned long crc = 0xFFFFFFFFUL;
    unsigned i;

    if (!table_ready)
        build_table();
    for (i = 0; i < len; i++)
        crc = table[(unsigned char)(crc ^ data[i])] ^ (crc >> 8);
    return ~crc;
}
