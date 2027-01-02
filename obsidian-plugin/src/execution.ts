import { spawn, SpawnOptions, ChildProcess } from 'node:child_process';
import { promises as fs, constants } from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { randomBytes } from 'node:crypto';
import { ResearchSettings, defaultPython } from './settings';
import { OutputParser, RecordValue, Snapshot, isRecord, outcome, progress, redact } from './protocol';

export const ACTION_ARGS = {
  update: ['sync'], organize: ['organize'], preview: ['sync', '--dry-run'],
  reviews: ['review', 'list'], decide: ['review', 'decide'],
  addLink: ['link', 'add'], removeLink: ['link', 'remove'],
  status: ['status'], doctor: ['doctor'],
  resetPlan: ['reset'], reset: ['reset', '--execute'],
  agentSettings: ['settings', 'show'], saveAgentSettings: ['settings', 'save'],
  projectSettings: ['settings', 'project'], saveProjectSettings: ['settings', 'save-project'],
} as const;
export type Action = keyof typeof ACTION_ARGS;
export interface UpdateOptions {
  retry?: boolean;
  background?: boolean;
  // Documents read again, as zotero:KEY or work:ID; each new note is a draft for review.
  reread?: string[];
}
/** A collection the user is looking at, before it is saved. */
export interface CollectionChoice { library: string; collection: string; subcollections: boolean }
export interface Selection {
  planToken?: string; keepCache?: boolean; controlId?: string;
  settingsRequestId?: string; reviewRequestId?: string; linkRequestId?: string;
  library?: string; localSetup?: boolean; literature?: true | CollectionChoice;
  update?: UpdateOptions;
}
export interface Command { executable: string; args: string[]; options: SpawnOptions }
export type Spawn = (command: string, args: string[], options: SpawnOptions) => ChildProcess;
export const nodeSpawn: Spawn = (command, args, options) => spawn(command, args, options);

