import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtemp, mkdir, writeFile, chmod, readFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { App, Element, FileSystemAdapter, MarkdownView, Modal, Notice, TFile, WorkspaceLeaf } from 'obsidian';
import Plugin, { COMMANDS, ResearchView, ResearchSettingTab } from '../src/main';
import { AgentSettingsEditor, AgentSettingsModal, AgentTimeoutModal } from '../src/agent-settings';
import { ACTION_ARGS, Runner, WslPreflightCache, capture, prepare, Spawn } from '../src/execution';
import { ProjectSettingsModal } from '../src/project-settings';
import { REVIEW_VIEW, ReviewCenterView, ReviewHost, TabId, agentCalls, keptChoices, suggestedTab, tabCounts } from '../src/review-center';
import { OutputParser, RecordValue, isRecord, outcome, progress, redact, Snapshot, statusDetails } from '../src/protocol';
import { defaults, defaultPython, loadSettings } from '../src/settings';

class Child extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  killed = false;
  kill(): boolean { this.killed = true; return true; }
}
const native = { ...defaults('linux'), mode: 'native' as const };
const noCheck = async () => {};
const neverSpawn: Spawn = () => { throw new Error('unexpected subprocess'); };
const calls: { command: string; args: string[]; options: object }[] = [];
function wslSpawn(translate = '/custom mount/OneDrive - Lab/café α', failing = ''): Spawn {
  return (command, args, options) => {
    calls.push({ command, args, options });
    const child = new Child();
    queueMicrotask(() => {
      const code = args.includes(failing) ? 1 : 0;
      if (args.includes('wslpath')) child.stdout.write(translate + '\r\n');
      if (args.includes('-0')) child.stdout.write('SECRET=not-for-display\0PATH=/usr/local/bin:/usr/bin:/bin\0');
      if (code) child.stderr.write('invalid configuration');
      child.emit('close', code, null);
    });
    return child as unknown as ReturnType<Spawn>;
  };
}

test('settings are local, opt in, bounded and platform dependent', () => {
  assert.equal(defaults('win32').mode, 'wsl');
  assert.equal(defaults('linux').mode, 'native');
  assert.equal(defaults('linux').startupSync, false);
  assert.equal(defaultPython(native, 'linux'), '.venv/bin/python');
  assert.equal(defaultPython(native, 'win32'), '.venv/Scripts/python.exe');
  assert.equal(defaultPython(defaults('win32'), 'win32'), '.venv/bin/python');
  assert.equal(loadSettings({ maxLogLines: 1, startupSync: 'yes', mode: 'shell' }, 'linux').maxLogLines, 20);
  assert.equal(loadSettings({ maxLogLines: NaN }, 'linux').maxLogLines, 200);
  assert.equal(loadSettings({ startupSync: 'yes' }, 'linux').startupSync, false);
  assert.equal(loadSettings({ maxLogLines: 90000 }, 'linux').maxLogLines, 2000);
});

test('native Linux uses an absolute project venv with literal space/Unicode/metacharacter arguments', async () => {
  const root = '/home/test/OneDrive café α $(touch NEVER)';
  const command = await prepare(root, native, 'linux', 'summarize', neverSpawn, noCheck);
  assert.equal(command.executable, root + '/.venv/bin/python');
  assert.deepEqual(command.args, ['-u', root + '/scripts/research.py', '--vault', root, 'sync', '--stage', 'summaries']);
  assert.equal(command.options.cwd, root);
  assert.equal(command.options.shell, false);
  assert.equal(command.options.env?.VIRTUAL_ENV, root + '/.venv');
  assert.ok(command.options.env?.PATH?.startsWith(root + '/.venv/bin:'));
});

test('native Windows selects Scripts/python.exe and never WSL or a shell', async () => {
  const root = 'R:\\OneDrive - University\\café α research';
  const command = await prepare(root, { ...native }, 'win32', 'tidy', neverSpawn, noCheck);
  assert.equal(command.executable, root + '\\.venv\\Scripts\\python.exe');
  assert.equal(command.options.env?.VIRTUAL_ENV, root + '\\.venv');
  assert.ok(command.options.env?.PATH?.startsWith(root + '\\.venv\\Scripts;'));
  assert.deepEqual(command.args.slice(-3), ['sync', '--stage', 'tidy']);
  assert.equal(command.options.shell, false);
});

test('custom interpreter and script paths remain separate arguments and explicit --vault wins', async () => {
  const command = await prepare('/project', { ...native, python: '/env with space/bin/python3', script: 'tools/my cli.py' }, 'linux', 'status', neverSpawn, noCheck);
  assert.equal(command.executable, '/env with space/bin/python3');
  assert.deepEqual(command.args, ['-u', '/project/tools/my cli.py', '--vault', '/project', 'status']);
  assert.equal(command.options.env?.VIRTUAL_ENV, '/env with space');
});

test('WSL translates Windows paths without assuming drive/mount/distribution/user', async () => {
  calls.length = 0;
  const root = 'R:\\OneDrive - Lab\\café α $(echo hello)';
  const command = await prepare(root, defaults('win32'), 'win32', 'summarize', wslSpawn());
  assert.deepEqual(calls[0].args, ['--cd', '~', '--exec', 'wslpath', '-a', '-u', root]);
  assert.equal(command.executable, 'wsl.exe');
  assert.equal(command.options.cwd, root);
  assert.equal(command.options.shell, false);
  assert.deepEqual(command.args.slice(0, 4), ['--cd', '/custom mount/OneDrive - Lab/café α', '--exec', '/usr/bin/env']);
  assert.ok(command.args.includes('PATH=/custom mount/OneDrive - Lab/café α/.venv/bin:/usr/local/bin:/usr/bin:/bin'));
  assert.ok(command.args.includes('VIRTUAL_ENV=/custom mount/OneDrive - Lab/café α/.venv'));
  assert.deepEqual(command.args.slice(-5), ['--vault', '/custom mount/OneDrive - Lab/café α', 'sync', '--stage', 'summaries']);
  assert.ok(!command.args.some(arg => arg.includes('not-for-display')));
  assert.equal(calls.filter(call => call.args.includes('/usr/bin/test')).length, 5);
});

test('WSL uses the configured distribution consistently and supports custom Linux venvs', async () => {
  calls.length = 0;
  const command = await prepare('D:\\Vault', { ...defaults('win32'), distribution: 'Research Linux α', python: '/opt/my venv/bin/python' }, 'win32', 'doctor', wslSpawn('/mnt/d/Vault'));
  for (const call of [...calls, { args: command.args }]) assert.deepEqual(call.args.slice(0, 2), ['--distribution', 'Research Linux α']);
  assert.ok(command.args.includes('/opt/my venv/bin/python'));
  assert.ok(command.args.includes('VIRTUAL_ENV=/opt/my venv'));
});

test('invalid WSL distribution, failed path conversion and malformed paths fail before Python launches', async () => {
  await assert.rejects(prepare('C:\\Vault', defaults('win32'), 'win32', 'summarize', wslSpawn('', 'wslpath')), /WSL validation failed/);
  for (const value of ['relative', '/mnt/c\n/evil', '']) {
    await assert.rejects(prepare('C:\\Vault', defaults('win32'), 'win32', 'summarize', wslSpawn(value)), /invalid Linux path/);
  }
  await assert.rejects(prepare('C:\\Vault', { ...defaults('win32'), distribution: 'bad\nvalue' }, 'win32', 'summarize'), /control characters/);
});

test('missing WSL Linux virtual environment is clearly reported', async () => {
  await assert.rejects(prepare('C:\\Vault', defaults('win32'), 'win32', 'summarize', wslSpawn('/mnt/c/Vault', '-x')), /WSL Python executable/);
  await assert.rejects(prepare('C:\\Vault', { ...defaults('win32'), python: 'C:\\env\\python.exe' }, 'win32', 'summarize', wslSpawn('/mnt/c/Vault')), /Linux path/);
});

test('WSL preflight runs once per session and checks only files a new action needs', async () => {
  const cache = new WslPreflightCache();
  const launch = wslSpawn('/mnt/c/Vault');
  calls.length = 0;
  const first = await prepare('C:\\Vault', defaults('win32'), 'win32', 'status', launch, undefined, undefined, cache);
  assert.equal(calls.length, 6);
  calls.length = 0;
  assert.deepEqual(await prepare('C:\\Vault', defaults('win32'), 'win32', 'status', launch, undefined, undefined, cache), first);
  assert.equal(calls.length, 0);
  // Synchronization also needs config.yaml, which status did not check.
  const sync = await prepare('C:\\Vault', defaults('win32'), 'win32', 'summarize', launch, undefined, undefined, cache);
  assert.deepEqual(calls.map(call => call.args.at(-1)), ['/mnt/c/Vault/config.yaml']);
  assert.deepEqual(sync.args.slice(0, -3), first.args.slice(0, -1));
  calls.length = 0;
  await prepare('C:\\Vault', { ...defaults('win32'), distribution: 'Other' }, 'win32', 'status', launch, undefined, undefined, cache);
  assert.equal(calls.length, 6, 'a changed setting is checked anew');
  cache.clear(); calls.length = 0;
  await prepare('C:\\Vault', defaults('win32'), 'win32', 'status', launch, undefined, undefined, cache);
  assert.equal(calls.length, 6);
});

test('a WSL launch failing after a cached preflight is checked again and clearly reported', async () => {
  let removed = false;
  const launch: Spawn = (command, args, options) => {
    if (removed && args.includes('-x')) return wslSpawn('/mnt/c/Vault', '-x')(command, args, options);
    if (!args.includes('--vault')) return wslSpawn('/mnt/c/Vault')(command, args, options);
    const child = new Child();
    queueMicrotask(() => {
      if (removed) child.stderr.write("/usr/bin/env: '/mnt/c/Vault/.venv/bin/python': No such file or directory\n");
      else child.stdout.write('{"status": "idle"}\n');
      child.emit('close', removed ? 127 : 0, null);
    });
    return child as unknown as ReturnType<Spawn>;
  };
  const runner = new Runner(() => {}, launch);
  assert.ok(await runner.run('C:\\Vault', defaults('win32'), 'win32', 'status'));
  calls.length = 0;
  assert.ok(await runner.run('C:\\Vault', defaults('win32'), 'win32', 'status'));
  assert.equal(calls.length, 0, 'the second command skips the preflight');
  removed = true;
  await assert.rejects(runner.run('C:\\Vault', defaults('win32'), 'win32', 'status'), /Missing or inaccessible WSL Python executable/);
  assert.equal(runner.snapshot.status, 'failed');
  // A Python failure that still reports keeps the cache: it is not a launch failure.
  removed = false;
  assert.ok(await runner.run('C:\\Vault', defaults('win32'), 'win32', 'status'));
  calls.length = 0;
  assert.ok(await runner.run('C:\\Vault', defaults('win32'), 'win32', 'status'));
  assert.equal(calls.length, 0);
});

test('invalid modes, relative vaults, newlines, tilde, script types and cross-platform paths fail', async () => {
  await assert.rejects(prepare('/vault', { ...native, mode: 'wsl' }, 'linux', 'summarize'), /requires Windows/);
  await assert.rejects(prepare('relative', native, 'linux', 'summarize'), /absolute/);
  for (const settings of [{ python: 'bad\npath' }, { python: '~/env/python' }, { script: 'cmd.exe' }, { python: 'C:\\env\\python.exe' }]) {
    await assert.rejects(prepare('/vault', { ...native, ...settings }, 'linux', 'summarize', neverSpawn, noCheck));
  }
});

test('required project files and Python executable are checked without global fallback', async () => {
  const checked: string[] = [];
  await assert.rejects(prepare('/vault', native, 'linux', 'summarize', neverSpawn, async file => {
    checked.push(file); throw new Error('ENOENT');
  }), /Python executable.*\.venv/);
  assert.deepEqual(checked, ['/vault/.venv/bin/python']);
  await assert.rejects(prepare('/vault', native, 'linux', 'doctor', neverSpawn, async file => {
    if (file.endsWith('config.yaml')) throw new Error('ENOENT');
  }), /project file.*config.yaml/);
});

test('default venv requires pyvenv.cfg; a custom system Python is not labeled a venv', async () => {
  const check = async (file: string) => { if (file.endsWith('pyvenv.cfg')) throw new Error('ENOENT'); };
  await assert.rejects(prepare('/vault', native, 'linux', 'status', neverSpawn, check), /virtual environment is incomplete/);
  const command = await prepare('/vault', { ...native, python: '/usr/bin/python3' }, 'linux', 'status', neverSpawn, check);
  assert.equal(command.options.env?.VIRTUAL_ENV, undefined);
  await assert.rejects(prepare('C:\\Vault', defaults('win32'), 'win32', 'status', wslSpawn('/mnt/c/Vault', '/mnt/c/Vault/.venv/pyvenv.cfg')), /WSL virtual environment is incomplete/);
});

test('stream parser handles split JSON progress, ordinary logs and pretty final objects', () => {
  const records: unknown[] = [], logs: string[] = [];
  const parser = new OutputParser(value => records.push(value), line => logs.push(line));
  const output = 'log line\r\n{"stage":"papers","processed":1,"remaining":2}\n' +
    JSON.stringify({ complete: true, warnings: ['braces } { and "quotes" café α'], nested: { value: [1, 2] } }, null, 2) + '\nend';
  for (let i = 0; i < output.length; i += 3) parser.feed(output.slice(i, i + 3));
  parser.finish();
  assert.equal(records.length, 2);
  assert.equal((records[0] as { processed: number }).processed, 1);
  assert.equal((records[1] as { complete: boolean }).complete, true);
  assert.deepEqual(logs, ['log line', 'end']);
});

