import fs from 'node:fs';
import path from 'node:path';
import { BANKS, KITS } from './banks.mjs';
import { CliError } from './cli.mjs';
import { DOSBOX_LOG, READ_ONLY_DIR, dosboxConf, startDosbox } from './dosbox.mjs';
import { EXIT_MARKER, REFUSALS, SYNBLAST_OUT, outProblems, summarize } from './enginecheck.mjs';
import { createModel, kitIn } from './enginemodel.mjs';
import { HEARD_MULTS, heardOperators } from './engineregs.mjs';
import { engineSet } from './engineset.mjs';
import { RECORD_BYTES, decodeEvents, describeEvent, verifyEngine } from './engineverify.mjs';
import { decodeReport, openLink, splitReports } from './guestlink.mjs';
import { interfaceScript, verifyKeys } from './keyscript.mjs';
import { resolveBinary } from './run.mjs';
import { SCREENS, compareScreens, describeDifferences, dumpToCells, formatScr, parseScr, referenceFile } from './screens.mjs';
import { programRingTicks, programRings } from './sounds.mjs';
import { readVersion } from './version.mjs';

// `test run --suite dos`: the built SYNBLAST.EXE in headless DOSBox-X. Nothing sends it MIDI and
// nothing plays its sound: it covers the start, the card checks, the engine fed from a file and then driven through the
// interface by a key script, the keyboard hook, volume and position set by typed keys, the setup screen and the
// SYNBLAST.CFG it saves (typed at it, and judged by the file), the usage errors, the dice's rolls and mutations, each
// drum's ring time, and every reference screen drawn from its sample data and compared with the `.scr` file checked in.

const PROGRAM = 'SYNBLAST.EXE';
const FEED_FILE = 'FEED.BIN';
const KEYS_FILE = 'KEYS.TXT';
/** The batch file's last line writes it: DOS is back and `SYNBLAST.OUT` is complete. */
const DONE_FILE = 'DONE.TXT';
/** What `/DUMP=dice` writes. */
const DICE_FILE = 'DICE.BIN';
/** The dump's voices for each operator count, rolled and again mutated. */
const DICE_ROUNDS = 1000;
/** A record of the dump: ops, mutated, then the voice before and after, each conn, fb and 4 operators of 12 values. */
const VOICE_BYTES = 2 + 4 * 12;
const DICE_RECORD_BYTES = 2 + 2 * VOICE_BYTES;
/** Where MULT stands among an operator's values. */
const MULT_VALUE = 6;
/** What `/DUMP=kits` writes: a record of bank, slot, key, rings and ring ticks for each drum. */
const KITS_FILE = 'KITS.BIN';
const KIT_RECORD_BYTES = 5;
/** The drums of F1's kit (DMXOPL3's) that don't ring, and the keys of a cymbal and a snare in every kit. */
const SUSTAINED_DRUMS = [46, 72];
const CYMBAL = 49;
const SNARE = 38;
/** The saved choice of MIDI input, beside the program. */
const CONFIG_FILE = 'SYNBLAST.CFG';
/** The program as the read-only case runs it: from D:, with C: the current directory. */
const READ_ONLY_PROGRAM = `D:\\${PROGRAM}`;
const MPU_PORT = '330';
const SB_PORT = '220';
const BLASTER = `A${SB_PORT} I7 D1 H5 P${MPU_PORT} T6`;
const NO_MPU_BLASTER = `A${SB_PORT} I7 D1 H5 T6`;
/** The line that starts each usage run's part of `SYNBLAST.OUT` (its number follows), and the one a batch line adds after a run that did not exit with code 2. */
const USAGE_RUN = 'USAGE RUN';
const USAGE_WRONG = 'SBEXIT WRONG';
/**
 * The usage errors the `refuse-usage` case runs one after another: the arguments, and the option SYNBLAST must say it cannot
 * use (the one that completes the clash). `/DUMP=` with `/SETUP` is judged before its missing `/OUT=`.
 */
const USAGE_ERRORS = [
  { args: '/SB /MPU', option: '/MPU' },
  { args: '/SB /SETUP', option: '/SB' },
  { args: '/MPU /SETUP', option: '/MPU' },
  { args: `/CHECK /SETUP /FEED=C:\\${FEED_FILE}`, option: `/FEED=C:\\${FEED_FILE}` },
  { args: `/CHECK /SETUP /KEYS=C:\\${KEYS_FILE}`, option: `/KEYS=C:\\${KEYS_FILE}` },
  { args: '/DUMP=setup /SB', option: '/SB' },
  { args: '/DUMP=setup /MPU', option: '/MPU' },
  { args: '/DUMP=setup /SETUP', option: '/SETUP' },
];

/** The input a case's BLASTER gives a run with no /SB or /MPU: the MPU-401 when it has a P field, else Sound Blaster MIDI. */
function inputOf(blaster) {
  return /(^| )P[0-9A-F]+/i.test(blaster) ? { route: 'mpu', ready: 'MPU', port: MPU_PORT } : { route: 'sb', ready: 'SB', port: SB_PORT };
}