const LIBRARY = /^(users|groups)\/\d+$/;
const REQUEST = /^[a-f0-9]{32}$/;
const DOCUMENT = /^(zotero|work):[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;

/** The CLI arguments of an operation; every value is checked, none is ever a shell text. */
export function actionArgs(action: Action, selection: Selection = {}): string[] {
  const args: string[] = [...ACTION_ARGS[action]];
  const only = (value: unknown, ...actions: Action[]): boolean => {
    if (value === undefined || value === false) return false;
    if (!actions.includes(action)) throw new Error(`Invalid options for ${action}.`);
    return true;
  };
  if (action === 'saveAgentSettings' || action === 'saveProjectSettings') {
    if (!REQUEST.test(selection.settingsRequestId ?? '')) throw new Error('Invalid settings request.');
    args.push('--request-id', selection.settingsRequestId!);
  } else only(selection.settingsRequestId, 'saveAgentSettings');
  if (action === 'decide') {
    if (!REQUEST.test(selection.reviewRequestId ?? '')) throw new Error('Invalid review request.');
    args.push('--request-id', selection.reviewRequestId!);
  } else only(selection.reviewRequestId, 'decide');
  if (action === 'addLink' || action === 'removeLink') {
    if (!REQUEST.test(selection.linkRequestId ?? '')) throw new Error('Invalid link request.');
    args.push('--request-id', selection.linkRequestId!);
  } else only(selection.linkRequestId, 'addLink');
  if (only(selection.library, 'projectSettings')) {
    if (!LIBRARY.test(selection.library!)) throw new Error('Enter a Zotero library such as users/0 or groups/123.');
    args.push('--library', selection.library!);
  }
  if (only(selection.localSetup, 'projectSettings')) args.push('--no-collections');
  if (only(selection.literature, 'projectSettings')) {
    args.push('--literature');
    if (selection.literature !== true) {
      const { library, collection, subcollections } = selection.literature!;
      if (!LIBRARY.test(library) || !/^[A-Z0-9]{8}$/.test(collection)) throw new Error('Choose a Zotero collection.');
      args.push('--library', library, '--collection', collection);
      if (subcollections) args.push('--subcollections');
    }
  }
  if (only(selection.update, 'update', 'preview')) {
    const update = selection.update!;
    if (update.background && (action === 'preview' || selection.controlId)) throw new Error('A background update cannot be a preview or be interrupted from Obsidian.');
    if (update.retry) args.push('--retry');
    if (update.background) args.push('--background');
    for (const id of update.reread ?? []) {
      if (!DOCUMENT.test(id)) throw new Error('Choose the documents to read again.');
      args.push('--reread', id);
    }
  }
  if (only(selection.controlId, 'update', 'organize')) {
    if (!REQUEST.test(selection.controlId!)) throw new Error('Invalid update control identifier.');
    args.push('--control-id', selection.controlId!);
  }
  if (action === 'reset') {
    if (!/^[a-f0-9]{64}$/.test(selection.planToken ?? '')) throw new Error('Invalid preview token.');
    args.push('--plan-token', selection.planToken!);
  } else only(selection.planToken, 'reset');
  if (only(selection.keepCache, 'reset', 'resetPlan')) args.push('--keep-cache');
  return args;
}

function validText(value: string, label: string): void {
  if (/[\u0000-\u001f]/.test(value)) throw new Error(`${label} contains control characters.`);
}

function resolvePath(root: string, value: string, windows: boolean): string {
  validText(value, 'Path');
  if (!value || value.startsWith('~')) throw new Error('Use a project-relative or absolute path; ~ is not expanded.');
  const api = windows ? path.win32 : path.posix;
  if (!windows && /^[a-z]:|\\/i.test(value)) throw new Error('Use a Linux path in this execution environment.');
  // A setting is a path, never an executable plus flags or a PATH lookup.
  return api.resolve(root, value);
}

export async function capture(command: Command, launch: Spawn, limit = 128 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = launch(command.executable, command.args, command.options);
    let stdout = '', stderr = '', settled = false;
    const out = new StringDecoder('utf8'), err = new StringDecoder('utf8');
    const timer = setTimeout(() => { child.kill(); done(new Error('WSL validation timed out. Check the distribution and wsl.exe.')); }, 15000);
    const done = (error?: Error) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (error) reject(error); else resolve(stdout + out.end());
    };
    const append = (data: Buffer, isError: boolean) => {
      if (settled) return;
      if (isError) stderr += err.write(data); else stdout += out.write(data);
      if (stdout.length + stderr.length > limit) {
        child.kill(); done(new Error('WSL validation returned too much output.'));
      }
    };
    child.stdout?.on('data', (data: Buffer) => append(data, false));
    child.stderr?.on('data', (data: Buffer) => append(data, true));
    child.once('error', (error) => done(new Error(`Cannot launch ${command.executable}: ${error.message}`)));
    child.once('close', (code) => done(code === 0 ? undefined : new Error(`WSL validation failed (${code}): ${redact(stderr + err.end()).slice(0, 4000)}`)));
  });
}

interface WslPreflight { root: string; linuxPath: string; isVenv: boolean; verified: Set<string> }
/**
 * WSL preflight results kept for one plugin session. Each wsl.exe launch costs a
 * noticeable fraction of a second, and the path translation, file checks and PATH
 * probe would otherwise repeat before every command. Runner clears it whenever a
 * WSL launch fails, so a venv or script removed later is still reported clearly.
 */
export class WslPreflightCache {
  private entries = new Map<string, WslPreflight>();
  get(key: string): WslPreflight | undefined { return this.entries.get(key); }
  set(key: string, value: WslPreflight): void { this.entries.set(key, value); }
  clear(): void { this.entries.clear(); }
}

