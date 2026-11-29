import fs from 'node:fs';
import { buildTargets } from '../lib/buildrun.mjs';
import { readVersion } from '../lib/version.mjs';
import { deployCreated } from './disk.mjs';

export { readVersion as readPackageVersion };

async function buildRun(ctx) {
  const summary = await buildTargets(ctx);
  if (!ctx.opts.deploy) return summary;
  return { ...summary, deploy: deployCreated(ctx) };
}

export default {
  name: 'build',
  summary: 'Compile SYNTH-BLASTER',
  verbs: [
    {
      name: 'run',
      summary: 'Build every target in src/targets.json',
      args: [],
      options: [{ name: 'deploy', type: 'boolean', description: 'After a good build, deploy D: to every created machine' }],
      destructive: false,
      examples: ['synblast build run', 'synblast build run --deploy', 'synblast build run --json'],
      run: buildRun,
      // Progress is printed during the run, so the summary is not repeated here.
      render: () => {},
    },
    {
      name: 'clean',
      summary: 'Delete build/',
      args: [],
      options: [],
      destructive: false,
      examples: ['synblast build clean'],
      run: async (ctx) => {
        fs.rmSync(ctx.repo.build, { recursive: true, force: true });
        return { build: ctx.repo.build };
      },
      render: (data, log) => log.ok(`removed ${data.build}`),
    },
  ],
};
