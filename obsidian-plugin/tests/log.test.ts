import test from 'node:test';
import assert from 'node:assert/strict';
import { App, Element, TFile, WorkspaceLeaf } from 'obsidian';
import { LogStore, emptyState, readState } from '../src/log/index';
import { CARD, CELL, FIRST_CELL, Places, arrange, arrangeGroups, freeNear, placeGrouped, placeNew, setSizes } from '../src/log/layout';
import { LINES } from '../src/log/relations';
import { defaultLook, readLook } from '../src/log/look';
import { border, direct, drawn, labels, middle, route, shape, spread } from '../src/log/lines';
import { RELATIONS, buildLog, grouped, mainConnection, matching, noFilters, parseNote, plainText } from '../src/log/model';
import { readable } from '../src/log/panel';
import { LogHost, LogView } from '../src/log/view';
import { click, settle, texts, tree } from './helpers';

const FIRST = `---
id: "zotero:AAAA1111"
kind: "literature"
aliases: ["Author 1998"]
authors: ["Author, A."]
year: 1998
zotero: "zotero://select/library/items/AAAA1111"
status: "in-progress"
investigations: ["[[Questions/Why]]"]
topics: ["Heat"]
---
<!-- managed:start -->
# First paper

Author, A. · 1998 · [Open in Zotero](zotero://select/library/items/AAAA1111)

**Gist:** Energy $E$ is balanced.

## Core ideas

- Balance holds (on average) here. → *applies* [[Concepts/Balance|Balance]] · *contradicts* [[Literature/Second#^i2|Other 2001]] ([p. 3](zotero://open-pdf/library/items/AAAA1111?page=3)) ^i1
- Plain fact ([p. 4](zotero://open-pdf/library/items/AAAA1111?page=4)) ^i2

## Open questions

- What about noise?
<!-- managed:end -->

## Your additions

Write here. This section is never changed by the tool.
`;
const files = (): TFile[] => [
  new TFile('Literature/First.md', FIRST),
  new TFile('Literature/Second.md', '---\nkind: "literature"\naliases: ["Other 2001"]\nyear: 2001\nstatus: "reviewed"\n---\n# Second paper\n\n**Gist:** No balance.\n\n- The balance fails. ([p. 1](zotero://open-pdf/library/items/BBBB2222?page=1)) ^i2\n'),
  new TFile('Concepts/Balance.md', '---\nkind: "concept"\nstatus: "in-progress"\ninvestigations: ["[[Questions/Why]]"]\n---\n# Balance\n\n## Definition\n\n- Energy in equals energy out. ([[Literature/First#^i1|Author 1998]])\n\n## Relevant literature\n\n- [[Literature/First#^i1|Author 1998]]: uses it for heat\n'),
  new TFile('Concepts/Noise.md', '---\nkind: concept\nstatus: lead\n---\n# Noise\n\n**Found in:** [[First]]\n'),
  new TFile('My Notes/idea.md', 'Just a thought about [[Concepts/Balance]].\n\n```\n[[Concepts/Noise]]\n```\n'),
  new TFile('Questions/Why.md', '---\nkind: question\n---\n# Why is it balanced?\n'),
  new TFile('Home.md', '[[Concepts/Balance]]'),
];
const app = (notes = files()): App => { const result = new App(); result.files = notes; result.started = true; return result; };
async function store(on = app()): Promise<LogStore> { const result = new LogStore(on as never, 'state.json'); await result.load(); return result; }