test('stream parser bounds malformed, oversized and unfinished output', () => {
  const logs: string[] = [];
  const parser = new OutputParser(() => assert.fail('unexpected JSON'), line => logs.push(line), 32);
  parser.feed('x'.repeat(5000) + '\n' + '{"large":"' + 'z'.repeat(100) + '\n');
  parser.feed('{bad}\n{"unterminated":'); parser.finish();
  assert.ok(logs.some(line => line.includes('line truncated')));
  assert.ok(logs.some(line => line.includes('display limit')));
  assert.ok(logs.some(line => line.includes('Incomplete JSON')));
  assert.ok(logs.every(line => line.length < 4100));
});

test('progress uses real emitted fields and preserves counters through nested inference/cache stages', () => {
  const snapshot: Snapshot = { status: 'running', stage: 'snapshot', logs: [], diagnostics: [] };
  progress(snapshot, { stage: 'papers', processed: 2, remaining: 3, failed: 1, skipped: 1 });
  progress(snapshot, { stage: 'cache', namespace: 'extractions', reused: 8 });
  assert.equal(snapshot.processed, 2); assert.equal(snapshot.remaining, 3); assert.equal(snapshot.cacheHits, 8);
  statusDetails(snapshot, { pending: { link: 4, removal: 1, revision: 2, claim: 3 }, last_success: 'today' });
  assert.equal(snapshot.pending?.link, 4); assert.equal(snapshot.lastSuccess, 'today');
});

test('scientific review warnings do not become execution failures', () => {
  assert.equal(outcome(0, { complete: true, pending_claim_reviews: 2, warnings: ['quote needs review'] }), 'completed');
  assert.equal(outcome(2, { complete: false }), 'incomplete');
  assert.equal(outcome(0, { complete: false }), 'incomplete');
  for (const code of [1, 130, 9, null]) assert.equal(outcome(code, { complete: true }), 'failed');
  assert.equal(outcome(0, { blocking_errors: ['API refused'] }), 'failed');
});

test('display redaction masks common credentials in logs and JSON', () => {
  const text = redact('OPENAI_API_KEY=secret123 {"access_token":"abc def"} Authorization: Bearer abc.def password=hunter2 sk-abcdefgh https://user:pass@host/path');
  for (const secret of ['secret123', 'abc def', 'abc.def', 'hunter2', 'sk-abcdefgh', 'user:pass']) assert.ok(!text.includes(secret), text);
});

const fixture = await mkdtemp(path.join(os.tmpdir(), 'research-plugin-'));
await mkdir(path.join(fixture, '.venv/bin'), { recursive: true });
await mkdir(path.join(fixture, 'scripts'));
await writeFile(path.join(fixture, '.venv/bin/python'), 'synthetic executable, never run');
await writeFile(path.join(fixture, '.venv/pyvenv.cfg'), 'synthetic = true');
await chmod(path.join(fixture, '.venv/bin/python'), 0o755);
await writeFile(path.join(fixture, 'scripts/research.py'), '# synthetic');
await writeFile(path.join(fixture, 'config.yaml'), 'synthetic: true');
const fixtureSettings = { ...native, python: path.join(fixture, '.venv/bin/python') };

for (const [code, expected] of [[0, 'completed'], [1, 'failed'], [2, 'incomplete'], [null, 'failed']] as const) {
  test(`runner streams UTF-8, captures logs and honors exit ${code}`, async () => {
    const launch: Spawn = () => {
      const child = new Child();
      queueMicrotask(() => {
        child.stderr.write('{"stage":"papers","processed":1,"remaining":0}\n');
        const buffer = Buffer.from(JSON.stringify({ complete: code === 0, warnings: ['café α review required'] }, null, 2));
        for (const byte of buffer) child.stdout.write(Buffer.from([byte]));
        child.emit('close', code, code === null ? 'SIGTERM' : null);
      });
      return child as unknown as ReturnType<Spawn>;
    };
    let renders = 0;
    const runner = new Runner(() => { renders++; }, launch);
    const result = await runner.run(fixture, fixtureSettings, process.platform, 'summarize');
    assert.equal(runner.snapshot.status, expected);
    assert.equal(runner.snapshot.processed, 1);
    assert.ok(JSON.stringify(result).includes('café α'));
    assert.ok(renders > 2); assert.equal(runner.busy, false);
  });
}

test('runner prevents duplicate commands including asynchronous preparation and separate instances', async () => {
  let child: Child | undefined;
  const runner = new Runner(() => {}, (() => { child = new Child(); return child; }) as unknown as Spawn);
  const pending = runner.run(fixture, fixtureSettings, process.platform, 'summarize');
  await assert.rejects(runner.run(fixture, fixtureSettings, process.platform, 'apply'), /already running/);
  const second = new Runner(() => {}, neverSpawn);
  await assert.rejects(second.run(fixture, fixtureSettings, process.platform, 'doctor'), /already running/);
  while (!child) await new Promise(resolve => setImmediate(resolve));
  child.stdout.write('{}'); child.emit('close', 0, null);
  await pending;
  assert.equal(runner.busy, false);
});

test('launch errors release the command guard and logs remain bounded/redacted', async () => {
  const launch: Spawn = () => {
    const child = new Child();
    queueMicrotask(() => child.emit('error', new Error('ENOENT')));
    return child as unknown as ReturnType<Spawn>;
  };
  const runner = new Runner(() => {}, launch);
  await assert.rejects(runner.run(fixture, fixtureSettings, process.platform, 'summarize'), /Cannot launch pipeline/);
  assert.equal(runner.busy, false); assert.equal(runner.snapshot.status, 'failed');
  for (let i = 0; i < 30; i++) runner.log('password=private', 20);
  assert.equal(runner.snapshot.logs.length, 20);
  assert.ok(!runner.snapshot.logs.join('').includes('private'));
});

test('WSL helper captures error exits, missing executable, and bounded output', async () => {
  const command = { executable: 'wsl.exe', args: [], options: { shell: false } };
  await assert.rejects(capture(command, (() => { throw new Error('ENOENT'); }) as Spawn), /ENOENT/);
  const launch = (error: boolean): Spawn => () => {
    const child = new Child();
    queueMicrotask(() => {
      if (error) child.emit('error', new Error('WSL unavailable'));
      else child.stdout.write('x'.repeat(100));
      child.emit('close', 1, null);
    });
    return child as unknown as ReturnType<Spawn>;
  };
  await assert.rejects(capture(command, launch(true)), /WSL unavailable/);
  await assert.rejects(capture(command, launch(false), 32), /too much output/);
});

test('all commands register; no process runs before workspace readiness', async () => {
  const plugin = new Plugin();
  const actions: string[] = [];
  plugin.execute = async action => { actions.push(action); return undefined; };
  await plugin.onload();
  assert.deepEqual(plugin.commands.map(command => command.name), COMMANDS.map(command => command[1]));
  assert.deepEqual(actions, []);
  for (const id of ['summarize', 'links', 'tidy', 'status', 'doctor']) plugin.commands.find(command => command.id === id)!.callback();
  assert.deepEqual(actions, ['summarize', 'links', 'tidy', 'status', 'doctor']);
  plugin.onunload();
});

test('startup disabled performs status only; enabled runs bounded incremental startup once ready', async () => {
  for (const enabled of [false, true]) {
    const plugin = new Plugin(); plugin.stored = { startupSync: enabled };
    const actions: string[] = [];
    plugin.execute = async action => { actions.push(action); return undefined; };
    await plugin.onload(); assert.deepEqual(actions, []);
    await plugin.ready();
    await plugin.ready();
    assert.deepEqual(actions, [enabled ? 'startup' : 'status']);
    assert.deepEqual(ACTION_ARGS.startup, ['sync', '--stage', 'summaries', '--startup']);
    assert.ok(!ACTION_ARGS.startup.includes('--full' as never));
    plugin.onunload();
  }
});

test('startup is skipped after unload or when a command is active', async () => {
  const plugin = new Plugin(); plugin.stored = { startupSync: true };
  let runs = 0; plugin.execute = async () => { runs++; return undefined; };
  await plugin.onload(); plugin.runner.busy = true; await plugin.ready();
  assert.equal(runs, 0);
  plugin.runner.busy = false; plugin.onunload(); await plugin.ready(); assert.equal(runs, 0);
});

test('redoing everything requires confirmation and cancel launches nothing', async () => {
  const plugin = new Plugin(); await plugin.onload(); Modal.opened = [];
  const runs: unknown[] = [];
  plugin.execute = async (action, _quiet, selection) => { runs.push([action, selection?.syncOptions]); return undefined; };
  const options = { operation: 'summarize', full: true, dryRun: false, retry: false, background: false, provider: '' } as const;
  plugin.runSync(options);
  assert.equal(Modal.opened.length, 1); assert.deepEqual(runs, []);
  const modal = Modal.opened[0];
  assert.ok(modal.contentEl.children.some(child => child.text.includes('draft for your review')));
  tree(modal.contentEl).find(child => child.text === 'Cancel')!.events.get('click')!();
  assert.deepEqual(runs, []);
  plugin.runSync(options);
  tree(Modal.opened[1].contentEl).find(child => child.text === 'Continue')!.events.get('click')!();
  assert.deepEqual(runs, [['run', options]]);
  // Incremental operations start at once.
  plugin.request('links');
  assert.equal(Modal.opened.length, 2); assert.deepEqual(runs.at(-1), ['links', undefined]);
  plugin.onunload();
});

test('apply previews exact Python changes before confirmation and never approves or deletes in TypeScript', async () => {
  const plugin = new Plugin(); await plugin.onload(); Modal.opened = [];
  const actions: string[] = [];
  const selections: unknown[] = [];
  plugin.execute = async (action, _quiet, selection) => {
    actions.push(action); plugin.runner.snapshot.status = 'completed';
    selections.push(selection);
    return { can_apply: true, selected_ids: ['a'.repeat(24)], plan_token: 'b'.repeat(64), changes: ['Literature/SYNTHETIC.md'],
      diffs: { 'Literature/SYNTHETIC.md': '-removed content' }, destructive: true, impact_previews: [{ decision: 'delete', note: 'Literature/SYNTHETIC.md' }] };
  };
  await plugin.previewReviews(['a'.repeat(24)]);
  assert.deepEqual(actions, ['preview']);
  assert.deepEqual(ACTION_ARGS.preview, ['apply', '--dry-run']);
  assert.ok(tree(Modal.opened[0].contentEl).some(child => child.text.includes('Literature/SYNTHETIC.md')));
  assert.ok(tree(Modal.opened[0].contentEl).some(child => child.text === 'Includes deletion'));
  tree(Modal.opened[0].contentEl).find(child => child.text === 'Apply selected reviews')!.events.get('click')!();
  assert.deepEqual(actions, ['preview', 'apply']);
  assert.deepEqual(selections, [{ proposalIds: ['a'.repeat(24)] }, { proposalIds: ['a'.repeat(24)], planToken: 'b'.repeat(64) }]);
  assert.deepEqual(ACTION_ARGS.apply, ['apply']); plugin.onunload();
});

test('failed apply preview cannot launch actual apply', async () => {
  const plugin = new Plugin(); await plugin.onload(); Modal.opened = [];
  plugin.execute = async () => { plugin.runner.snapshot.status = 'failed'; return undefined; };
  await plugin.previewReviews(['a'.repeat(24)]); assert.equal(Modal.opened.length, 0); plugin.onunload();
});

test('large apply previews show each file and its full diff before applying selected reviews', async () => {
  const plugin = new Plugin(); await plugin.onload(); Modal.opened = [];
  const actions: { action: string; selection: unknown }[] = [];
  const ids = ['a'.repeat(24), 'b'.repeat(24)];
  const files = ['My Work/manuscript.md', 'Concepts/definition.md'];
  const large = '+' + 'x'.repeat(100000) + 'end of diff';
  plugin.execute = async (action, _quiet, selection) => {
    actions.push({ action, selection });
    plugin.runner.snapshot.status = 'completed';
    return { can_apply: true, selected_ids: ids, plan_token: 'c'.repeat(64), changes: files,
      diffs: { [files[0]]: large, [files[1]]: '+New concept definition' } };
  };
  await plugin.previewReviews(ids);
  assert.equal(Modal.opened.length, 1);
  const elements = tree(Modal.opened[0].contentEl);
  for (const file of files) assert.ok(elements.some(node => node.text === file));
  assert.ok(elements.some(node => node.text === large));
  assert.ok(elements.some(node => node.text === '+New concept definition'));
  assert.deepEqual(actions.map(call => call.action), ['preview']);
  elements.find(node => node.text === 'Apply selected reviews')!.events.get('click')!();
  assert.deepEqual(actions[1], { action: 'apply', selection: { proposalIds: ids, planToken: 'c'.repeat(64) } });
  plugin.onunload();
});

