// Stand-in for DOSBox-X in tests (SYNBLAST_DOSBOX is Node, and this file its prefix argument). It
// reads the `-conf` file, runs the DOS suite's batch lines of its [autoexec] on the folder mounted as
// C:, and plays SYNBLAST's guest on serial1's TCP port. Like DOSBox-X without `-exit`, it then waits
// to be killed, or for `-time-limit`.
//
// `oplmode=opl2`, or `/MPU` with a BLASTER that has no P field, is a refusal. Anything else plays, on Sound Blaster MIDI when
// the BLASTER has no P field (or with `/SB`) and on the MPU-401 otherwise. It plays FEED.BIN through
// the reference model and reports once it hears `S`; the keys an AUTOTYPE line typed first set volume and
// position as the overview does (`handCable`). With `/KEYS=C:\<file>` it reads the key script as SYNBLAST does (a bad
// line is `FAIL key script line <n>: <why>`), sends report A without the quit snapshot at the first `S`, and report B once
// it has heard an `S` for each AWAIT of the script. A SYNBLAST run with no options quits when an AUTOTYPE line before it
// typed `esc`.
//   FAKEDOSBOX_OUT      a file each launch appends one JSON line to: { pid, alive, argv, cwd, sdl, conf }. `alive` is a
//                       port this process listens on until it ends: a test asks it whether the emulator still runs, as
//                       the pid of an ended one may be another process's already (Windows hands pids out again at once)
//   FAKEDOSBOX_SCRIPT   `<script>` or `<script>@<case>` (the case's folder name); other cases get
//                       `pass`. Scripts: pass, badbanner (/? names another version), badsteal (one CUT
//                       names another note), badregs (one register of a snapshot differs), stuck
//                       (ENGINE keyon=1), wrongready (READY names another port), errorexit (reports,
//                       then exits with an error), refuse (refuses a good card), accept (starts on a
//                       card it must refuse), otherreason (refuses for the OPL2 whatever is wrong),
//                       mute (never connects), hang (connects, never says READY), crash (the emulator
//                       exits before the report), noreturn (DOS never gets back to the batch file), nohook
//                       (the typed keys never reach SYNBLAST, which does not quit), nohand (they reach it but
//                       set no volume or position), unrestored (the key script leaves channel 2 edited), noshot (it
//                       takes one shot less), badcard (a shot's card differs from its back buffer), keyheld (a note
//                       held and a key on at the end), loudquit (the quit snapshot has a key on), noquit (the key
//                       script ends without quitting), baddump (one cell of every
//                       screen dump has another colour), unknownscreen (SYNBLAST does not draw overview-help),
//                       nodump (/DUMP writes nothing). `flaky-<script>` is <script> on the first launch in the case's
//                       folder and `pass` on the ones after it (it needs FAKEDOSBOX_OUT).
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { decodeReport } from '../lib/guestlink.mjs';
import { MPU_REFUSAL, OPL2_REFUSAL, engineReport, handCable, keysReport, parseKeyScript, screenDump } from './fakeguest.mjs';

const argv = process.argv.slice(2);
const conf = fs.readFileSync(argv[argv.indexOf('-conf') + 1], 'utf8');
const lines = conf.split('\r\n');
const dir = /^MOUNT C "(.*)"$/m.exec(conf.replaceAll('\r', ''))[1];
const blaster = (lines.find((l) => l.startsWith('SET BLASTER=')) ?? '').slice('SET BLASTER='.length).split(' ');
const port = /^serial1=.*\bport:(\d+)/m.exec(conf)?.[1];
const version = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'package.json'), 'utf8')).version;

/** The key names an AUTOTYPE line of the batch file typed. */
let typed = [];

const [name, selector] = (process.env.FAKEDOSBOX_SCRIPT ?? 'pass').split('@');
let script = !selector || selector === path.basename(dir) ? name : 'pass';