/** What READY must say about the emulated card in `spec`. */
function readyFor(spec) {
  const input = inputOf(spec.blaster ?? BLASTER);
  return { prog: 'SYNBLAST', route: input.ready, chip: '3', irq: '7', port: input.port };
}
/**
 * The COUNT lines to see after READY before asking for the report. With no MIDI arriving SYNBLAST
 * sends one every 18 BIOS ticks, so five are about 5 s of the guest's own clock: the sensing timeout
 * (330 to 385 ms) and the longest fade (3 s) are over, however fast the host is.
 */
const QUIET_COUNTS = 5;
/**
 * The COUNT lines to see between the two S that release the key script's AWAITs: SYNBLAST reads an S in one of its passes
 * and the next must not arrive in the same read. Four COUNTs leave at least one sent after that read, even with a stale
 * one queued from before the first S.
 */
const KEYS_COUNTS = 4;
/** AUTOTYPE, DOSBox-X's own typist, waits this many seconds before the first key and this many between keys. */
const TYPE_WAIT_S = 3;
const TYPE_PAUSE_S = 0.4;
const CASE_TIMEOUT_MS = 150_000;
/**
 * On a loaded host DOSBox-X's AUTOTYPE sometimes stops typing, or the emulator stalls as it starts to, whatever program
 * runs (a bare `getch` loop in DOS does it as often as SYNBLAST): the typed keys stop arriving and the case waits for ones
 * that never come. A case that types gets `TYPED_ATTEMPTS` tries of at most `TYPED_TIMEOUT_MS` each (it ends in about
 * 10 s), and says when it needed more than one. A SYNBLAST that really fails to take its keys fails every try.
 */
const TYPED_ATTEMPTS = 5;
const TYPED_TIMEOUT_MS = 40_000;
/** DOSBox-X's own time limit is the case's plus this many seconds, so the host gives up first. */
const BACKSTOP_S = 30;
/** How long a failed case waits to see whether DOSBox-X ended by itself. */
const ENDED_WAIT_MS = 500;
const POLL_MS = 50;
const SHOWN_LINES = 20;

/**
 * The keys of the hand-set case, typed at the overview: channel 1's program up one, its volume up two and its position to
 * the right, then channel 2's volume down one. Left and Right act on the focused field and Tab moves to the next (Program,
 * where the overview opens, then Volume, Position, Bank), so what each key does depends on the ones before it. Last F3 and
 * F4: the report is taken with the sound list open, the depth switched under it.
 */
const HAND_KEYS = ['right', 'tab', 'right', 'right', 'tab', 'right', 'down', 'tab', 'tab', 'tab', 'left', 'f3', 'f4'];

/**
 * The cases, in the order they run. `expect` is what SYNBLAST must do on that card; without it, it is only asked for its
 * help, unless `typed`: the key names (AUTOTYPE's) typed through the emulated keyboard at a SYNBLAST run, which must take
 * them and quit, giving DOS back; or `hand`: keys typed at a `/CHECK` run with no feed, whose CHAN lines must show the
 * program, volume and position they set; or `screens`: one run that dumps every screen of `SCREENS` in each of its views, for the
 * host to compare with the references; or `dice`: one run that dumps the dice's rolls and mutations, which the host
 * judges; or `kits`: one run that dumps each drum's ring time, which the host judges. With `keyScript`, a case that plays also runs the interface walk of `lib/keyscript`
 * after the engine's report, which `verifyKeys` judges. `args` go after `/CHECK`, or after `SYNBLAST` for a typed case.
 * `engine-sb` is the run on Sound Blaster MIDI (its BLASTER has no P field). `usage` is the list of `USAGE_ERRORS` to run,
 * each of which must print its message and exit with code 2.
 *
 * The `setup-*` cases are typed cases judged by what they leave in SYNBLAST.CFG (`setup` says which judgment). Each starts
 * from the file its spec gives: `config`, the text the host writes, or `configFrom`, the file an earlier case left (which
 * the case fails without); none otherwise. With `readOnly`, SYNBLAST.EXE is alone in a sub-folder mounted read-only as D:
 * and runs from there while C: stays the current directory.
 */
