import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { App, Element, FileSystemAdapter, Modal, Notice, TFile, WorkspaceLeaf } from 'obsidian';
import Plugin, { COMMANDS, ResearchSettingTab, ResearchView, nextStep } from '../src/main';
import { leadNote, noteName } from '../src/dialogs';
import { ProjectSettingsModal, paperLists, workId } from '../src/project-settings';
import { IconPicker } from '../src/log/appearance';
import { setSizes } from '../src/log/hex';
import { defaultLook } from '../src/log/look';
import { RecordValue, isRecord } from '../src/protocol';
import { loadSettings } from '../src/settings';
import { choose, click, button, field, settle, texts, tree } from './helpers';

test('all commands register; no process runs before the workspace is ready', async () => {
  const plugin = new Plugin(); const actions: string[] = [];
  plugin.execute = async action => { actions.push(action); return undefined; };
  await plugin.onload();
  assert.deepEqual(plugin.commands.map(command => command.name), Object.values(COMMANDS));
  assert.deepEqual(actions, []);
  await plugin.ready(); await plugin.ready();
  assert.deepEqual(actions, ['status'], 'startup only asks for the status, once');
  for (const id of ['update', 'preview', 'doctor', 'status']) { plugin.command(id as keyof typeof COMMANDS); await settle(); }
  assert.deepEqual(actions, ['status', 'update', 'preview', 'doctor', 'status']);
  plugin.runner.busy = true; Notice.messages = [];
  plugin.command('update');
  assert.equal(actions.length, 5); assert.match(Notice.messages[0], /Wait for the running command/);
  plugin.onunload();
});

test('the sidebar leads from setup to update, reviews and the log', async () => {
  const plugin = new Plugin(); await plugin.onload();
  const view = new ResearchView(new WorkspaceLeaf(plugin.app), plugin), state = plugin.runner.snapshot;
  const primary = () => { view.render(); return tree(view.contentEl).filter(el => el.cls === 'mod-cta').map(el => el.text); };
  state.vaultStatus = 'needs_setup';
  assert.deepEqual(primary(), ['Project Setup']);
  assert.equal(button(view.contentEl, 'Update').disabled, true, 'nothing to update before setup');
  state.vaultStatus = 'not_started'; assert.deepEqual(primary(), ['Update']);
  state.vaultStatus = 'completed_reviews_pending'; state.counts = { reviews: 3, papers: 2 };
  assert.deepEqual(primary(), ['Open Reviews']); assert.ok(texts(view.contentEl).includes('Reviews (3)'));
  state.vaultStatus = 'up_to_date'; state.counts = { reviews: 0 }; assert.deepEqual(primary(), ['Open Research Log']);
  assert.equal(nextStep({ ...state, vaultStatus: 'incomplete_resumable' }), 'update');
  state.problems = [{ id: 'zotero:A', label: 'Author 1998', title: 'T', error: 'No PDF attached' }];
  state.sourceChanged = [{ id: 'work:draft', label: 'My draft', title: 'Draft' }];
  view.render();
  assert.ok(texts(view.contentEl).includes('Author 1998: No PDF attached'));
  Modal.opened = []; const updates: unknown[] = [];
  plugin.update = async options => { updates.push(options); };
  click(view.contentEl, 'Read again');
  assert.deepEqual(updates, [], 'reading again costs an agent call, so it is confirmed first');
  click(Modal.opened[0].contentEl, 'Read again');
  assert.deepEqual(updates, [{ reread: ['work:draft'] }]);
  plugin.runner.busy = true; state.processed = 1; state.remaining = 3; view.contentEl.scrollTop = 250; view.render();
  assert.ok(texts(view.contentEl).includes('1 of 4 documents read'));
  assert.equal(button(view.contentEl, 'Update').disabled, true);
  assert.equal(view.contentEl.scrollTop, 250);
  plugin.onunload();
});

