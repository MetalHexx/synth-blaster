#ifndef COMMON_ISR_H
#define COMMON_ISR_H

#define ROUTE_MPU 0
#define ROUTE_SB  1

/*
 * Installs the handler for `irq` (the BLASTER number; IRQ 2 is wired to 9) and leaves the IRQ
 * masked. `port` is the MPU-401 port, or the Sound Blaster base for ROUTE_SB.
 */
void isr_install(int route, unsigned port, unsigned irq);

/* Unmasks the IRQ: bytes now reach the ring. */
void isr_listen(void);

/* Masks the IRQ again. */
void isr_mute(void);

/* Puts back the old vector and the old state of the IRQ's mask bit. A no-op when not installed. */
void isr_remove(void);

/* Takes Ctrl+C (23h) and Ctrl+Break (1Bh) over, so they set a flag instead of ending the program. */
void isr_hook_break(void);
void isr_unhook_break(void);
int isr_break_seen(void);

/* Copies up to `max` bytes out of the ring into `out` and returns how many. */
unsigned ring_take(unsigned char *out, unsigned max);

/* Bytes waiting in the ring. */
unsigned ring_pending(void);

/* Bytes the handler dropped because the ring was full. */
unsigned long ring_overruns(void);

/*
 * ROUTE_SB only: empties the DSP's read buffer into the ring, for what the card never interrupts
 * for: 86Box raises no IRQ for SysEx bytes. Returns the bytes taken.
 */
unsigned dsp_poll(void);

/*
 * ROUTE_MPU only: reads what the MPU-401 holds and no interrupt has taken, so a card that never
 * interrupts still shows its bytes. Returns the bytes taken.
 */
unsigned mpu_poll(void);

/* Bytes dsp_poll or mpu_poll has taken so far. */
unsigned long ring_polled(void);

#endif