test('preview missing a diff for an affected file cannot apply', async () => {
  const plugin = new Plugin(); await plugin.onload(); Modal.opened = [];
  plugin.execute = async () => {
    plugin.runner.snapshot.status = 'completed';
    return { can_apply: true, selected_ids: ['a'.repeat(24)], plan_token: 'b'.repeat(64),
      changes: ['Concepts/missing.md'], diffs: {} };
  };
  await plugin.previewReviews(['a'.repeat(24)]); assert.equal(Modal.opened.length, 0); plugin.onunload();
});

test('review refresh opens its new pending file without synchronization or apply', async () => {
  const plugin = new Plugin(); await plugin.onload(); Modal.opened = [];
  const id = 'd'.repeat(24), target = 'Reviews/Links/new.md';
  plugin.app.files = [new TFile(target)];
  const actions: unknown[] = [];
  plugin.execute = async (action, _quiet, selection) => {
    actions.push({ action, selection }); return { path: target, status: 'pending' };
  };
  await plugin.refreshReview(id);
  assert.deepEqual(actions, [{ action: 'refresh', selection: { id } }]);
  assert.deepEqual(plugin.app.opened, [target]);
  plugin.onunload();
});

test('refresh of an existing relationship opens its source and keeps the closed review in history', async () => {
  const plugin = new Plugin(); await plugin.onload(); Modal.opened = []; Notice.messages = [];
  const source = 'Literature/existing.md', review = 'Reviews/Links/closed.md';
  plugin.app.files = [new TFile(source), new TFile(review)];
  plugin.app.metadataCache.getFileCache = file => ({ frontmatter: { status: 'pending', ...(file.path === review ? { resolved: 'already_represented' } : {}) } });
  const actions: string[] = [];
  plugin.execute = async action => {
    if (action === 'history') return { history: [{ id: 'a'.repeat(24), path: '.pipeline/review_history/resolved/closed.md', decision: 'pending', outcome: 'resolved' }] };
    actions.push(action); return { outcome: 'already_represented', path: source, message: 'Existing relationship; review moved to history.' };
  };
  await plugin.refreshReview('a'.repeat(24));
  assert.deepEqual(actions, ['refresh']);
  assert.deepEqual(plugin.app.opened, [source]);
  assert.ok(Notice.messages.some(message => message.includes('moved to history')));
  type Picker = { getSuggestions(query: string): TFile[]; getSuggestionText(file: TFile): string };
  plugin.openReviews();
  assert.deepEqual((Modal.opened[0] as unknown as Picker).getSuggestions(''), []);
  await plugin.openReviews(true);
  const history = Modal.opened[1] as unknown as Picker;
  assert.deepEqual(history.getSuggestions('').map(file => file.path), ['.pipeline/review_history/resolved/closed.md']);
  plugin.onunload();
});

test('refresh retains alternative definitions and opens readiness without starting inference', async () => {
  const plugin = new Plugin(); await plugin.onload(); Notice.messages = [];
  const actions: string[] = [];
  plugin.execute = async action => {
    actions.push(action); return { outcome: 'concept_comparison_needed', message: 'Compare the definition text.' };
  };
  const opened: unknown[] = [];
  plugin.openReviewCenter = async (tab?: string) => { opened.push(tab); };
  await plugin.refreshReview('b'.repeat(24));
  assert.deepEqual(actions, ['refresh']);
  assert.deepEqual(opened, ['concepts']);
  assert.ok(Notice.messages.includes('Compare the definition text.'));
  plugin.onunload();
});

test('selected IDs, preview tokens and concept paths are literal validated arguments', async () => {
  const id = 'e'.repeat(24), token = 'f'.repeat(64);
  const command = await prepare('/synthetic-vault', native, 'linux', 'apply', neverSpawn, noCheck, { proposalIds: [id], planToken: token });
  assert.deepEqual(command.args.slice(-4), ['--proposal', id, '--plan-token', token]);
  const paths = ['Concepts/A $variable; name.md', 'Concepts/B.md'];
  const comparison = await prepare('/synthetic-vault', native, 'linux', 'consolidate', neverSpawn, noCheck, { memberPaths: paths });
  assert.deepEqual(comparison.args.slice(-4), ['--member', paths[0], '--member', paths[1]]);
  assert.equal(comparison.options.shell, false);
  await assert.rejects(prepare('/synthetic-vault', native, 'linux', 'apply', neverSpawn, noCheck, { proposalIds: ['--full'] }), /valid approved/);
  await assert.rejects(prepare('/synthetic-vault', native, 'linux', 'refresh', neverSpawn, noCheck, { id: '../private' }), /valid review/);
  await assert.rejects(prepare('/synthetic-vault', native, 'linux', 'consolidate', neverSpawn, noCheck, { memberPaths: ['Concepts/../private.md', paths[1]] }), /distinct concept/);
});

test('unrelated review metadata does not make a small selected preview too large', async () => {
  const plugin = new Plugin(); await plugin.onload(); Modal.opened = [];
  const id = 'a'.repeat(24);
  plugin.execute = async () => {
    plugin.runner.snapshot.status = 'completed';
    return { can_apply: true, selected_ids: [id], plan_token: 'b'.repeat(64), changes: ['Concepts/selected.md'],
      diffs: { 'Concepts/selected.md': '+A selected definition.' },
      readiness: { items: [{ id, path: 'Reviews/Links/selected.md' }, { id: 'c'.repeat(24), path: 'Reviews/Links/other.md', reason: 'x'.repeat(40000) }] } };
  };
  await plugin.previewReviews([id]);
  assert.equal(Modal.opened.length, 1);
  const report = tree(Modal.opened[0].contentEl).filter(el => el.cls === 'research-vault-diagnostic').map(el => el.text).join('\n');
  assert.ok(report.includes('+A selected definition.'));
  assert.ok(!report.includes('Reviews/Links/other.md'));
  assert.ok(!report.includes('plan_token'));
  plugin.onunload();
});

test('pipeline errors notify even when completion notifications are disabled', async () => {
  const plugin = new Plugin(); await plugin.onload(); Notice.messages = [];
  plugin.settings.notifications = false;
  plugin.runner.run = async () => { plugin.runner.snapshot.status = 'failed'; return { blocking_errors: ['Synthetic missing agent'] }; };
  await plugin.execute('doctor', true);
  assert.ok(Notice.messages.some(message => message.includes('failed')));
  plugin.onunload();
});

test('a failed status command is not masked by an older successful report', async () => {
  const plugin = new Plugin(); await plugin.onload();
  plugin.runner.run = async () => {
    plugin.runner.snapshot.status = 'failed';
    return { last_report: { complete: true } };
  };
  await plugin.execute('status'); assert.equal(plugin.runner.snapshot.status, 'failed'); plugin.onunload();
});

test('Python lock errors propagate without retrying expensive work', async () => {
  let launches = 0;
  const launch: Spawn = () => {
    launches++;
    const child = new Child();
    queueMicrotask(() => {
      child.stderr.write('research-vault: Another pipeline run holds the vault lock\n');
      child.emit('close', 1, null);
    });
    return child as unknown as ReturnType<Spawn>;
  };
  const runner = new Runner(() => {}, launch);
  await runner.run(fixture, fixtureSettings, process.platform, 'summarize');
  assert.equal(launches, 1); assert.equal(runner.snapshot.status, 'failed');
  assert.ok(runner.snapshot.diagnostics.some(line => line.includes('vault lock')));
});

test('post-sync status refresh preserves incomplete status while updating Python review counts', async () => {
  const plugin = new Plugin(); await plugin.onload();
  const actions: string[] = [];
  plugin.runner.run = async (_vault, _settings, _platform, action) => {
    actions.push(action);
    plugin.runner.snapshot.status = action === 'summarize' ? 'incomplete' : 'completed';
    if (action === 'status') return { pending: { link: 2 }, last_success: 'earlier', progress: { stage: 'incomplete', processed: 2 } };
    return { complete: false };
  };
  await plugin.execute('summarize');
  assert.deepEqual(actions, ['summarize', 'status']); assert.equal(plugin.runner.snapshot.status, 'incomplete');
  assert.equal(plugin.runner.snapshot.pending?.link, 2); assert.equal(plugin.runner.snapshot.lastSuccess, 'earlier');
  plugin.onunload();
});

test('dashboard and review navigation open existing files without modifying notes', async () => {
  const plugin = new Plugin(); await plugin.onload();
  plugin.app.files = [new TFile('Home.md'), new TFile('Reviews/Links/synthetic.md'), new TFile('My Notes/private.md')];
  await plugin.openDashboard(); assert.deepEqual(plugin.app.opened, ['Home.md']);
  Modal.opened = []; plugin.openReviews();
  const picker = Modal.opened[0] as unknown as { getSuggestions(query: string): TFile[]; onChooseSuggestion(file: TFile): void };
  assert.deepEqual(picker.getSuggestions('').map(file => file.path), ['Reviews/Links/synthetic.md']);
  picker.onChooseSuggestion(plugin.app.files[1]);
  assert.equal(plugin.app.opened[1], 'Reviews/Links/synthetic.md'); plugin.onunload();
});

test('active queue retains unapplied approvals and history is read through Python', async () => {
  const plugin = new Plugin(); await plugin.onload(); Modal.opened = [];
  const statuses: Record<string, string> = {
    'Reviews/Links/pending.md': 'pending', 'Reviews/Links/blocked.md': 'approved',
    'Reviews/Revisions/rejected.md': 'rejected', 'My Notes/personal.md': 'pending',
  };
  plugin.app.files = Object.keys(statuses).map(name => new TFile(name));
  plugin.app.metadataCache.getFileCache = file => ({ frontmatter: { status: statuses[file.path] } });
  await plugin.openReviews();
  type Picker = { getSuggestions(query: string): { path: string; id: string }[]; onChooseSuggestion(record: unknown): void };
  const queue = Modal.opened[0] as unknown as Picker;
  assert.deepEqual(queue.getSuggestions('').map(file => file.path), ['Reviews/Links/blocked.md', 'Reviews/Links/pending.md']);
  const id = 'a'.repeat(24), archive = '.pipeline/review_history/rejected/' + id + '.md';
  const calls: unknown[] = [];
  plugin.execute = async (action, _quiet, selection) => {
    calls.push({ action, selection });
    return selection?.id ? { markdown: 'Original rejected scientific proposal', record: { id, outcome: 'rejected' } } : { history: [{ id, path: archive, decision: 'rejected', outcome: 'rejected' }] };
  };
  await plugin.openReviews(true);
  const history = Modal.opened[1] as unknown as Picker;
  assert.deepEqual(history.getSuggestions('').map(record => record.path), [archive]);
  await plugin.openArchivedReview(id);
  assert.deepEqual(calls, [{ action: 'history', selection: undefined }, { action: 'history', selection: { id } }]);
  assert.ok(Modal.opened[2].contentEl.children.some(child => child.text.includes('Original rejected scientific proposal')));
  assert.deepEqual(plugin.app.opened, []);
  plugin.onunload();
});

test('sidebar renders status, counters, review counts, diagnostics and disabled controls', async () => {
  const plugin = new Plugin(); await plugin.onload();
  plugin.runner.busy = true;
  plugin.runner.snapshot = {
    status: 'incomplete', stage: 'reasoning', processed: 3, remaining: 2, failed: 1, skipped: 1,
    cacheHits: 8, pending: { link: 2, removal: 1, revision: 4 }, lastSuccess: 'earlier',
    logs: ['Synthetic warning'], diagnostics: ['Source incomplete'],
  };
  const view = new ResearchView(new WorkspaceLeaf(), plugin); view.render();
  const walk = (el: Element): Element[] => [el, ...el.children.flatMap(walk)];
  const elements = walk(view.contentEl);
  assert.ok(elements.some(el => el.text === 'Status: incomplete'));
  assert.ok(elements.some(el => el.text === 'Pending removals'));
  assert.ok(elements.some(el => el.text === 'Source incomplete'));
  assert.ok(elements.find(el => el.text === 'Summarize')?.disabled);
  plugin.onunload();
});

test('bundled distribution contains no settings and matches build inputs', async () => {
  const source = JSON.parse(await readFile('manifest.json', 'utf8'));
  const bundled = JSON.parse(await readFile('../.obsidian/plugins/research-vault/manifest.json', 'utf8'));
  assert.deepEqual(source, bundled); assert.equal(bundled.isDesktopOnly, true);
  const generated = await readFile('../.obsidian/plugins/research-vault/main.js', 'utf8');
  assert.ok(generated.includes('Generated from obsidian-plugin/src'));
  assert.ok(!generated.includes('shell: true'));
  assert.ok(generated.includes('".pipeline", "cancel"')); // Only per-run cancellation markers are removed.
  assert.ok(!generated.includes('.vault.delete('));
});

test('interrupt uses a per-run marker, preserves the child for cleanup, and ends failed', async () => {
  let child: Child | undefined;
  let launchedArgs: string[] = [];
  const launch: Spawn = (_command, args) => {
    launchedArgs = args; child = new Child();
    return child as unknown as ReturnType<Spawn>;
  };
  const runner = new Runner(() => {}, launch);
  const pending = runner.run(fixture, fixtureSettings, process.platform, 'summarize');
  while (!child) await new Promise(resolve => setImmediate(resolve));
  const index = launchedArgs.indexOf('--control-id');
  assert.ok(index > 0);
  const id = launchedArgs[index + 1];
  assert.match(id, /^[a-f0-9]{32}$/);
  assert.equal(runner.canInterrupt, true);
  await runner.interrupt();
  assert.equal(await readFile(path.join(fixture, '.pipeline/cancel', id), 'utf8'), 'interrupt\n');
  assert.equal(child.killed, false);
  assert.equal(runner.canInterrupt, false);
  child.stdout.write(JSON.stringify({ status: 'failed', complete: false, error: 'Synchronization interrupted' }));
  child.emit('close', 130, null);
  await pending;
  assert.equal(runner.snapshot.status, 'failed');
  assert.equal(runner.busy, false);
  await assert.rejects(readFile(path.join(fixture, '.pipeline/cancel', id)), /ENOENT/);
});

