import test from 'node:test';
import assert from 'node:assert/strict';
import { Element, WorkspaceLeaf } from 'obsidian';
import { RecordValue } from '../src/protocol';
import { ReviewHost, ReviewsView, decisionOf, draftOf } from '../src/reviews';
import { button, choose, click, settle, texts, tree } from './helpers';

const link = (id: string, idea: string, extra: RecordValue = {}): RecordValue => ({
  id, idea, relation: 'applies', explanation: `Because ${id}`, target: { label: 'Other 2001', kind: 'literature', text: 'Its idea', waiting: false }, ...extra,
});
const choice = (value: string, title: string, about = '') => ({ value, title, about, new: !!about });
const choices = { fields: [choice('Fields/F.md', 'F'), choice('Fields/G.md', 'G')], topics: [choice('Topics/A.md', 'A'), choice('Topics/B.md', 'B'), choice('Heat', 'Heat', 'What is hot.')] };
const paper = (id = 'p1'): RecordValue => ({
  id, kind: 'paper', title: `Title ${id}`, label: 'Author 1998', document_kind: 'literature', note: 'Literature/T.md', replaces: false,
  gist: 'The gist.', coverage: '', kept_ideas: 3,
  ideas: [
    { id: 'i1', text: 'First', core: true, unverified: false, references: [{ label: 'p. 3', url: 'zotero://open-pdf/library/items/AAAA1111?page=3' }], quotes: ['q'] },
    { id: 'i2', text: 'Second', core: true, unverified: true, references: [{ label: 'p. 4', url: 'https://example.org' }], quotes: ['Not on that page'] },
    { id: 'i7', text: 'Only linked', core: false, unverified: false, references: [], quotes: [] },
  ],
  links: [link('k1', 'i1'), link('k2', 'i7')], questions: ['Open?'],
  field: 'Fields/F.md', topics: ['Topics/A.md', 'Heat'], choices,
});
const concept = (mode: string, waiting: string[] = []): RecordValue => ({
  id: 'c1', kind: 'concept', mode, title: 'Energy balance', waiting_for: waiting,
  sections: [{ key: 'definition', title: 'Definition', statements: [{ id: 's1', text: 'It is.', sources: [{ label: 'Author 1998', text: 'First' }] }, { id: 's2', text: 'Also.', sources: [] }] }],
  uses: [link('u1', 'i1', { from: 'Author 1998', text: 'First' })], related: [link('r1', '')],
  ...(mode === 'update' ? {} : { field: null, topics: ['Heat'], choices }),
});

test('an untouched review is approved as offered', () => {
  assert.deepEqual(decisionOf(paper(), draftOf(paper())), {
    id: 'p1', decision: 'approved', gist: 'The gist.', ideas: ['i1', 'i2', 'i7'], idea_texts: {}, links: ['k1', 'k2'],
    questions: ['Open?'], field: 'Fields/F.md', topics: ['Topics/A.md', 'Heat'],
  });
  assert.deepEqual(decisionOf({ ...paper(), kind: 'links' }, draftOf(paper())), { id: 'p1', decision: 'approved', links: ['k1', 'k2'] });
  assert.deepEqual(decisionOf(concept('new'), draftOf(concept('new'))), {
    id: 'c1', decision: 'approved', title: 'Energy balance', statements: ['s1', 's2'], statement_texts: {}, links: ['u1'], related: ['r1'], field: null, topics: ['Heat'],
  });
  assert.ok(!('topics' in decisionOf(concept('update'), draftOf(concept('update')))), 'an addition leaves the place of the note');
  assert.ok(!('title' in decisionOf(concept('lead'), draftOf(concept('lead')))), 'a lead keeps the name of its note');
});

test('links go with their idea, but an idea stays when its links are unticked', () => {
  const review = paper(), draft = draftOf(review);
  draft.items.delete('i1'); draft.texts.set('i1', 'edited, then dropped'); draft.texts.set('i2', 'Better');
  draft.links.delete('k2');
  const decision = decisionOf(review, draft);
  assert.deepEqual([decision.ideas, decision.links, decision.idea_texts], [['i2', 'i7'], [], { i2: 'Better' }]);
});

function open(report: RecordValue, answer?: () => RecordValue | undefined) {
  const decided: RecordValue[][] = [], confirmed: string[] = [];
  const host: ReviewHost = {
    busy: () => false, load: async () => report, openNote: () => {},
    decide: async decisions => { decided.push(decisions); return answer ? answer() : { reviews: [] }; },
    confirm: (title, _message, _label, proceed) => { confirmed.push(title); proceed(); },
  };
  const view = new ReviewsView(new WorkspaceLeaf(), host);
  return { view, el: view.contentEl as unknown as Element, decided, confirmed };
}
const box = (el: Element, label: string, index = 0) => tree(el).filter(node => node.attributes['aria-label'] === label)[index];
const untick = (node: Element) => { node.checked = false; node.events.get('change')!(); };