test('an update refreshes the status without hiding how it ended', async () => {
  const plugin = new Plugin(); await plugin.onload(); const actions: string[] = [];
  plugin.runner.run = async (_vault, _settings, _platform, action) => {
    actions.push(action); plugin.runner.snapshot.status = action === 'update' ? 'incomplete' : 'completed';
    return action === 'status' ? { status: 'incomplete_resumable', counts: { reviews: 2 } } : { complete: false, read: ['A'], pending_reviews: 2 };
  };
  Notice.messages = [];
  await plugin.update();
  assert.deepEqual(actions, ['update', 'status']); assert.equal(plugin.runner.snapshot.status, 'incomplete');
  assert.equal(plugin.runner.snapshot.counts?.reviews, 2);
  assert.deepEqual(Notice.messages, ['The update stopped early; finished work is kept. 1 document read. 2 reviews waiting.']);
  plugin.onunload();
});

test('errors are reported even when completion notifications are off', async () => {
  const plugin = new Plugin(); await plugin.onload(); Notice.messages = []; plugin.settings.notifications = false;
  plugin.runner.run = async () => { plugin.runner.snapshot.status = 'failed'; plugin.runner.snapshot.diagnostics = ['Synthetic missing agent']; return undefined; };
  await plugin.execute('doctor', true);
  assert.deepEqual(Notice.messages, ['Research Vault: Synthetic missing agent']);
  plugin.onunload();
});

test('decisions reach Python through a one-time file', async () => {
  const plugin = new Plugin(); await plugin.onload();
  const root = await mkdtemp(path.join(os.tmpdir(), 'review-request-'));
  plugin.app.vault.adapter = new FileSystemAdapter(root); let seen: unknown;
  plugin.execute = async (action, _quiet, selection) => {
    plugin.runner.snapshot.status = 'completed';
    seen = { action, request: JSON.parse(await readFile(path.join(root, '.pipeline', `review-request-${selection!.reviewRequestId}.json`), 'utf8')) };
    return { reviews: [] };
  };
  assert.deepEqual(await plugin.reviewHost().decide([{ id: 'x', decision: 'rejected' }]), { reviews: [] });
  assert.deepEqual(seen, { action: 'decide', request: { decisions: [{ id: 'x', decision: 'rejected' }] } });
  assert.deepEqual(await readdir(path.join(root, '.pipeline')), [], 'removed afterwards');
  plugin.onunload();
});

const project = (extra: RecordValue = {}): RecordValue => ({
  plan_token: 'a'.repeat(64), zotero: { library: 'users/0', collection_key: '', include_subcollections: false },
  collection_library: 'users/0', collection_locked: false, collections: [], source_roots: [], works: [],
  full: [], summary_only: [], skip: [], include_new: false, literature: [],
  ocr: { enabled: false, executable: 'tesseract', language: 'eng', dpi: 300, timeout_seconds: 60 }, ocr_check: { error: 'not installed' }, ocr_documents: [], ...extra,
});
const paper = (key: string, title: string, extra: RecordValue = {}): RecordValue => ({ key, title, byline: `${title} 1998`, tagged: false, read_as: null, ...extra });
const papers = [paper('PAPER001', 'Alpha'), paper('PAPER002', 'Beta'), paper('PAPER003', 'Gamma', { tagged: true })];
function setup(report: RecordValue, found: RecordValue[] = papers) {
  const calls: unknown[] = []; let saved: RecordValue | undefined;
  const modal = new ProjectSettingsModal(new App() as never, report,
    async library => { calls.push(library); return { ...report, collections: [{ key: 'COLLECT1', name: 'Thesis' }], collection_library: library }; },
    async collection => { calls.push(collection); return { literature: found }; },
    async request => { saved = request; return { ...report }; });
  modal.open();
  return { el: modal.contentEl as unknown as Element, calls, saved: () => saved };
}
const row = (el: Element, title: string): Element => tree(el).find(node => node.children.some(child => child.text === title))!;
const tick = (el: Element, title: string, value: boolean): void => {
  const all = tree(el), start = all.findIndex(node => node.text === title);
  const input = all.slice(start).find(node => node.tag === 'input' && node.events.has('change'))!;
  input.checked = value; input.events.get('change')!();
};