export async function prepare(
  vault: string, settings: ResearchSettings, platform: string, action: Action,
  launch: Spawn = nodeSpawn,
  checkFile: (file: string, executable: boolean) => Promise<void> = async (file, executable) => {
    if (!(await fs.stat(file)).isFile()) throw new Error('not a regular file');
    await fs.access(file, executable && platform !== 'win32' ? constants.X_OK : constants.R_OK);
  },
  selection?: Selection,
  preflight?: WslPreflightCache,
): Promise<Command> {
  validText(vault, 'Vault'); validText(settings.distribution, 'Distribution');
  if (settings.mode !== 'native' && settings.mode !== 'wsl') throw new Error('Invalid execution mode.');
  if (!Object.prototype.hasOwnProperty.call(ACTION_ARGS, action)) throw new Error('Unsupported research operation.');
  const windows = platform === 'win32';
  if (!(windows ? path.win32 : path.posix).isAbsolute(vault)) throw new Error('Vault must have an absolute filesystem path.');
  const options: SpawnOptions = { cwd: vault, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] };
  let root = vault;
  const preflightKey = JSON.stringify([vault, settings.distribution, settings.python, settings.script]);
  const cached = settings.mode === 'wsl' ? preflight?.get(preflightKey) : undefined;
  const wsl = (args: string[]): Command => ({
    executable: 'wsl.exe',
    args: [...(settings.distribution ? ['--distribution', settings.distribution] : []), ...args], options,
  });
  if (cached) root = cached.root;
  else if (settings.mode === 'wsl') {
    if (!windows) throw new Error('WSL mode requires Windows Obsidian. Select Native for Linux Obsidian.');
    if (settings.distribution.startsWith('-')) throw new Error('WSL distribution must be a name, not an option.');
    const translated = await capture(wsl(['--cd', '~', '--exec', 'wslpath', '-a', '-u', vault]), launch);
    root = translated.replace(/[\r\n]+$/, '');
    if (!root.startsWith('/') || /[\u0000-\u001f]/.test(root)) throw new Error('wslpath returned an invalid Linux path.');
  }
  const python = resolvePath(root, settings.python || defaultPython(settings, platform), windows && settings.mode === 'native');
  const script = resolvePath(root, settings.script || 'scripts/research.py', windows && settings.mode === 'native');
  if (!script.toLowerCase().endsWith('.py')) throw new Error('CLI script must be a Python .py file.');
  if (settings.mode === 'wsl' && /\.(exe|cmd|bat)$/i.test(python)) throw new Error('WSL requires a Linux Python virtual environment.');
  const api = windows && settings.mode === 'native' ? path.win32 : path.posix;
  const bin = api.dirname(python);
  const venvLayout = /^(bin|scripts)$/i.test(api.basename(bin));
  const venvConfig = api.join(api.dirname(bin), 'pyvenv.cfg');
  let isVenv = false;
  const args = ['-u', script, '--vault', root, ...actionArgs(action, selection)];
  const required: [string, boolean][] = [[python, true], [script, false]];
  if (!['status', 'reviews', 'projectSettings', 'saveProjectSettings', 'agentSettings', 'saveAgentSettings'].includes(action)) {
    required.push([api.join(root, 'config.yaml'), false]);
  }
  if (settings.mode === 'native') {
    for (const [file, executable] of required) {
      try { await checkFile(file, executable); }
      catch { throw new Error(`Missing or inaccessible ${executable ? 'Python executable' : 'project file'}: ${file}. Configure the project virtual environment and install Python dependencies.`); }
    }
    if (venvLayout) {
      try { await checkFile(venvConfig, false); isVenv = true; }
      catch {
        if (!settings.python) throw new Error(`Project virtual environment is incomplete: missing ${venvConfig}. Recreate it with this environment's Python.`);
      }
    }
    return { executable: python, args, options: {
      ...options, env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8',
        PATH: bin + api.delimiter + (process.env.PATH || ''),
        VIRTUAL_ENV: isVenv ? api.dirname(bin) : undefined,
      },
    } };
  }
  const verified = new Set(cached?.verified);
  for (const [file, executable] of required) {
    if (verified.has(file)) continue;
    try {
      await capture(wsl(['--cd', root, '--exec', '/usr/bin/test', '-f', file]), launch);
      if (executable) await capture(wsl(['--cd', root, '--exec', '/usr/bin/test', '-x', file]), launch);
    } catch (error) { throw new Error(`Missing or inaccessible WSL ${executable ? 'Python executable' : 'project file'}: ${file}. ${String(error)}`); }
    verified.add(file);
  }
  if (cached) isVenv = cached.isVenv;
  else if (venvLayout) {
    try {
      await capture(wsl(['--cd', root, '--exec', '/usr/bin/test', '-f', venvConfig]), launch);
      isVenv = true;
    } catch {
      if (!settings.python) throw new Error(`WSL virtual environment is incomplete: missing ${venvConfig}. Create a Linux venv inside this distribution.`);
    }
  }
  // Probe WSL's environment, never copy Windows PATH into Linux or log credentials.
  let linuxPath = cached?.linuxPath;
  if (!linuxPath) {
    const environment = await capture(wsl(['--cd', root, '--exec', '/usr/bin/env', '-0']), launch);
    linuxPath = environment.split('\0').find(line => line.startsWith('PATH='))?.slice(5);
    if (!linuxPath) throw new Error('WSL did not supply PATH; repair the distribution environment.');
  }
  preflight?.set(preflightKey, { root, linuxPath, isVenv, verified });
  return wsl(['--cd', root, '--exec', '/usr/bin/env', '-u', 'VIRTUAL_ENV',
    `PATH=${bin}:${linuxPath}`, 'PYTHONUNBUFFERED=1', 'PYTHONIOENCODING=utf-8',
    ...(isVenv ? [`VIRTUAL_ENV=${path.posix.dirname(bin)}`] : []), python, ...args]);
}