test('notes written by Python become entries with typed, explained connections', async () => {
  const { log } = await store();
  assert.deepEqual([...log.entries.keys()], ['Literature/First.md', 'Literature/Second.md', 'Concepts/Balance.md', 'Concepts/Noise.md', 'My Notes/idea.md', 'Questions/Why.md']);
  const first = log.entries.get('Literature/First.md')!;
  assert.deepEqual([first.title, first.label, first.year, first.questions, first.investigations, first.gist, first.topics],
    ['First paper', 'Author 1998', 1998, 1, ['Questions/Why.md'], 'Energy $E$ is balanced.', ['Heat']]);
  assert.deepEqual(first.facts, { i1: 'Balance holds (on average) here.', i2: 'Plain fact' });
  assert.equal(log.entries.get('Concepts/Noise.md')!.status, 'lead');
  assert.equal(log.entries.get('My Notes/idea.md')!.gist, 'Just a thought about Balance.');
  const contradiction = log.edges.find(edge => edge.key.includes('Second'))!;
  assert.deepEqual(contradiction.connections, [{ source: 'Literature/First.md', target: 'Literature/Second.md', relation: 'contradicts',
    text: 'Balance holds (on average) here.', explanation: '', targetText: 'The balance fails.' }]);
  const balance = log.edges.find(edge => edge.a === 'Concepts/Balance.md' && edge.b === 'Literature/First.md')!;
  assert.equal(balance.connections.length, 3, 'one line for all links of a pair');
  assert.equal(mainConnection(balance).relation, 'applies', 'a stated relation wins over the source references of the concept');
  assert.ok(balance.connections.some(connection => connection.explanation === 'uses it for heat' && connection.text === ''));
  assert.ok(!log.edges.some(edge => edge.key.includes('idea') && edge.key.includes('Noise')), 'code is not a link');
});

test('personal connections, sources and odd input are read safely', () => {
  const resolve = (link: string) => `${link}.md`;
  const note = parseNote('My Notes/a.md', '## Connections\r\n\r\n- *generalizes* [[Concepts/X|X]]: wider\r\n- [[Images/x.png]] [[]]\r\n', { status: 'nonsense', topics: 'one' }, resolve)!;
  assert.deepEqual(note.links, [{ target: 'Concepts/X.md', block: undefined, label: 'X', relation: 'generalizes', text: '', explanation: 'wider' }]);
  assert.deepEqual([note.entry.status, note.entry.topics, note.entry.title], ['in-progress', ['one'], 'a']);
  const work = parseNote('My Work/w.md', '- Uses *applies* loosely (main.tex, Section 2) ^i1\n- Kept (as written) ^i2', {}, resolve)!;
  assert.deepEqual(work.entry.facts, { i1: 'Uses *applies* loosely', i2: 'Kept (as written)' });
  assert.equal(parseNote('Home.md', 'x', {}, resolve), undefined);
  assert.equal(plainText('**A** [[Concepts/X|the X]] and [p. 3](zotero://x) ^i1'), 'A the X and p. 3');
  assert.equal(readable(FIRST).includes('managed'), false); assert.equal(readable(FIRST).includes('#^i2|Other') && !/\^i\d$/m.test(readable(FIRST)), true, 'only the marker at the end of a line goes');
  assert.ok(!readable(FIRST).includes('Your additions') && !readable(FIRST).includes('# First paper'));
});

test('groups, filters and sorting follow the notes', async () => {
  const { log } = await store(); const all = matching(log, noFilters(), {});
  const questions = grouped(log, all, 'investigation', 'title');
  assert.deepEqual(questions.map(branch => [branch.title, branch.entries.map(entry => entry.label)]),
    [['Why is it balanced?', ['Author 1998', 'Balance']], ['No central question', ['idea', 'Noise', 'Other 2001']]]);
  assert.deepEqual(grouped(log, all, 'kind', 'newest')[0].entries.map(entry => entry.year), [2001, 1998]);
  const only = (filters: object) => matching(log, { ...noFilters(), ...filters }, { 'Literature/First.md': log.entries.get('Literature/First.md')!.version }).map(entry => entry.label);
  assert.deepEqual(only({ status: 'lead' }), ['Noise']); assert.deepEqual(only({ query: 'balance FAILS' }), ['Other 2001']);
  assert.deepEqual(only({ only: 'questions' }), ['Author 1998']); assert.ok(!only({ only: 'new' }).includes('Author 1998'));
  assert.deepEqual(only({ investigation: 'none', kind: 'literature' }), ['Other 2001']);
});

const cards = (...names: string[]) => names.map(path => ({ path, group: '' }));
const apart = (places: Places) => Object.values(places).every((p, i, all) => all.every((q, j) => i === j || Math.abs(p.x - q.x) >= CARD.width || Math.abs(p.y - q.y) >= CARD.height));