test('a new project: collections load by themselves, papers right after choosing one, and only ticked ones are saved', async () => {
  const { el, calls, saved } = setup(project()); await settle();
  assert.deepEqual(calls, ['users/0']);
  choose(el, 'Collection', 'COLLECT1'); await settle();
  assert.deepEqual(calls[1], { library: 'users/0', collection: 'COLLECT1', subcollections: false }, 'before anything is saved');
  assert.ok(texts(el).includes('1 of 3 papers ticked; the next Update reads 1.'), 'only the paper tagged in Zotero starts ticked');
  tick(el, 'Alpha', true);
  assert.ok(texts(el).includes('2 of 3 papers ticked; the next Update reads 2.'));
  await click(el, 'Save'); await settle();
  const request = saved()!;
  assert.deepEqual(request.zotero, { library: 'users/0', collection_key: 'COLLECT1', include_subcollections: false });
  assert.deepEqual([request.full, request.summary_only, request.skip, request.include_new], [['PAPER001'], ['PAPER003'], [], false]);
  assert.deepEqual(Object.keys(request).sort(), ['full', 'include_new', 'main_question', 'ocr', 'plan_token', 'skip', 'source_roots', 'summary_only', 'works', 'zotero']);
});

test('search narrows the papers, and bulk ticking acts on what was found', async () => {
  const { el, saved } = setup(project({ zotero: { library: 'users/0', collection_key: 'COLLECT1', include_subcollections: false }, collection_locked: true })); await settle();
  const search = tree(el).find(node => node.tag === 'input' && node.events.has('change') && node.parentElement!.children.some(child => child.text === 'Tick all found'))!;
  search.value = 'bet'; search.events.get('change')!();
  assert.ok(row(el, 'Beta')); assert.ok(!row(el, 'Alpha'));
  click(el, 'Tick all found'); await click(el, 'Save'); await settle();
  assert.deepEqual(saved()!.full, ['PAPER002']);
  assert.ok(!('zotero' in saved()!), 'an unchanged collection is left out, so Zotero may be closed');
});

test('saved choices for papers outside the list are kept, and unticking wins over tags and new papers', () => {
  const saved = { full: ['PAPER001', 'ELSEWHER'], summary_only: [], skip: ['GONE0001'] };
  assert.deepEqual(paperLists(papers, new Map([['PAPER002', 'opening']]), false, saved),
    { full: ['ELSEWHER'], summary_only: ['PAPER002'], skip: ['GONE0001', 'PAPER003'] });
  assert.deepEqual(paperLists(papers, new Map([['PAPER002', 'full']]), true, saved),
    { full: ['ELSEWHER', 'PAPER002'], summary_only: [], skip: ['GONE0001', 'PAPER001', 'PAPER003'] });
});

test('a work needs only a title and a file; registered ones keep their identity', async () => {
  const known = { id: 'old-id', title: 'Thesis', document_type: 'thesis', status: 'draft', source_type: 'latex', source_path: '/w/main.tex' };
  const { el, saved } = setup(project({ works: [known], source_roots: ['/w'] })); await settle();
  Notice.messages = [];
  click(el, 'Add a work'); await click(el, 'Save'); await settle();
  assert.equal(saved(), undefined); assert.match(Notice.messages.join(), /Give work 2 a title and a file/);
  const group = () => tree(el).find(node => node.tag === 'details' && node.children[0].text.startsWith('New work'))!;
  field(group(), 'Title').value = 'Café theory'; field(group(), 'Title').events.get('change')!();
  field(group(), 'File').value = '/w/paper.pdf'; field(group(), 'File').events.get('change')!();
  await click(el, 'Save'); await settle();
  assert.deepEqual(saved()!.works, [known, { id: 'cafe-theory', title: 'Café theory', document_type: 'manuscript', status: 'draft', source_type: 'pdf', source_path: '/w/paper.pdf' }]);
  assert.equal(workId('Café theory', ['cafe-theory']), 'cafe-theory-2'); assert.equal(workId('理論', []), 'work');
});