// Python remains the cross-process lock authority, including other Obsidian windows
// and terminal runs. This guard additionally covers async preflight within this app.
const activeVaults = new Set<string>();
export class Runner {
  snapshot: Snapshot = { status: 'idle', stage: 'Ready', problems: [], sourceChanged: [], documents: [], logs: [], diagnostics: [] };
  readonly preflight = new WslPreflightCache();
  busy = false;
  disposed = false;
  private control?: { vault: string; id: string; interrupted: boolean };
  private interrupting?: Promise<void>;
  get canInterrupt(): boolean { return this.busy && !!this.control && !this.control.interrupted; }
  async interrupt(): Promise<void> {
    const control = this.control;
    if (!this.canInterrupt || !control) return;
    control.interrupted = true;
    try {
      this.interrupting = (async () => {
        for (const directory of [path.join(control.vault, '.pipeline'), path.join(control.vault, '.pipeline', 'cancel')]) {
          await fs.mkdir(directory).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
          const info = await fs.lstat(directory);
          if (info.isSymbolicLink() || !info.isDirectory()) throw new Error('Cancellation directory must be a local directory, without symlinks.');
        }
        await fs.writeFile(path.join(control.vault, '.pipeline', 'cancel', control.id), 'interrupt\n', { flag: 'wx' });
        this.snapshot.stage = 'Stopping after the current step';
        this.changed();
      })();
      await this.interrupting;
    } catch (error) { control.interrupted = false; throw error; }
  }
  constructor(private changed: () => void, private launch: Spawn = nodeSpawn) {}

  log(line: string, max: number): void {
    this.snapshot.logs.push(redact(line).slice(0, 4000));
    if (this.snapshot.logs.length > max) this.snapshot.logs.splice(0, this.snapshot.logs.length - max);
  }