test('new cards stand next to what they connect to and move nothing', () => {
  const before = placeNew({}, cards('a', 'b', 'c'), [{ a: 'a', b: 'b' }]);
  assert.ok(apart(before));
  const moved = { ...before, a: { x: 3000, y: 40, pinned: true } };
  const after = placeNew(moved, cards('a', 'b', 'c', 'd'), [{ a: 'a', b: 'b' }, { a: 'a', b: 'd' }]);
  for (const path of ['a', 'b', 'c']) assert.deepEqual(after[path], moved[path as 'a']);
  assert.ok(Math.abs(after.d.x - 3000) <= 500 && apart(after));
  assert.deepEqual(freeNear([], { x: 10, y: 10 }), { x: 0, y: 0 });
});

test('rearranging keeps pinned cards and never overlaps, also for a large project', () => {
  const names = Array.from({ length: 150 }, (_, i) => `n${i}`), ties = names.slice(1).map((b, i) => ({ a: names[Math.floor(i / 3)], b }));
  const start = placeNew({}, cards(...names), ties); start.n5 = { x: 5000, y: 5000, pinned: true };
  const began = Date.now(), result = arrange(start, cards(...names), ties);
  assert.deepEqual(result.n5, { x: 5000, y: 5000, pinned: true }); assert.equal(Object.keys(result).length, 150);
  assert.ok(apart(result)); assert.ok(Date.now() - began < 5000);
  assert.deepEqual(arrange(start, cards(...names), ties), result, 'the same project gives the same picture');
});

test('grouped cards stand in one block per question, and only a new question moves a card', () => {
  const names = Array.from({ length: 40 }, (_, i) => `n${String(i).padStart(2, '0')}`), of = (i: number) => ['Q1', 'Q2', 'Q3', ''][i % 7 % 4];
  const all = names.map((path, i) => ({ path, group: of(i) })), ties = names.slice(3).map((b, i) => ({ a: names[Math.floor(i / 2)], b }));
  const places = placeGrouped({}, all, ties);
  assert.ok(apart(places)); assert.deepEqual(placeGrouped({}, all, ties), places, 'the same project gives the same picture');
  const box = (group: string) => { const own = Object.values(places).filter(place => place.group === group); return [Math.min(...own.map(p => p.x)), Math.max(...own.map(p => p.x)), Math.min(...own.map(p => p.y)), Math.max(...own.map(p => p.y))]; };
  const boxes = ['Q1', 'Q2', 'Q3', ''].map(box);
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach(b => assert.ok(a[1] < b[0] - CELL.x || b[1] < a[0] - CELL.x || a[3] < b[2] - CELL.y || b[3] < a[2] - CELL.y, 'a free row or column between two questions')));
  const near = (path: string, group: string, now: Places) => Object.entries(now).some(([other, p]) => other !== path && p.group === group && Math.hypot(p.x - now[path].x, p.y - now[path].y) <= Math.hypot(CELL.x, CELL.y) + 1);
  const later = [...all.map(card => card.path === 'n01' ? { ...card, group: 'Q3' } : card), { path: 'new', group: 'Q1' }], after = placeGrouped(places, later, ties);
  for (const path of names) if (path !== 'n01') assert.equal(after[path], places[path]);
  assert.ok(apart(after) && near('new', 'Q1', after) && near('n01', 'Q3', after) && after.n01.group === 'Q3');
  const pinned = { ...places, n01: { ...places.n01, x: 9000, y: 9000, pinned: true } };
  assert.deepEqual(placeGrouped(pinned, later, ties).n01, { x: 9000, y: 9000, pinned: true, group: 'Q3' }, 'a card the user moved stays');
  const again = arrangeGroups(pinned, all, ties); assert.ok(apart(again)); assert.deepEqual(again.n01, pinned.n01);
  const large = Array.from({ length: 400 }, (_, i) => ({ path: `m${i}`, group: `Q${i % 5}` })), began = Date.now();
  assert.ok(apart(arrangeGroups({}, large, large.slice(1).map((card, i) => ({ a: `m${i >> 1}`, b: card.path }))))); assert.ok(Date.now() - began < 5000);
});

