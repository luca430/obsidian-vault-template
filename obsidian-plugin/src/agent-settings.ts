import { App, Modal, Notice, Setting } from 'obsidian';
import { keepScroll, section } from './dom';
import { RecordValue, isRecord, redact } from './protocol';

export const roles = ['literature', 'overview', 'manuscript', 'concepts', 'linking', 'synthesis', 'maintenance', 'consolidation', 'editing'];
// Mirrors config.INHERITS: an agent without its own entry follows another agent's choices.
const inherits: Record<string, string> = { consolidation: 'linking', overview: 'literature' };
const labels: Record<string, string> = { codex: 'Codex', claude: 'Claude Code' };
const providerDefault = '__provider_default__';
type Save = (request: RecordValue) => Promise<RecordValue | boolean | undefined>;
type Refresh = () => Promise<RecordValue | undefined>;

export class AgentSettingsEditor {
  private request!: RecordValue;
  // Collapsible sections the user has open; a rebuild after each change keeps them open.
  private expanded = new Set<string>();
  constructor(private el: HTMLElement, private report: RecordValue, private save: Save, private refresh?: Refresh, private saved?: () => void) {
    this.load(report);
    this.render();
  }
  private load(report: RecordValue): void {
    this.report = report;
    this.request = JSON.parse(JSON.stringify({ plan_token: report.plan_token, defaults: report.defaults ?? {}, agents: report.agents ?? {}, default_provider: report.default_provider ?? 'codex', recommended_defaults: report.recommended_defaults !== false })) as RecordValue;
  }
  private providers(): RecordValue { return isRecord(this.report.providers) ? this.report.providers : {}; }
  private authenticated(provider: string): boolean { const status = this.providers()[provider]; return isRecord(status) && status.authenticated === true; }
  private profile(role: string): RecordValue {
    const value = (this.request.agents as RecordValue)[role];
    return isRecord(value) ? value : typeof value === 'string' ? { provider: value } : {};
  }
  private store(role: string, profile: RecordValue): void {
    const agents = this.request.agents as RecordValue;
    if (role in inherits && !(role in agents) && Object.keys(profile).length) {
      // Keep the parent agent's explicit choices only; unset fields still follow this
      // agent's own recommendation and provider settings, exactly as before the first edit.
      const inherited = this.profile(inherits[role]);
      const merged: RecordValue = { ...inherited, ...profile, retry_policy: { ...(isRecord(inherited.retry_policy) ? inherited.retry_policy : {}), ...(isRecord(profile.retry_policy) ? profile.retry_policy : {}) } };
      if (!Object.keys(merged.retry_policy as RecordValue).length) delete merged.retry_policy;
      Object.assign(profile, JSON.parse(JSON.stringify(merged)) as RecordValue);
    }
    if (Object.keys(profile).length) agents[role] = profile; else delete agents[role];
  }
  // Mirrors Config.runtime: provider settings, then the agent's recommendation, then
  // global defaults (a null model/effort there means no global choice), then the agent.
  private resolved(role?: string): RecordValue {
    const inherited = role !== undefined && role in inherits && !(role in (this.request.agents as RecordValue));
    const profile = role ? this.profile(inherited ? inherits[role] : role) : {};
    const provider = String(profile.provider ?? this.request.default_provider);
    const base = isRecord(this.report.provider_defaults) && isRecord(this.report.provider_defaults[provider]) ? this.report.provider_defaults[provider] : {};
    const global = Object.fromEntries(Object.entries(this.request.defaults as RecordValue).filter(([key, value]) => !(value === null && (key === 'model' || key === 'reasoning_effort'))));
    return { ...base, ...(role ? this.recommendation(provider, role, base) : {}), ...global, ...profile, provider };
  }
  private recommendation(provider: string, role: string, base: RecordValue): RecordValue {
    if (this.request.recommended_defaults === false) return {};
    const tables = isRecord(this.report.recommended) ? this.report.recommended : {};
    const table = isRecord(tables[provider]) && isRecord(tables[provider][role]) ? tables[provider][role] : {};
    const result: RecordValue = {};
    if (base.model == null && base.reasoning_effort == null) {
      if (table.model) result.model = table.model;
      if (table.reasoning_effort) result.reasoning_effort = table.reasoning_effort;
    }
    if (typeof table.timeout_seconds === 'number') result.timeout_seconds = Math.max(Number(base.timeout_seconds ?? 600), table.timeout_seconds);
    return result;
  }
  private recommendedLabel(role: string, resolved: RecordValue): string {
    const provider = String(resolved.provider);
    const base = isRecord(this.report.provider_defaults) && isRecord(this.report.provider_defaults[provider]) ? this.report.provider_defaults[provider] : {};
    const recommended = this.recommendation(provider, role, base);
    return recommended.model ? ` Recommended for this agent: ${String(recommended.model)}, ${String(recommended.reasoning_effort)} intensity.` : '';
  }
  private models(provider: string): RecordValue[] {
    const status = this.providers()[provider];
    return isRecord(status) && Array.isArray(status.models) ? status.models.filter(isRecord) : [];
  }
  /** Rebuild after a change: inherited values and options depend on every choice. */
  render(): void { keepScroll(this.el, () => this.build()); }
  private build(): void {
    const el = this.el; el.empty();
    el.createEl('h3', { text: 'Agent-specific models and reasoning' });
    for (const [provider, label] of Object.entries(labels)) {
      const status = this.providers()[provider];
      el.createEl('p', { text: `${label}: ${isRecord(status) ? String(status.message) : 'Login has not been checked.'}${this.authenticated(provider) ? '' : ` Sign in with ${provider === 'codex' ? 'codex login' : 'claude auth login'}, then refresh.`}` });
    }
    if (this.refresh) new Setting(el).setName('Provider login status and model lists').setDesc('Refresh preserves staged choices and sends no inference requests.').addButton(button => button.setButtonText('Refresh login and models').onClick(async () => {
      button.setDisabled(true);
      try {
        const report = await this.refresh!();
        if (report) {
          this.report = { ...this.report, providers: report.providers };
          if (report.plan_token !== this.request.plan_token) new Notice('Configuration changed externally. Reopen settings before saving; staged choices are retained here.');
          this.render();
        }
      } finally { button.setDisabled(false); }
    }));
    new Setting(el).setName('Default provider').setDesc('Changing provider clears model and intensity choices of agents that follow it, so they use the new provider\'s recommended settings (or its CLI defaults when recommendations are off). Agents with their own provider keep their choices.').addDropdown(control => {
      this.providerOptions(control);
      control.setValue(String(this.request.default_provider)).onChange(value => {
        if (!this.authenticated(value)) return;
        this.request.default_provider = value;
        // The previous provider's model names do not apply to the new provider.
        const defaults = this.request.defaults as RecordValue;
        delete defaults.model; delete defaults.reasoning_effort;
        if (value === 'codex') delete defaults.max_output_tokens;
        for (const [role, entry] of Object.entries(this.request.agents as RecordValue)) {
          if (isRecord(entry) && !entry.provider) {
            delete entry.model; delete entry.reasoning_effort;
            if (value === 'codex') delete entry.max_output_tokens;
            this.store(role, entry);
          }
        }
        this.render();
      });
    });
    new Setting(el).setName('Recommended models per agent').setDesc('On: each agent without its own choice uses a suggested model and intensity for its provider (stronger models for rare, high-stakes agents; lighter ones for frequent or advisory agents). Off: agents use the CLI defaults. Explicit choices always win. Changing this never reprocesses completed notes.').addToggle(control => control.setValue(this.request.recommended_defaults !== false).onChange(value => {
      this.request.recommended_defaults = value; this.render();
    }));
    const defaultsSection = section(el, 'Global model and advanced defaults', this.expanded);
    this.modelFields(defaultsSection, this.request.defaults as RecordValue, this.resolved(), () => this.render(), false);
    this.advanced(defaultsSection, this.request.defaults as RecordValue, this.resolved());
    for (const role of roles) {
      const agent = el.createDiv({ cls: 'research-vault-agent-settings' });
      agent.createEl('h4', { text: role });
      const profile = this.profile(role);
      const resolved = this.resolved(role);
      new Setting(agent).setName('Provider').setDesc(`${role in inherits ? `Inherits ${inherits[role]} unless this agent has overrides.` : 'Inherits the default provider unless overridden.'} Changing provider resets its model and intensity to provider defaults.`).addDropdown(control => {
        control.addOption('', 'Inherit'); this.providerOptions(control);
        control.setValue(String(profile.provider ?? '')).onChange(value => {
          if (value && !this.authenticated(value)) return;
          if (value) profile.provider = value; else delete profile.provider;
          // Discard the previous provider's model only after an explicit user switch;
          // the agent then follows the new provider's recommendation.
          delete profile.model; delete profile.reasoning_effort;
          if (String(profile.provider ?? this.request.default_provider) === 'codex') delete profile.max_output_tokens;
          this.store(role, profile); this.render();
        });
      });
      this.modelFields(agent, profile, resolved, () => { this.store(role, profile); this.render(); }, true, this.recommendedLabel(role, resolved));
      const advanced = section(agent, 'Limits, timeout and retries', this.expanded, `${role} limits`);
      this.advanced(advanced, profile, resolved, () => this.store(role, profile));
    }
    el.createEl('p', { text: 'Login is checked in the selected execution environment. Model access is verified on actual requests. Codex choices use local model metadata; Claude aliases do not certify account access. Configured model catalogs take precedence. Changes apply after Save to future tasks; completed scientific notes are retained.' });
    new Setting(el).addButton(button => button.setButtonText('Save agent settings').setCta().onClick(async () => {
      button.setDisabled(true);
      try {
        const result = await this.save(this.request);
        if (result) {
          if (isRecord(result)) { this.load(result); this.render(); }
          new Notice('Agent settings saved.'); this.saved?.();
        }
      } catch (error) { new Notice(String(error)); }
      finally { button.setDisabled(false); }
    }));
  }
  private providerOptions(control: { addOption(value: string, label: string): unknown; selectEl: HTMLSelectElement }): void {
    for (const [provider, label] of Object.entries(labels)) {
      control.addOption(provider, this.authenticated(provider) ? label : `${label} (login required)`);
      const option = Array.from(control.selectEl.options).find(item => item.value === provider);
      if (option) option.disabled = !this.authenticated(provider);
    }
    // Existing unavailable selections remain visible; no replacement is chosen.
  }
  private modelFields(el: HTMLElement, profile: RecordValue, resolved: RecordValue, changed: () => void, allowProviderDefault = true, note = ''): void {
    const provider = String(resolved.provider);
    const enabled = this.authenticated(provider);
    const models = this.models(provider);
    const model = models.find(row => row.id === resolved.model);
    const selected = profile.model === null ? providerDefault : String(profile.model ?? '');
    new Setting(el).setName('Model').setDesc(`Models for ${labels[provider] ?? provider}. Inherited: ${resolved.model ?? 'CLI default'}.${note}`).addDropdown(control => {
      control.addOption('', 'Inherit');
      if (allowProviderDefault || selected === providerDefault) control.addOption(providerDefault, 'CLI default');
      for (const row of models) control.addOption(String(row.id), `${row.label ?? row.id} (${row.id})`);
      if (selected && selected !== providerDefault && !models.some(row => row.id === selected)) control.addOption(selected, `${selected} (saved; not in current list)`);
      control.setValue(selected).setDisabled(!enabled).onChange(value => {
        if (!enabled) return;
        if (value === providerDefault && allowProviderDefault) profile.model = null;
        else if (value && value !== providerDefault) profile.model = value; else delete profile.model;
        changed();
      });
    });
    const supported = model && Array.isArray(model.reasoning_efforts) ? model.reasoning_efforts.filter((v): v is string => typeof v === 'string') : [];
    const intensity = profile.reasoning_effort === null ? providerDefault : String(profile.reasoning_effort ?? '');
    new Setting(el).setName('Reasoning intensity').setDesc(model ? `Options for this model from ${model.source}.` : 'Select a model to choose its supported intensity. Inherit/provider default leave the choice to configuration or the CLI.').addDropdown(control => {
      control.addOption('', 'Inherit');
      if (allowProviderDefault || intensity === providerDefault) control.addOption(providerDefault, 'CLI default');
      for (const effort of supported) control.addOption(effort, effort);
      if (intensity && intensity !== providerDefault && !supported.includes(intensity)) {
        control.addOption(intensity, `${intensity} (saved; support unverified)`);
        const option = Array.from(control.selectEl.options).find(item => item.value === intensity);
        if (option) option.disabled = true;
      }
      control.setValue(intensity).setDisabled(!enabled).onChange(value => {
        if (!enabled) return;
        if (value === providerDefault && allowProviderDefault) profile.reasoning_effort = null;
        else if (value && supported.includes(value)) profile.reasoning_effort = value;
        else if (!value || value === providerDefault) delete profile.reasoning_effort;
        changed();
      });
    });
  }
  private advanced(el: HTMLElement, profile: RecordValue, inherited: RecordValue, changed: () => void = () => {}): void {
    for (const [key, label] of [['max_input_chars', 'Input character limit'], ['output_reserve_chars', 'Output character reserve'], ['max_output_tokens', 'Native output-token cap (Claude only)'], ['timeout_seconds', 'Timeout in seconds']] as const) {
      if (key === 'max_output_tokens' && inherited.provider !== 'claude') continue;
      new Setting(el).setName(label).setDesc('Blank inherits.').addText(control => control.setValue(String(profile[key] ?? '')).setPlaceholder(String(inherited[key] ?? 'Inherit')).onChange(value => { if (value.trim()) profile[key] = Number(value); else delete profile[key]; changed(); }));
    }
    const policy = isRecord(profile.retry_policy) ? profile.retry_policy : {};
    for (const [key, label] of [['max_attempts', 'Maximum attempts'], ['retry_after_seconds', 'Rate-limit retry delay (seconds)']] as const) {
      new Setting(el).setName(label).setDesc('Retries occur on the next eligible sync.').addText(control => control.setValue(String(policy[key] ?? '')).onChange(value => {
        if (value.trim()) policy[key] = Number(value); else delete policy[key];
        if (Object.keys(policy).length) profile.retry_policy = policy; else delete profile.retry_policy;
        changed();
      }));
    }
  }
}

