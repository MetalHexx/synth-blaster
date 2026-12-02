import fs from 'node:fs';
import path from 'node:path';
import { CliError, UsageError } from './cli.mjs';

const C_ROUTES = ['seed', 'build'];
const CARD_ROUTES = ['mpu', 'sb'];
const FM_CHIPS = ['opl2', 'opl3'];
const BOOTS = ['none', 'emm386', 'jemm'];
const DOS_KINDS = ['msdos622', 'freedos'];
/** What the machine's video card gives SYNBLAST: VGA's 16-line font, EGA's 14-line font, or a mono card. */
const DISPLAYS = ['vga', 'ega', 'mono'];
const NVR_SOURCE = /^[a-z0-9][a-z0-9-]*$/;

/** Profile names: every folder under `env/profiles/` that holds a `profile.json`, sorted. */
export function listProfiles(repo) {
  let entries;
  try {
    entries = fs.readdirSync(repo.profiles, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(repo.profiles, e.name, 'profile.json')))
    .map((e) => e.name)
    .sort();
}

/** Path of a profile's 86Box config template. */
export function templatePath(repo, name) {
  return path.join(repo.profiles, name, '86box.cfg.tmpl');
}

function bad(name, message) {
  return new CliError(`profile ${name}: ${message}`);
}

function checkGeometry(name, where, geometry) {
  for (const key of ['cylinders', 'heads', 'sectorsPerTrack']) {
    if (!Number.isInteger(geometry?.[key]) || geometry[key] < 1) {
      throw bad(name, `${where}.${key} must be a positive integer`);
    }
  }
}

const isStringList = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string' && s !== '');
const isSubset = (list, allowed) =>
  Array.isArray(list) && list.length > 0 && list.every((v) => allowed.includes(v)) && new Set(list).size === list.length;

function checkCard(name, card) {
  if (card === null || typeof card !== 'object') throw bad(name, "missing 'card'");
  if (typeof card.name !== 'string' || !card.name) throw bad(name, "missing 'card.name'");
  if (typeof card.blaster !== 'string' || !/^A\d{3}\b/.test(card.blaster)) {
    throw bad(name, "'card.blaster' must be a BLASTER string that starts with an address (for example 'A220 I5 D1 T1')");
  }
  if (!FM_CHIPS.includes(card.fm)) throw bad(name, `card.fm must be one of: ${FM_CHIPS.join(', ')}`);
  if (!isSubset(card.routes, CARD_ROUTES)) throw bad(name, `card.routes must be a non-empty subset of: ${CARD_ROUTES.join(', ')}`);
  if (card.routes.includes('mpu') && !card.blaster.split(/\s+/).some((t) => /^P\d+/.test(t))) {
    throw bad(name, "card.routes lists 'mpu', but card.blaster has no P (MPU-401 port)");
  }
  if (card.dsp !== undefined && !(typeof card.dsp === 'string' && /^\d+\.\d+$/.test(card.dsp))) {
    throw bad(name, "card.dsp must be a version such as '1.05'");
  }
}

function validate(name, p) {
  if (p === null || typeof p !== 'object') throw bad(name, 'must be an object');
  if (p.name !== name) throw bad(name, `'name' is ${JSON.stringify(p.name)}, expected ${JSON.stringify(name)}`);
  if (typeof p.description !== 'string') throw bad(name, "missing 'description'");
  if (!DISPLAYS.includes(p.display)) throw bad(name, `'display' must be one of: ${DISPLAYS.join(', ')}`);
  if (!DOS_KINDS.includes(p.dos)) throw bad(name, `'dos' must be one of: ${DOS_KINDS.join(', ')}`);
  checkCard(name, p.card);

  if (!isSubset(p.boots, BOOTS)) throw bad(name, `'boots' must be a non-empty subset of: ${BOOTS.join(', ')}`);
  if (p.dos === 'freedos' && p.boots.includes('emm386')) throw bad(name, "a freedos machine cannot list the 'emm386' boot");

  const { c, d } = p;
  if (!C_ROUTES.includes(c?.route)) throw bad(name, `c.route must be one of: ${C_ROUTES.join(', ')}`);
  checkGeometry(name, 'c.geometry', c.geometry);
  if (c.route === 'build') {
    if (typeof c.builder !== 'string' || !c.builder) throw bad(name, "c.builder is required for the 'build' route");
    if (!Number.isInteger(c.clusterSize) || c.clusterSize < 1) throw bad(name, "c.clusterSize must be an integer for the 'build' route");
    if (typeof c.label !== 'string' || !c.label) throw bad(name, "c.label is required for the 'build' route");
  }

  checkGeometry(name, 'd.geometry', d?.geometry);
  if (!Number.isInteger(d.clusterSize)) throw bad(name, 'd.clusterSize must be an integer');
  if (typeof d.label !== 'string') throw bad(name, "missing 'd.label'");

  if (typeof p.nvrFrom !== 'string' || !NVR_SOURCE.test(p.nvrFrom)) {
    throw bad(name, "'nvrFrom' must be the name of a machine whose saved BIOS settings this one takes");
  }
  if (!isStringList(p.tools)) throw bad(name, "'tools' must be a list of names");
  if (!isStringList(p.roms)) throw bad(name, "'roms' must be a list of paths");
  return p;
}

/**
 * Reads and validates one profile. An unknown name is a usage error that lists the valid names.
 * Checking the name against the folder list also keeps it from ever reaching a path.
 */
export function loadProfile(repo, name) {
  const names = listProfiles(repo);
  if (!names.includes(name)) {
    throw new UsageError(`unknown VM '${name}'`, { hint: `Valid VMs: ${names.join(', ')}` });
  }
  const file = path.join(repo.profiles, name, 'profile.json');
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new CliError(`cannot read ${file}: ${err.message}`);
  }
  return validate(name, parsed);
}