const alive = net.createServer((socket) => socket.destroy());
await new Promise((resolve) => alive.listen(0, '127.0.0.1', resolve));
if (process.env.FAKEDOSBOX_OUT) {
  const sdl = [process.env.SDL_VIDEODRIVER, process.env.SDL_AUDIODRIVER];
  const launch = { pid: process.pid, alive: alive.address().port, argv, cwd: process.cwd(), sdl, conf };
  fs.appendFileSync(process.env.FAKEDOSBOX_OUT, `${JSON.stringify(launch)}\n`);
}
const flaky = /^flaky-(.+)$/.exec(script);
if (flaky) {
  const launches = fs.readFileSync(process.env.FAKEDOSBOX_OUT, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  script = launches.filter((launch) => launch.cwd === process.cwd()).length === 1 ? flaky[1] : 'pass';
}
setTimeout(() => process.exit(0), Number(argv[argv.indexOf('-time-limit') + 1]) * 1000);

/** Why SYNBLAST refuses this card and `args` (in the order C's `main` checks), or null when it plays. */
function refusal(args) {
  if (script === 'accept') return null;
  if (script === 'otherreason' || script === 'refuse' || lines.includes('oplmode=opl2')) return OPL2_REFUSAL;
  return /\/MPU\b/i.test(args) && !blaster.some((t) => /^P\d+/i.test(t)) ? MPU_REFUSAL : null;
}

/** SYNBLAST in check mode, started with `args`: resolves to the text it prints and its exit code once it has ended. */
function check(args) {
  return new Promise((resolve) => {
    if (script === 'mute') return;
    const feedFile = path.join(dir, 'FEED.BIN');
    const feed = fs.existsSync(feedFile) ? fs.readFileSync(feedFile) : Buffer.alloc(0);
    const sb = /\/SB\b/i.test(args) || (!/\/MPU\b/i.test(args) && !blaster.some((t) => /^P\d+/i.test(t)));
    const route = sb ? 'sb' : 'mpu';
    const inputPort = sb ? (blaster.find((t) => /^A[0-9A-F]+/i.test(t))?.slice(1) ?? '220') : (blaster.find((t) => /^P\d+/i.test(t))?.slice(1) ?? '330');
    const keysFile = /\/KEYS=C:\\(\S+)/i.exec(args)?.[1];
    const socket = net.connect({ host: '127.0.0.1', port: Number(port) });
    socket.on('error', () => process.exit(1));
    const line = (text, done) => socket.write(`SBLAB ${text}\r\n`, done);
    socket.on('connect', () => {
      if (script === 'hang') return;
      if (script === 'crash') {
        socket.end(() => process.exit(3));
        return;
      }
      const keys = keysFile ? parseKeyScript(fs.readFileSync(path.join(dir, keysFile), 'latin1')) : null;
      if (keys?.error) {
        line(`FAIL ${keys.error}`, () => resolve({ printed: '', code: 1 }));
        return;
      }
      const why = refusal(args);
      if (why) {
        line(`REFUSE ${why}`, () => resolve({ printed: `SYNBLAST: ${why}\r\n`, code: 1 }));
        return;
      }
      line(`READY prog=SYNBLAST route=${sb ? 'SB' : 'MPU'} chip=3 irq=7 port=${script === 'wrongready' ? '300' : inputPort} boot=? v86=0 ver=${version}`);
      const counting = setInterval(() => line('COUNT 0'), 20);
      const awaits = keys?.steps.filter((step) => step.kind === 'AWAIT').length ?? 0;
      let before = null;
      let stops = 0;
      let finished = false;
      const send = (report, done) => {
        for (const text of report.slice(0, -1)) line(text);
        line(report.at(-1), done);
      };
      /** Report B, or the FAIL of a script that does not quit, once every AWAIT has had its S. */
      const finishKeys = () => {
        clearInterval(counting);
        if (script === 'noquit') {
          line('FAIL the key script ended without quitting', () => resolve({ printed: '', code: 1 }));
          return;
        }
        const shotNames = keys.steps.filter((step) => step.kind === 'SHOT').map((step) => step.name);
        send(keysReport({ before, shotNames, script }), () => resolve({ printed: '', code: script === 'errorexit' ? 1 : 0 }));
      };
      socket.on('data', (chunk) => {
        for (const byte of chunk) {
          if (byte !== 0x53) continue;
          if (before) {
            stops++;
          } else {
            const cable = script === 'nohand' ? Buffer.alloc(0) : handCable(typed);
            const report = engineReport({ feed, cable, script, route, port: inputPort, version, quit: !keys });
            if (keys) before = decodeReport(report.map((text) => `SBLAB ${text}`));
            else clearInterval(counting);
            send(report, () => !keys && resolve({ printed: '', code: script === 'errorexit' ? 1 : 0 }));
          }
          if (before && stops >= awaits && !finished) {
            finished = true;
            finishKeys();
          }
        }
      });
    });
  });
}

/** SYNBLAST with no options: it plays until Esc, which its keyboard hook takes. */
async function interactive() {
  if (script === 'nohook' || !typed.includes('esc')) await new Promise(() => {});
  return { printed: '', code: script === 'errorexit' ? 1 : 0 };
}

/**
 * The screen dump of `/DUMP=<screen> [/MONO] /OUT=<file>`: 4000 bytes that depend on the screen and the view alone, with
 * one cell that `baddump` changes. `unknownscreen` is a SYNBLAST that does not draw `overview-help`, `nodump` one that
 * writes nothing and says nothing.
 */
function dump(args) {
  const screen = /\/DUMP=(\S+)/.exec(args)[1];
  const mono = /\/MONO\b/.test(args);
  if (script === 'unknownscreen' && screen === 'overview-help') return { printed: `SYNBLAST: no screen '${screen}'\r\n`, code: 4 };
  if (script !== 'nodump') {
    fs.writeFileSync(path.join(dir, /\/OUT=(\S+)/.exec(args)[1]), screenDump(screen, mono, script === 'baddump'));
  }
  return { printed: '', code: 0 };
}

function help() {
  const banner = `SYNTH-BLASTER ${script === 'badbanner' ? '9.9.9' : version}`;
  return { printed: `${banner}\r\nPlays the Sound Blaster's OPL3 as a synthesizer.\r\n\r\nSYNBLAST [/?]\r\n`, code: 0 };
}

let errorlevel = 0;
for (const command of lines.slice(lines.indexOf('[autoexec]') + 1)) {
  const type = /^AUTOTYPE -w \S+ -p \S+ (.*)$/.exec(command);
  const run = /^SYNBLAST\.EXE(?: (.*))? (>>?) (\S+)$/.exec(command);
  const append = /^IF ERRORLEVEL 1 ECHO (.*)>> (\S+)$/.exec(command);
  if (type) {
    typed = type[1].split(' ');
  } else if (run) {
    const args = run[1] ?? '';
    if (!fs.existsSync(path.join(dir, 'SYNBLAST.EXE'))) break;
    if (script === 'crash' && !args.startsWith('/CHECK')) process.exit(3);
    const result = args.startsWith('/CHECK') ? await check(args) : args.startsWith('/DUMP=') ? dump(args) : args ? help() : await interactive();
    (run[2] === '>>' ? fs.appendFileSync : fs.writeFileSync)(path.join(dir, run[3]), result.printed);
    errorlevel = result.code;
  } else if (append) {
    if (errorlevel >= 1) fs.appendFileSync(path.join(dir, append[2]), `${append[1]}\r\n`);
  } else if (command === 'ECHO DONE> DONE.TXT' && script !== 'noreturn') {
    fs.writeFileSync(path.join(dir, 'DONE.TXT'), 'DONE\r\n');
  }
}