export class AgentSettingsModal extends Modal {
  constructor(app: App, private report: RecordValue, private save: Save, private refresh?: Refresh) { super(app); }
  onOpen(): void { new AgentSettingsEditor(this.contentEl, this.report, this.save, this.refresh, () => this.close()); }
  onClose(): void { this.contentEl.empty(); }
}

function configuredTimeout(report: RecordValue, role: string): number | undefined {
  const profile = isRecord(report.resolved_agents) ? report.resolved_agents[role] : undefined;
  return isRecord(profile) ? Number(profile.timeout_seconds ?? 600) : undefined;
}

export class AgentTimeoutModal extends Modal {
  constructor(app: App, private role: string, private report: RecordValue, private save: Save) { super(app); }
  onOpen(): void {
    const el = this.contentEl;
    const current = configuredTimeout(this.report, this.role);
    if (current === undefined || !roles.includes(this.role)) {
      el.createEl('p', { text: 'Could not read the saved timeout for this agent.' });
      return;
    }
    let input = String(current);
    el.createEl('h2', { text: `Adjust ${this.role} timeout` });
    new Setting(el).setName('Timeout in seconds').setDesc(`Current saved timeout is ${current} seconds.`)
      .addText(control => control.setValue(input).onChange(value => { input = value; }));
    new Setting(el).addButton(button => button.setButtonText('Save timeout').setCta().onClick(async () => {
      const value = Number(input);
      if (!/^\d+$/.test(input.trim()) || !Number.isSafeInteger(value) || value < 1) {
        new Notice('Enter a positive whole number of seconds.'); return;
      }
      button.setDisabled(true);
      try {
        const agents = isRecord(this.report.agents) ? this.report.agents : {};
        const original = agents[this.role] ?? (this.role in inherits ? agents[inherits[this.role]] : undefined);
        const profile = isRecord(original) ? original : typeof original === 'string' ? { provider: original } : {};
        const saved = await this.save({
          plan_token: this.report.plan_token,
          agents: { ...agents, [this.role]: { ...profile, timeout_seconds: value } },
        });
        if (!isRecord(saved) || configuredTimeout(saved, this.role) !== value) {
          throw new Error('The saved timeout could not be verified. Reopen this dialog to check it.');
        }
        new Notice(`${this.role} timeout saved as ${value} seconds. Use Retry Failed Work when ready.`);
        this.close();
      } catch (error) { new Notice(redact(String(error)).slice(0, 500)); }
      finally { button.setDisabled(false); }
    }));
  }
  onClose(): void { this.contentEl.empty(); }
}
