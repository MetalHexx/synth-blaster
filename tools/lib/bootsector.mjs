/**
 * The release floppy's boot sector. It never stops the machine: a floppy left in A: hands the
 * boot to the first hard disk, and only asks for a key when there is none.
 *
 * The repo has no assembler, so the code is carried as bytes. They are the NASM output of
 * `src/diag/fdboot.asm` from the ReBeep project (MIT, by the same author), reproduced here so the
 * bytes can be audited:
 *
 * ; FDBOOT - boot sector of the release floppy image. It never stops the machine: a floppy left in
 * ; A: hands the boot over to the first hard disk, and only asks for a key when there is none.
 * ; `release create` copies the floppy's BPB over bytes 03h-3Dh; the code and 55AAh are kept.
 * ; SPDX-License-Identifier: MIT
 *
 *         cpu     8086
 *         org     7C00h
 *
 * %define RELOC(x) ((x) - 7C00h + 0600h)
 *
 *         jmp     short start
 *         nop
 *         times   3Eh - ($ - $$) db 0     ; BPB placeholder
 *
 * start:
 *         cli
 *         xor     ax, ax
 *         mov     ss, ax
 *         mov     sp, 7C00h
 *         mov     ds, ax
 *         mov     es, ax
 *         sti
 *         cld
 *
 *         ; Move out of the way: the hard disk's boot sector is read to 0000:7C00h.
 *         mov     si, 7C00h
 *         mov     di, 0600h
 *         mov     cx, 256
 *         rep movsw
 *         jmp     0000h:RELOC(relocated)
 *
 * relocated:
 *         mov     si, 3                   ; tries
 * retry:
 *         mov     ax, 0201h               ; read one sector
 *         mov     bx, 7C00h
 *         mov     cx, 0001h               ; cylinder 0, sector 1
 *         mov     dx, 0080h               ; head 0, first hard disk
 *         int     13h
 *         jnc     read_ok
 *         xor     ax, ax                  ; reset the disk and try again
 *         mov     dx, 0080h
 *         int     13h
 *         dec     si
 *         jnz     retry
 *         jmp     short no_boot
 *
 * read_ok:
 *         cmp     word [7C00h + 510], 0AA55h
 *         jne     no_boot
 *         mov     dl, 80h
 *         jmp     0000h:7C00h
 *
 * no_boot:
 *         mov     si, RELOC(msg)
 * print:
 *         lodsb
 *         or      al, al
 *         jz      wait_key
 *         mov     ah, 0Eh
 *         mov     bx, 0007h
 *         int     10h
 *         jmp     short print
 *
 * wait_key:
 *         xor     ax, ax
 *         int     16h
 *         int     19h
 *
 * msg:    db      "Not a boot disk. Remove it and press a key.", 13, 10, 0
 *
 *         times   510 - ($ - $$) db 0
 *         dw      0AA55h
 */

/** Where the code starts; it relocates itself and jumps to fixed offsets, so it must sit here. */
export const BOOT_CODE_OFFSET = 0x3e;

/** `fdboot.asm` from `BOOT_CODE_OFFSET` up to and including the message's terminating NUL. */
const BOOT_CODE = Buffer.from(
  [
    'fa31c08ed0bc007c8ed88ec0fbfcbe007cbf0006b90001f3a5ea5c060000be03',
    '00b80102bb007cb90100ba8000cd13730c31c0ba8000cd134e75e6eb0f813efe',
    '7d55aa7507b280ea007c0000bea106ac08c07409b40ebb0700cd10ebf231c0cd',
    '16cd194e6f74206120626f6f74206469736b2e2052656d6f766520697420616e',
    '642070726573732061206b65792e0d0a00',
  ].join(''),
  'hex',
);

/**
 * 512 bytes: EB 3C 90, zeros over 03h-3Dh (the BPB, filled by buildFloppy), BOOT_CODE at 3Eh,
 * zeros, 55 AA.
 * @returns {Buffer}
 */
export function floppyBootSector() {
  const sector = Buffer.alloc(512);
  sector.set([0xeb, 0x3c, 0x90]);
  BOOT_CODE.copy(sector, BOOT_CODE_OFFSET);
  sector.writeUInt16LE(0xaa55, 510);
  return sector;
}
