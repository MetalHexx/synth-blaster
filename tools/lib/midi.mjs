import { spawn } from 'node:child_process';
import path from 'node:path';
import { CliError } from './cli.mjs';
import { resolveBinary } from './run.mjs';

const DEFAULT_PORT = 'SYNBLAST';
const HELPER_SCRIPT = path.join(import.meta.dirname, 'winmidi.ps1');

/** The lab's loopMIDI port: `--port`, then `$SYNBLAST_MIDI_PORT`, then `SYNBLAST`. */
export function labPortName(ctx) {
  return ctx.opts?.port || ctx.env?.SYNBLAST_MIDI_PORT || DEFAULT_PORT;
}

/** True when a MIDI helper can be started: Windows, or `SYNBLAST_MIDI_HELPER` replacing it. */
export function midiSupported(ctx) {
  return process.platform === 'win32' || Boolean(ctx.env?.SYNBLAST_MIDI_HELPER || ctx.env?.SYNBLAST_MIDI_HELPER_PREFIX_ARGS);
}

/** The helper program and its leading arguments: the override, else Windows PowerShell running `winmidi.ps1`. */
async function helperCommand(ctx) {
  if (ctx.env.SYNBLAST_MIDI_HELPER || ctx.env.SYNBLAST_MIDI_HELPER_PREFIX_ARGS) {
    return resolveBinary(ctx, 'midi helper', 'SYNBLAST_MIDI_HELPER');
  }
  if (process.platform !== 'win32') throw new CliError('sending MIDI is built for Windows only so far');
  const root = ctx.env.SystemRoot || process.env.SystemRoot || 'C:\\Windows';
  return {
    bin: path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    prefix: ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', HELPER_SCRIPT],
  };
}

/** One helper process, spoken to with one JSON line per request and per reply. */
class Session {
  constructor(child, label) {
    this.child = child;
    this.label = label;
    this.stderr = '';
    this.buffer = '';
    this.pending = null;
    this.exited = false;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => (this.stderr += chunk));
    child.stdout.on('data', (chunk) => this.#onData(chunk));
    child.stdin.on('error', () => {});
    child.on('error', (err) => {
      this.exited = true;
      this.#die(`could not start ${label}: ${err.message}`);
    });
    child.on('close', (code) => {
      this.exited = true;
      this.#die(`${label} exited (code ${code}) before it answered`);
    });
  }

  #onData(chunk) {
    this.buffer += chunk;
    let nl;
    while ((nl = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, nl).trim();
      this.buffer = this.buffer.slice(nl + 1);
      if (!line || !this.pending) continue;
      const { resolve, reject } = this.pending;
      this.pending = null;
      try {
        resolve(JSON.parse(line));
      } catch {
        reject(new CliError(`${this.label} answered something that is not JSON: ${line.slice(0, 200)}`));
      }
    }
  }

  #die(message) {
    this.dead ??= message;
    if (!this.pending) return;
    const { reject } = this.pending;
    this.pending = null;
    const detail = this.stderr.trim();
    reject(new CliError(detail ? `${message}: ${detail}` : message));
  }

  /** Sends `request` and resolves to the reply; a `{ ok: false }` reply is a `CliError`. */
  request(request) {
    return new Promise((resolve, reject) => {
      if (this.dead) {
        const detail = this.stderr.trim();
        return reject(new CliError(detail ? `${this.dead}: ${detail}` : this.dead));
      }
      this.pending = {
        resolve: (reply) => (reply.ok ? resolve(reply) : reject(new CliError(reply.error ?? `${this.label} failed`))),
        reject,
      };
      // ASCII-only on the wire: the helper reads stdin in the console's code page.
      const line = JSON.stringify(request).replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
      this.child.stdin.write(`${line}\n`);
    });
  }

  /** Asks the helper to close and waits for it to exit; kills it if it does not. */
  async close() {
    if (!this.exited) {
      await this.request({ op: 'close' }).catch(() => {});
      this.child.stdin.end();
      await new Promise((resolve) => {
        if (this.exited) return resolve();
        const timer = setTimeout(() => this.child.kill(), 5000);
        this.child.once('close', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }
}

async function startSession(ctx) {
  const { bin, prefix } = await helperCommand(ctx);
  const child = spawn(bin, prefix, { env: { ...process.env, ...ctx.env }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  return new Session(child, path.basename(bin));
}

/** The PC's MIDI ports. An array index is the WinMM device id, which is also 86Box's `midi_input`. */
export async function listPorts(ctx) {
  const session = await startSession(ctx);
  try {
    const { inputs, outputs } = await session.request({ op: 'list' });
    return { inputs, outputs };
  } finally {
    await session.close();
  }
}

const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();

/** The index of the MIDI input called `name` (ignoring case), or a `CliError` listing the inputs. */
export async function inputIndex(ctx, name) {
  const { inputs } = await listPorts(ctx);
  const index = inputs.findIndex((n) => sameName(n, name));
  if (index < 0) {
    throw new CliError(`no MIDI input named ${name}`, {
      hint: inputs.length ? `MIDI inputs: ${inputs.map((n, i) => `${i} ${n}`).join(', ')}` : 'This PC has no MIDI inputs.',
    });
  }
  return index;
}

/**
 * Opens the MIDI output called `name`. `send(messages)` plays Buffers at cable speed and resolves
 * to `{ messages, bytes, elapsedMs }`; `close()` releases the port and the helper.
 */
export async function openSender(ctx, name) {
  const session = await startSession(ctx);
  try {
    await session.request({ op: 'open', name });
  } catch (err) {
    await session.close();
    throw err;
  }
  return {
    async send(messages) {
      const { messages: count, bytes, elapsedMs } = await session.request({
        op: 'send',
        hex: messages.map((m) => m.toString('hex').toUpperCase()),
      });
      return { messages: count, bytes, elapsedMs };
    },
    close: () => session.close(),
  };
}
