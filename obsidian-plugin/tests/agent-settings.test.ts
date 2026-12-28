import test from 'node:test';
import assert from 'node:assert/strict';
import { Element } from 'obsidian';
import Plugin from '../src/main';
import { AgentSettingsEditor, AgentSettingsModal, roles } from '../src/agent-settings';
import { choose, field, texts, tree } from './helpers';

const pickerReport = (): Record<string, unknown> => ({
  plan_token: 'a'.repeat(64), defaults: {}, agents: {}, default_provider: 'codex', provider_defaults: {},
  providers: {
    codex: { authenticated: true, message: 'Signed in', models: [{ id: 'precise-model', label: 'Precise', reasoning_efforts: ['low', 'high'], source: 'local metadata' }, { id: 'light-model', reasoning_efforts: ['low'], source: 'local metadata' }] },
    claude: { authenticated: true, message: 'Signed in', models: [{ id: 'sonnet', label: 'Sonnet', reasoning_efforts: ['low', 'medium', 'high'], source: 'alias' }] },
  },
});
const agentSection = (root: Element, role: string): Element => tree(root).find(node => node.children[0]?.text === roles[role][0])!;
// A window as Obsidian shows it: the content sits in a frame that scrolls.
const framed = (content: Element): Element => { const frame = new Element(); content.parentElement = frame; return frame; };

const recommendedReport = (): Record<string, unknown> => ({
  ...pickerReport(),
  recommended_defaults: true,
  recommended: {
    codex: { literature: { model: 'precise-model', reasoning_effort: 'low', timeout_seconds: 1200 }, vocabulary: { model: 'precise-model', reasoning_effort: 'high' } },
    claude: { literature: { model: 'claude-sonnet-5-6', reasoning_effort: 'medium' }, linking: { model: 'claude-sonnet-5-6', reasoning_effort: 'high' }, vocabulary: { model: 'claude-opus-5-6', reasoning_effort: 'medium' } },
  },
});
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
  assert.ok(!('vocabulary' in (captured!.agents as object)));
  plugin.onunload();
});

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
  assert.equal(tree(agentSection(modal.contentEl, 'manuscript')).find(node => node.children[0]?.text === 'Limits, timeout and retries')!.open, false);
  // The same editor in the settings tab keeps the tab's scroll position too.
  const pane = new Element(), host = pane.createDiv();
  new AgentSettingsEditor(host as unknown as HTMLElement, pickerReport(), async () => true);
  pane.scrollTop = 400;
  choose(agentSection(host, 'linking'), 'Provider', 'claude');
  assert.equal(pane.scrollTop, 400);
  plugin.onunload();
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

test('editing vocabulary retains concepts inheritance without sharing mutable retry settings', async () => {
  const plugin = new Plugin(); await plugin.onload();
  const report = pickerReport(); report.agents = { concepts: { provider: 'claude', model: 'sonnet', timeout_seconds: 77, retry_policy: {max_attempts: 3, retry_after_seconds: 30} } };
  let saved: Record<string, unknown> | undefined;
  const modal = new AgentSettingsModal(plugin.app, report, async request => { saved = request; return true; }); modal.open();
  choose(agentSection(modal.contentEl, 'vocabulary'), 'Model', 'sonnet');
  choose(agentSection(modal.contentEl, 'vocabulary'), 'Maximum attempts', '4');
  await tree(modal.contentEl).find(node => node.text === 'Save agent settings')!.events.get('click')!();
  const agents = saved!.agents as Record<string, Record<string, unknown>>;
  assert.equal(agents.vocabulary.provider, 'claude');
  assert.equal(agents.vocabulary.timeout_seconds, 77);
  assert.deepEqual(agents.vocabulary.retry_policy, {max_attempts: 4, retry_after_seconds: 30});
  assert.deepEqual(agents.concepts.retry_policy, {max_attempts: 3, retry_after_seconds: 30});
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
  assert.ok(texts(literature).some(text => text.includes('Inherited: claude-sonnet-5-6') && text.includes('Recommended for this agent: claude-sonnet-5-6, medium')));
  // The vocabulary agent follows its own recommendation, not that of concepts.
  assert.ok(texts(agentSection(modal.contentEl, 'vocabulary')).some(text => text.includes('Inherited: claude-opus-5-6')));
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

test('editing vocabulary copies only concepts choices so its own recommendation still applies', async () => {
  const plugin = new Plugin(); await plugin.onload();
  const report = recommendedReport(); report.default_provider = 'claude';
  report.agents = { concepts: { model: 'sonnet' } };
  let saved: Record<string, unknown> | undefined;
  const modal = new AgentSettingsModal(plugin.app, report, async request => { saved = request; return true; }); modal.open();
  choose(agentSection(modal.contentEl, 'vocabulary'), 'Timeout in seconds', '900');
  await tree(modal.contentEl).find(node => node.text === 'Save agent settings')!.events.get('click')!();
  assert.deepEqual((saved!.agents as Record<string, unknown>).vocabulary, { model: 'sonnet', timeout_seconds: 900 });
  plugin.onunload();
});

test('the overview agent follows literature choices until it has its own', async () => {
  const plugin = new Plugin(); await plugin.onload();
  const report = pickerReport(); report.agents = { literature: { provider: 'claude', model: 'sonnet', timeout_seconds: 77 } };
  let saved: Record<string, unknown> | undefined;
  const modal = new AgentSettingsModal(plugin.app, report, async request => { saved = request; return true; }); modal.open();
  const overview = agentSection(modal.contentEl, 'overview');
  assert.ok(texts(overview).some(text => text.includes('Follows “Reads papers” unless changed here.')));
  choose(overview, 'Timeout in seconds', '300');
  await tree(modal.contentEl).find(node => node.text === 'Save agent settings')!.events.get('click')!();
  assert.deepEqual((saved!.agents as Record<string, unknown>).overview, { provider: 'claude', model: 'sonnet', timeout_seconds: 300 });
  plugin.onunload();
});