test('the pane shows one review at a time, with warnings and page links', async () => {
  const { view, el } = open({ reviews: [paper(), paper('p2'), concept('new', ['Author 1998'])] });
  await view.onOpen(); await click(el, 'Load reviews');
  const shown = texts(el);
  assert.ok(shown.includes('3 reviews waiting. Untick what you do not want; click a text to edit it.'));
  assert.ok(shown.includes('Not on that page') && shown.includes('▾ Title p1') && shown.includes('▸ Title p2'));
  assert.deepEqual(tree(el).filter(node => node.tag === 'a').map(node => node.href), ['zotero://open-pdf/library/items/AAAA1111?page=3'], 'only links into Zotero');
  click(el, '▸ New concept: Energy balance');
  assert.ok(texts(el).includes('Decide these drafts first: Author 1998.'));
  assert.equal(button(el, 'Approve').disabled, true); assert.ok(!button(el, 'Reject').disabled);
});

test('choices and edits reach the decision, and the next review opens', async () => {
  const { view, el, decided } = open({ reviews: [paper(), paper('p2')] }, () => ({ reviews: [paper('p2')] }));
  await view.reload();
  untick(box(el, 'Keep this idea', 1));
  untick(box(el, 'Link to Other 2001'));
  tree(el).find(node => node.classList.contains('research-vault-editable'))!.events.get('click')!();
  const editor = tree(el).find(node => node.tag === 'textarea')!;
  editor.value = 'My gist.'; editor.events.get('input')!();
  assert.ok(texts(el).includes('New topic “Heat”: What is hot. Approving adds its note.'));
  choose(el, 'Field', ''); choose(el, 'Main topic', 'Heat'); choose(el, 'Another topic', 'Topics/B.md'); choose(el, 'Another topic', 'Topics/A.md');
  untick(box(el, 'Also: B'));
  click(el, 'Approve'); await settle();
  assert.deepEqual(decided, [[{
    id: 'p1', decision: 'approved', gist: 'My gist.', ideas: ['i1', 'i7'], idea_texts: {}, links: ['k2'], questions: ['Open?'],
    field: null, topics: ['Heat', 'Topics/A.md'],
  }]]);
  assert.ok(texts(el).includes('▾ Title p2'));
});

test('unticking a link leaves its idea ticked, also one that is not a core idea', async () => {
  const { view, el, decided } = open({ reviews: [paper()] });
  await view.reload();
  untick(box(el, 'Link to Other 2001', 1)); untick(box(el, 'Link to Other 2001'));
  assert.deepEqual([0, 1, 2].map(index => box(el, 'Keep this idea', index).checked), [true, true, true]);
  assert.equal(box(el, 'Link to Other 2001', 1).checked, false, 'the link stays visible, to tick it again');
  click(el, 'Approve'); await settle();
  assert.deepEqual([decided[0][0].ideas, decided[0][0].links], [['i1', 'i2', 'i7'], []]);
});

test('a decision that was not saved keeps every choice', async () => {
  const { view, el } = open({ reviews: [paper()] }, () => undefined);
  await view.reload(); untick(box(el, 'Keep this idea'));
  click(el, 'Approve'); await settle();
  assert.ok(texts(el).some(text => text.startsWith('Nothing was saved.')));
  assert.equal(box(el, 'Keep this idea').checked, false);
});

test('approving all skips concepts that wait for a draft; rejecting asks first', async () => {
  const blocked = { ...concept('new', ['Author 1998']), id: 'c2' };
  const { view, el, decided, confirmed } = open({ reviews: [paper(), paper('p2'), concept('new'), blocked] }, () => ({ reviews: [concept('new'), blocked] }));
  await view.reload(); click(el, 'Approve all 2'); await settle();
  assert.deepEqual(decided[0].map(row => row.id), ['p1', 'p2']); assert.equal(confirmed.length, 1);
  assert.ok(!texts(el).some(text => text.startsWith('Approve all')), 'one ready concept needs no bulk action');
  click(el, 'Reject'); await settle();
  assert.deepEqual(decided[1], [{ id: 'c1', decision: 'rejected' }]); assert.deepEqual(confirmed[1], 'Reject this concept?');
});

test('places of existing notes are kept, changed or left one by one', async () => {
  const entry = (id: string, label: string) => ({ id, label, title: label, now: { field: null, topics: ['Topics/A.md'] }, field: 'Fields/F.md', topics: ['Heat'] });
  const { view, el, decided, confirmed } = open({ reviews: [{ id: 'o1', kind: 'organize', title: 'Fields and topics', entries: [entry('a', 'One'), entry('b', 'Two'), entry('c', 'Three')], choices }] });
  await view.reload();
  assert.deepEqual(['Now: no field · A', '→ F · Heat (new)'].map(line => texts(el).filter(text => text === line).length), [3, 3]);
  untick(box(el, 'Change Two')); assert.ok(!texts(el).includes('Main topic'));
  click(el, 'Change', 1); choose(el, 'Main topic', 'Topics/B.md'); assert.ok(texts(el).includes('→ F · B')); click(el, 'Done');
  click(el, 'Reject'); await settle(); assert.deepEqual([confirmed, decided.shift()], [['Reject these suggestions?'], [{ id: 'o1', decision: 'rejected' }]]);
  const again = open({ reviews: [{ id: 'o1', kind: 'organize', title: 'Fields and topics', entries: [entry('a', 'One'), entry('b', 'Two')], choices }] });
  await again.view.reload(); untick(box(again.el, 'Change Two')); click(again.el, 'Approve'); await settle();
  assert.deepEqual(again.decided, [[{ id: 'o1', decision: 'approved', entries: [{ id: 'a', field: 'Fields/F.md', topics: ['Heat'] }] }]]);
});