export const DOS_CASES = [
  { name: 'help' },
  { name: 'engine', expect: 'play', keyScript: true },
  { name: 'engine-sb', expect: 'play', blaster: NO_MPU_BLASTER },
  { name: 'keys-hook', typed: ['enter', 'left', 'esc', 'esc', 'y'], args: '/MPU' },
  { name: 'hand-set', expect: 'play', hand: HAND_KEYS },
  { name: 'setup-hand', typed: ['enter', 'esc'], blaster: NO_MPU_BLASTER, setup: 'hand' },
  { name: 'setup-saved', typed: ['enter', 'esc', 'esc'], setup: 'saved', configFrom: 'setup-hand' },
  { name: 'setup-passed', typed: ['enter', 'esc', 'esc'], blaster: NO_MPU_BLASTER, setup: 'passed', config: 'VERSION=1\r\nINPUT=MPU\r\n' },
  { name: 'setup-readonly', typed: ['enter', 'esc'], blaster: NO_MPU_BLASTER, setup: 'readonly', readOnly: true },
  { name: 'refuse-opl2', expect: 'refuse-opl2', oplmode: 'opl2' },
  { name: 'refuse-mpu', expect: 'refuse-mpu', blaster: NO_MPU_BLASTER, args: '/MPU' },
  { name: 'refuse-usage', usage: USAGE_ERRORS },
  { name: 'dice', dice: true },
  { name: 'kits', kits: true },
  { name: 'screens', screens: true },
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A file's text, or '' while it is missing or cannot be read yet. */
function readText(file) {
  try {
    return fs.readFileSync(file, 'latin1');
  } catch {
    return '';
  }
}

/** Every screen and view the suite dumps, in order. `dump` is the file SYNBLAST writes: `D00.DMP`, `D01.DMP`, ... */
function screenDumps() {
  const pairs = SCREENS.flatMap((screen) => screen.views.map((view) => ({ screen, view })));
  return pairs.map(({ screen, view }, i) => ({
    screen,
    view,
    label: `${screen.name}.${view}`,
    file: referenceFile(screen.name, view),
    dump: `D${String(i).padStart(2, '0')}.DMP`,
  }));
}

function commandsFor({ expect, typed, hand, keyScript, screens, usage, dice, kits, args, readOnly }) {
  if (kits) return [`${PROGRAM} /DUMP=kits /OUT=${KITS_FILE} > ${SYNBLAST_OUT}`, `ECHO DONE> ${DONE_FILE}`];
  if (dice) return [`${PROGRAM} /DUMP=dice /OUT=${DICE_FILE} > ${SYNBLAST_OUT}`, `ECHO DONE> ${DONE_FILE}`];
  if (screens) {
    return [
      ...screenDumps().map((d) => `${PROGRAM} /DUMP=${d.screen.name}${d.view === 'mono' ? ' /MONO' : ''} /OUT=${d.dump} >> ${SYNBLAST_OUT}`),
      `ECHO DONE> ${DONE_FILE}`,
    ];
  }
  if (usage) {
    return [
      ...usage.flatMap(({ args: usageArgs }, i) => [
        `ECHO ${USAGE_RUN}${i + 1}>> ${SYNBLAST_OUT}`,
        `${PROGRAM} ${usageArgs} >> ${SYNBLAST_OUT}`,
        `IF ERRORLEVEL 3 ECHO ${USAGE_WRONG}>> ${SYNBLAST_OUT}`,
        `IF NOT ERRORLEVEL 2 ECHO ${USAGE_WRONG}>> ${SYNBLAST_OUT}`,
      ]),
      `ECHO DONE> ${DONE_FILE}`,
    ];
  }
  let run = `${PROGRAM} /?`;
  if (hand) run = `${PROGRAM} /CHECK`;
  else if (expect) run = `${PROGRAM} /CHECK${args ? ` ${args}` : ''} /FEED=C:\\${FEED_FILE}${keyScript ? ` /KEYS=C:\\${KEYS_FILE}` : ''}`;
  else if (typed) run = `${readOnly ? READ_ONLY_PROGRAM : PROGRAM}${args ? ` ${args}` : ''}`;
  const keys = hand ?? typed;
  return [
    ...(keys ? [`AUTOTYPE -w ${TYPE_WAIT_S} -p ${TYPE_PAUSE_S} ${keys.join(' ')}`] : []),
    `${run} > ${SYNBLAST_OUT}`,
    `IF ERRORLEVEL 1 ECHO ${EXIT_MARKER}>> ${SYNBLAST_OUT}`,
    `ECHO DONE> ${DONE_FILE}`,
  ];
}

/**
 * Talks to SYNBLAST until its report, or its refusal, is in. `wait(kind, what)` is the next line of
 * that kind, and `what` names it in a timeout. With a key script, the report is two: after the engine's, one S releases
 * the script's first AWAIT, and once a few COUNTs show the loop running, a second its last, which is what ends the
 * script's walk. Returns the refusal's reason, or null for a run that played.
 */
async function converse(link, wait, spec, version) {
  const { expect, hand, keyScript } = spec;
  const first = await Promise.race(['READY', 'REFUSE'].map((kind) => wait(kind, 'READY or REFUSE')));
  if (expect !== 'play') {
    if (first.kind === 'READY') throw new CliError('SYNBLAST started on a card it must refuse');
    const { reason } = first.fields;
    if (!reason.includes(REFUSALS[expect])) {
      throw new CliError(`SYNBLAST refused for another reason: wanted '${REFUSALS[expect]}', got '${reason}'`);
    }
    return reason;
  }
  if (first.kind === 'REFUSE') throw new CliError(`SYNBLAST refused to start: ${first.fields.reason}`);
  const wrong = Object.entries({ ...readyFor(spec), ver: version })
    .filter(([name, value]) => first.fields[name] !== value)
    .map(([name, value]) => `READY ${name}=${first.fields[name]}, wanted ${value}`);
  if (wrong.length) throw new CliError(wrong.join('; '));
  // A COUNT comes about every second: a typed run waits until its keys are all in, and two more.
  const counts = hand ? Math.max(QUIET_COUNTS, Math.ceil(TYPE_WAIT_S + TYPE_PAUSE_S * hand.length) + 2) : QUIET_COUNTS;
  for (let i = 0; i < counts; i++) await wait('COUNT');
  await link.stop();
  await wait('END', 'the engine report');
  if (keyScript) {
    await link.stop();
    for (let i = 0; i < KEYS_COUNTS; i++) await wait('COUNT');
    await link.stop();
    await wait('END', 'the key script report');
  }
  return null;
}

/** Waits for the batch file's last line. Fails at `deadline`, or when DOSBox-X is gone first. */
async function waitForDone(dir, deadline, emulator) {
  let ended = false;
  let failure = null;
  emulator.exited.then(
    () => {
      ended = true;
    },
    (err) => {
      failure = err;
    },
  );
  const stuck = 'DOS never got back to the batch file';
  while (!readText(path.join(dir, DONE_FILE)).startsWith('DONE')) {
    if (failure) throw failure;
    if (ended) throw new CliError(stuck);
    if (Date.now() >= deadline) throw new CliError(`timed out: ${stuck}`);
    await sleep(POLL_MS);
  }
}

/**
 * The screens case's verdict: each dump against its reference in `refs`, and each reference against the list. With
 * `writeScreens`, each dump is written as its reference instead (a reference that no screen lists still fails).
 */
function judgeScreens({ dir, refs, writeScreens }) {
  const said = readText(path.join(dir, SYNBLAST_OUT)).trim().split(/\r?\n/).at(-1);
  const problems = [];
  const dumps = screenDumps();
  let wrote = 0;
  for (const d of dumps) {
    const dumpFile = path.join(dir, d.dump);
    if (!fs.existsSync(dumpFile)) {
      problems.push(`${d.label}: SYNBLAST wrote no dump${said ? ` (it said: ${said})` : ''}`);
      continue;
    }
    const refFile = path.join(refs, d.file);
    try {
      const got = dumpToCells(fs.readFileSync(dumpFile));
      if (writeScreens) {
        fs.mkdirSync(refs, { recursive: true });
        fs.writeFileSync(refFile, formatScr(got, { screen: d.screen.name, view: d.view, sample: d.screen.sample }));
        wrote++;
      } else if (!fs.existsSync(refFile)) {
        problems.push(`${d.label}: no reference ${d.file} (--write-screens makes it)`);
      } else {
        const differences = compareScreens(parseScr(fs.readFileSync(refFile, 'utf8')), got);
        if (differences.length) problems.push(`${d.label}: ${describeDifferences(differences)}`);
      }
    } catch (err) {
      problems.push(`${d.label}: ${err.message}`);
    }
  }
  const listed = new Set(dumps.map((d) => d.file));
  const files = fs.existsSync(refs) ? fs.readdirSync(refs).filter((name) => name.endsWith('.scr')) : [];
  for (const name of files.filter((n) => !listed.has(n))) problems.push(`${name}: no screen and view in SCREENS makes it`);
  return { problems, detail: writeScreens ? `wrote ${wrote} references` : `${dumps.length} screens match their references` };
}

/** Each operator the connection of `voice` (conn, fb, 4 operators) makes heard, with its multiplier. */
const heardMults = (voice, ops) => heardOperators({ ops, conn: voice[0] }).map((k) => ({ k, mult: voice[2 + k * 12 + MULT_VALUE] }));

/**
 * The dice case's verdict: `DICE.BIN` must hold 1,000 rolls and 1,000 mutations for 2- and for 4-operator voices. A roll
 * gives every heard operator a multiplier of `HEARD_MULTS`; a mutation changes the voice, but never a heard operator's
 * multiplier.
 */
function judgeDice(dir) {
  const file = path.join(dir, DICE_FILE);
  const said = readText(path.join(dir, SYNBLAST_OUT)).trim();
  const detail = `${4 * DICE_ROUNDS} voices keep every heard operator in tune`;
  if (!fs.existsSync(file)) return { problems: [`SYNBLAST wrote no ${DICE_FILE}${said ? ` (it said: ${said})` : ''}`], detail };
  const dump = fs.readFileSync(file);
  if (dump.length !== 4 * DICE_ROUNDS * DICE_RECORD_BYTES) {
    return { problems: [`${DICE_FILE} has ${dump.length} bytes, expected ${4 * DICE_ROUNDS * DICE_RECORD_BYTES}`], detail };
  }
  const problems = [];
  const counts = new Map();
  for (let at = 0; at < dump.length; at += DICE_RECORD_BYTES) {
    const [ops, mutated] = dump.subarray(at, at + 2);
    const before = dump.subarray(at + 2, at + 2 + VOICE_BYTES);
    const after = dump.subarray(at + 2 + VOICE_BYTES, at + DICE_RECORD_BYTES);
    const kind = `${ops}-operator ${mutated ? 'mutation' : 'roll'}`;
    const n = (counts.get(kind) ?? 0) + 1;
    counts.set(kind, n);
    if (mutated && before.equals(after)) problems.push(`${kind} ${n} changed nothing`);
    const was = new Map(heardMults(before, ops).map(({ k, mult }) => [k, mult]));
    for (const { k, mult } of heardMults(after, ops)) {
      if (mutated && mult !== was.get(k)) problems.push(`${kind} ${n} moved heard operator ${k + 1} from MULT ${was.get(k)} to ${mult}`);
      else if (!mutated && !HEARD_MULTS.includes(mult)) problems.push(`${kind} ${n} gave heard operator ${k + 1} MULT ${mult}`);
    }
  }
  for (const kind of [2, 4].flatMap((ops) => [`${ops}-operator roll`, `${ops}-operator mutation`])) {
    if (counts.get(kind) !== DICE_ROUNDS) problems.push(`${DICE_FILE} holds ${counts.get(kind) ?? 0} of ${kind}, expected ${DICE_ROUNDS}`);
  }
  return { problems, detail };
}

/**
 * The kits case's verdict: `KITS.BIN` must hold a record for every drum of every filled kit slot, each ringing and taking
 * as long as its sound says. Of F1's kit, keys 46 and 72 don't ring; every other drum of every kit does. Each time is 1 to
 * 255 ticks, and every kit's cymbal outlasts its snare.
 */
function judgeKits(dir) {
  const file = path.join(dir, KITS_FILE);
  const said = readText(path.join(dir, SYNBLAST_OUT)).trim();
  const drums = BANKS.flatMap((_, bank) => kitIn(bank, 0).drums.map((drum, i) => ({ bank, key: kitIn(bank, 0).low + i, drum })));
  const detail = `${drums.length} drums ring and take as their kits say`;
  if (!fs.existsSync(file)) return { problems: [`SYNBLAST wrote no ${KITS_FILE}${said ? ` (it said: ${said})` : ''}`], detail };
  const dump = fs.readFileSync(file);
  if (dump.length !== drums.length * KIT_RECORD_BYTES) {
    return { problems: [`${KITS_FILE} has ${dump.length} bytes, expected ${drums.length * KIT_RECORD_BYTES}`], detail };
  }
  const problems = [];
  const times = new Map();
  drums.forEach(({ bank, key, drum }, i) => {
    const [gotBank, slot, gotKey, rings, ticks] = dump.subarray(i * KIT_RECORD_BYTES, (i + 1) * KIT_RECORD_BYTES);
    const name = `F${bank + 1}'s key ${key}`;
    if (gotBank !== bank || slot !== 0 || gotKey !== key) {
      problems.push(`record ${i} is bank ${gotBank}, slot ${slot}, key ${gotKey}, wanted ${name}`);
      return;
    }
    times.set(`${bank}.${key}`, ticks);
    const sustained = BANKS[bank].kit === BANKS[0].kit && SUSTAINED_DRUMS.includes(key);
    if (Boolean(rings) === sustained) problems.push(`${name} ${rings ? 'rings' : 'does not ring'}`);
    if (ticks < 1) problems.push(`${name} takes ${ticks} ticks`);
    if (Boolean(rings) !== programRings(drum) || ticks !== programRingTicks(drum)) {
      problems.push(`${name}: rings=${rings} ticks=${ticks}, its sound gives ${Number(programRings(drum))} and ${programRingTicks(drum)}`);
    }
  });
  for (const bank of BANKS.keys()) {
    const cymbal = times.get(`${bank}.${CYMBAL}`);
    const snare = times.get(`${bank}.${SNARE}`);
    if (!(cymbal > snare)) problems.push(`${KITS[BANKS[bank].kit].name}: key ${CYMBAL} takes ${cymbal} ticks, not longer than key ${SNARE}'s ${snare}`);
  }
  return { problems, detail };
}

/**
 * The hand-set case's verdict: the CHAN lines of the report must hold the engine's start (the Default multi, unedited,
 * channel 10 on drums, F1's kit, at volume 100) with the program, volume and position the typed `keys` set (see `HAND_KEYS`), which is what the
 * same changes as a program change and MIDI controllers 7 and 10 would give. Behind the sound list, the overview's hints
 * row must name the depth F4 switched to, dimmed as the header is, and the selected channel's drums setting, Off.
 */
function judgeHand(keys, report) {
  const want = createModel().parts().map(({ vol, pan, bank, pgm, edited, drums }) => ({ vol, pan, bank, pgm, edited, drums }));
  want[0] = { ...want[0], pgm: want[0].pgm + 1, vol: want[0].vol + 2, pan: 'R' };
  want[1].vol -= 1;
  const problems = [];
  if (report.channels.length !== want.length) problems.push(`the report has ${report.channels.length} CHAN lines, wanted ${want.length}`);
  want.forEach((expected, i) => {
    const got = report.channels[i];
    if (!got) return;
    if (got.vol !== expected.vol) problems.push(`channel ${i + 1}: volume ${got.vol}, wanted ${expected.vol}`);
    if (got.pan !== expected.pan) problems.push(`channel ${i + 1}: position ${got.pan}, wanted ${expected.pan}`);
    for (const field of ['bank', 'pgm', 'edited', 'drums']) {
      if (got[field] !== expected[field]) problems.push(`channel ${i + 1}: ${field} ${got[field]}, wanted ${expected[field]}`);
    }
  });
  const hints = report.screen[23] ?? '';
  const attribute = (row, col) => report.cells.back?.[(row * 80 + col) * 2 + 1];
  if (!hints.includes('F4 Depth: Deep')) problems.push(`row 23 behind the sound list lacks 'F4 Depth: Deep': '${hints}'`);
  else if (attribute(23, hints.indexOf('F4')) !== attribute(0, 1)) problems.push('row 23 behind the sound list is not dimmed as the header is');
  if (!hints.includes('F5 Drums: Off')) problems.push(`row 23 behind the sound list lacks 'F5 Drums: Off': '${hints}'`);
  const detail = `${keys.join(' ')} typed set channel 1 to program ${want[0].pgm + 1}, volume ${want[0].vol} and position ${want[0].pan}, channel 2 to volume ${want[1].vol}`;
  return { problems, detail };
}

/** `bytes` of a SYNBLAST.CFG as one line of text. */
const configText = (bytes) => `'${bytes.toString('latin1').trim().split(/\r?\n/).join(' ')}'`;

/**
 * A setup case's verdict, from the SYNBLAST.CFG it left (`config` is what it started with, or null). `hand` took Sound
 * Blaster MIDI at the setup screen, so the file must hold its choice; `saved` and `passed` never ask or rewrite, so the file
 * must be byte for byte what it was (their typed keys end at the overview, so a run that asked instead would take Sound
 * Blaster MIDI at the setup screen with the first Enter, and rewrite the file); `readonly` could not save, so there is no file in the read-only folder, and none in C:
 * either, which is the proof that the file goes beside the program whatever the current directory.
 */
function judgeSetup(spec, { dir, config }) {
  const file = path.join(dir, CONFIG_FILE);
  const left = fs.existsSync(file) ? fs.readFileSync(file) : null;
  const problems = [];
  let detail;
  if (spec.setup === 'hand') {
    if (!left) problems.push(`SYNBLAST wrote no ${CONFIG_FILE}`);
    else {
      const lines = left.toString('latin1').split(/\r?\n/);
      for (const want of ['VERSION=1', 'INPUT=SB']) {
        if (!lines.includes(want)) problems.push(`${CONFIG_FILE} lacks ${want}: it holds ${configText(left)}`);
      }
    }
    detail = `${spec.typed.join(' ')} typed at the first-run setup screen took Sound Blaster MIDI and saved it in ${CONFIG_FILE}`;
  } else if (spec.setup === 'readonly') {
    if (fs.existsSync(path.join(dir, READ_ONLY_DIR, CONFIG_FILE))) problems.push(`SYNBLAST wrote ${CONFIG_FILE} into the read-only folder`);
    if (left) problems.push(`SYNBLAST wrote ${CONFIG_FILE} into the current directory (C:), not beside the program: ${configText(left)}`);
    detail = `a write-protected folder raised no prompt, and no ${CONFIG_FILE} went to it or to C:`;
  } else {
    if (!left) problems.push(`${CONFIG_FILE} is gone`);
    else if (!left.equals(config)) problems.push(`${CONFIG_FILE} changed from ${configText(config)} to ${configText(left)}`);
    detail =
      spec.setup === 'saved'
        ? `the saved ${CONFIG_FILE} started straight into the overview, and was left as it was`
        : `a saved MPU-401 with no P field was passed over for Sound Blaster MIDI, and ${CONFIG_FILE} was left as it was`;
  }
  return { problems, detail };
}

/** The usage case's verdict: each run's part of `out` must say it cannot use its option, and not hold the line of a run that exited with another code than 2. */
function judgeUsage(usage, out) {
  const parts = out.split(new RegExp(`^${USAGE_RUN}\\d+\\s*$`, 'm')).slice(1);
  const problems = usage.flatMap(({ args, option }, i) => [
    ...((parts[i] ?? '').includes(`SYNBLAST: cannot use '${option}'`) ? [] : [`SYNBLAST ${args} did not say it cannot use '${option}'`]),
    ...((parts[i] ?? '').includes(USAGE_WRONG) ? [`SYNBLAST ${args} did not exit with code 2`] : []),
  ]);
  return { problems, detail: `${usage.length} clashing options each got "cannot use" and exit code 2` };
}

/** What a finished run got wrong, and the line that says what it showed. */
function judge(spec, { dir, link, set, version, reason, refs, writeScreens, config }) {
  if (spec.screens) return judgeScreens({ dir, refs, writeScreens });
  if (spec.dice) return judgeDice(dir);
  if (spec.kits) return judgeKits(dir);
  const out = readText(path.join(dir, SYNBLAST_OUT));
  if (spec.usage) return judgeUsage(spec.usage, out);
  if (spec.hand) {
    const { problems, detail } = judgeHand(spec.hand, decodeReport(link.transcript()));
    return { problems: [...problems, ...outProblems(out, { expect: 'play' })], detail };
  }
  if (spec.typed) {
    const setup = spec.setup ? judgeSetup(spec, { dir, config }) : null;
    return {
      problems: [...outProblems(out, { expect: 'play' }), ...(setup?.problems ?? [])],
      detail: setup?.detail ?? `${spec.typed.join(' ')} typed on the keyboard quit it`,
    };
  }
  if (!spec.expect) {
    const first = out.split(/\r?\n/)[0];
    const banner = `SYNTH-BLASTER ${version}`;
    const problems = first === banner ? [] : [`SYNBLAST /? starts with '${first}', wanted '${banner}'`];
    for (const option of ['/SB', '/MPU', '/SETUP']) {
      if (!out.includes(option)) problems.push(`SYNBLAST /? does not name ${option}`);
    }
    return { problems: [...problems, ...outProblems(out, { expect: 'play' })], detail: `/? shows ${banner}` };
  }
  if (spec.expect !== 'play') {
    return { problems: outProblems(out, { expect: spec.expect, reason }), detail: `refused: ${reason}` };
  }
  const input = inputOf(spec.blaster ?? BLASTER);
  const reports = splitReports(link.transcript());
  const [reportA, reportB] = [reports[0] ?? [], reports[1] ?? []].map((lines) => decodeReport(lines));
  const verified = verifyEngine({ report: reportA, set, version, route: input.route, port: input.port, quit: !spec.keyScript });
  if (reportA.bytes.length % RECORD_BYTES === 0) {
    fs.writeFileSync(path.join(dir, 'events.txt'), `${decodeEvents(reportA.bytes).map(describeEvent).join('\n')}\n`);
  }
  const keys = spec.keyScript ? verifyKeys({ report: reportB, before: reportA, expect: interfaceScript().expect, display: 'vga' }) : null;
  return {
    problems: [...verified.problems, ...(keys?.problems ?? []), ...outProblems(out, { expect: 'play' })],
    detail: `${verified.stats.events} events match the reference model${keys ? ', and the key script left what it should' : ''}`,
  };
}

/** Prints what the guest and DOSBox-X said, since a CI run keeps no files. */
function showFailure(ctx, dir, lines) {
  const section = (title, list) => (list.length ? [`${title}:`, ...list.slice(-SHOWN_LINES).map((line) => `  ${line}`)] : []);
  const textLines = (file) => readText(path.join(dir, file)).split(/\r?\n/).filter(Boolean);
  const shown = [
    ...section('the link', lines.filter((line) => !/ SBLAB (DATA|SCREEN|CHAN|PROGRAM|DRUM|COUNT|SNAP|REGS|CELLS|VIDEO) /.test(line))),
    ...section(SYNBLAST_OUT, textLines(SYNBLAST_OUT)),
    ...section("DOSBox-X's log", textLines(DOSBOX_LOG)),
    `run folder: ${dir}`,
  ];
  for (const line of shown) ctx.log.info(`  ${line}`);
}

/**
 * Writes the SYNBLAST.CFG a case starts with into its folder `dir`: the text its spec gives, or a copy of the file an
 * earlier case left in its own folder (a case that finds none fails, saying so). Returns the file's bytes, or null for a case
 * that starts with none.
 */
function startConfig(spec, dir) {
  const file = path.join(dir, CONFIG_FILE);
  if (spec.config !== undefined) {
    fs.writeFileSync(file, spec.config);
  } else if (spec.configFrom) {
    const from = path.join(path.dirname(dir), spec.configFrom, CONFIG_FILE);
    if (!fs.existsSync(from)) throw new CliError(`${spec.configFrom} left no ${CONFIG_FILE} for this case to start from`);
    fs.copyFileSync(from, file);
  } else {
    return null;
  }
  return fs.readFileSync(file);
}

async function runCase(ctx, dosbox, spec, { dir, set, version, timeoutMs, writeScreens, attempt = 1, attempts = 1 }) {
  const started = Date.now();
  const deadline = started + timeoutMs;
  const lines = [];
  const note = (text) => lines.push(`[+${((Date.now() - started) / 1000).toFixed(1)}s] ${text}`);
  let outcome = { problems: [], detail: null };
  let link = null;
  let emulator = null;
  let connected = false;
  let config = null;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const programDir = spec.readOnly ? path.join(dir, READ_ONLY_DIR) : dir;
    fs.mkdirSync(programDir, { recursive: true });
    fs.copyFileSync(path.join(ctx.repo.build, PROGRAM), path.join(programDir, PROGRAM));
    config = startConfig(spec, dir);
    if (spec.expect) {
      if (!spec.hand) fs.writeFileSync(path.join(dir, FEED_FILE), set.feed);
      if (spec.keyScript) fs.writeFileSync(path.join(dir, KEYS_FILE), interfaceScript().text);
      link = await openLink({ host: '127.0.0.1', port: 0 }, { log: note });
      link.connected.then(() => {
        connected = true;
      });
    }
    const confFile = path.join(dir, 'dosbox.conf');
    fs.writeFileSync(
      confFile,
      dosboxConf({
        dir,
        commands: commandsFor(spec),
        blaster: spec.blaster ?? BLASTER,
        oplmode: spec.oplmode,
        serialPort: link?.address.port,
        readOnly: spec.readOnly,
      }),
    );
    emulator = startDosbox(ctx, dosbox, { dir, confFile, timeLimitS: Math.ceil(timeoutMs / 1000) + BACKSTOP_S });
    let reason = null;
    if (link) {
      const gone = emulator.exited.then(() => {
        throw new CliError('no report arrived');
      });
      gone.catch(() => {});
      const wait = (kind, what = kind) =>
        Promise.race([link.waitFor(kind, { timeoutMs: Math.max(1, deadline - Date.now()) }), gone]).catch((err) => {
          if (!/^timed out/.test(err.message)) throw err;
          throw new CliError(`timed out after ${timeoutMs / 1000} s waiting for ${what}`);
        });
      reason = await converse(link, wait, spec, version);
    }
    await waitForDone(dir, deadline, emulator);
    outcome = judge(spec, { dir, link, set, version, reason, refs: ctx.repo.screens, writeScreens, config });
  } catch (err) {
    let problem = err instanceof Error ? err.message : String(err);
    // The process's result if it ended by itself, undefined while it runs. One that never started has said so already.
    const state = await Promise.race([emulator?.exited.catch(() => null) ?? null, sleep(ENDED_WAIT_MS)]);
    if (state) problem = `DOSBox-X ended by itself (exit code ${state.code}): ${problem}`;
    else if (state === undefined && link && !connected) problem = `DOSBox-X never connected to the serial link: ${problem}`;
    note(`failed: ${problem}`);
    outcome = { problems: [problem], detail: null };
  } finally {
    await emulator?.stop().catch(() => {});
    await link?.close();
  }
  fs.writeFileSync(path.join(dir, 'link.log'), lines.map((line) => `${line}\n`).join(''));
  const ok = outcome.problems.length === 0;
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  const tried = attempts > 1 ? `, attempt ${attempt} of ${attempts}` : '';
  if (ok) {
    ctx.log.ok(`${spec.name}: ${outcome.detail} (${seconds} s${tried})`);
  } else {
    const again = attempt < attempts;
    (again ? ctx.log.warn : ctx.log.error)(`${spec.name}: ${summarize(outcome.problems)} (${seconds} s${tried}${again ? ', trying again' : ''})`);
    showFailure(ctx, dir, lines);
  }
  return { name: spec.name, ok, problem: ok ? null : summarize(outcome.problems), seconds, attempts: attempt };
}

