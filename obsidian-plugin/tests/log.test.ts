import test from 'node:test';
import assert from 'node:assert/strict';
import { App, Element, Notice, TFile, WorkspaceLeaf } from 'obsidian';
import { LogStore, emptyState, readState } from '../src/log/index';
import { CARD, HEX, Hex, around, freeNear, hexAt, keyOf, outline, placeIn, setSizes } from '../src/log/hex';
import { Card, Places, arrangeTopics, placeByTopic } from '../src/log/topics';
import { LinkModal, LinkRequest } from '../src/log/link';
import { LINES } from '../src/log/relations';
import { defaultLook, readLook } from '../src/log/look';
import { border, direct, drawn, labels, middle, route, shape, spread } from '../src/log/lines';
import { RELATIONS, buildLog, byField, filtering, mainConnection, matching, noFilters, parseNote, plainText } from '../src/log/model';
import { readable } from '../src/log/panel';
import { LogHost, LogView } from '../src/log/view';
import { choose, click, field, settle, texts, tree } from './helpers';

const FIRST = `---
id: "zotero:AAAA1111"
kind: "literature"
aliases: ["Author 1998"]
authors: ["Author, A."]
year: 1998
zotero: "zotero://select/library/items/AAAA1111"
status: "in-progress"
field: "[[Fields/Physics]]"
topics: ["[[Topics/Heat]]", "free text"]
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
  new TFile('Concepts/Balance.md', '---\nkind: "concept"\nstatus: "in-progress"\nfield: ["[[Fields/Physics]]", "[[Fields/Geometry]]"]\ntopics: ["[[Topics/Heat]]"]\n---\n# Balance\n\n## Definition\n\n- Energy in equals energy out. ([[Literature/First#^i1|Author 1998]])\n\n## Relevant literature\n\n- [[Literature/First#^i1|Author 1998]]: uses it for heat\n'),
  new TFile('Concepts/Noise.md', '---\nkind: concept\nstatus: lead\n---\n# Noise\n\n**Found in:** [[First]]\n'),
  new TFile('My Notes/idea.md', 'Just a thought about [[Concepts/Balance]].\n\n```\n[[Concepts/Noise]]\n```\n'),
  new TFile('Topics/Heat.md', '---\nkind: topic\n---\n# Heat and work\n'),
  new TFile('Fields/Physics.md', '---\nkind: field\n---\n# Physics\n'), new TFile('Fields/Geometry.md', '# Geometry\n'),
  new TFile('Questions/Old.md', '# A question of an earlier version?\n'),
  new TFile('Home.md', '[[Concepts/Balance]]'),
];
const app = (notes = files()): App => { const result = new App(); result.files = notes; result.started = true; return result; };
async function store(on = app()): Promise<LogStore> { const result = new LogStore(on as never, 'state.json'); await result.load(); return result; }

test('notes written by Python become entries with typed, explained connections', async () => {
  const { log } = await store();
  assert.deepEqual([...log.entries.keys()], ['Literature/First.md', 'Literature/Second.md', 'Concepts/Balance.md', 'Concepts/Noise.md', 'My Notes/idea.md', 'Topics/Heat.md', 'Fields/Physics.md', 'Fields/Geometry.md']);
  const first = log.entries.get('Literature/First.md')!;
  assert.deepEqual([first.title, first.label, first.year, first.questions, first.field, first.gist, first.topics],
    ['First paper', 'Author 1998', 1998, 1, 'Fields/Physics.md', 'Energy $E$ is balanced.', ['Topics/Heat.md']]);
  assert.deepEqual(['Literature/First.md', 'Concepts/Balance.md'].map(path => [log.entries.get(path)!.field, log.entries.get(path)!.manyFields]), [['Fields/Physics.md', false], ['Fields/Physics.md', true]], 'only the first field counts');
  assert.deepEqual(first.facts, { i1: 'Balance holds (on average) here.', i2: 'Plain fact' });
  assert.equal(log.entries.get('Concepts/Noise.md')!.status, 'lead');
  assert.equal(log.entries.get('My Notes/idea.md')!.gist, 'Just a thought about Balance.');
  const contradiction = log.edges.find(edge => edge.key.includes('Second'))!;
  assert.deepEqual(contradiction.connections, [{ idea: 'i1', source: 'Literature/First.md', target: 'Literature/Second.md', relation: 'contradicts',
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
  assert.deepEqual([note.entry.status, note.entry.topics, note.entry.field, note.entry.title], ['in-progress', [], undefined, 'a']);
  const work = parseNote('My Work/w.md', '- Uses *applies* loosely (main.tex, Section 2) ^i1\n- Kept (as written) ^i2', {}, resolve)!;
  assert.deepEqual(work.entry.facts, { i1: 'Uses *applies* loosely', i2: 'Kept (as written)' });
  assert.equal(parseNote('Home.md', 'x', {}, resolve), undefined);
  assert.equal(plainText('**A** [[Concepts/X|the X]] and [p. 3](zotero://x) ^i1'), 'A the X and p. 3');
  assert.equal(readable(FIRST).includes('managed'), false); assert.equal(readable(FIRST).includes('#^i2|Other') && !/\^i\d$/m.test(readable(FIRST)), true, 'only the marker at the end of a line goes');
  assert.ok(!readable(FIRST).includes('Your additions') && !readable(FIRST).includes('# First paper'));
});

test('the catalogue has every entry once, under its field, and filters exclude', async () => {
  const { log } = await store(); const all = matching(log, noFilters(), {}), shown = (entries = all, empty = true) => byField(log, entries, empty).map(branch => [branch.title, branch.entries.map(entry => entry.label)]);
  assert.deepEqual(shown(), [['Geometry', []], ['Physics', ['Author 1998', 'Balance']], ['No field', ['idea', 'Noise', 'Other 2001']]]);
  const only = (filters: object) => matching(log, { ...noFilters(), ...filters }, { 'Literature/First.md': log.entries.get('Literature/First.md')!.version }).map(entry => entry.label);
  assert.deepEqual(shown(matching(log, { ...noFilters(), kind: 'concept' }, {}), false), [['Physics', ['Balance']], ['No field', ['Noise']]]);
  assert.deepEqual(only({ status: 'lead' }), ['Noise']); assert.deepEqual(only({ query: 'balance FAILS' }), ['Other 2001']); assert.ok(only({ query: 'heat' }).includes('Balance'), 'topics are searched, too');
  assert.deepEqual(only({ only: 'questions' }), ['Author 1998']); assert.ok(!only({ only: 'new' }).includes('Author 1998'));
  assert.deepEqual(only({ topic: 'none', kind: 'literature' }), ['Other 2001']); assert.deepEqual(only({ topic: 'Topics/Heat.md' }), ['Author 1998', 'Balance']);
  assert.deepEqual([only({ field: 'Fields/Physics.md' }), only({ field: 'Fields/Geometry.md' }), only({ field: 'none', kind: 'concept' })], [['Author 1998', 'Balance'], [], ['Noise']]);
  assert.deepEqual([filtering(noFilters()), filtering({ ...noFilters(), query: ' ' }), filtering({ ...noFilters(), topic: 'none' })], [false, false, true]);
});

const cards = (...names: string[]) => names.map(path => ({ path, groups: [] as string[] }));
const at = (column: number, row: number) => placeIn({ column, row });
const hexes = (places: Places) => new Set(Object.values(places).map(place => keyOf(hexAt(place))));
/** In how many pieces the cards that are chosen stand. */
const pieces = (places: Places, chosen: string[]) => {
  const left = new Set(chosen.map(path => keyOf(hexAt(places[path])))); let count = 0;
  for (const first of left) {
    count++; left.delete(first);
    for (const queue = [first]; queue.length;) { const [column, row] = queue.pop()!.split(' ').map(Number); for (const hex of around({ column, row })) if (left.delete(keyOf(hex))) queue.push(keyOf(hex)); }
  }
  return count;
};
const apart = (places: Places) => hexes(places).size === Object.keys(places).length && Object.values(places).every((p, i, all) => all.every((q, j) => i === j || Math.abs(p.x - q.x) >= CARD.width || Math.abs(p.y - q.y) >= CARD.height));

test('hexagons fill the plane, and a card stands in the nearest free one', () => {
  for (const hex of [{ column: 0, row: 0 }, { column: 3, row: -2 }, { column: -5, row: 4 }] as Hex[]) {
    const middle = placeIn(hex); assert.deepEqual(hexAt(middle), hex);
    for (const [dx, dy] of [[0.4, 0], [-0.4, 0.1], [0, 0.45], [0.2, -0.38]]) assert.deepEqual(hexAt({ x: middle.x + dx * HEX.pitch, y: middle.y + dy * HEX.pitch }), hex);
    for (const other of around(hex)) {
      const { x, y } = placeIn(other); assert.ok(Math.abs(Math.hypot(x - middle.x, y - middle.y) - HEX.pitch) < 1e-6, 'all neighbours are equally far');
      assert.ok(around(other).some(back => keyOf(back) === keyOf(hex)));
    }
  }
  assert.deepEqual(freeNear([], { x: 10, y: 10 }), { x: 0, y: 0 });
  assert.deepEqual(hexAt(freeNear([at(2, 2)], { x: at(2, 2).x + 5, y: at(2, 2).y + 60 })), { column: 2, row: 3 });
  const lines = (path: string, letter: string) => path.split(letter).length - 1, ring = around({ column: 0, row: 0 });
  assert.deepEqual([lines(outline([{ column: 0, row: 0 }], 4), 'Q'), lines(outline([{ column: 0, row: 0 }, ring[0]], 4), 'Q')], [6, 10], 'two neighbours share one outline');
  assert.deepEqual([lines(outline(ring, 4), 'Z'), lines(outline([{ column: 0, row: 0 }, { column: 5, row: 0 }], 4), 'Z')], [2, 2], 'a hole and a separate piece have outlines of their own');
});

test('topics are regions in one piece that overlap in the cards they share', () => {
  const all: Card[] = Array.from({ length: 40 }, (_, i) => ({ path: `n${String(i).padStart(2, '0')}`, groups: [['Q1'], ['Q2'], ['Q1', 'Q2'], ['Q3'], ['Q3', 'Q2'], ['Q1'], []][i % 7] }));
  const ties = all.slice(3).map((card, i) => ({ a: all[Math.floor(i / 2)].path, b: card.path })), of = (group: string, cards = all) => cards.filter(card => card.groups.includes(group)).map(card => card.path);
  const places = placeByTopic({}, all, ties);
  assert.ok(apart(places)); assert.deepEqual(placeByTopic({}, all, ties), places, 'the same project gives the same picture');
  for (const group of ['Q1', 'Q2', 'Q3']) assert.equal(pieces(places, of(group)), 1, group);
  assert.equal(pieces(places, all.filter(card => !card.groups.length).map(card => card.path)), 1);
  const middle = (paths: string[]) => { const own = paths.map(path => places[path]); return { x: own.reduce((sum, p) => sum + p.x, 0) / own.length, y: own.reduce((sum, p) => sum + p.y, 0) / own.length }; };
  const far = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y), only = (group: string) => middle(all.filter(card => card.groups.join() === group).map(card => card.path));
  assert.ok(far(only('Q1,Q2'), only('Q1')) < far(only('Q1'), only('Q2')) && far(only('Q1,Q2'), only('Q2')) < far(only('Q1'), only('Q2')), 'shared cards stand between');
});

test('on the map only new topics move a card, and never one the user moved', () => {
  const all: Card[] = Array.from({ length: 24 }, (_, i) => ({ path: `n${String(i).padStart(2, '0')}`, groups: [['Q1'], ['Q2', 'Q1'], ['Q3']][i % 3] })), places = placeByTopic({}, all, []);
  const later = [...all.map(card => card.path === 'n00' ? { ...card, groups: ['Q3'] } : card.path === 'n01' ? { ...card, groups: ['Q1', 'Q2'] } : card), { path: 'new', groups: ['Q1'] }, { path: 'own', groups: ['Q4'] }];
  const after = placeByTopic(places, later, []);
  for (const { path } of all) if (path !== 'n00') assert.equal(after[path], places[path], 'also when another of the same topics is the main one');
  const beside = (path: string, group: string) => around(hexAt(after[path])).some(hex => later.some(card => card.path !== path && card.groups.includes(group) && keyOf(hexAt(after[card.path])) === keyOf(hex)));
  assert.ok(apart(after) && beside('new', 'Q1') && beside('n00', 'Q3')); assert.deepEqual([after.n00.groups, after.own.groups], [['Q3'], ['Q4']]);
  const pinned = { ...places, n00: { ...at(40, 40), pinned: true, groups: ['Q1'] } };
  assert.deepEqual(placeByTopic(pinned, later, []).n00, { ...at(40, 40), pinned: true, groups: ['Q3'] }, 'a card the user moved stays');
  const again = arrangeTopics(pinned, all, []); assert.ok(apart(again)); assert.deepEqual(again.n00, pinned.n00);
  assert.equal(pieces(again, all.filter(card => card.groups.includes('Q1') && card.path !== 'n00').map(card => card.path)), 1, 'it does not pull the others along');
  assert.deepEqual([arrangeTopics({}, [], []), Object.keys(placeByTopic({}, cards('a'), []))], [{}, ['a']]);
});

test('a large map of topics is ready soon', () => {
  const large = Array.from({ length: 400 }, (_, i) => ({ path: `m${i}`, groups: i % 4 ? [`Q${i % 5}`] : [`Q${i % 5}`, `Q${(i + 1) % 5}`] })), began = Date.now();
  assert.ok(apart(arrangeTopics({}, large, large.slice(1).map((card, i) => ({ a: `m${i >> 1}`, b: card.path }))))); assert.ok(Date.now() - began < 5000);
});

test('stored state is validated, survives renames and colors stay when topics are added', async () => {
  assert.deepEqual(readState('x'), emptyState());
  const odd = readState({ mode: 'bad', pitch: HEX.pitch, map: { a: { x: 1, y: 'no' }, b: { x: 1, y: 2, pinned: true } }, camera: { x: 0, y: 0, zoom: 99 }, filters: { query: 3, kind: 'concept' } });
  assert.deepEqual([odd.mode, odd.map, odd.camera, odd.filters.kind, odd.filters.query], ['catalogue', { b: { x: 1, y: 2, pinned: true } }, { x: 0, y: 0, zoom: 2 }, 'concept', '']);
  assert.deepEqual([readState({ filters: { status: 'reviewed' } }).filters.status, readState({ filters: { status: 'lead' } }).filters.status], ['', 'lead'], 'a status of an earlier version');
  const vault = app(), log = await store(vault);
  assert.equal(log.log.entries.get('Literature/Second.md')?.status, 'in-progress', 'as is a note that still has it');
  const color = log.color('Topics/Heat.md');
  vault.files.push(new TFile('Topics/A new one.md', '# New?')); await log.rebuild();
  assert.equal(log.color('Topics/Heat.md'), color); assert.notEqual(log.color('Topics/A new one.md'), color);
  log.state.map['Concepts/Noise.md'] = { x: 7, y: 7 }; log.state.selected = 'Concepts/Noise.md';
  const noise = vault.files.find(file => file.path === 'Concepts/Noise.md')!; noise.path = 'Concepts/Random noise.md';
  log.renamed(noise as never, 'Concepts/Noise.md'); await log.rebuild(); await log.flush();
  const saved = JSON.parse(await vault.vault.adapter.read('state.json'));
  assert.deepEqual([saved.map['Concepts/Random noise.md'], saved.selected], [{ x: 7, y: 7 }, 'Concepts/Random noise.md']);
});

test('the map of an earlier version is drawn anew; the rest of its state stays', () => {
  const old = readState({ mode: 'network', group: 'topic', arrange: 'question', places: { a: { x: 1, y: 2, pinned: true } }, areas: { a: { x: 1, y: 2, groups: ['Questions/Q.md'] } }, pitch: 300, camera: { x: 1, y: 1, zoom: 1 }, legend: false, hidden: ['applies'], viewed: { a: 'v' } });
  assert.deepEqual([old.mode, old.map, old.camera, old.legend, old.viewed, old.pitch], ['network', {}, undefined, false, { a: 'v' }, HEX.pitch]);
  for (const key of ['places', 'areas', 'arrange', 'group', 'sort', 'hidden']) assert.ok(!(key in old), key);
  const now = readState({ pitch: HEX.pitch, map: { a: { x: 1, y: 2, groups: ['T', 3] }, b: { x: 'no', y: 2 } }, camera: { x: 1, y: 1, zoom: 1 } });
  assert.deepEqual([now.map, now.camera], [{ a: { x: 1, y: 2, groups: ['T'] } }, { x: 1, y: 1, zoom: 1 }]);
});

test('a stored look keeps valid choices and forgets the rest', () => {
  assert.deepEqual(readLook('x'), defaultLook()); assert.deepEqual(readLook(JSON.parse(JSON.stringify(defaultLook()))), defaultLook());
  const look = readLook({
    lines: { applies: { color: '#12abEF', stroke: 'double', head: 'none' }, supports: { color: 'red;}', stroke: 'constructor', head: 3 }, other: { color: 'red' } },
    icons: { concept: 'flame', literature: '<b>' }, sizes: { cardWidth: 9999, cardHeight: 'big', gap: 100 },
  });
  assert.deepEqual(look.lines.applies, { color: '#12abEF', stroke: 'double', head: 'none' }); assert.deepEqual(look.lines.supports, defaultLook().lines.supports);
  assert.deepEqual([look.icons.concept, look.icons.literature, 'other' in look.lines], ['flame', 'file-text', false]);
  assert.deepEqual([look.sizes.cardWidth, look.sizes.cardHeight, look.sizes.gap], [360, 76, 100]);
  assert.equal(readLook({ sizes: { cardWidth: 200, cardHeight: 76, gapX: 160, gapY: 114 } }).sizes.gap, 70, 'the old default spacing is the new one');
  assert.equal(readLook({ sizes: { cardWidth: 240, cardHeight: 84, gapX: 200, gapY: 100 } }).sizes.gap, 60);
});

test('another card size spreads the cards, and going back restores them', async () => {
  const log = await store(); log.state.map = { a: { ...at(2, 1), pinned: true } }; log.state.camera = { x: 1, y: 1, zoom: 1 };
  const look = defaultLook(); look.sizes.cardWidth = 300; look.sizes.gap = 100; let told = 0; const stop = log.listen(() => { told++; });
  try {
    log.restyle(look); assert.deepEqual([CARD.width, HEX.pitch, told], [300, 398, 1]);
    const where = () => [hexAt(log.state.map.a), log.state.map.a.pinned, log.state.pitch, log.state.camera];
    assert.deepEqual(where(), [{ column: 2, row: 1 }, true, 398, undefined]);
    log.restyle(defaultLook()); assert.deepEqual(where(), [{ column: 2, row: 1 }, true, 281, undefined]);
  } finally { setSizes(defaultLook().sizes); stop(); await log.flush(); }
});

test('a chosen topic color is kept, and new topics take another', async () => {
  const vault = app(), log = await store(vault); log.paint('Topics/Heat.md', 'orange');
  assert.equal(log.color('Topics/Heat.md'), 'var(--color-orange)');
  for (const name of ['A', 'B']) vault.files.push(new TFile(`Topics/${name}.md`, `# ${name}?`));
  await log.rebuild(); assert.deepEqual([log.colorName('Topics/A.md'), log.colorName('Topics/B.md')], ['blue', 'green']);
  log.paint('Topics/A.md', '#123456'); await log.flush();
  const saved = readState(JSON.parse(await vault.vault.adapter.read('state.json')));
  assert.deepEqual([saved.colors['Topics/Heat.md'], saved.colors['Topics/A.md']], ['orange', '#123456']);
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
  const host: LogHost = { openNote: path => { calls.push(path); }, setStatus: (path, status) => { calls.push([path, status]); }, newLead: () => {}, newField: () => {}, newTopic: () => {},
    addLink: (from, to) => { calls.push(['link', from.path, to.path]); }, removeLink: connection => { calls.push(['remove', connection]); } };
  const view = new LogView(new WorkspaceLeaf(vault), log as never, host); await view.onOpen(); await view.ready;
  const el = view.contentEl as unknown as Element;
  const labelled = (label: string) => tree(el).find(node => node.attributes['aria-label'] === label
    || (node.attributes['aria-labelledby'] && node.children.some(child => child.attributes.id === node.attributes['aria-labelledby'] && child.text === label)))!;
  labelled('Paper: First paper').events.get('click')!(); await settle();
  assert.ok(texts(el).includes('Linked from (3)')); assert.equal(log.isNew('Literature/First.md'), false);
  const status = labelled('Status of this entry'); assert.deepEqual(status.children.map(option => option.value), ['lead', 'in-progress']); assert.deepEqual(status.children.map(option => option.text), ['Rumor', 'Documented']); status.value = 'lead'; status.events.get('change')!();
  click(el, 'Open note'); assert.deepEqual(calls, [['Literature/First.md', 'lead'], 'Literature/First.md']);
  const network = tree(el).find(node => node.text === 'Network')!.parentElement!; network.events.get('click')!(); await settle();
  const card = () => tree(el).filter(node => node.classList.contains('research-log-card'));
  assert.equal(card().length, 5, 'fields and topics are not cards');
  assert.equal(card().filter(node => node.classList.contains('is-selected')).length, 1);
  const line = labelled('Author 1998 contradicts Other 2001'); assert.ok(line.classList.contains('is-contradicts'));
  line.events.get('click')!(); await settle();
  assert.ok(texts(el).includes('↓ contradicts') && texts(el).includes('The balance fails.'));
  click(el, 'Remove link'); const [, removed] = calls.pop() as [string, Record<string, string>];
  assert.deepEqual([removed.source, removed.target, removed.relation, removed.idea], ['Literature/First.md', 'Literature/Second.md', 'contradicts', 'i1']);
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
  assert.deepEqual(tree(legend).filter(node => node.tag === 'input'), [], 'the legend only explains');
  assert.deepEqual(tree(el).filter(node => node.tag === 'button' && node.classList.contains('clickable-icon')).map(node => node.attributes['aria-label']), ['Zoom in', 'Zoom out', 'Show everything']);
  const home = { ...log.state.map['Concepts/Balance.md'] }; log.state.map['Concepts/Balance.md'] = { ...home, x: 9000, y: 9000, pinned: true }; view.select('Concepts/Balance.md');
  tree(el).find(node => node.text === 'Unpin card')!.events.get('click')!();
  assert.ok(!log.state.map['Concepts/Balance.md'].pinned && log.state.map['Concepts/Balance.md'].x < 5000, 'an unpinned card returns to its topics'); assert.ok(!texts(el).includes('Unpin card'));
  const places = JSON.stringify(log.state.map), search = labelled('Search entries');
  search.value = 'noise'; search.events.get('input')!();
  assert.equal(card().filter(node => node.classList.contains('is-dimmed')).length, 2, 'three notes mention it'); assert.equal(JSON.stringify(log.state.map), places);
  vault.files.push(new TFile('Concepts/Entropy.md', '# Entropy\n\n[[Concepts/Balance]]')); await log.rebuild();
  const areas = () => tree(el).filter(node => node.classList.contains('research-log-area')).length;
  assert.deepEqual([areas(), card().length], [2, 6], 'a region for the topic and one for entries without');
  assert.deepEqual(log.state.map['Concepts/Balance.md'].groups, ['Topics/Heat.md']);
  for (const [path, place] of Object.entries(JSON.parse(places))) assert.deepEqual(log.state.map[path], place, 'a new card moves no other');
  assert.equal(tree(el).filter(node => node.classList.contains('research-log-cell')).length, 6, 'a hexagon for each card');
  assert.ok(!texts(world).includes('Heat and work'), 'areas have no title'); view.select('Topics/Heat.md');
  assert.deepEqual(card().filter(node => node.classList.contains('is-near')).length, 2, 'the cards of the topic stand out');
  assert.ok(texts(el).includes('Entries of this topic (2)')); view.select('Fields/Physics.md'); assert.ok(texts(el).includes('Entries of this field (2)'));
  view.select('Concepts/Balance.md'); assert.ok(texts(el).includes('This note names several fields. Only the first one counts.'));
  const heat = vault.files.find(file => file.path === 'Topics/Heat.md')!, map = JSON.stringify(log.state.map); heat.path = 'Topics/Warmth.md'; log.renamed(heat as never, 'Topics/Heat.md');
  assert.equal(JSON.stringify(log.state.map), map.replaceAll('Topics/Heat.md', 'Topics/Warmth.md'));
  heat.path = 'Topics/Heat.md'; log.renamed(heat as never, 'Topics/Warmth.md');
  const faded = (cls: string) => tree(el).filter(node => node.classList.contains(cls) && node.classList.contains('is-dimmed')).length, dimmed = () => [faded('research-log-area'), faded('research-log-cell'), faded('research-log-card')];
  const look = (label: string, value: string) => { const input = labelled(label); input.value = value; input.events.get('change')!(); };
  labelled('Search entries').value = ''; labelled('Search entries').events.get('input')!(); assert.deepEqual(dimmed(), [0, 0, 0]);
  look('Topic', 'Topics/Heat.md'); assert.deepEqual([dimmed(), card().length], [[1, 4, 4], 6], 'what a filter leaves out fades and stays where it is');
  look('Topic', 'none'); assert.deepEqual(dimmed(), [1, 2, 2]); look('Topic', '');
  look('Field', 'Fields/Physics.md'); assert.deepEqual([dimmed(), card().length], [[1, 4, 4], 6]); assert.equal(JSON.stringify(log.state.map), map);
  const choices = () => tree(el).filter(node => node.tag === 'select').map(node => node.attributes['aria-label']);
  assert.deepEqual(choices().slice(0, 5), ['Field', 'Topic', 'Type', 'Status', 'Show only']); assert.ok(!choices().some(label => /arrange|group|sort/i.test(String(label))), 'one way to group each mode');
  tree(el).find(node => node.text === 'Catalogue')!.parentElement!.events.get('click')!(); await settle();
  const rows = () => tree(el).filter(node => node.classList.contains('research-log-row') && !node.classList.contains('is-about')).length;
  assert.equal(rows(), 2, 'the catalogue leaves out what the filter excludes'); look('Field', ''); assert.equal(rows(), 6);
  assert.ok(!choices().some(label => /arrange|group|sort/i.test(String(label)))); assert.ok(texts(el).includes('6 of 6'));
  await view.onClose();
});