test('dry-run sidebar control and interrupt command are available; only sync can be interrupted', async () => {
  const plugin = new Plugin(); await plugin.onload();
  const view = new ResearchView(new WorkspaceLeaf(), plugin); view.render();
  const controls = (view.contentEl as unknown as Element).children.find(child => child.cls === 'research-vault-controls')!;
  assert.ok(controls.children.some(child => child.text === 'Run Options'));
  assert.ok(controls.children.find(child => child.text === 'Interrupt')?.disabled);
  assert.ok(plugin.commands.some(command => command.id === 'interrupt'));
  let child: Child | undefined;
  const runner = new Runner(() => {}, (() => { child = new Child(); return child; }) as unknown as Spawn);
  const pending = runner.run(fixture, fixtureSettings, process.platform, 'apply');
  while (!child) await new Promise(resolve => setImmediate(resolve));
  assert.equal(runner.canInterrupt, false);
  await runner.interrupt();
  child.stdout.write('{}'); child.emit('close', 0, null); await pending;
  plugin.onunload();
});

test('the sidebar keeps its scroll position when progress redraws it', async () => {
  const plugin = new Plugin(); await plugin.onload();
  const view = new ResearchView(new WorkspaceLeaf(), plugin); view.render();
  const content = view.contentEl as unknown as Element;
  content.scrollTop = 250;
  view.render();
  assert.equal(content.scrollTop, 250);
  plugin.onunload();
});

test('technical completion, source limitations and interruption have distinct presentation', () => {
  assert.equal(outcome(2, { status: 'completed_with_limitations', technical_complete: true, complete: false }), 'completed');
  assert.equal(outcome(0, { status: 'failed', complete: true }), 'failed');
  const snapshot: Snapshot = { status: 'completed', stage: '', logs: [], diagnostics: [] };
  statusDetails(snapshot, { status: 'completed_reviews_pending', pending: { link: 1 } });
  assert.equal(snapshot.syncStatus, 'completed_reviews_pending');
});


const tree = (node: Element): Element[] => [node, ...node.children.flatMap(tree)];
const pickerReport = (): Record<string, unknown> => ({
  plan_token: 'a'.repeat(64), defaults: {}, agents: {}, default_provider: 'codex', provider_defaults: {},
  providers: {
    codex: { authenticated: true, message: 'Signed in', models: [{ id: 'precise-model', label: 'Precise', reasoning_efforts: ['low', 'high'], source: 'local metadata' }, { id: 'light-model', reasoning_efforts: ['low'], source: 'local metadata' }] },
    claude: { authenticated: true, message: 'Signed in', models: [{ id: 'sonnet', label: 'Sonnet', reasoning_efforts: ['low', 'medium', 'high'], source: 'alias' }] },
  },
});
const agentSection = (root: Element, role: string): Element => tree(root).find(node => node.children[0]?.text === role)!;
const field = (root: Element, label: string): Element => {
  const all = tree(root); const index = all.findIndex(node => node.text === label);
  return all.slice(index + 1).find(node => node.events.has('change'))!;
};
const choose = (root: Element, label: string, value: string): void => { const input = field(root, label); input.value = value; input.events.get('change')!(); };

test('agent settings editor stages dependent provider/model/intensity overrides until explicit save', async () => {
  const plugin = new Plugin(); await plugin.onload();
  let captured: Record<string, unknown> | undefined;
  const modal = new AgentSettingsModal(plugin.app, pickerReport(), async request => { captured = request; return true; });
  modal.open();
  choose(agentSection(modal.contentEl, 'linking'), 'Provider', 'claude');
  choose(agentSection(modal.contentEl, 'linking'), 'Model', 'sonnet');
  const section = agentSection(modal.contentEl, 'linking');
  assert.deepEqual(Object.keys(field(section, 'Reasoning intensity').options), ['', '__provider_default__', 'low', 'medium', 'high']);
  choose(section, 'Reasoning intensity', 'high');
  choose(agentSection(modal.contentEl, 'linking'), 'Maximum attempts', '4');
  choose(agentSection(modal.contentEl, 'linking'), 'Rate-limit retry delay (seconds)', '120');
  assert.equal(captured, undefined);
  await tree(modal.contentEl).find(node => node.text === 'Save agent settings')!.events.get('click')!();
  assert.deepEqual((captured!.agents as Record<string, unknown>).linking, { provider: 'claude', model: 'sonnet', reasoning_effort: 'high', retry_policy: {max_attempts: 4, retry_after_seconds: 120} });
  assert.equal(captured!.plan_token, 'a'.repeat(64));
  assert.ok(!('consolidation' in (captured!.agents as object)));
  plugin.onunload();
});

// A window as Obsidian shows it: the content sits in a frame that scrolls.
const framed = (content: Element): Element => { const frame = new Element(); content.parentElement = frame; return frame; };

test('agent settings keep their scroll position and open sections when a choice rebuilds them', async () => {
  const plugin = new Plugin(); await plugin.onload();
  const modal = new AgentSettingsModal(plugin.app, pickerReport(), async () => true);
  const frame = framed(modal.contentEl as unknown as Element);
  modal.open();
  frame.scrollTop = 900;
  const limits = () => tree(agentSection(modal.contentEl, 'linking')).find(node => node.children[0]?.text === 'Limits, timeout and retries')!;
  const global = () => tree(modal.contentEl).find(node => node.children[0]?.text === 'Global model and advanced defaults')!;
  for (const details of [limits(), global()]) { details.open = true; details.events.get('toggle')!(); }
  choose(agentSection(modal.contentEl, 'linking'), 'Provider', 'claude');
  choose(global(), 'Model', 'precise-model');
  assert.equal(frame.scrollTop, 900);
  assert.ok(limits().open && global().open);
  // Other agents' sections stay as they were.
  assert.equal(tree(agentSection(modal.contentEl, 'synthesis')).find(node => node.children[0]?.text === 'Limits, timeout and retries')!.open, false);
  // The same editor in the settings tab keeps the tab's scroll position too.
  const pane = new Element(), host = pane.createDiv();
  new AgentSettingsEditor(host as unknown as HTMLElement, pickerReport(), async () => true);
  pane.scrollTop = 400;
  choose(agentSection(host, 'linking'), 'Provider', 'claude');
  assert.equal(pane.scrollTop, 400);
  plugin.onunload();
});

test('timeout recovery opens the failed agent and confirms the persisted timeout without syncing', async () => {
  const plugin = new Plugin();
  const snapshot = plugin.runner.snapshot;
  statusDetails(snapshot, { last_report: { inference_metadata: [
    { error_type: 'inference_timeout', role: 'manuscript' },
    { error_type: 'inference_timeout', role: 'manuscript' },
    { error_type: 'inference_timeout', role: 'literature', evaluation_only: true },
  ] } });
  assert.deepEqual(snapshot.timeoutAgents, ['manuscript']);
  const view = new ResearchView(new WorkspaceLeaf(), plugin);
  const calls: string[] = [];
  const report = { ...pickerReport(), agents: { manuscript: { reasoning_effort: 'high' }, linking: 'claude' },
    resolved_agents: { manuscript: { provider: 'codex', timeout_seconds: 600 } } };
  plugin.execute = async action => { calls.push(action); snapshot.status = 'completed'; return report; };
  plugin.saveAgentConfiguration = async request => {
    calls.push('saveAgentSettings');
    assert.deepEqual(request.agents, { manuscript: { reasoning_effort: 'high', timeout_seconds: 1800 }, linking: 'claude' });
    return { ...report, resolved_agents: { manuscript: { provider: 'codex', timeout_seconds: 1800 } } };
  };
  view.render();
  await tree(view.contentEl).find(node => node.text === 'Adjust manuscript timeout')!.events.get('click')!();
  const modal = Modal.opened.at(-1);
  assert.ok(modal instanceof AgentTimeoutModal);
  const root = modal.contentEl;
  assert.equal(field(root, 'Timeout in seconds').value, '600');
  choose(root, 'Timeout in seconds', '1800');
  await tree(root).find(node => node.text === 'Save timeout')!.events.get('click')!();
  assert.deepEqual(calls, ['agentSettings', 'saveAgentSettings']);
  assert.ok(Notice.messages.at(-1)?.includes('1800 seconds'));
});

test('provider switch updates model list and never transfers the previous model or effort', async () => {
  const plugin = new Plugin(); await plugin.onload();
  const modal = new AgentSettingsModal(plugin.app, pickerReport(), async () => true); modal.open();
  choose(agentSection(modal.contentEl, 'linking'), 'Model', 'precise-model');
  choose(agentSection(modal.contentEl, 'linking'), 'Reasoning intensity', 'high');
  choose(agentSection(modal.contentEl, 'linking'), 'Provider', 'claude');
  const section = agentSection(modal.contentEl, 'linking');
  assert.ok(field(section, 'Model').options.sonnet);
  assert.ok(!field(section, 'Model').options['precise-model']);
  // The agent returns to Inherit, so the new provider's recommendation applies.
  assert.equal(field(section, 'Model').value, '');
  assert.equal(field(section, 'Reasoning intensity').value, '');
  plugin.onunload();
});

test('signed out providers cannot be selected and their current model selectors stay disabled', async () => {
  const plugin = new Plugin(); await plugin.onload();
  const report = pickerReport(); (report.providers as Record<string, {authenticated:boolean}>).claude.authenticated = false;
  report.agents = { linking: { provider: 'claude', model: 'sonnet' } };
  const modal = new AgentSettingsModal(plugin.app, report, async () => true); modal.open();
  assert.equal(field(agentSection(modal.contentEl, 'literature'), 'Provider').optionDisabled.claude, true);
  assert.equal(field(agentSection(modal.contentEl, 'linking'), 'Model').disabled, true);
  choose(agentSection(modal.contentEl, 'literature'), 'Provider', 'claude');
  assert.equal(field(agentSection(modal.contentEl, 'literature'), 'Model').disabled, false);
  assert.ok(!field(agentSection(modal.contentEl, 'literature'), 'Model').options.sonnet);
  plugin.onunload();
});

test('model changes filter intensities and preserve unsupported saved values visibly', async () => {
  const plugin = new Plugin(); await plugin.onload();
  const modal = new AgentSettingsModal(plugin.app, pickerReport(), async () => true); modal.open();
  choose(agentSection(modal.contentEl, 'linking'), 'Model', 'precise-model');
  choose(agentSection(modal.contentEl, 'linking'), 'Reasoning intensity', 'high');
  choose(agentSection(modal.contentEl, 'linking'), 'Model', 'light-model');
  const intensity = field(agentSection(modal.contentEl, 'linking'), 'Reasoning intensity');
  assert.ok(intensity.options.high.includes('saved'));
  assert.equal(intensity.optionDisabled.high, true);
  assert.equal(intensity.value, 'high');
  assert.ok(!intensity.options.medium && !intensity.options.max);
  plugin.onunload();
});

test('plugin settings load agent selectors inline without opening another modal', async () => {
  const plugin = new Plugin(); await plugin.onload();
  plugin.execute = async () => pickerReport();
  const tab = new ResearchSettingTab(plugin.app, plugin); tab.display();
  const modals = Modal.opened.length;
  await tree(tab.containerEl).find(node => node.text === 'Load agent settings')!.events.get('click')!();
  assert.ok(agentSection(tab.containerEl, 'literature'));
  assert.ok(agentSection(tab.containerEl, 'consolidation'));
  assert.equal(Modal.opened.length, modals);
  plugin.onunload();
});

test('refreshing login preserves staged choices and inline save refreshes the concurrency token', async () => {
  const plugin = new Plugin(); await plugin.onload();
  const root = new Element(); let saved: Record<string, unknown> | undefined;
  const editor = new AgentSettingsEditor(root as unknown as HTMLElement, pickerReport(), async request => { saved = request; return { ...pickerReport(), ...request, plan_token: 'b'.repeat(64) }; }, async () => pickerReport());
  choose(agentSection(root, 'linking'), 'Model', 'precise-model');
  await tree(root).find(node => node.text === 'Refresh login and models')!.events.get('click')!();
  assert.equal(field(agentSection(root, 'linking'), 'Model').value, 'precise-model');
  await tree(root).find(node => node.text === 'Save agent settings')!.events.get('click')!();
  await tree(root).find(node => node.text === 'Save agent settings')!.events.get('click')!();
  assert.equal(saved!.plan_token, 'b'.repeat(64));
  assert.ok(editor);
  plugin.onunload();
});

test('settings CLI arguments accept only a private request ID, never model text as command arguments', async () => {
  const id = 'b'.repeat(32);
  const command = await prepare('/vault', native, 'linux', 'saveAgentSettings', neverSpawn, noCheck, { settingsRequestId: id });
  assert.deepEqual(command.args.slice(-4), ['settings', 'save', '--request-id', id]);
  await assert.rejects(prepare('/vault', native, 'linux', 'saveAgentSettings', neverSpawn, noCheck, { settingsRequestId: '../bad' }), /Invalid agent settings/);
});

