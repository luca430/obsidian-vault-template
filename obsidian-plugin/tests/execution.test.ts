import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, chmod, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Runner, WslPreflightCache, actionArgs, capture, prepare, Spawn } from '../src/execution';
import { OutputParser, RecordValue, Snapshot, outcome, progress, redact, statusDetails } from '../src/protocol';
import { defaults, defaultPython, loadSettings } from '../src/settings';
import { Child } from './helpers';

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
  assert.equal(defaultPython(native, 'linux'), '.venv/bin/python');
  assert.equal(defaultPython(native, 'win32'), '.venv/Scripts/python.exe');
  assert.equal(defaultPython(defaults('win32'), 'win32'), '.venv/bin/python');
  assert.equal(loadSettings({ maxLogLines: 1, mode: 'shell' }, 'linux').maxLogLines, 20);
  assert.equal(loadSettings({ maxLogLines: NaN }, 'linux').maxLogLines, 200);
  assert.equal(loadSettings({ ribbon: 'yes' }, 'linux').ribbon, true);
  assert.equal(loadSettings({ maxLogLines: 90000 }, 'linux').maxLogLines, 2000);
});

test('native Linux uses an absolute project venv with literal space/Unicode/metacharacter arguments', async () => {
  const root = '/home/test/OneDrive café α $(touch NEVER)';
  const command = await prepare(root, native, 'linux', 'update', neverSpawn, noCheck);
  assert.equal(command.executable, root + '/.venv/bin/python');
  assert.deepEqual(command.args, ['-u', root + '/scripts/research.py', '--vault', root, 'sync']);
  assert.equal(command.options.cwd, root);
  assert.equal(command.options.shell, false);
  assert.equal(command.options.env?.VIRTUAL_ENV, root + '/.venv');
  assert.ok(command.options.env?.PATH?.startsWith(root + '/.venv/bin:'));
});

test('native Windows selects Scripts/python.exe and never WSL or a shell', async () => {
  const root = 'R:\\OneDrive - University\\café α research';
  const command = await prepare(root, { ...native }, 'win32', 'update', neverSpawn, noCheck);
  assert.equal(command.executable, root + '\\.venv\\Scripts\\python.exe');
  assert.equal(command.options.env?.VIRTUAL_ENV, root + '\\.venv');
  assert.ok(command.options.env?.PATH?.startsWith(root + '\\.venv\\Scripts;'));
  assert.deepEqual(command.args.slice(-1), ['sync']);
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
  const command = await prepare(root, defaults('win32'), 'win32', 'update', wslSpawn());
  assert.deepEqual(calls[0].args, ['--cd', '~', '--exec', 'wslpath', '-a', '-u', root]);
  assert.equal(command.executable, 'wsl.exe');
  assert.equal(command.options.cwd, root);
  assert.equal(command.options.shell, false);
  assert.deepEqual(command.args.slice(0, 4), ['--cd', '/custom mount/OneDrive - Lab/café α', '--exec', '/usr/bin/env']);
  assert.ok(command.args.includes('PATH=/custom mount/OneDrive - Lab/café α/.venv/bin:/usr/local/bin:/usr/bin:/bin'));
  assert.ok(command.args.includes('VIRTUAL_ENV=/custom mount/OneDrive - Lab/café α/.venv'));
  assert.deepEqual(command.args.slice(-3), ['--vault', '/custom mount/OneDrive - Lab/café α', 'sync']);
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
  await assert.rejects(prepare('C:\\Vault', defaults('win32'), 'win32', 'update', wslSpawn('', 'wslpath')), /WSL validation failed/);
  for (const value of ['relative', '/mnt/c\n/evil', '']) {
    await assert.rejects(prepare('C:\\Vault', defaults('win32'), 'win32', 'update', wslSpawn(value)), /invalid Linux path/);
  }
  await assert.rejects(prepare('C:\\Vault', { ...defaults('win32'), distribution: 'bad\nvalue' }, 'win32', 'update'), /control characters/);
});