test('a link starts at one entry and ends at the next one chosen', async () => {
  const vault = app(), log = await store(vault), links: string[][] = [];
  const host = { addLink: (from: { path: string }, to: { path: string }) => { links.push([from.path, to.path]); } } as unknown as LogHost;
  const view = new LogView(new WorkspaceLeaf(vault), log as never, host); await view.onOpen(); await view.ready;
  const el = view.contentEl as unknown as Element, said = () => texts(el).some(text => text.startsWith('Now choose the other entry'));
  const pick = (label: string) => tree(el).find(node => node.events.has('click') && node.attributes['aria-labelledby'] && node.children.some(child => child.text === label))!.events.get('click')!();
  for (const mode of ['Catalogue', 'Network']) {
    tree(el).find(node => node.text === mode)!.parentElement!.events.get('click')!(); view.select('Literature/First.md');
    click(el, 'Link to…'); assert.ok(said()); pick('Concept: Noise');
    assert.deepEqual(links.splice(0), [['Literature/First.md', 'Concepts/Noise.md']], mode); assert.ok(!said());
    assert.equal(log.state.selected, 'Literature/First.md', 'the first entry stays in the panel');
  }
  click(el, 'Link to…'); click(el, 'Cancel link'); assert.ok(!said());
  click(el, 'Link to…'); el.events.get('keydown')!({ key: 'Escape' }); assert.ok(!said());
  pick('Concept: Noise'); assert.deepEqual([links, log.state.selected], [[], 'Concepts/Noise.md']);
  view.select('Topics/Heat.md'); assert.ok(!texts(el).includes('Link to…'), 'topics arrange entries; they are not linked');
  await view.onClose();
});