test('run options send only supported flags and reject detached dry runs', async () => {
  const options = { operation: 'links', full: true, retry: true, background: true, dryRun: false, provider: 'claude' } as const;
  const command = await prepare('/vault', native, 'linux', 'run', neverSpawn, noCheck, { syncOptions: options });
  assert.deepEqual(command.args.slice(-8), ['sync', '--stage', 'links', '--full', '--retry', '--background', '--provider', 'claude']);
  await assert.rejects(prepare('/vault', native, 'linux', 'run', neverSpawn, noCheck, {
    syncOptions: { ...options, dryRun: true },
  }), /Background runs cannot be dry runs/);
  await assert.rejects(prepare('/vault', native, 'linux', 'summarize', neverSpawn, noCheck, { syncOptions: options }), /Invalid run options/);
  await assert.rejects(prepare('/vault', native, 'linux', 'run', neverSpawn, noCheck), /Choose an operation/);
  const again = await prepare('/vault', native, 'linux', 'summarize', neverSpawn, noCheck, { resummarize: ['PAPER001', 'draft-2026'] });
  assert.deepEqual(again.args.slice(-7), ['sync', '--stage', 'summaries', '--resummarize', 'PAPER001', '--resummarize', 'draft-2026']);
  await assert.rejects(prepare('/vault', native, 'linux', 'summarize', neverSpawn, noCheck, { resummarize: ['--full'] }), /re-summarize/);
  await assert.rejects(prepare('/vault', native, 'linux', 'links', neverSpawn, noCheck, { resummarize: ['PAPER001'] }), /re-summarize/);
});

test('project setup can list collections before config.yaml exists', async () => {
  const command = await prepare('/vault', native, 'linux', 'projectSettings', neverSpawn, async file => {
    assert.ok(!file.endsWith('config.yaml'));
  }, { library: 'groups/123' });
  assert.deepEqual(command.args.slice(-4), ['settings', 'project', '--library', 'groups/123']);
  await assert.rejects(prepare('/vault', native, 'linux', 'projectSettings', neverSpawn, noCheck, { library: '--help' }), /Enter a Zotero library/);
});

test('opening project setup, agent settings and status does not require config.yaml', async () => {
  const check = async (file: string) => { assert.ok(!file.endsWith('config.yaml')); };
  const setup = await prepare('/vault', native, 'linux', 'projectSettings', neverSpawn, check, { localSetup: true });
  assert.deepEqual(setup.args.slice(-3), ['settings', 'project', '--no-collections']);
  const literature = await prepare('/vault', native, 'linux', 'projectSettings', neverSpawn, check, { literature: true });
  assert.deepEqual(literature.args.slice(-3), ['settings', 'project', '--literature']);
  await assert.rejects(prepare('/vault', native, 'linux', 'status', neverSpawn, check, { literature: true }), /Invalid literature request/);
  await prepare('/vault', native, 'linux', 'agentSettings', neverSpawn, check);
  await prepare('/vault', native, 'linux', 'status', neverSpawn, check);
});

test('project setup stages a collection and personal work until Save', async () => {
  const plugin = new Plugin();
  let saved: Record<string, unknown> | undefined;
  const report = {
    plan_token: 'a'.repeat(64), zotero: { library: 'users/0', collection_key: '', include_subcollections: false },
    collection_library: 'users/0', collections: [{ key: 'COLLECT1', name: 'My Group / Papers' }],
    source_roots: [], works: [],
  };
  const modal = new ProjectSettingsModal(plugin.app, report, async () => report, async request => { saved = request; return report; });
  modal.open();
  const root = modal.contentEl;
  assert.equal(field(root, 'Collection').options.COLLECT1, 'My Group / Papers (COLLECT1)');
  choose(root, 'Collection', 'COLLECT1');
  choose(root, 'Authorized source folders', '/work sources\n');
  tree(root).find(node => node.text === 'Add work')!.events.get('click')!();
  choose(root, 'Work ID', 'work-1');
  choose(root, 'Title', 'Draft');
  choose(root, 'Source file', '/work sources/draft.tex');
  assert.equal(saved, undefined);
  await tree(root).find(node => node.text === 'Save project settings')!.events.get('click')!();
  assert.deepEqual(saved?.zotero, { library: 'users/0', collection_key: 'COLLECT1', include_subcollections: false });
  assert.deepEqual(saved?.source_roots, ['/work sources']);
  assert.deepEqual(saved?.works, [{ id: 'work-1', title: 'Draft', document_type: 'manuscript', status: 'draft', source_type: 'latex', source_path: '/work sources/draft.tex' }]);
});

test('project setup keeps its scroll position and collapsed works across rebuilds', () => {
  const plugin = new Plugin();
  const report = {
    plan_token: 'a'.repeat(64), zotero: { library: 'users/0', collection_key: '', include_subcollections: false },
    source_roots: [], works: [{ id: 'work-1', title: 'Draft', source_type: 'latex', source_path: 'a.tex' }],
  };
  const modal = new ProjectSettingsModal(plugin.app, report, async () => report, async () => report);
  const frame = framed(modal.contentEl as unknown as Element);
  modal.open();
  const work = () => tree(modal.contentEl).find(node => node.children[0]?.text === 'Draft')!;
  assert.equal(work().open, true);
  work().open = false; work().events.get('toggle')!();
  frame.scrollTop = 700;
  tree(modal.contentEl).find(node => node.text === 'Add work')!.events.get('click')!();
  assert.equal(frame.scrollTop, 700);
  assert.equal(work().open, false);
  assert.equal(tree(modal.contentEl).find(node => node.children[0]?.text === 'Work 2')!.open, true);
});

test('personal works save independently of an unconfigured collection', async () => {
  const plugin = new Plugin();
  let saved: Record<string, unknown> | undefined;
  const report = {
    plan_token: 'a'.repeat(64), zotero: { library: 'users/0', collection_key: 'REPLACE_ME', include_subcollections: false },
    source_roots: [], works: [],
  };
  const modal = new ProjectSettingsModal(plugin.app, report, async () => { throw new Error('Unexpected Zotero lookup'); },
    async request => { saved = request; return { ...report, plan_token: 'b'.repeat(64) }; });
  modal.open();
  const root = modal.contentEl;
  await tree(root).find(node => node.text === 'Save without collection')!.events.get('click')!();
  assert.deepEqual(saved, { plan_token: 'a'.repeat(64), source_roots: [], works: [] });
  await tree(root).find(node => node.text === 'Save without collection')!.events.get('click')!();
  assert.equal(saved?.plan_token, 'b'.repeat(64));
});

test('project setup chooses summary-only literature without rewriting unchanged choices', async () => {
  const plugin = new Plugin();
  let saved: Record<string, unknown> | undefined;
  const report = {
    plan_token: 'a'.repeat(64), zotero: { library: 'users/0', collection_key: 'COLLECT1', include_subcollections: false },
    source_roots: [], works: [], summary_only: ['NOTSYNC1', 'BOOK0001'], summary_only_tag: 'research-vault:summary-only',
    literature: [
      { key: 'BOOK0001', title: 'A Long Book', byline: 'Author, 2020', tagged: false, processed_as: 'summary_only' },
      { key: 'PAPER001', title: 'A Short Paper', byline: 'Other et al., 2024', tagged: false, processed_as: 'full' },
      { key: 'REVIEW01', title: 'Tagged Review', byline: '', tagged: true, processed_as: null },
    ],
  };
  const modal = new ProjectSettingsModal(plugin.app, report, async () => report,
    async request => { saved = request; return report; });
  modal.open();
  const root = modal.contentEl;
  const save = () => tree(root).find(node => node.text === 'Save without collection')!.events.get('click')!();
  assert.equal(field(root, 'Other summary-only keys').value, 'NOTSYNC1');
  assert.equal(field(root, 'A Long Book').value, 'summary');
  assert.equal(field(root, 'A Short Paper').value, 'full');
  const tagged = field(root, 'Tagged Review');
  assert.equal(tagged.value, 'summary'); assert.equal(tagged.disabled, true);
  // Without skipping in the report, there is nothing else to choose.
  assert.deepEqual(Object.keys(tagged.options), ['summary']);
  assert.deepEqual(Object.keys(field(root, 'A Short Paper').options), ['full', 'summary']);
  assert.ok(tree(root).some(node => node.text === 'Author, 2020 · BOOK0001 · currently summary-only'));
  await save();
  assert.deepEqual(saved?.summary_only, ['NOTSYNC1', 'BOOK0001']);
  // The filter rebuilds only the list; choices made before filtering survive it.
  choose(root, 'A Short Paper', 'summary');
  choose(root, 'Filter', 'long');
  assert.ok(!tree(root).some(node => node.text === 'A Short Paper'));
  choose(root, 'A Long Book', 'full');
  choose(root, 'Other summary-only keys', 'NOTSYNC1\nNEWKEY01');
  await save();
  assert.deepEqual(saved?.summary_only, ['NOTSYNC1', 'PAPER001', 'NEWKEY01']);
  choose(root, 'Other summary-only keys', 'not-a-key');
  saved = undefined; Notice.messages = [];
  await save();
  assert.equal(saved, undefined);
  assert.match(Notice.messages.at(-1)!, /not-a-key is not a Zotero item key/);
});

test('project setup lists the Zotero collection once read and keeps choices outside it', async () => {
  const plugin = new Plugin();
  const report = {
    plan_token: 'a'.repeat(64), zotero: { library: 'users/0', collection_key: 'COLLECT1', include_subcollections: false },
    source_roots: [], works: [], summary_only: ['GONE0001', 'LATER001'], summary_only_tag: 'research-vault:summary-only',
    literature: [{ key: 'GONE0001', title: 'Synced Earlier', byline: '', tagged: false, processed_as: 'full' }],
  };
  let release!: (value: Record<string, unknown>) => void;
  const loaded = new Promise<Record<string, unknown>>(resolve => { release = resolve; });
  const modal = new ProjectSettingsModal(plugin.app, report, async () => report, async () => report, () => loaded);
  modal.open();
  const root = modal.contentEl;
  assert.ok(tree(root).some(node => node.text === 'Reading the items of the Zotero collection…'));
  release({ literature_source: 'zotero', literature_error: null, literature: [
    { key: 'LATER001', title: 'Not Synced Yet', byline: 'Writer, 2021', tagged: false, processed_as: null },
  ] });
  await loaded; await new Promise(resolve => setImmediate(resolve));
  assert.equal(field(root, 'Not Synced Yet').value, 'summary');
  assert.ok(!tree(root).some(node => node.text === 'Synced Earlier'));
  assert.equal(field(root, 'Other summary-only keys').value, 'GONE0001');
  assert.ok(tree(root).some(node => node.text === 'Writer, 2021 · LATER001 · not processed yet'));

  const offline = new ProjectSettingsModal(plugin.app, report, async () => report, async () => report,
    async () => ({ literature_source: 'sync', literature_error: 'Zotero unavailable', literature: report.literature }));
  offline.open(); await new Promise(resolve => setImmediate(resolve));
  assert.ok(tree(offline.contentEl).some(node => node.text === 'Could not read the Zotero collection (Zotero unavailable). Showing the literature of the last sync.'));
  assert.equal(field(offline.contentEl, 'Synced Earlier').value, 'summary');
});

test('switching analyzed papers to summary-only saves only after confirmation', async () => {
  const plugin = new Plugin();
  const report = {
    plan_token: 'a'.repeat(64), zotero: { library: 'users/0', collection_key: 'REPLACE_ME', include_subcollections: false },
    source_roots: [], works: [], summary_only: [],
    literature: [{ key: 'PAPER001', title: 'Analyzed Paper', byline: '', tagged: false, processed_as: 'full' }],
  };
  const requests: Record<string, unknown>[] = [];
  const impact = { key: 'PAPER001', title: 'Analyzed Paper', note: 'Literature/p.md', incoming: ['My Notes/idea.md'], approved_links: 2, pending_links: 1, concepts: ['Entropy'] };
  const modal = new ProjectSettingsModal(plugin.app, report, async () => report, async request => {
    requests.push(request);
    return request.confirm_summary_only ? { ...report, plan_token: 'b'.repeat(64) } : { saved: false, confirm_summary_only: [impact] };
  });
  modal.open();
  const root = modal.contentEl;
  choose(root, 'Analyzed Paper', 'summary');
  const save = () => tree(root).find(node => node.text === 'Save without collection')!.events.get('click')!() as unknown as Promise<void>;
  const confirmation = async (label: string) => {
    Modal.opened = []; Notice.messages = [];
    const pending = save(); await new Promise(resolve => setImmediate(resolve));
    const dialog = Modal.opened.at(-1)!.contentEl;
    assert.ok(tree(dialog).some(node => node.text === 'Switch 1 analyzed paper to summary-only?'));
    for (const fact of ['1 note links to it: My Notes/idea.md', '2 approved relationships in its note.', '1 link review awaiting your decision.', 'Concepts found only in this paper: Entropy.']) {
      assert.ok(tree(dialog).some(node => node.text === fact), fact);
    }
    tree(dialog).find(node => node.text === label)!.events.get('click')!();
    await pending;
  };
  await confirmation('Cancel');
  assert.deepEqual(requests.map(request => request.confirm_summary_only), [undefined]);
  assert.deepEqual(Notice.messages, ['Nothing was saved.']);
  await confirmation('Switch to summary-only');
  assert.deepEqual(requests.slice(1).map(request => [request.summary_only, request.confirm_summary_only]),
    [[['PAPER001'], undefined], [['PAPER001'], ['PAPER001']]]);
  assert.deepEqual(Notice.messages, ['Saved. The Zotero collection was not changed.']);
});