test('stored state is validated, survives renames and colors stay when questions are added', async () => {
  assert.deepEqual(readState('x'), emptyState());
  const odd = readState({ mode: 'bad', cell: CELL, places: { a: { x: 1, y: 'no' }, b: { x: 1, y: 2, pinned: true } }, camera: { x: 0, y: 0, zoom: 99 }, filters: { query: 3, kind: 'concept' } });
  assert.deepEqual([odd.mode, odd.places, odd.camera, odd.filters.kind, odd.filters.query], ['catalogue', { b: { x: 1, y: 2, pinned: true } }, { x: 0, y: 0, zoom: 2 }, 'concept', '']);
  const vault = app(), log = await store(vault);
  const color = log.color('Questions/Why.md');
  vault.files.push(new TFile('Questions/A new one.md', '# New?')); await log.rebuild();
  assert.equal(log.color('Questions/Why.md'), color); assert.notEqual(log.color('Questions/A new one.md'), color);
  log.state.places['Concepts/Noise.md'] = { x: 7, y: 7 }; log.state.selected = 'Concepts/Noise.md';
  const noise = vault.files.find(file => file.path === 'Concepts/Noise.md')!; noise.path = 'Concepts/Random noise.md';
  log.renamed(noise as never, 'Concepts/Noise.md'); await log.rebuild(); await log.flush();
  const saved = JSON.parse(await vault.vault.adapter.read('state.json'));
  assert.deepEqual([saved.places['Concepts/Random noise.md'], saved.selected], [{ x: 7, y: 7 }, 'Concepts/Random noise.md']);
});

test('places saved for a closer grid are spread once, in the same arrangement', () => {
  const old = { places: { a: { x: 0, y: 0 }, b: { x: 2 * FIRST_CELL.x, y: -FIRST_CELL.y, pinned: true } }, camera: { x: 1, y: 1, zoom: 1 }, legend: false };
  const state = readState(old);
  assert.deepEqual(state.places, { a: { x: 0, y: 0 }, b: { x: 2 * CELL.x, y: -CELL.y, pinned: true } });
  assert.deepEqual([state.camera, state.legend, emptyState().legend], [undefined, false, true], 'the wider picture is shown whole');
  assert.deepEqual(readState(JSON.parse(JSON.stringify(state))).places, state.places);
  const grouped = readState({ cell: CELL, arrange: 'question', areas: { a: { x: 1, y: 2, group: 'Q' }, b: { x: 'no', y: 2 } } });
  assert.deepEqual([grouped.arrange, grouped.areas, readState({ arrange: 'x' }).arrange], ['question', { a: { x: 1, y: 2, group: 'Q' } }, 'links']);
  assert.deepEqual(readState({ hidden: ['applies', 'x', 3, ''] }).hidden, ['applies', '']);
  assert.deepEqual(readState({ ...old, cell: { x: 0, y: 'no' } }).places, state.places);
});

test('a stored look keeps valid choices and forgets the rest', () => {
  assert.deepEqual(readLook('x'), defaultLook()); assert.deepEqual(readLook(JSON.parse(JSON.stringify(defaultLook()))), defaultLook());
  const look = readLook({
    lines: { applies: { color: '#12abEF', stroke: 'double', head: 'none' }, supports: { color: 'red;}', stroke: 'constructor', head: 3 }, other: { color: 'red' } },
    icons: { concept: 'flame', literature: '<b>' }, sizes: { cardWidth: 9999, cardHeight: 'big', gapX: 100 },
  });
  assert.deepEqual(look.lines.applies, { color: '#12abEF', stroke: 'double', head: 'none' }); assert.deepEqual(look.lines.supports, defaultLook().lines.supports);
  assert.deepEqual([look.icons.concept, look.icons.literature, 'other' in look.lines], ['flame', 'file-text', false]);
  assert.deepEqual([look.sizes.cardWidth, look.sizes.cardHeight, look.sizes.gapX], [360, 76, 100]);
});

test('another card size spreads the cards, and going back restores them', async () => {
  const log = await store(); log.state.places = { a: { x: 360, y: 190, pinned: true } }; log.state.camera = { x: 1, y: 1, zoom: 1 };
  const look = defaultLook(); look.sizes.cardWidth = 300; look.sizes.gapY = 40; let told = 0; const stop = log.listen(() => { told++; });
  try {
    log.restyle(look); assert.deepEqual([CARD.width, CELL.x, CELL.y, told], [300, 460, 116, 1]);
    const at = () => { const { x, y, pinned } = log.state.places.a; return [Math.round(x), Math.round(y), pinned]; };
    assert.deepEqual([at(), log.state.cell, log.state.camera], [[460, 116, true], { x: 460, y: 116 }, undefined]);
    log.restyle(defaultLook()); assert.deepEqual(at(), [360, 190, true]);
  } finally { setSizes(defaultLook().sizes); stop(); await log.flush(); }
});

