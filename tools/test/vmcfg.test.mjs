import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { repoLayout } from '../lib/paths.mjs';
import { listProfiles, loadProfile, templatePath } from '../lib/profiles.mjs';
import { geometryParams, globalCfgText, renderTemplate, renderVmCfg } from '../lib/vmcfg.mjs';

const repo = repoLayout();
const cfgOf = (name, options) =>
  renderVmCfg(loadProfile(repo, name), fs.readFileSync(templatePath(repo, name), 'utf8'), options);

describe('renderTemplate', () => {
  test('replaces placeholders', () => {
    assert.equal(renderTemplate('a = {{X}}\nb = {{Y}}\n', { X: '1', Y: 'two' }), 'a = 1\nb = two\n');
  });

  test('keeps a block only when its variable is truthy, and drops the marker lines', () => {
    const text = 'before\n{{#D}}\nd = {{D}}\n{{/D}}\nafter\n';
    assert.equal(renderTemplate(text, { D: 'd.img' }), 'before\nd = d.img\nafter\n');
    assert.equal(renderTemplate(text, {}), 'before\nafter\n');
    assert.equal(renderTemplate(text, { D: '' }), 'before\nafter\n');
  });

  test('handles CRLF templates', () => {
    assert.equal(renderTemplate('{{#A}}\r\nx\r\n{{/A}}\r\ny\r\n', { A: '1' }), 'x\r\ny\r\n');
  });

  test('an unknown placeholder, an unclosed block and a stray close all throw', () => {
    assert.throws(() => renderTemplate('x = {{NOPE}}\n', {}), /unknown placeholder \{\{NOPE\}\}/);
    assert.throws(() => renderTemplate('{{#A}}\nx\n', { A: '1' }), /never closed/);
    assert.throws(() => renderTemplate('x\n{{/A}}\n', {}), /unexpected/);
    assert.throws(() => renderTemplate('{{#A}} inline\n{{/A}}\n', { A: '1' }), /malformed/);
  });

  test('a placeholder inside a skipped block is not required', () => {
    assert.equal(renderTemplate('{{#A}}\nx = {{MISSING}}\n{{/A}}\n', {}), '');
  });
});

describe('geometryParams', () => {
  test('orders sectors, heads, cylinders, write-protect, bus', () => {
    assert.equal(geometryParams({ cylinders: 260, heads: 16, sectorsPerTrack: 63 }), '63, 16, 260, 0, ide');
  });
});

