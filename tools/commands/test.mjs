import fs from 'node:fs';
import path from 'node:path';
import { CliError, UsageError } from '../lib/cli.mjs';
import { runProcess } from '../lib/run.mjs';

const TOOLS_GLOB = 'tools/test/**/*.test.mjs';
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;

// Loaded when a verb needs it, not at the top: it converts the repo's factory banks, and a bad bank file must not take
// down the commands that don't use them.
const dostest = () => import('../lib/dostest.mjs');

/** The tools suite's test files: every `*.test.mjs` under tools/test. */
function toolTestFiles(root) {
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      throw err;
    }
    return entries.flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return walk(full);
      return entry.isFile() && entry.name.endsWith('.test.mjs') ? [full] : [];
    });
  };
  return walk(path.join(root, 'tools', 'test'));
}

/** Pulls the `tests`, `pass` and `fail` totals from Node's test summary. */
function tapCounts(output) {
  const counts = {};
  for (const m of output.matchAll(/^(?:#|ℹ)\s+(tests|pass|fail)\s+(\d+)\s*$/gm)) {
    counts[m[1]] = Number(m[2]);
  }
  return counts;
}

async function runTools(ctx, repo) {
  const run = await runProcess(process.execPath, ['--test', TOOLS_GLOB], {
    cwd: repo.root,
    env: ctx.env,
    echo: !ctx.json,
  });
  const counts = tapCounts(`${run.stdout}\n${run.stderr}`.replace(ANSI, ''));
  const ranNone = !counts.tests;
  return {
    suite: 'tools',
    ok: run.code === 0 && !ranNone,
    exitCode: run.code,
    problem: ranNone ? 'no tests ran' : null,
    ...counts,
  };
}

async function runSuite(ctx, repo, suite) {
  const result = suite === 'dos'
    ? await (await dostest()).runDosSuite(ctx, { writeScreens: ctx.opts['write-screens'] })
    : await runTools(ctx, repo);
  if (result.ok) ctx.log.ok(`${suite} tests passed`);
  else ctx.log.error(`${suite} tests failed${result.problem ? `: ${result.problem}` : ''}`);
  return result;
}

export default {
  name: 'test',
  summary: 'Run the test suites',
  verbs: [
    {
      name: 'list',
      summary: 'List the test suites',
      args: [],
      options: [],
      destructive: false,
      examples: ['synblast test list'],
      run: async (ctx) => ({
        suites: [
          {
            suite: 'tools',
            files: toolTestFiles(ctx.repo.root).length,
            runs: `node --test "${TOOLS_GLOB}"`,
          },
          {
            suite: 'dos',
            files: null,
            runs: `SYNBLAST.EXE in headless DOSBox-X, ${(await dostest()).DOS_CASES.length} cases (Windows only)`,
          },
        ],
      }),
      render: (data, log) =>
        log.table(
          data.suites.map((s) => ({ ...s, files: s.files ?? '-' })),
          [
            { key: 'suite', label: 'suite' },
            { key: 'files', label: 'files' },
            { key: 'runs', label: 'runs' },
          ],
        ),
    },
    {
      name: 'run',
      summary: 'Run a test suite',
      description:
        'The tools suite is the CLI unit tests. The dos suite (Windows only) runs build/SYNBLAST.EXE in headless DOSBox-X: its help, a check-mode run of the engine test set from a file, judged against the reference model, the same run on Sound Blaster MIDI with a BLASTER that has no P field, keys typed at a plain run (the keyboard hook, with `/MPU`) and at a check-mode run, the setup screen (typed at it, and judged by the SYNBLAST.CFG it leaves: a first run asks and saves, a saved run starts straight in, a saved MPU-401 with no P field is passed over, and a read-only folder takes no file and raises no prompt), the refusals of an OPL2 and of `/MPU` with no P field, the usage errors (options that clash print "cannot use" and exit with code 2), and the screens: every reference screen drawn from sample data (`SYNBLAST /DUMP=<screen> /OUT=<file>`), in colour and mono, and compared cell by cell with tests/screens/<screen>.<view>.scr. A screen in tools/lib/screens.mjs without a .scr fails, as does a .scr no screen lists. It does not build first, needs the fetched dosbox-x, sends no MIDI and plays no sound. Each case keeps its folder and logs in build/dostest/. With --write-screens the screens case writes each dump as its reference instead of comparing it, for a change to a screen that you meant: review the .scr diff.',
      args: [],
      options: [
        {
          name: 'suite',
          type: 'string',
          valueName: 'name',
          choices: ['tools', 'dos'],
          default: 'tools',
          description: 'Which suite to run: tools (the CLI unit tests) or dos (SYNBLAST.EXE in DOSBox-X)',
        },
        {
          name: 'write-screens',
          type: 'boolean',
          description: 'dos suite: write each screen dump as its tests/screens reference instead of comparing it',
        },
      ],
      destructive: false,
      examples: ['synblast test run', 'synblast test run --suite tools', 'synblast test run --suite dos', 'synblast test run --suite dos --write-screens'],
      run: async (ctx) => {
        if (ctx.opts['write-screens'] && ctx.opts.suite !== 'dos') {
          throw new UsageError('--write-screens is for the dos suite', { hint: 'synblast test run --suite dos --write-screens' });
        }
        const suites = [ctx.opts.suite];
        if (ctx.env.NODE_TEST_CONTEXT && suites.includes('tools')) {
          throw new CliError('the tools suite cannot run inside a node test (recursion guard)', {
            hint: 'Run the tools suite from a shell.',
          });
        }
        const results = [];
        for (const suite of suites) results.push(await runSuite(ctx, ctx.repo, suite));
        const failed = results.filter((r) => !r.ok).map((r) => r.suite);
        if (failed.length > 0) {
          throw new CliError(`test suite failed: ${failed.join(', ')}`, { data: { suites: results } });
        }
        return { suites: results };
      },
      // Results are printed during the run, so the summary is not repeated here.
      render: () => {},
    },
  ],
};