test('a chosen question color is kept, and new questions take another', async () => {
  const vault = app(), log = await store(vault); log.paint('Questions/Why.md', 'orange');
  assert.equal(log.color('Questions/Why.md'), 'var(--color-orange)');
  for (const name of ['A', 'B']) vault.files.push(new TFile(`Questions/${name}.md`, `# ${name}?`));
  await log.rebuild(); assert.deepEqual([log.colorName('Questions/A.md'), log.colorName('Questions/B.md')], ['blue', 'green']);
  log.paint('Questions/A.md', '#123456'); await log.flush();
  const saved = readState(JSON.parse(await vault.vault.adapter.read('state.json')));
  assert.deepEqual([saved.colors['Questions/Why.md'], saved.colors['Questions/A.md']], ['orange', '#123456']);
  assert.deepEqual(readState({ colors: { a: 'url(x)', b: 1.5 } }).colors, {}); assert.equal(log.color(undefined), 'var(--text-faint)');
});

test('an entry is new until opened, and again after its text changes', async () => {
  const vault = app(), log = await store(vault);
  assert.equal(log.isNew('Literature/Second.md'), true); log.see('Literature/Second.md'); assert.equal(log.isNew('Literature/Second.md'), false);
  const note = vault.files[1]; note.change(note.text.replace('"reviewed"', '"lead"')); await log.rebuild();
  assert.equal(log.isNew('Literature/Second.md'), false, 'a status is not new content');
  note.change(`${note.text}\nMore.`); await log.rebuild(); assert.equal(log.isNew('Literature/Second.md'), true);
  await log.flush();
});