describe('the real templates', () => {
  for (const name of listProfiles(repo)) {
    const profile = loadProfile(repo, name);

    test(`${name}: attaches C: and D: from the profile, with no MIDI input, pipe or floppy image by default`, () => {
      const cfg = cfgOf(name);
      assert.match(cfg, /^hdd_01_parameters = 63, 16, 260, 0, ide$/m);
      assert.match(cfg, /^hdd_01_fn = c\.img$/m);
      assert.match(cfg, new RegExp(`^hdd_02_parameters = 63, 16, ${profile.d.geometry.cylinders}, 0, ide$`, 'm'));
      assert.match(cfg, /^hdd_02_fn = d\.img$/m);
      assert.match(cfg, /^fdd_01_type = 35_2hd$/m);
      assert.match(cfg, /^fdd_02_type = none$/m);
      assert.match(cfg, /^fm_driver = nuked$/m);
      assert.doesNotMatch(cfg, /midi_in|MIDI Input|thruchan|serial1_device|Named Pipe|fdd_01_fn/);
      assert.doesNotMatch(cfg, /\{\{|\}\}/);
      assert.doesNotMatch(cfg, /receive_input/, 'MIDI receive settings stay at their defaults');
    });

    test(`${name}: attachD false leaves D: out`, () => {
      const rendered = (attachD) => {
        try {
          return cfgOf(name, { attachD });
        } catch (err) {
          return err.message;
        }
      };
      if (name === 'mirror-msdos') {
        const cfg = rendered(false);
        assert.match(cfg, /^hdd_01_fn = c\.img$/m);
        assert.doesNotMatch(cfg, /hdd_02/);
        assert.match(rendered(true), /^hdd_02_fn = d\.img$/m);
      } else {
        assert.equal(rendered(true), cfgOf(name));
      }
    });

    test(`${name}: a MIDI input index, 0 included, turns on the MIDI input block`, () => {
      for (const index of [0, 3]) {
        const cfg = cfgOf(name, { midiIn: index });
        assert.match(cfg, /^midi_in_device = midi_in$/m);
        assert.match(cfg, /^\[MIDI Input Device\]$/m);
        assert.match(cfg, new RegExp(`^midi_input = ${index}$`, 'm'));
        assert.match(cfg, /^thruchan = 0$/m);
      }
    });

    test(`${name}: a pipe path turns on the named-pipe block, and only that`, () => {
      const cfg = cfgOf(name, { pipePath: '\\\\.\\pipe\\sb-check' });
      assert.match(cfg, /^serial1_device = pipe$/m);
      assert.match(cfg, /^path = \\\\\.\\pipe\\sb-check$/m);
      assert.match(cfg, /^mode = 2$/m);
      assert.match(cfg, /^reconnect = 1$/m);
      assert.doesNotMatch(cfg, /midi_in/);
    });

    test(`${name}: a floppy is attached from floppy/ when given`, () => {
      assert.match(cfgOf(name, { floppy: 'TEST.img' }), /^fdd_01_fn = floppy\/TEST\.img$/m);
    });

    test(`${name}: opens in a resizable window`, () => {
      assert.match(cfgOf(name), /^vid_resize = 1$/m);
    });

    test(`${name}: a hand run has a mouse (PS/2, or serial where the board has no PS/2 port), a check has none`, () => {
      const type = name === 'slow-386sx' ? 'msserial' : 'ps2';
      const hand = cfgOf(name);
      assert.match(hand, new RegExp(`^mouse_type = ${type}$`, 'm'));
      assert.equal(hand.match(/^mouse_type = /gm).length, 1);
      for (const check of [{ pipePath: '\\\\.\\pipe\\sb-check' }, { pipePath: '\\\\.\\pipe\\sb-check', midiIn: 2 }]) {
        const cfg = cfgOf(name, check);
        assert.match(cfg, /^mouse_type = none$/m);
        assert.equal(cfg.match(/^mouse_type = /gm).length, 1);
      }
    });
  }

  test('each machine renders the sound card the profile describes', () => {
    for (const name of ['mirror-msdos', 'slow-386sx', 'ega-msdos', 'hercules-msdos']) {
      assert.match(cfgOf(name), /^sndcard = sb_vibra16s$/m, name);
    }
    const sb15 = cfgOf('sb15-msdos');
    assert.match(sb15, /^sndcard = sb1\.5$/m);
    assert.match(sb15, /^\[Sound Blaster v1\.5 #1\]\nirq = 5\ndspver = 3$/m);
    assert.match(cfgOf('sb20-msdos'), /^sndcard = sb2\.0$/m);
    const pro = cfgOf('sbpro2-msdos');
    assert.match(pro, /^sndcard = sbprov2$/m);
    assert.match(pro, /^\[Sound Blaster Pro v2 #1\]\nirq = 5$/m);
  });

  test('video and CPU settings differ where the machines differ', () => {
    assert.match(cfgOf('ega-msdos'), /^gfxcard = ega\n+\[IBM EGA\]\nmonitor_type = 9$/m);
    assert.match(cfgOf('hercules-msdos'), /^gfxcard = hercules$/m);
    const sx = cfgOf('slow-386sx');
    assert.match(sx, /^machine = awardsx$/m);
    assert.match(sx, /^hdc_1 = ide_isa$/m);
    assert.match(sx, /^cpu_use_dynarec = 0$/m);
  });
});

describe('renderVmCfg', () => {
  const profile = loadProfile(repo, 'mirror-msdos');

  test('a template that sets uuid or cpu_override is rejected; a comment is fine', () => {
    assert.throws(() => renderVmCfg(profile, 'uuid = abc\n', {}), /uuid/);
    assert.throws(() => renderVmCfg(profile, '[Machine]\n  cpu_override = 1\n', {}), /cpu_override/);
    assert.doesNotThrow(() => renderVmCfg(profile, '# never set uuid = x\n; cpu_override = 1\n', {}));
  });

  test('an unknown placeholder is an error, and a MIDI index must be a non-negative integer', () => {
    assert.throws(() => renderVmCfg(profile, 'x = {{NOPE}}\n', {}), /unknown placeholder/);
    assert.throws(() => renderVmCfg(profile, 'x\n', { midiIn: -1 }), /midiIn/);
    assert.throws(() => renderVmCfg(profile, 'x\n', { midiIn: 1.5 }), /midiIn/);
  });
});

describe('globalCfgText', () => {
  test('disables the VM manager and the prompts', () => {
    const text = globalCfgText();
    assert.match(text, /^\[Emulator\]$/m);
    for (const key of ['vmm_disabled = 1', 'confirm_exit = 0', 'confirm_reset = 0', 'confirm_save = 0']) {
      assert.ok(text.includes(key), key);
    }
  });
});