test('the link window asks for what the note needs, and keeps the choices until it is written', async () => {
  const { log } = await store(), entry = (path: string) => log.entries.get(path)!; let sent: LinkRequest[] = [], works = true;
  const open = (from: string, to: string) => { const modal = new LinkModal({} as never, log, entry(from), entry(to), async request => { sent.push(request); return works; }); modal.open(); return modal.contentEl as unknown as Element; };
  const first = 'Literature/First.md', second = 'Literature/Second.md', balance = 'Concepts/Balance.md';
  let el = open(first, second); Notice.messages = [];
  click(el, 'Add link'); choose(el, 'Name', 'Hidden symmetry'); click(el, 'Add link');
  choose(el, 'Idea of Author 1998 that involves it', 'i1'); click(el, 'Add link');
  assert.deepEqual([sent, Notice.messages], [[], ['Give the concept a name.', 'Choose an idea of Author 1998.', 'Choose an idea of Other 2001.']]);
  choose(el, 'Idea of Other 2001 that involves it', 'i2'); choose(el, 'Topic', 'Topics/Heat.md'); choose(el, 'Why', 'Both use it.'); works = false; click(el, 'Add link'); await settle();
  assert.deepEqual(sent.pop(), { links: [{ source: first, relation: 'applies', explanation: 'Both use it.', idea: 'i1' }, { source: second, relation: 'applies', explanation: 'Both use it.', idea: 'i2' }],
    concept: { name: 'Hidden symmetry', field: '', topic: 'Topics/Heat.md', why: 'Both use it.' } });
  assert.equal(field(el, 'Name').value, 'Hidden symmetry', 'a failure keeps the window'); works = true;
  choose(el, 'Concept', balance); click(el, 'Add link'); await settle();
  const [known] = sent.splice(0); assert.deepEqual([known.concept, known.links.map(link => link.target)], [undefined, [balance, balance]]); assert.deepEqual(texts(el), [], 'closed');
  el = open(first, second); choose(el, 'Connection', 'direct'); choose(el, 'Relationship', 'supports'); click(el, 'Swap the two');
  choose(el, 'Idea of Other 2001 that carries the link', 'i2'); choose(el, 'Idea of Author 1998 it points to', 'i1'); assert.ok(!texts(el).includes('Why')); click(el, 'Add link'); await settle();
  assert.deepEqual(sent.pop(), { links: [{ source: second, target: first, relation: 'supports', idea: 'i2', target_idea: 'i1' }] });
  el = open(balance, first); assert.ok(!texts(el).includes('Swap the two') && !texts(el).includes('Connection'), 'a paper points to a concept');
  choose(el, 'Idea of Author 1998 that carries the link', 'i2'); click(el, 'Add link'); await settle();
  assert.deepEqual(sent.pop(), { links: [{ source: first, target: balance, relation: 'applies', idea: 'i2' }] });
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

// Distances at which lines between cards are looked at.
const STEP = { x: 360, y: 190 };
test('a line bends around a card in its way, and only then', () => {
  const from = { x: 0, y: 0 }, to = { x: 0, y: 2 * STEP.y }, between = { x: 0, y: STEP.y };
  assert.deepEqual(route(from, to, [{ x: STEP.x, y: STEP.y }]), direct(border(from, to), border(to, from)));
  const passes = (card: { x: number; y: number }, others: { x: number; y: number }[]) => Math.abs(middle(route(from, to, others)).x - card.x) > CARD.width / 2;
  assert.ok(passes(between, [between]));
  const left = { x: -STEP.x, y: STEP.y }, right = { x: STEP.x, y: STEP.y };
  for (const card of [left, between, right]) assert.ok(passes(card, [left, between, right]), 'between two columns');
  const row = route(from, { x: 2 * STEP.x, y: 0 }, [{ x: STEP.x, y: 0 }]); assert.ok(Math.abs(middle(row).y) > CARD.height / 2);
  assert.deepEqual(route(from, from, []).start, from);
});

test('lines that reach the same side of a card end apart, in order, and on the card', () => {
  const to = { x: 0, y: 0 }, tied = (from: { x: number; y: number }) => ({ from, to, way: route(from, to, []) });
  const below = [-1, 0, 1].map(column => tied({ x: column * 60, y: 3 * STEP.y })), ends = spread(below).map(way => way.end);
  assert.ok(ends[1].x - ends[0].x >= 21.9 && ends[2].x - ends[1].x >= 21.9); assert.equal(new Set(ends.map(end => end.y)).size, 1);
  const many = spread(Array.from({ length: 30 }, (_, i) => tied({ x: (i - 15) * 5, y: 3 * STEP.y }))).map(way => way.end.x);
  assert.ok(many.every((x, i) => Math.abs(x) <= CARD.width / 2 && (!i || x > many[i - 1])));
  assert.deepEqual(spread([tied({ x: 0, y: STEP.y })])[0], tied({ x: 0, y: STEP.y }).way, 'a single line stays centered');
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