test('both modes share selection and filters; cards, lines and the panel follow the notes', async () => {
  const vault = app(), log = await store(vault); const calls: unknown[] = [];
  const host: LogHost = { openNote: path => { calls.push(path); }, setStatus: (path, status) => { calls.push([path, status]); }, newLead: () => {}, newQuestion: () => {}, confirm: (_t, _m, _l, proceed) => proceed() };
  const view = new LogView(new WorkspaceLeaf(vault), log as never, host); await view.onOpen(); await view.ready;
  const el = view.contentEl as unknown as Element;
  const labelled = (label: string) => tree(el).find(node => node.attributes['aria-label'] === label
    || (node.attributes['aria-labelledby'] && node.children.some(child => child.attributes.id === node.attributes['aria-labelledby'] && child.text === label)))!;
  labelled('Paper: First paper').events.get('click')!(); await settle();
  assert.ok(texts(el).includes('Linked from (3)')); assert.equal(log.isNew('Literature/First.md'), false);
  const status = labelled('Status of this entry'); status.value = 'reviewed'; status.events.get('change')!();
  click(el, 'Open note'); assert.deepEqual(calls, [['Literature/First.md', 'reviewed'], 'Literature/First.md']);
  const network = tree(el).find(node => node.text === 'Network')!.parentElement!; network.events.get('click')!(); await settle();
  const card = () => tree(el).filter(node => node.classList.contains('research-log-card'));
  assert.equal(card().length, 5, 'central questions color cards and are not cards');
  assert.equal(card().filter(node => node.classList.contains('is-selected')).length, 1);
  const line = labelled('Author 1998 contradicts Other 2001'); assert.ok(line.classList.contains('is-contradicts'));
  line.events.get('click')!(); await settle();
  assert.ok(texts(el).includes('↓ contradicts') && texts(el).includes('The balance fails.'));
  const near = () => tree(el).filter(node => node.classList.contains('is-near') && node.classList.contains('research-log-line')).length;
  const noise = labelled('Concept: Noise'), other = labelled('Author 1998 contradicts Other 2001');
  assert.equal(near(), 1, 'the selected line');
  noise.events.get('pointerenter')!(); assert.ok(near() >= 1 && !other.classList.contains('is-near'), 'the lines of the card pointed at');
  other.events.get('pointerenter')!(); assert.ok(near() === 1 && labelled('Paper: Second paper').classList.contains('is-near'), 'a line with its cards');
  const world = tree(el).find(node => node.classList.contains('research-log-world'))!, bright = () => card().filter(node => node.classList.contains('is-near')).length;
  assert.deepEqual([world.classList.contains('has-focus'), bright()], [true, 2], 'the other cards fade');
  const popups = tree(world).filter(node => node.attributes['aria-label'] || node.title); assert.deepEqual(popups, [], 'nothing pops up under the pointer');
  other.events.get('pointerleave')!();
  const stage = tree(el).find(node => node.classList.contains('research-log-stage'))!;
  const press = (x: number) => {
    stage.events.get('pointerdown')!({ button: 0, clientX: 0, clientY: 0, pointerId: 1, target: stage });
    stage.events.get('pointermove')!({ clientX: x, clientY: 0 }); stage.events.get('pointerup')!({ type: 'pointerup' });
  };
  press(80); assert.equal(near(), 1, 'moving the view keeps the selection');
  press(2); assert.equal(near(), 0); assert.ok(!world.classList.contains('has-focus')); assert.ok(!texts(el).includes('↓ contradicts'));
  labelled('Paper: First paper').events.get('keydown')!({ key: 'Enter' }); assert.equal(log.state.selected, 'Literature/First.md');
  press(0); assert.equal(log.state.selected, undefined); assert.ok(!texts(el).includes('Open note'));
  const legend = tree(el).find(node => node.classList.contains('research-log-legend'))!;
  assert.deepEqual(texts(legend).filter(text => LINES.some(([, meaning]) => meaning === text)), LINES.map(([, meaning]) => meaning));
  const lines = () => tree(el).filter(node => node.classList.contains('research-log-line') && !legend.contains(node));
  const all = lines().length, before = JSON.stringify(log.state.places), show = (label: string, on: boolean) => { const box = tree(legend).find(node => node.tag === 'label' && texts(node).includes(label))!.children[0]; box.checked = on; box.events.get('change')!(); };
  show('contradicts', false); assert.equal(lines().length, all - 1); assert.ok(texts(legend).includes('Legend · 1 hidden'));
  show('applies', false); assert.ok(labelled('Balance mentions Author 1998'), 'the next kind of link between the two is shown instead');
  assert.deepEqual([log.state.hidden, JSON.stringify(log.state.places)], [['applies', 'contradicts'], before]);
  show('applies', true); show('contradicts', true); assert.deepEqual([lines().length, log.state.hidden], [all, []]);
  const places = JSON.stringify(log.state.places), search = labelled('Search entries');
  search.value = 'noise'; search.events.get('input')!();
  assert.equal(card().filter(node => node.classList.contains('is-dimmed')).length, 2, 'three notes mention it'); assert.equal(JSON.stringify(log.state.places), places);
  vault.files.push(new TFile('Concepts/Entropy.md', '# Entropy\n\n[[Concepts/Balance]]')); await log.rebuild();
  const linked = JSON.stringify(log.state.places), by = (value: string) => { const input = labelled('Arrange cards'); input.value = value; input.events.get('change')!(); };
  const areas = () => tree(el).filter(node => node.classList.contains('research-log-area')).length;
  assert.equal(areas(), 0); by('question'); assert.deepEqual([areas(), card().length], [2, 6]);
  assert.ok(texts(el).includes('No central question')); assert.equal(log.state.areas['Concepts/Balance.md'].group, 'Questions/Why.md');
  labelled('Central question: Why is it balanced?').events.get('click')!(); assert.equal(log.state.selected, 'Questions/Why.md');
  assert.deepEqual(card().filter(node => node.classList.contains('is-near')).length, 2, 'the cards of the question stand out');
  const why = vault.files.find(file => file.path === 'Questions/Why.md')!, area = JSON.stringify(log.state.areas); why.path = 'Questions/Reason.md'; log.renamed(why as never, 'Questions/Why.md');
  assert.equal(JSON.stringify(log.state.areas), area.replaceAll('Questions/Why.md', 'Questions/Reason.md'));
  by('links'); assert.deepEqual([areas(), JSON.stringify(log.state.places)], [0, linked], 'the other arrangement is as it was');
  assert.equal(card().length, 6); for (const [path, place] of Object.entries(JSON.parse(places))) assert.deepEqual(log.state.places[path], place);
  await view.onClose();
});