test('the main question is optional and saved with the other settings', async () => {
  const { el, saved } = setup(project({ main_question: 'Old?' })); await settle();
  assert.equal(field(el, 'Main question').value, 'Old?');
  choose(el, 'Main question', 'What is heat?'); await click(el, 'Save'); await settle(); assert.equal(saved()!.main_question, 'What is heat?');
  const none = setup(project()); await settle(); await click(none.el, 'Save'); await settle(); assert.equal(none.saved()!.main_question, '');
});

test('a problem with Zotero is shown and does not lose other settings', async () => {
  const report = project({ zotero: { library: 'users/0', collection_key: 'COLLECT1', include_subcollections: false }, collection_locked: true, full: ['PAPER001'] });
  let saved: RecordValue | undefined;
  const modal = new ProjectSettingsModal(new App() as never, report, async () => undefined,
    async () => ({ literature: [], literature_source: 'vault', literature_error: 'connection refused' }), async request => { saved = request; return report; });
  modal.open(); await settle();
  assert.ok(texts(modal.contentEl).some(text => text.includes('connection refused')));
  await click(modal.contentEl, 'Save'); await settle();
  assert.deepEqual(saved!.full, ['PAPER001']);
});

test('starting over lists what goes at once and deletes only that plan on confirmation', async () => {
  const plugin = new Plugin(); await plugin.onload(); Modal.opened = [];
  const actions: { action: string; selection: unknown }[] = [];
  plugin.execute = async (action, _quiet, selection) => {
    actions.push({ action, selection }); plugin.runner.snapshot.status = 'completed';
    const keep = isRecord(selection) && selection.keepCache === true;
    if (action === 'resetPlan') return { plan_token: (keep ? 'a' : 'c').repeat(64), files: keep ? 12 : 14, generated_notes: ['Literature/a.md'], pipeline_files: 6,
      notes_with_your_additions: ['Literature/a.md'], personal_notes_with_links: ['My Notes/idea.md'] };
    return { backup: '.pipeline/backups/x.zip' };
  };
  plugin.openStartOver(); await settle();
  const el = Modal.opened[0].contentEl;
  assert.ok(texts(el).some(text => text.startsWith('12 files will be deleted'))); assert.ok(texts(el).includes('My Notes/idea.md'));
  choose(el, 'Keep the answers of the agents', false); await settle();
  assert.ok(texts(el).some(text => text.startsWith('14 files will be deleted')));
  assert.deepEqual(actions.map(item => item.action), ['resetPlan', 'resetPlan']);
  click(el, 'Delete and start over'); await settle();
  assert.deepEqual(actions.at(-1), { action: 'reset', selection: { planToken: 'c'.repeat(64), keepCache: false } });
  plugin.execute = async () => undefined;
  plugin.openStartOver(); await settle();
  assert.equal(button(Modal.opened[1].contentEl, 'Delete and start over').disabled, true);
  plugin.onunload();
});

test('a rumor records where it was found; an existing note is opened, never replaced', async () => {
  const plugin = new Plugin(); await plugin.onload(); Modal.opened = [];
  const source = new TFile('Literature/First paper.md'); plugin.app.files = [source, new TFile('Fields/F.md', '# F'), new TFile('Topics/Q.md', '# Why?')]; plugin.app.workspace.active = source;
  plugin.newLead();
  const el = Modal.opened[0].contentEl;
  assert.equal(field(el, 'Where you found it').value, '[[Literature/First paper|First paper]]');
  choose(el, 'Name', 'Large: deviations?'); choose(el, 'Why it may matter', 'Rare\nevents'); choose(el, 'Field', 'Fields/F.md'); choose(el, 'Topic', 'Topics/Q.md');
  click(el, 'Add rumor'); await settle();
  const created = plugin.app.files.find(file => file.path === 'Concepts/Large deviations.md')!;
  assert.equal(created.text, '---\nkind: concept\nstatus: lead\nfield: "[[Fields/F]]"\ntopics: ["[[Topics/Q]]"]\n---\n# Large: deviations?\n\n**Why it matters:** Rare events\n\n**Found in:** [[Literature/First paper|First paper]]\n');
  created.change('mine now');
  plugin.newLead(); choose(Modal.opened[1].contentEl, 'Name', 'large deviations'); click(Modal.opened[1].contentEl, 'Add rumor'); await settle();
  assert.equal(created.text, 'mine now'); assert.equal(plugin.app.files.length, 4);
  assert.equal(noteName('../a/b: c? '), 'a b c'); assert.ok(!/field|topics/.test(leadNote({ name: 'X', why: '', found: '', field: '', topic: '' })));
  plugin.onunload();
});