/**
 * `runCase`, and again after a failure while attempts are left, for a case that types through AUTOTYPE (see
 * `TYPED_ATTEMPTS`). A failed try's folder is kept beside the case's as `<case>-attempt<n>`.
 */
async function runWithAttempts(ctx, dosbox, spec, options) {
  const attempts = spec.typed || spec.hand ? TYPED_ATTEMPTS : 1;
  const timeoutMs = attempts > 1 ? Math.min(options.timeoutMs, TYPED_TIMEOUT_MS) : options.timeoutMs;
  for (let attempt = 1; ; attempt++) {
    const result = await runCase(ctx, dosbox, spec, { ...options, timeoutMs, attempt, attempts });
    if (result.ok || attempt === attempts) return result;
    fs.renameSync(options.dir, `${options.dir}-attempt${attempt}`);
  }
}

/**
 * Runs each of `DOS_CASES` in a DOSBox-X of its own, one after another, with the program in `build/`.
 * Each case's folder (the configuration, the logs and the DOS files) stays in `build/dostest/<case>/`
 * until the next run (a case that types may leave `<case>-attempt<n>` folders beside it, see `TYPED_ATTEMPTS`).
 * `timeoutMs` is the limit for one case, or for one try of a typed case when it is under `TYPED_TIMEOUT_MS`. With
 * `writeScreens`, the screens case writes each dump as its reference in `tests/screens/` instead of comparing it.
 * Resolves to the suite's result, where a failed case is reported rather than thrown.
 */