test('project setup skips literature, confirming items that already have notes', async () => {
  const plugin = new Plugin();
  const requests: Record<string, unknown>[] = [];
  const report = {
    plan_token: 'a'.repeat(64), zotero: { library: 'users/0', collection_key: 'REPLACE_ME', include_subcollections: false },
    source_roots: [], works: [], summary_only: ['BOOK0001'], skip: ['OLDSKIP1'], summary_only_tag: 'research-vault:summary-only',
    literature: [
      { key: 'BOOK0001', title: 'A Long Book', byline: '', tagged: false, processed_as: 'summary_only' },
      { key: 'PAPER001', title: 'Analyzed Paper', byline: '', tagged: false, processed_as: 'full' },
      { key: 'NEWPAPER', title: 'Unread Paper', byline: '', tagged: false, processed_as: null },
      { key: 'REVIEW01', title: 'Tagged Review', byline: '', tagged: true, processed_as: null },
    ],
  };
  const modal = new ProjectSettingsModal(plugin.app, report, async () => report,
    async request => { requests.push(request); return { ...report, plan_token: 'b'.repeat(64) }; });
  modal.open();
  const root = modal.contentEl;
  // The save buttons sit in a footer that stays in view.
  const footer = tree(root).find(node => node.cls === 'research-vault-modal-footer')!;
  assert.ok(tree(footer).some(node => node.text === 'Save project settings'));
  assert.equal(field(root, 'Other skipped keys').value, 'OLDSKIP1');
  assert.deepEqual(Object.keys(field(root, 'Unread Paper').options), ['full', 'summary', 'skip']);
  const tagged = field(root, 'Tagged Review');
  assert.deepEqual(Object.keys(tagged.options), ['summary', 'skip']); assert.equal(tagged.disabled, false);
  // An item without a note is skipped without asking; summary-only and skip exclude each other.
  choose(root, 'Unread Paper', 'skip'); choose(root, 'A Long Book', 'skip'); choose(root, 'Tagged Review', 'skip');
  Modal.opened = []; Notice.messages = [];
  const save = () => tree(root).find(node => node.text === 'Save without collection')!.events.get('click')!() as unknown as Promise<void>;
  choose(root, 'A Long Book', 'summary');
  await save();
  assert.equal(Modal.opened.length, 0);
  assert.deepEqual([requests[0].summary_only, requests[0].skip], [['BOOK0001'], ['OLDSKIP1', 'NEWPAPER', 'REVIEW01']]);
  // Skipping an item that has a note asks first; Cancel saves nothing.
  choose(root, 'Analyzed Paper', 'skip');
  const confirmation = async (label: string) => {
    const pending = save(); await new Promise(resolve => setImmediate(resolve));
    const dialog = Modal.opened.at(-1)!.contentEl;
    assert.ok(tree(dialog).some(node => node.text === 'Skip 1 paper that has a note?'));
    assert.ok(tree(dialog).some(node => node.text === 'Analyzed Paper (PAPER001)'));
    tree(dialog).find(node => node.text === label)!.events.get('click')!();
    await pending;
  };
  Notice.messages = [];
  await confirmation('Cancel');
  assert.equal(requests.length, 1); assert.deepEqual(Notice.messages, ['Nothing was saved.']);
  await confirmation('Skip');
  assert.deepEqual(requests[1].skip, ['OLDSKIP1', 'NEWPAPER', 'REVIEW01', 'PAPER001']);
  // Once saved, the same choice no longer asks.
  const opened = Modal.opened.length;
  await save();
  assert.equal(Modal.opened.length, opened); assert.equal(requests.length, 3);
});

test('project setup shows OCR status and saves validated OCR settings', async () => {
  const plugin = new Plugin();
  let saved: Record<string, unknown> | undefined;
  const report = {
    plan_token: 'a'.repeat(64), zotero: { library: 'users/0', collection_key: 'REPLACE_ME', include_subcollections: false },
    source_roots: [], works: [],
    ocr: { enabled: false, executable: 'tesseract', language: 'eng', dpi: 150, timeout_seconds: 60 },
    ocr_check: { executable: '/usr/bin/tesseract', languages: ['eng', 'ita'], error: null },
    ocr_documents: [{ key: 'SCAN0001', title: 'Scanned Book', missing_pages: 511, ocr_pages: 0 }],
  };
  const modal = new ProjectSettingsModal(plugin.app, report, async () => report, async request => { saved = request; return report; });
  modal.open();
  const root = modal.contentEl;
  assert.ok(tree(root).some(node => node.text === 'Tesseract found at /usr/bin/tesseract. Installed languages: eng, ita.'));
  assert.ok(tree(root).some(node => node.text === 'Scanned Book (SCAN0001): 511 pages without text'));
  const toggle = field(root, 'Use OCR'); toggle.checked = true; toggle.events.get('change')!();
  choose(root, 'Languages', 'eng+ita ');
  choose(root, 'Resolution (DPI)', '900');
  const save = () => tree(root).find(node => node.text === 'Save without collection')!.events.get('click')!() as unknown as Promise<void>;
  Notice.messages = [];
  await save();
  assert.equal(saved, undefined);
  assert.match(Notice.messages.at(-1)!, /Resolution must be a whole number above 0 and at most 600/);
  choose(root, 'Resolution (DPI)', '300');
  await save();
  assert.deepEqual(saved?.ocr, { enabled: true, executable: 'tesseract', language: 'eng+ita', dpi: 300, timeout_seconds: 60 });

  const missing = new ProjectSettingsModal(plugin.app, { ...report, ocr_documents: [], ocr_check: { executable: null, languages: [], error: 'Tesseract was not found: tesseract' } },
    async () => report, async () => report);
  missing.open();
  assert.ok(tree(missing.contentEl).some(node => node.text === 'Tesseract cannot be used: Tesseract was not found: tesseract. Install it, or enter its path below.'));
  assert.ok(tree(missing.contentEl).some(node => node.text === 'No processed item has pages without text.'));
});

test('editing consolidation retains linking inheritance without sharing mutable retry settings', async () => {
  const plugin = new Plugin(); await plugin.onload();
  const report = pickerReport(); report.agents = { linking: { provider: 'claude', model: 'sonnet', timeout_seconds: 77, retry_policy: {max_attempts: 3, retry_after_seconds: 30} } };
  let saved: Record<string, unknown> | undefined;
  const modal = new AgentSettingsModal(plugin.app, report, async request => { saved = request; return true; }); modal.open();
  choose(agentSection(modal.contentEl, 'consolidation'), 'Model', 'sonnet');
  choose(agentSection(modal.contentEl, 'consolidation'), 'Maximum attempts', '4');
  await tree(modal.contentEl).find(node => node.text === 'Save agent settings')!.events.get('click')!();
  const agents = saved!.agents as Record<string, Record<string, unknown>>;
  assert.equal(agents.consolidation.provider, 'claude');
  assert.equal(agents.consolidation.timeout_seconds, 77);
  assert.deepEqual(agents.consolidation.retry_policy, {max_attempts: 4, retry_after_seconds: 30});
  assert.deepEqual(agents.linking.retry_policy, {max_attempts: 3, retry_after_seconds: 30});
  plugin.onunload();
});

test('changing the default provider clears inherited provider model overrides but preserves explicit providers', async () => {
  const plugin = new Plugin(); await plugin.onload();
  const report = pickerReport(); report.agents = { literature: {model: 'precise-model', reasoning_effort: 'high'}, linking: {provider: 'codex', model: 'precise-model', reasoning_effort: 'high'} };
  const modal = new AgentSettingsModal(plugin.app, report, async () => true); modal.open();
  choose(modal.contentEl, 'Default provider', 'claude');
  const literature = agentSection(modal.contentEl, 'literature');
  assert.equal(field(literature, 'Model').value, '');
  assert.ok(field(literature, 'Model').options.sonnet);
  assert.equal(field(agentSection(modal.contentEl, 'linking'), 'Model').value, 'precise-model');
  plugin.onunload();
});

const recommendedReport = (): Record<string, unknown> => ({
  ...pickerReport(),
  recommended_defaults: true,
  recommended: {
    codex: { literature: { model: 'precise-model', reasoning_effort: 'low', timeout_seconds: 1200 }, consolidation: { model: 'precise-model', reasoning_effort: 'high' } },
    claude: { literature: { model: 'claude-sonnet-5-5', reasoning_effort: 'medium' }, linking: { model: 'claude-sonnet-5-5', reasoning_effort: 'high' }, consolidation: { model: 'claude-opus-5-5', reasoning_effort: 'medium' } },
  },
});
const texts = (root: Element): string[] => tree(root).map(node => String(node.text ?? ''));

test('turning on a provider shows and saves its recommended agent settings without pinning models', async () => {
  const plugin = new Plugin(); await plugin.onload();
  const report = recommendedReport(); report.agents = { literature: { model: 'light-model', reasoning_effort: 'low' } };
  report.defaults = { model: 'precise-model' };
  let saved: Record<string, unknown> | undefined;
  const modal = new AgentSettingsModal(plugin.app, report, async request => { saved = request; return true; }); modal.open();
  assert.ok(texts(agentSection(modal.contentEl, 'literature')).some(text => text.includes('Recommended for this agent: precise-model, low')));
  choose(modal.contentEl, 'Default provider', 'claude');
  const literature = agentSection(modal.contentEl, 'literature');
  assert.equal(field(literature, 'Model').value, '');
  assert.ok(texts(literature).some(text => text.includes('Inherited: claude-sonnet-5-5') && text.includes('Recommended for this agent: claude-sonnet-5-5, medium')));
  // Consolidation follows its own recommendation, not linking's.
  assert.ok(texts(agentSection(modal.contentEl, 'consolidation')).some(text => text.includes('Inherited: claude-opus-5-5')));
  await tree(modal.contentEl).find(node => node.text === 'Save agent settings')!.events.get('click')!();
  assert.equal(saved!.default_provider, 'claude');
  assert.deepEqual(saved!.defaults, {});
  assert.deepEqual(saved!.agents, {});
  assert.equal(saved!.recommended_defaults, true);
  plugin.onunload();
});

test('recommended settings can be switched off and global defaults offer no CLI-default pin', async () => {
  const plugin = new Plugin(); await plugin.onload();
  let saved: Record<string, unknown> | undefined;
  const modal = new AgentSettingsModal(plugin.app, recommendedReport(), async request => { saved = request; return true; }); modal.open();
  const global = tree(modal.contentEl).find(node => node.children[0]?.text === 'Global model and advanced defaults')!;
  assert.ok(!field(global, 'Model').options.__provider_default__);
  assert.ok(field(agentSection(modal.contentEl, 'literature'), 'Model').options.__provider_default__);
  const toggle = field(modal.contentEl, 'Recommended models per agent'); toggle.checked = false; toggle.events.get('change')!();
  assert.ok(texts(agentSection(modal.contentEl, 'literature')).some(text => text.includes('Inherited: CLI default')));
  await tree(modal.contentEl).find(node => node.text === 'Save agent settings')!.events.get('click')!();
  assert.equal(saved!.recommended_defaults, false);
  plugin.onunload();
});

test('editing consolidation copies only linking choices so its own recommendation still applies', async () => {
  const plugin = new Plugin(); await plugin.onload();
  const report = recommendedReport(); report.default_provider = 'claude';
  report.agents = { linking: { model: 'sonnet' } };
  let saved: Record<string, unknown> | undefined;
  const modal = new AgentSettingsModal(plugin.app, report, async request => { saved = request; return true; }); modal.open();
  choose(agentSection(modal.contentEl, 'consolidation'), 'Timeout in seconds', '900');
  await tree(modal.contentEl).find(node => node.text === 'Save agent settings')!.events.get('click')!();
  assert.deepEqual((saved!.agents as Record<string, unknown>).consolidation, { model: 'sonnet', timeout_seconds: 900 });
  plugin.onunload();
});

test('the overview agent follows literature choices until it has its own', async () => {
  const plugin = new Plugin(); await plugin.onload();
  const report = pickerReport(); report.agents = { literature: { provider: 'claude', model: 'sonnet', timeout_seconds: 77 } };
  let saved: Record<string, unknown> | undefined;
  const modal = new AgentSettingsModal(plugin.app, report, async request => { saved = request; return true; }); modal.open();
  const overview = agentSection(modal.contentEl, 'overview');
  assert.ok(texts(overview).some(text => text.includes('Inherits literature unless this agent has overrides.')));
  choose(overview, 'Timeout in seconds', '300');
  await tree(modal.contentEl).find(node => node.text === 'Save agent settings')!.events.get('click')!();
  assert.deepEqual((saved!.agents as Record<string, unknown>).overview, { provider: 'claude', model: 'sonnet', timeout_seconds: 300 });
  plugin.onunload();
});