test('fields and topics are notes of the user; suggestions for existing notes open as a review', async () => {
  const plugin = new Plugin(); await plugin.onload(); Modal.opened = []; Notice.messages = [];
  plugin.command('new-field'); const field1 = Modal.opened[0].contentEl;
  click(field1, 'Add field'); assert.deepEqual(Notice.messages, ['Give the field a name.']);
  choose(field1, 'Name', 'Information geometry'); choose(field1, 'What belongs to it', 'Metrics. Not thermodynamics.'); click(field1, 'Add field'); await settle();
  plugin.command('new-topic'); choose(Modal.opened[1].contentEl, 'Name', 'First law'); click(Modal.opened[1].contentEl, 'Add topic'); await settle();
  assert.deepEqual(plugin.app.files.map(file => [file.path, file.text]), [
    ['Fields/Information geometry.md', '---\nkind: field\n---\n# Information geometry\n\nMetrics. Not thermodynamics.\n'], ['Topics/First law.md', '---\nkind: topic\n---\n# First law\n'],
  ]);
  let changes = 2, opened = 0; const actions: string[] = [];
  plugin.execute = async action => { actions.push(action); plugin.runner.snapshot.status = 'completed'; return { complete: true, changes }; };
  plugin.openReviews = async () => { opened++; };
  Notice.messages = []; plugin.command('organize'); await settle(); changes = 0; plugin.command('organize'); await settle();
  assert.deepEqual([actions, opened], [['organize', 'organize'], 1]);
  assert.deepEqual(Notice.messages, ['A new field or topics suggested for 2 notes. Decide in Reviews.', 'Every note already has a fitting field and topics.']);
  plugin.onunload();
});

test('plugin settings open the same windows as the sidebar', async () => {
  const plugin = new Plugin(); await plugin.onload(); const opened: string[] = [];
  plugin.command = id => { opened.push(id); };
  const tab = new ResearchSettingTab(plugin.app, plugin); tab.display();
  for (let index = 0; index < 3; index++) click(tab.containerEl, 'Open', index);
  assert.deepEqual(opened, ['project-settings', 'agent-settings', 'sidebar']);
  plugin.onunload();
});

test('the appearance settings change arrows, cards, icons and topic colors', async () => {
  const plugin = new Plugin(); plugin.app.files = [new TFile('Topics/Q.md', '# Why?')]; await plugin.onload();
  const tab = new ResearchSettingTab(plugin.app, plugin); tab.display(); await settle();
  const el = tab.containerEl as unknown as Element;
  const after = (label: string, index: number) => { const all = tree(el), at = all.findIndex(node => node.tag === 'label' && node.text === label); return all.slice(at + 1).filter(node => node.tag === 'select' || node.tag === 'input')[index]; };
  const set = (label: string, index: number, value: string | number) => { const input = after(label, index); input.value = value as string; input.events.get('change')!(); };
  set('Applies', 0, 'green'); set('Applies', 1, 'dashed'); set('Applies', 2, 'filled'); set('Card width', 0, 240);
  set('Supports', 0, 'custom'); set('Supports', 1, '#112233'); set('Why?', 0, 'pink');
  try {
    const { look } = plugin.settings;
    assert.deepEqual([look.lines.applies, look.lines.supports.color, look.sizes.cardWidth], [{ color: 'green', stroke: 'dashed', head: 'filled' }, '#112233', 240]);
    assert.equal(plugin.log.colorName('Topics/Q.md'), 'pink');
    Modal.opened = []; click(el, 'Choose', 3);
    const picker = Modal.opened.at(-1) as unknown as IconPicker;
    const icons = new IconPicker(plugin.app, icon => { look.icons.concept = icon; });
    assert.deepEqual([icons.getSuggestions('book'), icons.getSuggestions('open book'), icons.getSuggestions('odd')], [['book', 'book-open'], ['book-open'], []]);
    picker.onChooseSuggestion('flame'); assert.equal(look.icons.concept, 'flame');
    assert.deepEqual(loadSettings(JSON.parse(JSON.stringify((plugin as unknown as { stored: unknown }).stored)), 'linux').look, look, 'everything is saved');
    click(el, 'Restore defaults'); click(Modal.opened.at(-1)!.contentEl, 'Restore'); await settle();
    assert.deepEqual(plugin.settings.look, defaultLook()); assert.equal(plugin.log.colorName('Topics/Q.md'), 'pink');
  } finally { setSizes(defaultLook().sizes); plugin.onunload(); }
});