test('missing WSL Linux virtual environment is clearly reported', async () => {
  await assert.rejects(prepare('C:\\Vault', defaults('win32'), 'win32', 'update', wslSpawn('/mnt/c/Vault', '-x')), /WSL Python executable/);
  await assert.rejects(prepare('C:\\Vault', { ...defaults('win32'), python: 'C:\\env\\python.exe' }, 'win32', 'update', wslSpawn('/mnt/c/Vault')), /Linux path/);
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
  const sync = await prepare('C:\\Vault', defaults('win32'), 'win32', 'update', launch, undefined, undefined, cache);
  assert.deepEqual(calls.map(call => call.args.at(-1)), ['/mnt/c/Vault/config.yaml']);
  assert.deepEqual(sync.args.slice(0, -1), first.args.slice(0, -1));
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
  await assert.rejects(prepare('/vault', { ...native, mode: 'wsl' }, 'linux', 'update'), /requires Windows/);
  await assert.rejects(prepare('relative', native, 'linux', 'update'), /absolute/);
  for (const settings of [{ python: 'bad\npath' }, { python: '~/env/python' }, { script: 'cmd.exe' }, { python: 'C:\\env\\python.exe' }]) {
    await assert.rejects(prepare('/vault', { ...native, ...settings }, 'linux', 'update', neverSpawn, noCheck));
  }
});