const LINK = 'a'.repeat(24), OWN = 'b'.repeat(24), GENERATED = 'c'.repeat(24), GROUP = 'd'.repeat(24);
const reviewReport = () => ({
  items: [
    { id: LINK, kind: 'link', decision: 'pending', state: 'needs-review', path: 'Reviews/Links/a.md', reason: 'Awaiting explicit approval.',
      summary: { source: 'My Notes/a.md', target: 'Concepts/X.md', relationship: 'method', justification: 'Shared method.' } },
    { id: OWN, kind: 'revision', decision: 'pending', state: 'needs-review', path: 'Reviews/Revisions/b.md', reason: '',
      summary: { note: 'My Notes/own.md', reason: 'coverage: qualify.', suggestion: 'Add the scope.', editable: false } },
    { id: GENERATED, kind: 'revision', decision: 'pending', state: 'needs-review', path: 'Reviews/Revisions/c.md', reason: '',
      summary: { note: 'Literature/paper.md', reason: 'coverage: qualify.', suggestion: 'Add the scope.', editable: true } },
  ],
  concept_candidates: [{ id: GROUP, reason: 'Similar names.', members: [{ path: 'Concepts/X.md' }, { path: 'Concepts/X2.md' }] }],
  concept_catalog: [],
});
const walk = (el: Element): Element[] => [el, ...el.children.flatMap(walk)];
const click = (root: Element, label: string, index = 0) => walk(root).filter(el => el.text === label)[index]!.events.get('click')!();
const settle = () => new Promise(resolve => setImmediate(resolve));

// A window host that records what the window asks for, without Python.
function fakeHost(report: () => RecordValue, reply?: (request: RecordValue) => RecordValue) {
  const calls: { kind: string; value?: unknown }[] = [];
  const host: ReviewHost = {
    busy: () => false,
    load: async () => { calls.push({ kind: 'load' }); return report(); },
    submit: async request => { calls.push({ kind: 'submit', value: request }); return reply ? reply(request) : { results: [], preview: null, readiness: report() }; },
    applyPreview: (preview, done) => { calls.push({ kind: 'preview', value: preview }); done(); },
    compare: () => { calls.push({ kind: 'compare' }); },
    confirm: (_title, _message, proceed) => { calls.push({ kind: 'confirm' }); proceed(); },
    closed: () => { calls.push({ kind: 'closed' }); },
  };
  return { host, calls };
}
// A reviews pane as the plugin opens it: loaded, then shown on a tab.
async function openPane(host: ReviewHost, report: RecordValue, tab?: TabId, app = new App()): Promise<ReviewCenterView> {
  const view = new ReviewCenterView(new WorkspaceLeaf(app), host);
  await view.onOpen(); view.show(report, tab);
  return view;
}
const pick = (root: Element, index: number, value: string) => {
  const select = walk(root).filter(el => Object.keys(el.options).length)[index]!;
  select.value = value; select.events.get('change')!();
};

test('the review window orders tabs as suggested and opens the first tab with work', async () => {
  assert.equal(suggestedTab(reviewReport()), 'concepts');
  assert.deepEqual(tabCounts(reviewReport()), { summaries: 0, concepts: 1, links: 1, revisions: 2, removals: 0 });
  assert.equal(suggestedTab({ items: [] }), 'summaries');
  const plugin = new Plugin(); await plugin.onload(); Modal.opened = [];
  plugin.execute = async () => { plugin.runner.snapshot.status = 'completed'; return reviewReport(); };
  await plugin.openReviewCenter();
  assert.deepEqual(Modal.opened, []);  // A pane beside the notes, not a window over them.
  const window = plugin.app.workspace.getLeavesOfType(REVIEW_VIEW)[0].view!.contentEl;
  const tabs = walk(window).filter(el => /^\d\. /.test(el.text)).map(el => el.text);
  assert.deepEqual(tabs, ['1. Summaries (0)', '2. Concepts (1) · next', '3. Links (1)', '4. Revisions (2)', '5. Removals (0)']);
  assert.ok(walk(window).some(el => Object.values(el.options).includes('Merge: the agent drafts the merged concept')));
  click(window, '3. Links (1)');
  assert.ok(walk(window).some(el => el.text === 'X'));  // Links are grouped under their concept.
  assert.ok(walk(window).some(el => el.text === 'My Notes/a.md → method'));
  plugin.onunload();
});

test('reviews open in a pane split off beside the current note, reused while open', async () => {
  const plugin = new Plugin(); await plugin.onload();
  const app = plugin.app, note = new WorkspaceLeaf(app);
  app.noteLeaf = note;
  const actions: string[] = [];
  plugin.execute = async action => { actions.push(action); plugin.runner.snapshot.status = 'completed'; return action === 'readiness' ? reviewReport() : {}; };
  await plugin.openReviewCenter();
  // To the right of the note, which stays open: the side next to the right sidebar.
  assert.equal(app.splits.length, 1);
  assert.equal(app.splits[0].from, note);
  assert.equal(app.splits[0].direction, 'vertical');
  const [leaf] = app.workspace.getLeavesOfType(REVIEW_VIEW);
  const pane = leaf.view as ReviewCenterView;
  pick(pane.contentEl, 0, 'merge');  // A choice in progress on the Concepts tab.
  await plugin.openReviewCenter('links');
  assert.equal(app.splits.length, 1);  // The same pane, not a second one.
  assert.deepEqual(app.workspace.getLeavesOfType(REVIEW_VIEW), [leaf]);
  assert.ok(walk(pane.contentEl).some(el => el.text === '2. Concepts (1) · 1 chosen · next'));  // Kept on reload.
  assert.ok(walk(pane.contentEl).some(el => el.text === 'My Notes/a.md → method'));  // Now on Links.
  click(pane.contentEl, 'Close');
  assert.ok(leaf.detached);
  await settle();
  assert.deepEqual(actions, ['readiness', 'readiness', 'status']);  // Counts refresh after closing.
  plugin.onunload();
});

test('a pane restored at startup loads reviews only when asked', async () => {
  const { host, calls } = fakeHost(reviewReport);
  const view = new ReviewCenterView(new WorkspaceLeaf(), host);
  await view.onOpen();
  assert.deepEqual(calls, []);  // No Python run while Obsidian restores its layout.
  assert.ok(walk(view.contentEl).some(el => el.text === 'Reviews are not loaded yet.'));
  click(view.contentEl, 'Load reviews'); await settle();
  assert.deepEqual(calls.map(c => c.kind), ['load']);
  assert.ok(walk(view.contentEl).some(el => el.text === '2. Concepts (1) · next'));
});

test('reloading keeps choices that are still offered and drops the rest', async () => {
  const report = reviewReport();
  const previous = new Map([[LINK, { action: 'approve' as const }], [OWN, { action: 'done' as const }],
    ['f'.repeat(24), { action: 'reject' as const }],
    [GENERATED, { action: 'rewrite' as const, token: 'old', replacements: ['Old draft.'] }]]);
  const drafted = { ...report.items[2], summary: { ...report.items[2].summary, draft: { token: 'new', edits: [] } } };
  const kept = keptChoices(previous, { ...report, items: [report.items[0], report.items[1], drafted] });
  // A review that is gone, or a rewrite whose draft was replaced, is dropped.
  assert.deepEqual([...kept.keys()], [LINK, OWN]);
  const { host } = fakeHost(reviewReport);
  const pane = await openPane(host, reviewReport(), 'revisions');
  pick(pane.contentEl, 0, 'done');
  click(pane.contentEl, 'Reload'); await settle();
  assert.ok(walk(pane.contentEl).some(el => el.text === '4. Revisions (2) · 1 chosen'));
});

test('choices stay in the window until one Apply runs them all', async () => {
  const { host, calls } = fakeHost(reviewReport);
  const window = await openPane(host, reviewReport(), 'links');
  const el = window.contentEl;
  pick(el, 0, 'approve');
  click(el, '4. Revisions (2)');
  assert.deepEqual(Object.keys(walk(el).filter(e => Object.keys(e.options).length)[0].options), ['', 'done', 'dismiss']);
  assert.deepEqual(Object.keys(walk(el).filter(e => Object.keys(e.options).length)[1].options), ['', 'done', 'dismiss', 'draft']);
  pick(el, 0, 'done');
  pick(el, 1, 'draft');
  assert.deepEqual(calls, []);  // Nothing ran yet.
  assert.ok(walk(el).some(e => e.text === '3 choices, 1 of them runs an agent.'));
  click(el, 'Apply choices'); await settle();
  assert.deepEqual(calls.map(c => c.kind), ['confirm', 'submit']);  // The agent call is confirmed first.
  assert.deepEqual(calls[1].value, { choices: [
    { id: LINK, action: 'approve' }, { id: OWN, action: 'done' }, { id: GENERATED, action: 'draft' },
  ], consolidations: [] });
  assert.ok(walk(el).some(e => e.text === 'No choices yet.'));  // Fresh choices after the batch.
});

test('choosing updates counts in place; switching tabs rebuilds from the top', async () => {
  const { host } = fakeHost(reviewReport);
  const window = await openPane(host, reviewReport(), 'revisions');
  const el = window.contentEl;
  const list = walk(el).find(e => e.cls === 'research-vault-review-list')!;
  el.scrollTop = 420;
  pick(el, 0, 'done');
  assert.equal(walk(el).find(e => e.cls === 'research-vault-review-list'), list);  // Not rebuilt.
  assert.equal(el.scrollTop, 420);
  assert.ok(walk(el).some(e => e.text === '4. Revisions (2) · 1 chosen'));
  assert.ok(walk(el).some(e => e.text === '1 choice.'));
  click(el, '3. Links (1)');
  assert.equal(el.scrollTop, 0);
});

test('a held-back summary lists each verification warning beside the closest source text', async () => {
  const claim = (summary: RecordValue) => ({ items: [{ id: 'e'.repeat(24), kind: 'claim', decision: 'pending', state: 'needs-review',
    path: 'Reviews/Revisions/e.md', reason: 'Awaiting explicit approval.', summary }], concept_candidates: [], concept_catalog: [] });
  const { host } = fakeHost(() => ({ items: [] }));
  const window = await openPane(host, claim({ note: 'Literature/paper.md', title: 'Synthetic', warnings: 3, warning_details: [
    { code: 'source_quote_not_found', message: 'Not found on the page.', source: 'PDF00001', locator: 'page 2',
      quote: 'Quoted text.', found_now: false, closest: 'Quoted text, as extracted.' },
    { code: 'source_quote_not_found', message: 'Not found on the page.', source: 'PDF00001', locator: 'page 3',
      quote: 'Another quote.', found_now: true, closest: '' },
  ] }), 'summaries');
  const texts = walk(window.contentEl).map(e => e.text);
  assert.ok(texts.includes('Verification warnings (3): compare each quote with the PDF before approving'));
  assert.ok(texts.includes('PDF00001, page 2: Not found on the page.'));
  assert.ok(texts.includes('Quoted text.') && texts.includes('Quoted text, as extracted.'));
  assert.ok(texts.includes('The current check finds this quote on the cited page, so this warning is outdated.'));
  assert.ok(texts.includes('1 more warning is listed in the review file.'));
  // A report without details still says how many warnings there are.
  const older = await openPane(host, claim({ note: 'Literature/paper.md', title: 'Synthetic', warnings: 2 }), 'summaries');
  assert.ok(walk(older.contentEl).some(e => e.text === '2 more warnings are listed in the review file.'));
});

test('a revision lists the lines of each quoted passage and goes to them', async () => {
  const located = () => {
    const report = reviewReport();
    (report.items[2].summary as RecordValue).locations = [
      { note: 'Literature/paper.md', quote: 'Synthetic evidence.', lines: [[12, 14], [30, 30]] },
      { note: 'Concepts/X.md', quote: 'A definition.', lines: [[5, 5]] },
      { note: 'Literature/paper.md', quote: 'Removed text.', lines: [] },
    ];
    return report;
  };
  const app = new App();
  app.files = [new TFile('Literature/paper.md')];
  app.editorView = new MarkdownView(app, Array.from({ length: 40 }, () => 'text'));
  const { host } = fakeHost(located);
  const window = await openPane(host, located(), 'revisions', app);
  const texts = walk(window.contentEl).map(e => e.text);
  assert.ok(texts.includes('Lines 12–14, Line 30') && texts.includes('Synthetic evidence.'));
  assert.ok(texts.includes('Line 5 in Concepts/X.md'));
  assert.ok(texts.includes('Not found in the current note'));
  click(window.contentEl, 'Go to line 12'); await settle();
  assert.deepEqual(app.opened, ['Literature/paper.md']);
  // The editor counts lines from 0 and selects the whole passage.
  assert.deepEqual(app.located, [{ line: 11, selection: [11, 13] }]);
});

test('a drafted rewrite can be changed before it is applied', async () => {
  const drafted = () => {
    const report = reviewReport();
    (report.items[2].summary as RecordValue).draft = { token: 'f'.repeat(64), explanation: 'Qualified.', persistence: 'Until reprocessed.',
      edits: [{ original: 'Old passage.', replacement: 'New passage.', lines: [[7, 8]] }] };
    return report;
  };
  const { host, calls } = fakeHost(drafted);
  const window = await openPane(host, drafted(), 'revisions');
  const el = window.contentEl;
  assert.ok(walk(el).some(e => e.text === 'Old passage.'));
  assert.ok(walk(el).some(e => e.text === 'Passage 1: current text (Lines 7–8)'));
  const area = walk(el).find(e => e.cls === 'research-vault-rewrite-text')!;
  assert.equal(area.value, 'New passage.');
  area.value = 'My better passage.'; area.events.get('input')!();
  click(el, 'Apply choices'); await settle();
  assert.deepEqual(calls[0].value, { choices: [
    { id: GENERATED, action: 'rewrite', token: 'f'.repeat(64), replacements: ['My better passage.'] },
  ], consolidations: [] });
});

