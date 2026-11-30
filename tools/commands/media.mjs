import path from 'node:path';
import { UsageError } from '../lib/cli.mjs';
import { importFloppies, INSTALL_VM, planImport } from '../lib/media.mjs';

const KINDS = ['msdos622'];

const mapping = (files) => files.map((f) => `${f.source} → ${f.name}`);

/** `media add`: validates the folder, then (unless previewing) confirms a replacement and imports. */
async function addMedia(ctx) {
  const { kind, folder } = ctx.args;
  if (!KINDS.includes(kind)) {
    throw new UsageError(`unknown media kind '${kind}'`, { hint: `Kinds: ${KINDS.join(', ')}.` });
  }
  const plan = planImport(ctx.paths, path.resolve(folder));
  if (ctx.preview) {
    for (const line of mapping(plan.files)) ctx.log.info(line);
    ctx.log.info(plan.replaces ? `would replace the imported ${kind} floppies in ${ctx.paths.media.msdos622}` : `would import them into ${ctx.paths.media.msdos622}`);
    return { preview: true, kind, files: plan.files, replaced: plan.replaces };
  }
  if (plan.replaces && !(await ctx.confirm(`Replace the imported ${kind} floppies in ${ctx.paths.media.msdos622}?`))) {
    return { kind, cancelled: true };
  }
  importFloppies(ctx.paths, plan);
  for (const line of mapping(plan.files)) ctx.log.info(line);
  ctx.log.ok(`${plan.replaces ? 'replaced' : 'imported'} the ${kind} floppies in ${ctx.paths.media.msdos622}`);
  ctx.log.info(`next: synblast vm run ${INSTALL_VM} --install`);
  return { kind, files: plan.files, replaced: plan.replaces };
}

export default {
  name: 'media',
  summary: 'Import install media into the lab',
  verbs: [
    {
      name: 'add',
      summary: 'Import the three MS-DOS 6.22 floppy images',
      description:
        'Copies exactly three .ima or .img floppy images (1474560 bytes each) from <folder>, in file-name order, to DISK1.IMA, DISK2.IMA and DISK3.IMA under media/msdos622 in the lab home. The images stay in the lab home and are never run on the host. Replacing an imported set needs --yes or a confirm; --preview checks the folder and writes nothing.',
      args: [
        { name: 'kind', required: true, description: `What the images are (${KINDS.join(', ')})` },
        { name: 'folder', required: true, description: 'Folder holding the three floppy images' },
      ],
      options: [],
      destructive: true,
      examples: ['synblast media add msdos622 C:\\isos\\msdos622 --preview', 'synblast media add msdos622 C:\\isos\\msdos622'],
      run: addMedia,
      render: () => {},
    },
  ],
};