test('the bundled distribution contains no settings and matches the build inputs', async () => {
  const source = JSON.parse(await readFile('manifest.json', 'utf8'));
  const bundled = JSON.parse(await readFile('../.obsidian/plugins/research-vault/manifest.json', 'utf8'));
  assert.deepEqual(source, bundled); assert.equal(bundled.isDesktopOnly, true);
  assert.equal(await readFile('styles.css', 'utf8'), await readFile('../.obsidian/plugins/research-vault/styles.css', 'utf8'));
  const generated = await readFile('../.obsidian/plugins/research-vault/main.js', 'utf8');
  assert.ok(generated.includes('Generated from obsidian-plugin/src'));
  assert.ok(!generated.includes('shell: true')); assert.ok(!generated.includes('.vault.delete(')); assert.ok(!generated.includes('.vault.modify('));
});

test('links made in the log reach Python as a one-time request, and a removal is confirmed', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'research-vault-link-')), plugin = new Plugin();
  plugin.app.vault.adapter = new FileSystemAdapter(root); plugin.app.started = true;
  plugin.app.files = [new TFile('My Notes/A.md', '# A\n\n- *applies* [[Concepts/B|B]]\n'), new TFile('Concepts/B.md', '# B\n')];
  await plugin.onload(); const calls: unknown[] = []; let status = 'completed';
  plugin.execute = async (action, _quiet, selection) => {
    if (!selection?.linkRequestId) return undefined;
    calls.push([action, JSON.parse(await readFile(path.join(root, '.pipeline', `link-request-${selection.linkRequestId}.json`), 'utf8'))]);
    plugin.runner.snapshot.status = status as never; return {};
  };
  const view = (await plugin.openLog())!; await view.ready; Modal.opened = []; Notice.messages = [];
  view.select('My Notes/A.md'); click(view.contentEl, 'Link to…');
  tree(view.contentEl).find(node => node.classList.contains('research-log-row') && texts(node).includes('B'))!.events.get('click')!(); await settle();
  status = 'failed'; click(Modal.opened[0].contentEl, 'Add link'); await settle(); await new Promise(resolve => setTimeout(resolve, 50));
  assert.ok(button(Modal.opened[0].contentEl, 'Add link'), 'the window stays when nothing was written'); assert.deepEqual(Notice.messages, []);
  status = 'completed'; click(Modal.opened[0].contentEl, 'Add link'); await settle(); await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(Notice.messages, ['Link added.']); assert.deepEqual(texts(Modal.opened[0].contentEl), []);
  const link = { source: 'My Notes/A.md', target: 'Concepts/B.md', relation: 'applies' };
  assert.deepEqual(calls.splice(0), [['addLink', { links: [link] }], ['addLink', { links: [link] }]]);
  tree(view.contentEl).find(node => node.text === 'Network')!.parentElement!.events.get('click')!();
  tree(view.contentEl).find(node => node.classList.contains('research-log-line'))!.events.get('click')!();
  click(view.contentEl, 'Remove link'); assert.deepEqual(calls, []);
  click(Modal.opened[1].contentEl, 'Remove link'); await settle(); await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(calls, [['removeLink', link]]); assert.deepEqual(await readdir(path.join(root, '.pipeline')), [], 'no request is left behind');
  plugin.onunload();
});