test('approvals from the batch go to the exact preview, then the window reloads', async () => {
  const approved = () => ({ items: [{ id: LINK, kind: 'link', decision: 'approved', state: 'ready', path: 'Reviews/Links/a.md', reason: '',
    summary: { source: 'My Notes/a.md', target: 'Concepts/X.md', relationship: 'method', justification: '' } }] });
  const preview = { selected_ids: [LINK], can_apply: true, plan_token: 'c'.repeat(64) };
  const { host, calls } = fakeHost(approved, () => ({ results: [{ id: LINK, action: 'approve', ok: true }], preview, readiness: approved() }));
  const window = await openPane(host, approved(), 'links');
  click(window.contentEl, 'Apply choices'); await settle();  // Approved reviews start chosen.
  assert.deepEqual(calls.map(c => c.kind), ['submit', 'preview', 'load']);
  assert.deepEqual(calls[1].value, preview);
});

test('failed choices are shown and concept merges are sent with the batch', async () => {
  const { host, calls } = fakeHost(reviewReport, () => ({
    results: [{ id: GROUP, action: 'compare', ok: false, error: 'The requested merge was answered with another operation' }],
    preview: null, readiness: reviewReport() }));
  const window = await openPane(host, reviewReport(), 'concepts');
  pick(window.contentEl, 0, 'merge');
  click(window.contentEl, 'Apply choices'); await settle();
  assert.deepEqual(calls[1].value, { choices: [], consolidations: [{ id: GROUP, merge: true }] });
  assert.ok(walk(window.contentEl).some(e => e.text.includes('another operation')));
});

test('similar concepts can be kept separate without an agent call', async () => {
  const { host, calls } = fakeHost(reviewReport);
  const window = await openPane(host, reviewReport(), 'concepts');
  const select = walk(window.contentEl).filter(el => Object.keys(el.options).length)[0]!;
  assert.ok(Object.values(select.options).includes('Keep separate: they are different (no agent)'));
  pick(window.contentEl, 0, 'separate');
  assert.equal(agentCalls(new Map(), new Map([[GROUP, 'separate']])), 0);
  click(window.contentEl, 'Apply choices'); await settle();
  assert.deepEqual(calls.map(c => c.kind), ['submit']);  // No agent confirmation.
  assert.deepEqual(calls[0]!.value, { choices: [], consolidations: [{ id: GROUP, separate: true }] });
});

test('the batch request reaches Python through a one-time file', async () => {
  const plugin = new Plugin(); await plugin.onload();
  const root = await mkdtemp(path.join(os.tmpdir(), 'review-request-'));
  plugin.app.vault.adapter = new FileSystemAdapter(root);
  let seen: unknown;
  plugin.execute = async (action, _quiet, selection) => {
    plugin.runner.snapshot.status = 'completed';
    const id = (selection as { reviewRequestId: string }).reviewRequestId;
    seen = { action, request: JSON.parse(await readFile(path.join(root, '.pipeline', `review-request-${id}.json`), 'utf8')) };
    return { results: [] };
  };
  await plugin.reviewHost().submit({ choices: [{ id: LINK, action: 'reject' }], consolidations: [] });
  assert.deepEqual(seen, { action: 'batch', request: { choices: [{ id: LINK, action: 'reject' }], consolidations: [] } });
  assert.deepEqual(await readdir(path.join(root, '.pipeline')), []);  // Removed afterwards.
  plugin.onunload();
});

test('review window actions pass only validated literal arguments', async () => {
  const id = 'e'.repeat(24), request = 'a'.repeat(32);
  const run = (action: keyof typeof ACTION_ARGS, selection: object) => prepare('/synthetic-vault', native, 'linux', action, neverSpawn, noCheck, selection);
  assert.deepEqual((await run('batch', { reviewRequestId: request })).args.slice(-4), ['review', 'batch', '--request-id', request]);
  assert.deepEqual((await run('consolidate', { id, merge: true })).args.slice(-4), ['concepts', 'suggest', id, '--merge']);
  await assert.rejects(run('batch', {}), /review request/);
  await assert.rejects(run('batch', { reviewRequestId: '--all' }), /review request/);
  await assert.rejects(run('status', { reviewRequestId: request }), /review request/);
  await assert.rejects(run('refresh', { id, merge: true }), /merge/);
});

test('start over lists what goes at once and deletes only that plan on confirmation', async () => {
  const plugin = new Plugin(); await plugin.onload(); Modal.opened = [];
  const actions: { action: string; selection: unknown }[] = [];
  plugin.execute = async (action, _quiet, selection) => {
    actions.push({ action, selection }); plugin.runner.snapshot.status = 'completed';
    const keep = isRecord(selection) && selection.keepCache === true;
    if (action === 'resetPlan') return { plan_token: (keep ? 'a' : 'c').repeat(64), files: keep ? 12 : 14, generated_notes: ['Literature/a.md'], review_files: 5, pipeline_files: keep ? 6 : 8,
      notes_with_your_additions: ['Literature/a.md'], personal_notes_with_links: ['My Notes/idea.md'] };
    return { backup: '.pipeline/backups/x.zip' };
  };
  plugin.openStartOver(); await settle();
  assert.equal(Modal.opened.length, 1);
  const options = Modal.opened[0].contentEl;
  assert.deepEqual(actions, [{ action: 'resetPlan', selection: undefined }]);
  assert.ok(!walk(options).some(el => el.text === 'Preview'));
  assert.ok(walk(options).some(el => el.text.startsWith('14 files will be deleted')));
  assert.ok(walk(options).some(el => el.text === 'Generated notes you edited'));
  assert.ok(walk(options).some(el => el.text === 'My Notes/idea.md'));
  const toggle = () => walk(options).find(el => el.events.has('change'))!;
  toggle().checked = true; toggle().events.get('change')!(); await settle();
  assert.deepEqual(actions[1], { action: 'resetPlan', selection: { keepCache: true } });
  assert.ok(walk(options).some(el => el.text.startsWith('12 files will be deleted')));
  click(options, 'Cancel');
  assert.equal(actions.length, 2);
  plugin.openStartOver(); await settle();
  const again = Modal.opened[1].contentEl;
  assert.ok(walk(again).some(el => el.text.includes('this can take several minutes')));
  Notice.messages = [];
  click(again, 'Confirm'); await settle();
  assert.deepEqual(actions.at(-1), { action: 'reset', selection: { planToken: 'c'.repeat(64) } });
  assert.equal(Notice.messages[0], 'Starting over: backing up, then deleting. This can take several minutes.');
  // A plan that cannot be prepared cannot be confirmed.
  plugin.execute = async () => undefined;
  plugin.openStartOver(); await settle();
  const failed = Modal.opened[2].contentEl;
  assert.ok(walk(failed).some(el => el.text === 'Could not list what would be removed. See the Research Vault panel for details.'));
  assert.equal(walk(failed).find(el => el.text === 'Confirm')!.disabled, true);
  plugin.onunload();
});

test('manual concept comparison keeps its actions in a footer below the list', async () => {
  const plugin = new Plugin(); await plugin.onload(); Modal.opened = []; Notice.messages = [];
  const merged: unknown[] = [];
  plugin.suggestConsolidation = async (_id, members, merge) => { merged.push([members, merge]); };
  plugin.reviewHost().compare([{ path: 'Concepts/A.md' }, { path: 'Concepts/B.md' }, { path: 'Concepts/C.md' }]);
  const root = Modal.opened[0].contentEl;
  const footer = root.children.at(-1)!;
  assert.equal(footer.cls, 'research-vault-modal-footer');
  assert.ok(walk(footer).some(el => el.text === 'Merge') && walk(footer).some(el => el.text === 'Let the agent compare'));
  assert.ok(walk(footer).some(el => el.text === 'No concepts selected.'));
  click(root, 'Merge');
  assert.deepEqual(Notice.messages, ['Select at least two concepts.']);
  const toggles = walk(root).filter(el => el.events.has('change'));
  for (const toggle of toggles.slice(0, 2)) { toggle.checked = true; toggle.events.get('change')!(); }
  assert.ok(walk(footer).some(el => el.text === '2 concepts selected.'));
  click(root, 'Merge');
  click(Modal.opened[1].contentEl, 'Draft merge'); await settle();
  assert.deepEqual(merged, [[['Concepts/A.md', 'Concepts/B.md'], true]]);
  plugin.onunload();
});

test('re-summarize lists generated notes, changed sources first, and drafts only on confirmation', async () => {
  const plugin = new Plugin(); await plugin.onload(); Modal.opened = [];
  const runs: unknown[] = [];
  plugin.execute = async (action, _quiet, selection) => { runs.push([action, selection]); return undefined; };
  plugin.app.files = ['Literature/A — PAPER001.md', 'Literature/B — PAPER002.md', 'My Work/draft.md', 'My Notes/idea.md'].map(name => new TFile(name));
  const ids: Record<string, string> = { 'Literature/A — PAPER001.md': 'zotero:PAPER001', 'Literature/B — PAPER002.md': 'zotero:PAPER002', 'My Work/draft.md': 'work:draft-2026' };
  plugin.app.metadataCache.getFileCache = file => ({ frontmatter: { id: ids[file.path] } });
  plugin.runner.snapshot.sourceChanged = [{ key: 'PAPER002', title: 'B' }];
  plugin.openResummarize();
  const picker = Modal.opened[0] as unknown as { getSuggestions(query: string): { id: string; path: string; changed: boolean }[]; onChooseSuggestion(value: { id: string; path: string }): void };
  assert.deepEqual(picker.getSuggestions('').map(item => [item.id, item.changed]), [['PAPER002', true], ['PAPER001', false], ['draft-2026', false]]);
  plugin.app.workspace.active = plugin.app.files[0];
  assert.equal(picker.getSuggestions('')[0].id, 'PAPER001');
  picker.onChooseSuggestion({ id: 'draft-2026', path: 'My Work/draft.md' });
  const confirm = Modal.opened[1].contentEl;
  assert.ok(walk(confirm).some(el => el.text.includes('changes only if you approve it')));
  assert.deepEqual(runs, []);
  click(confirm, 'Summarize again', 1);
  assert.deepEqual(runs, [['summarize', { resummarize: ['draft-2026'] }]]);
  plugin.onunload();
});

test('the sidebar offers the three operations and names changed sources', async () => {
  const plugin = new Plugin(); await plugin.onload();
  const leaf = new WorkspaceLeaf(plugin.app); await leaf.setViewState({ type: 'research-vault-sidebar' });
  const view = leaf.view as ResearchView;
  plugin.runner.snapshot.sourceChanged = [{ key: 'PAPER002', title: 'A Changed Paper' }];
  plugin.runner.snapshot.syncStatus = 'links_pending';
  view.render();
  const texts = walk(view.contentEl).map(el => el.text);
  for (const label of ['Summarize', 'Find concepts and links', 'Tidy vault', 'Re-summarize…', 'Run Options']) assert.ok(texts.includes(label), label);
  assert.ok(!texts.includes('Sync'));
  assert.ok(texts.some(text => text.startsWith('Sources changed since their summary: A Changed Paper.')));
  assert.ok(texts.includes('Status: Summaries done; concepts and links pending'));
  plugin.onunload();
});

test('project setup saves whether every summary waits for review', async () => {
  const plugin = new Plugin();
  let saved: Record<string, unknown> | undefined;
  const report = {
    plan_token: 'a'.repeat(64), zotero: { library: 'users/0', collection_key: 'REPLACE_ME', include_subcollections: false },
    source_roots: [], works: [], review_summaries: true,
  };
  const modal = new ProjectSettingsModal(plugin.app, report, async () => report, async request => { saved = request; return report; });
  modal.open();
  const root = modal.contentEl;
  assert.equal(field(root, 'Review every summary').checked, true);
  const toggle = field(root, 'Review every summary'); toggle.checked = false; toggle.events.get('change')!();
  await tree(root).find(node => node.text === 'Save without collection')!.events.get('click')!();
  assert.equal(saved?.review_summaries, false);
  // Reports from before the setting existed save nothing for it.
  const older = new ProjectSettingsModal(plugin.app, { ...report, review_summaries: undefined }, async () => report, async request => { saved = request; return report; });
  older.open();
  assert.ok(!tree(older.contentEl).some(node => node.text === 'Review every summary'));
  await tree(older.contentEl).find(node => node.text === 'Save without collection')!.events.get('click')!();
  assert.ok(!('review_summaries' in saved!));
});

test('reset arguments are validated literally', async () => {
  const token = 'b'.repeat(64);
  const run = (action: keyof typeof ACTION_ARGS, selection?: object) => prepare('/synthetic-vault', native, 'linux', action, neverSpawn, noCheck, selection);
  assert.deepEqual((await run('resetPlan', { keepCache: true })).args.slice(-2), ['reset', '--keep-cache']);
  assert.deepEqual((await run('reset', { planToken: token })).args.slice(-4), ['reset', '--execute', '--plan-token', token]);
  await assert.rejects(run('reset'), /preview token/);
  await assert.rejects(run('reset', { planToken: '--all' }), /preview token/);
  await assert.rejects(run('summarize', { keepCache: true }), /reset/);
});