test('every relation has its own shape, and inverse relations look the same', () => {
  const connection = (relation: string) => ({ source: 'A', target: 'B', relation, text: '', explanation: '', targetText: '' });
  assert.deepEqual(drawn(connection('generalizes')), { from: 'B', to: 'A', relation: 'special case of' });
  assert.deepEqual(drawn(connection('special case of')), { from: 'A', to: 'B', relation: 'special case of' });
  const known = LINES.map(([relation]) => relation);
  for (const relation of [...Object.keys(RELATIONS), '']) assert.ok(known.includes(drawn(connection(relation)).relation), relation);
  const look = defaultLook().lines, at = (relation: string) => shape(look[relation], direct({ x: 0, y: 0 }, { x: 100, y: 0 }));
  assert.deepEqual(at('applies'), { line: 'M 0 0 Q 50 0 100 0', head: 'M 88 7 L 100 0 L 88 -7' });
  assert.ok(at('supports').head.endsWith('Z') && at('special case of').head.endsWith('Z'), 'closed heads, told apart by their filling');
  assert.equal(at('contradicts').head, 'M 44 -6 L 56 6 M 44 6 L 56 -6', 'no direction: a cross in the middle');
  assert.equal(at('same idea as').line, 'M 0 -3 Q 50 -3 100 -3 M 0 3 Q 50 3 100 3');
  assert.deepEqual(at(''), { line: 'M 0 0 Q 50 0 100 0', head: '' });
});

test('a line bends around a card in its way, and only then', () => {
  const from = { x: 0, y: 0 }, to = { x: 0, y: 2 * CELL.y }, between = { x: 0, y: CELL.y };
  assert.deepEqual(route(from, to, [{ x: CELL.x, y: CELL.y }]), direct(border(from, to), border(to, from)));
  const passes = (card: { x: number; y: number }, others: { x: number; y: number }[]) => Math.abs(middle(route(from, to, others)).x - card.x) > CARD.width / 2;
  assert.ok(passes(between, [between]));
  const left = { x: -CELL.x, y: CELL.y }, right = { x: CELL.x, y: CELL.y };
  for (const card of [left, between, right]) assert.ok(passes(card, [left, between, right]), 'between two columns');
  const row = route(from, { x: 2 * CELL.x, y: 0 }, [{ x: CELL.x, y: 0 }]); assert.ok(Math.abs(middle(row).y) > CARD.height / 2);
  assert.deepEqual(route(from, from, []).start, from);
});

test('lines that reach the same side of a card end apart, in order, and on the card', () => {
  const to = { x: 0, y: 0 }, tied = (from: { x: number; y: number }) => ({ from, to, way: route(from, to, []) });
  const below = [-1, 0, 1].map(column => tied({ x: column * 60, y: 3 * CELL.y })), ends = spread(below).map(way => way.end);
  assert.ok(ends[1].x - ends[0].x >= 21.9 && ends[2].x - ends[1].x >= 21.9); assert.equal(new Set(ends.map(end => end.y)).size, 1);
  const many = spread(Array.from({ length: 30 }, (_, i) => tied({ x: (i - 15) * 5, y: 3 * CELL.y }))).map(way => way.end.x);
  assert.ok(many.every((x, i) => Math.abs(x) <= CARD.width / 2 && (!i || x > many[i - 1])));
  assert.deepEqual(spread([tied({ x: 0, y: CELL.y })])[0], tied({ x: 0, y: CELL.y }).way, 'a single line stays centered');
});

test('labels of crossing lines do not cover each other', () => {
  const [a, b] = labels([direct({ x: 0, y: 0 }, { x: 400, y: 400 }), direct({ x: 400, y: 0 }, { x: 0, y: 400 })]);
  assert.deepEqual(a, { x: 200, y: 200 }); assert.ok(Math.abs(a.x - b.x) > 110 || Math.abs(a.y - b.y) > 18);
});

test('a line ends at the border of a card', () => {
  assert.deepEqual(border({ x: 0, y: 0 }, { x: 1000, y: 0 }), { x: CARD.width / 2 + 4, y: 0 });
  assert.deepEqual(border({ x: 5, y: 5 }, { x: 5, y: 5 }), { x: 5, y: 5 });
  assert.deepEqual(buildLog([]).edges, []);
});