export async function runDosSuite(ctx, { timeoutMs = CASE_TIMEOUT_MS, writeScreens = false } = {}) {
  if (process.platform !== 'win32' && !ctx.env.SYNBLAST_DOSBOX) {
    throw new CliError('the dos suite runs on Windows only so far');
  }
  if (!fs.existsSync(path.join(ctx.repo.build, PROGRAM))) {
    throw new CliError(`build/${PROGRAM} is missing`, { hint: 'Run `synblast build run` first.' });
  }
  const dosbox = await resolveBinary(ctx, 'dosbox-x', 'SYNBLAST_DOSBOX');
  const root = path.join(ctx.repo.build, 'dostest');
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  const shared = { set: engineSet({ sensing: 'feed-only' }), version: readVersion(ctx.repo), timeoutMs, writeScreens };
  const cases = [];
  for (const spec of DOS_CASES) {
    ctx.log.step(`${spec.name}: SYNBLAST in DOSBox-X`);
    cases.push(await runWithAttempts(ctx, dosbox, spec, { ...shared, dir: path.join(root, spec.name) }));
  }
  const failed = cases.filter((c) => !c.ok).map((c) => c.name);
  return {
    suite: 'dos',
    ok: failed.length === 0,
    problem: failed.length ? failed.join(', ') : null,
    tests: cases.length,
    pass: cases.length - failed.length,
    fail: failed.length,
    cases,
  };
}
