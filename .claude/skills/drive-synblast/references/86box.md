# Driving a lab VM in 86Box

## Start and find it

```sh
node tools/synblast.mjs vm run mirror-msdos     # opens SYNBLAST on boot, with a mouse; quit it for the DOS prompt
```

The process id is in `~/.synblast/vms/<vm>/synblast.pid` (JSON, `pid`). `vm-keys.ps1 -Vm <vm>` reads it, and
refuses a pid that is not an 86Box. `-ProcId <pid>` names one directly.

## Look at the window

`scripts/window-shot.ps1 -ProcId <pid> -Out <png>` saves the window as the host shows it, to see where things stand
(never to publish). It puts the window on top for a moment and fails when something still covers it. While a menu
is open it saves the menu: the process's main window is then the popup.

## Keys and shots: `scripts/vm-keys.ps1`

Each argument after `-Vm <name>` is one step, run in order:

| Step | Does |
|---|---|
| `type <text>` | Letters, digits, space and `. , : ; \ / - = _`: DOS commands (`type D:\ENV\CTMOUSE /U`) |
| `tap <key>` · `down <key>` · `up <key>` | Press and release, or hold and release: `down F12` holds a roll |
| `chord <a>+<b>` | `Alt+4`, `Ctrl+Z`: hold the first, tap the last, release |
| `wait <ms>` | Pause: a screen needs a moment to draw |
| `shot [name]` | Tools > Take raw screenshot; prints the path, and copies it to `<name>.png` beside it |

Keys: `Esc Enter Space Tab Bksp Ctrl Shift Alt F1-F12`, the arrows, `Home End PgUp PgDn Ins Del`, one letter or digit.

## How `shot` works, and why

- 86Box passes every key to the guest, even when its menu is open, so the menu is driven by the **mouse**: click
  **Tools** (found through UI Automation), find the popup (Win32: UI Automation does not list it), and click its
  "Take raw screenshot" row at 37% of its height, which holds at any display scale. The pointer goes back where it was.
- The click sometimes misses: it retries three times, then fails with `the Tools menu did not open`.
- The file is the card's own pixels, 720x400 for VGA text, in `~/.synblast/vms/<vm>/screenshots/` (made on the first shot).
  Anything else was taken the wrong way.
- 86Box 7.0 build 11186. Another build may move the menu: look at it open, and change the 37%.

## Pitfalls

- **The mouse driver draws a pointer** on the text screen: BOOT.BAT loads it on a hand run. Quit SYNBLAST, run
  `D:\ENV\CTMOUSE /U`, then `SYNBLAST` again. A key script in the guest cannot do this: `/KEYS` is lab-only.
- A key the guest does not expect is a key typed: a stray Down in the overview moves the channel. Look first.
- 86Box keeps Ctrl+F12 (Ctrl+Alt+Del), Ctrl+Alt+F12 (hard reset), Ctrl+F10 and Ctrl+F11 for itself.
- Quitting after an edit asks `Quit? Your edits will be lost.`: `tap Y` quits. Without edits Esc quits at once.
- Leave the window uncovered and the desktop unlocked: a locked session drops every injected key.
- `play.mjs` needs the lab port (`synblast midi list` shows it) and loopMIDI running, as the MIDI check does.