  async run(vault: string, settings: ResearchSettings, platform: string, action: Action, selection?: Selection): Promise<RecordValue | undefined> {
    settings = { ...settings };
    const key = platform === 'win32' ? path.win32.normalize(vault).toLowerCase() : path.posix.normalize(vault);
    if (this.disposed) throw new Error('Research Vault is unloaded.');
    if (this.busy || activeVaults.has(key)) throw new Error('A Research Vault command is already running in this vault.');
    activeVaults.add(key); this.busy = true;
    if (action === 'organize' || (action === 'update' && !selection?.update?.background)) {
      this.control = { vault, id: randomBytes(16).toString('hex'), interrupted: false };
      selection = { ...selection, controlId: this.control.id };
    }
    this.snapshot = {
      ...this.snapshot, status: 'running', action, stage: 'Starting',
      processed: undefined, remaining: undefined, diagnostics: [],
    };
    this.log(`Starting ${action}`, settings.maxLogLines); this.changed();
    let result: RecordValue | undefined;
    try {
      const command = await prepare(vault, settings, platform, action, this.launch, undefined, selection, this.preflight);
      if (this.disposed) throw new Error('Plugin unloaded before the command started.');
      if (this.control?.interrupted) throw new Error('Update interrupted before launch.');
      const code = await new Promise<number | null>((resolve, reject) => {
        const child = this.launch(command.executable, command.args, command.options);
        const consume = (value: RecordValue, stdout: boolean) => {
          if (typeof value.stage === 'string') progress(this.snapshot, value);
          else if (stdout) result = value;
          else this.log(JSON.stringify(value), settings.maxLogLines);
          this.changed();
        };
        const log = (line: string) => { this.log(line, settings.maxLogLines); this.changed(); };
        const out = new OutputParser(v => consume(v, true), log);
        const err = new OutputParser(v => consume(v, false), line => {
          log(line);
          this.snapshot.diagnostics.push(redact(line).slice(0, 4000));
          if (this.snapshot.diagnostics.length > 20) this.snapshot.diagnostics.shift();
        });
        const outDecoder = new StringDecoder('utf8'), errDecoder = new StringDecoder('utf8');
        child.stdout?.on('data', (data: Buffer) => out.feed(outDecoder.write(data)));
        child.stderr?.on('data', (data: Buffer) => err.feed(errDecoder.write(data)));
        child.once('error', error => reject(new Error(`Cannot launch pipeline: ${error.message}. Check Python or WSL settings.`)));
        child.once('close', (exitCode, signal) => {
          out.feed(outDecoder.end()); err.feed(errDecoder.end()); out.finish(); err.finish();
          log(`Process exited: ${exitCode ?? `signal ${signal ?? 'unknown'}`}`);
          resolve(exitCode);
        });
      });
      if (settings.mode === 'wsl' && code !== 0 && !result) {
        // A WSL launch failed without a report: the venv, script or distribution may
        // have changed since they were checked. Check again, reporting what is missing.
        this.preflight.clear();
        await prepare(vault, settings, platform, action, this.launch, undefined, selection, this.preflight);
      }
      this.snapshot.status = this.control?.interrupted ? 'failed' : outcome(code, result);
      if (result) {
        if (isRecord(result.usage_by_agent)) this.snapshot.usage = result.usage_by_agent;
        if ('resume_instructions' in result) {
          this.snapshot.resumeInstructions = typeof result.resume_instructions === 'string' ? result.resume_instructions : undefined;
        }
      }
      const background = action === 'update' && !!selection?.update?.background;
      this.snapshot.stage = background && code === 0 ? 'Update running in the background' : `Finished: ${this.snapshot.status}`;
      if (background && typeof result?.status === 'string') this.snapshot.backgroundStatus = result.status;
      if (!result) this.log('No final JSON report was available; see the lines above.', settings.maxLogLines);
      if (result) {
        for (const field of ['warnings', 'blocking_errors', 'problems', 'unreadable', 'evaluation_failures', 'message'] as const) {
          const detail = result[field];
          if (detail && (!Array.isArray(detail) || detail.length) && (!isRecord(detail) || Object.keys(detail).length)) {
            this.snapshot.diagnostics.push(redact(`${field}: ${JSON.stringify(detail)}`).slice(0, 16000));
          }
        }
        const report = redact(JSON.stringify(result, null, 2));
        for (const line of report.slice(0, 16000).split('\n')) this.log(line, settings.maxLogLines);
        if (report.length > 16000) this.log('Final report display truncated; use the CLI for the full report.', settings.maxLogLines);
      }
      return result;
    } catch (error) {
      this.preflight.clear();
      this.snapshot.status = 'failed'; this.snapshot.stage = 'The command could not run';
      this.log(String(error), settings.maxLogLines);
      this.snapshot.diagnostics.push(redact(String(error)).slice(0, 4000));
      throw error;
    } finally {
      await this.interrupting?.catch(() => undefined);
      if (this.control) await fs.unlink(path.join(this.control.vault, '.pipeline', 'cancel', this.control.id)).catch(() => undefined);
      this.interrupting = undefined;
      this.control = undefined;
      this.busy = false; activeVaults.delete(key); this.changed();
    }
  }
}