test('required project files and Python executable are checked without global fallback', async () => {
  const checked: string[] = [];
  await assert.rejects(prepare('/vault', native, 'linux', 'update', neverSpawn, async file => {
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
    const result = await runner.run(fixture, fixtureSettings, process.platform, 'update');
    assert.equal(runner.snapshot.status, expected);
    assert.equal(runner.snapshot.processed, 1);
    assert.ok(JSON.stringify(result).includes('café α'));
    assert.ok(renders > 2); assert.equal(runner.busy, false);
  });
}

test('runner prevents duplicate commands including asynchronous preparation and separate instances', async () => {
  let child: Child | undefined;
  const runner = new Runner(() => {}, (() => { child = new Child(); return child; }) as unknown as Spawn);
  const pending = runner.run(fixture, fixtureSettings, process.platform, 'update');
  await assert.rejects(runner.run(fixture, fixtureSettings, process.platform, 'decide'), /already running/);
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
  await assert.rejects(runner.run(fixture, fixtureSettings, process.platform, 'update'), /Cannot launch pipeline/);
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
  await runner.run(fixture, fixtureSettings, process.platform, 'update');
  assert.equal(launches, 1); assert.equal(runner.snapshot.status, 'failed');
  assert.ok(runner.snapshot.diagnostics.some(line => line.includes('vault lock')));
});

test('interrupt uses a per-run marker, preserves the child for cleanup, and ends failed', async () => {
  let child: Child | undefined;
  let launchedArgs: string[] = [];
  const launch: Spawn = (_command, args) => {
    launchedArgs = args; child = new Child();
    return child as unknown as ReturnType<Spawn>;
  };
  const runner = new Runner(() => {}, launch);
  const pending = runner.run(fixture, fixtureSettings, process.platform, 'update');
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

test('progress and status keep what Python reports about the vault', () => {
  const snapshot: Snapshot = { ...new Runner(() => {}).snapshot };
  progress(snapshot, { stage: 'Reading', reason: 'Author 1998', processed: 2, remaining: 3 });
  assert.deepEqual([snapshot.stage, snapshot.processed, snapshot.remaining], ['Reading: Author 1998', 2, 3]);
  statusDetails(snapshot, {
    status: 'completed_reviews_pending', next_step: 'Decide.', counts: { reviews: 2, papers: 1 }, last_success: 'today',
    problems: [{ id: 'zotero:AAAA1111', label: 'A', title: 'T', error: 'No PDF' }], source_changed: [{ id: 'work:draft', label: 'Draft', title: 'Draft', note: null }],
    documents: [{ id: 'zotero:AAAA1111', label: 'A', title: 'T' }, { id: 'note:My Notes/x.md', label: 'x', title: 'x' }],
  });
  assert.equal(snapshot.counts?.reviews, 2); assert.equal(snapshot.problems[0].error, 'No PDF');
  assert.equal(snapshot.sourceChanged[0].id, 'work:draft'); assert.equal(snapshot.lastSuccess, 'today');
  assert.deepEqual(snapshot.documents.map(row => row.id), ['zotero:AAAA1111'], 'personal notes are not read again by hand');
});

test('exit codes and reports decide the outcome', () => {
  assert.equal(outcome(0, { complete: true, warnings: ['quote needs review'] }), 'completed');
  assert.equal(outcome(2, { complete: false }), 'incomplete');
  assert.equal(outcome(0, { complete: false }), 'incomplete');
  for (const code of [1, 130, 9, null]) assert.equal(outcome(code, { complete: true }), 'failed');
  assert.equal(outcome(0, { blocking_errors: ['API refused'] }), 'failed');
  assert.equal(outcome(0, { status: 'failed', complete: true }), 'failed');
});

test('operations pass only validated literal arguments', () => {
  const id = 'a'.repeat(32), token = 'b'.repeat(64);
  assert.deepEqual(actionArgs('update', { update: { retry: true, reread: ['zotero:PAPER001', 'work:draft-2026'] }, controlId: id }),
    ['sync', '--retry', '--reread', 'zotero:PAPER001', '--reread', 'work:draft-2026', '--control-id', id]);
  assert.deepEqual(actionArgs('update', { update: { background: true } }), ['sync', '--background']);
  assert.deepEqual(actionArgs('preview'), ['sync', '--dry-run']);
  assert.deepEqual(actionArgs('organize', { controlId: id }), ['organize', '--control-id', id]);
  assert.deepEqual(actionArgs('reviews'), ['review', 'list']);
  assert.deepEqual(actionArgs('decide', { reviewRequestId: id }), ['review', 'decide', '--request-id', id]);
  assert.deepEqual(actionArgs('addLink', { linkRequestId: id }), ['link', 'add', '--request-id', id]);
  assert.deepEqual(actionArgs('removeLink', { linkRequestId: id }), ['link', 'remove', '--request-id', id]);
  assert.deepEqual(actionArgs('saveAgentSettings', { settingsRequestId: id }), ['settings', 'save', '--request-id', id]);
  assert.deepEqual(actionArgs('projectSettings', { localSetup: true }), ['settings', 'project', '--no-collections']);
  assert.deepEqual(actionArgs('projectSettings', { library: 'groups/123' }), ['settings', 'project', '--library', 'groups/123']);
  assert.deepEqual(actionArgs('projectSettings', { literature: { library: 'users/0', collection: 'ABCDEFGH', subcollections: true } }),
    ['settings', 'project', '--literature', '--library', 'users/0', '--collection', 'ABCDEFGH', '--subcollections']);
  assert.deepEqual(actionArgs('reset', { planToken: token, keepCache: true }), ['reset', '--execute', '--plan-token', token, '--keep-cache']);
  for (const [action, selection] of [
    ['update', { update: { reread: ['--retry'] } }], ['update', { update: { background: true }, controlId: id }],
    ['update', { controlId: '../bad' }], ['organize', { update: {} }], ['status', { update: {} }], ['status', { controlId: id }], ['decide', {}],
    ['decide', { reviewRequestId: '--all' }], ['status', { reviewRequestId: id }], ['saveAgentSettings', { settingsRequestId: '../bad' }],
    ['addLink', {}], ['removeLink', { linkRequestId: '--all' }], ['decide', { reviewRequestId: id, linkRequestId: id }],
    ['status', { literature: true }], ['projectSettings', { library: '--help' }],
    ['projectSettings', { literature: { library: 'users/0', collection: '--help', subcollections: false } }],
    ['reset', {}], ['reset', { planToken: '--force' }], ['resetPlan', { planToken: token }], ['update', { keepCache: true }],
  ] as const) assert.throws(() => actionArgs(action, selection as object), new RegExp('.'), `${action} ${JSON.stringify(selection)}`);
});

test('setup, status and reviews work before config.yaml exists', async () => {
  const check = async (file: string) => { assert.ok(!file.endsWith('config.yaml')); };
  for (const action of ['projectSettings', 'agentSettings', 'status', 'reviews'] as const) await prepare('/vault', native, 'linux', action, neverSpawn, check);
  await assert.rejects(prepare('/vault', native, 'linux', 'update', neverSpawn, async file => { if (file.endsWith('config.yaml')) throw new Error(); }), /Missing or inaccessible project file/);
});
