/* Generated from obsidian-plugin/src. Rebuild with npm run build. */
"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/main.ts
var main_exports = {};
__export(main_exports, {
  COMMANDS: () => COMMANDS,
  ResearchSettingTab: () => ResearchSettingTab,
  ResearchView: () => ResearchView,
  VIEW_TYPE: () => VIEW_TYPE,
  default: () => ResearchVaultPlugin,
  nextStep: () => nextStep
});
module.exports = __toCommonJS(main_exports);
var import_obsidian13 = require("obsidian");
var import_node_crypto2 = require("node:crypto");
var import_node_fs2 = require("node:fs");
var import_node_path2 = __toESM(require("node:path"));

// src/agent-settings.ts
var import_obsidian2 = require("obsidian");

// src/dom.ts
var import_obsidian = require("obsidian");
function keepScroll(el, rebuild) {
  const scrolled = [];
  for (let node = el; node; node = node.parentElement) {
    if (node.scrollTop) scrolled.push([node, node.scrollTop]);
  }
  rebuild();
  for (const [node, top] of scrolled) node.scrollTop = top;
}
function section(parent, label, open, key = label) {
  const details = parent.createEl("details");
  details.open = open.has(key);
  details.createEl("summary", { text: label });
  details.addEventListener("toggle", () => {
    if (details.open) open.add(key);
    else open.delete(key);
  });
  return details;
}
function markdown(app, text4, el, source, component, open) {
  if (open) {
    el.addEventListener("click", (event) => {
      const link = event.target?.closest?.("a.internal-link");
      const target = link?.getAttribute("data-href") ?? link?.getAttribute("href");
      if (!target) return;
      event.preventDefault();
      event.stopPropagation();
      open(target);
    });
  }
  void import_obsidian.MarkdownRenderer.render(app, text4, el, source, component);
}
var names = 0;
function named(el, name) {
  const text4 = document.createElementNS("http://www.w3.org/1999/xhtml", "span");
  text4.textContent = name;
  text4.setAttribute("id", `research-vault-name-${++names}`);
  text4.setAttribute("hidden", "");
  el.appendChild(text4);
  el.setAttribute("aria-labelledby", `research-vault-name-${names}`);
}
function activate(el, label, action) {
  el.setAttribute("role", "button");
  el.setAttribute("tabindex", "0");
  named(el, label);
  el.addEventListener("click", action);
  el.addEventListener("keydown", (event) => {
    const key = event.key;
    if (key === "Enter" || key === " ") {
      event.preventDefault();
      action();
    }
  });
}

// src/protocol.ts
var isRecord = (v) => !!v && typeof v === "object" && !Array.isArray(v);
function redact(text4) {
  return text4.replace(/\b(Bearer\s+)[^\s"',}]+/gi, "$1[REDACTED]").replace(/\bsk-[a-zA-Z0-9_-]+/g, "[REDACTED]").replace(/\b([\w-]*(?:api[_-]?key|token|password|secret|authorization)["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,}]+)/gi, "$1[REDACTED]").replace(/(https?:\/\/)[^/\s:@]+:[^/\s@]+@/gi, "$1[REDACTED]@").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}
var OutputParser = class {
  constructor(object, log, limit = 8 * 1024 * 1024) {
    this.object = object;
    this.log = log;
    this.limit = limit;
    this.line = "";
    this.frame = "";
    this.depth = 0;
    this.quoted = false;
    this.escaped = false;
    this.dropping = false;
  }
  feed(text4) {
    for (const char of text4) {
      if (this.dropping) {
        if (char === "\n") this.dropping = false;
        continue;
      }
      if (this.frame) {
        this.frame += char;
        if (this.frame.length > this.limit) {
          this.log("Output JSON exceeded the display limit; consult .pipeline/logs locally.");
          this.frame = "";
          this.depth = 0;
          this.dropping = true;
          continue;
        }
        if (this.quoted) {
          if (this.escaped) this.escaped = false;
          else if (char === "\\") this.escaped = true;
          else if (char === '"') this.quoted = false;
        } else if (char === '"') this.quoted = true;
        else if (char === "{" || char === "[") this.depth++;
        else if (char === "}" || char === "]") this.depth--;
        if (this.depth === 0) {
          try {
            const parsed = JSON.parse(this.frame);
            if (isRecord(parsed)) this.object(parsed);
          } catch {
            this.log(this.frame.slice(0, 4e3));
          }
          this.frame = "";
        }
      } else if (char === "{" && !this.line.trim()) {
        this.line = "";
        this.frame = "{";
        this.depth = 1;
        this.quoted = false;
        this.escaped = false;
      } else if (char === "\n") {
        if (this.line.trim()) this.log(this.line.trimEnd());
        this.line = "";
      } else {
        this.line += char;
        if (this.line.length >= 4e3) {
          this.log(this.line + " \u2026 [line truncated]");
          this.line = "";
          this.dropping = true;
        }
      }
    }
  }
  finish() {
    if (this.line.trim()) this.log(this.line.trimEnd());
    if (this.frame) this.log("Incomplete JSON output: " + this.frame.slice(0, 4e3));
    this.line = "";
    this.frame = "";
  }
};
function outcome(code, result) {
  if (result?.status === "failed") return "failed";
  if (code === 2) return "incomplete";
  if (code !== 0) return "failed";
  if (Array.isArray(result?.blocking_errors) && result.blocking_errors.length) return "failed";
  return result?.complete === false ? "incomplete" : "completed";
}
function progress(snapshot, value) {
  if (typeof value.stage !== "string") return;
  snapshot.stage = value.stage + (typeof value.reason === "string" ? `: ${value.reason}` : "");
  for (const key of ["processed", "remaining"]) {
    if (typeof value[key] === "number") snapshot[key] = value[key];
  }
}
var optional = (value) => typeof value === "string" && value ? value : void 0;
var notices = (value) => Array.isArray(value) ? value.filter(isRecord).map((row) => ({
  id: String(row.id ?? ""),
  label: String(row.label ?? row.id ?? ""),
  title: String(row.title ?? ""),
  error: optional(row.error),
  note: optional(row.note)
})).filter((row) => row.id) : [];
function statusDetails(snapshot, value) {
  snapshot.vaultStatus = optional(value.status);
  snapshot.nextStep = optional(value.next_step);
  snapshot.counts = isRecord(value.counts) ? Object.fromEntries(Object.entries(value.counts).filter((row) => typeof row[1] === "number")) : void 0;
  snapshot.problems = notices(value.problems);
  snapshot.sourceChanged = notices(value.source_changed);
  snapshot.documents = notices(value.documents).filter((row) => /^(zotero|work):/.test(row.id));
  if (isRecord(value.usage_by_agent)) snapshot.usage = value.usage_by_agent;
  snapshot.resumeInstructions = optional(value.resume_instructions);
  snapshot.lastSuccess = optional(value.last_success);
  const background = Array.isArray(value.background_runs) ? value.background_runs[0] : void 0;
  snapshot.backgroundStatus = isRecord(background) ? optional(background.status) : void 0;
}

// src/agent-settings.ts
var roles = {
  literature: ["Reads papers", "Writes the gist and core ideas of a paper it reads completely. Runs once per paper; quality matters most here."],
  overview: ["Reads opening pages", "The gist of a book or long review from its opening pages."],
  manuscript: ["Reads your own works", "The gist, core ideas and open questions of your manuscripts."],
  selection: ["Condenses long documents", "Chooses the gist and core ideas of a document that was read in several parts."],
  linking: ["Finds links", "Compares the ideas of a document with those of your other notes: which are related, how, and why."],
  vocabulary: ["Matches concept names", "Recognizes the same notion under different names."],
  concepts: ["Writes concept notes", "Drafts a concept from the works that use it."],
  organizing: ["Suggests fields and topics", "Places new papers and concepts on your map, and proposes a topic when none fits. Runs once per update."]
};
var inherits = { overview: "literature", selection: "literature", vocabulary: "concepts", organizing: "linking" };
var labels = { codex: "Codex", claude: "Claude Code" };
var providerDefault = "__provider_default__";
var AgentSettingsEditor = class {
  constructor(el, report, save, refresh, saved) {
    this.el = el;
    this.report = report;
    this.save = save;
    this.refresh = refresh;
    this.saved = saved;
    // Collapsible sections the user has open; a rebuild after each change keeps them open.
    this.expanded = /* @__PURE__ */ new Set();
    this.load(report);
    this.render();
  }
  load(report) {
    this.report = report;
    this.request = JSON.parse(JSON.stringify({ plan_token: report.plan_token, defaults: report.defaults ?? {}, agents: report.agents ?? {}, default_provider: report.default_provider ?? "codex", recommended_defaults: report.recommended_defaults !== false }));
  }
  providers() {
    return isRecord(this.report.providers) ? this.report.providers : {};
  }
  authenticated(provider) {
    const status = this.providers()[provider];
    return isRecord(status) && status.authenticated === true;
  }
  profile(role) {
    const value = this.request.agents[role];
    return isRecord(value) ? value : typeof value === "string" ? { provider: value } : {};
  }
  store(role, profile) {
    const agents = this.request.agents;
    if (role in inherits && !(role in agents) && Object.keys(profile).length) {
      const inherited = this.profile(inherits[role]);
      const merged = { ...inherited, ...profile, retry_policy: { ...isRecord(inherited.retry_policy) ? inherited.retry_policy : {}, ...isRecord(profile.retry_policy) ? profile.retry_policy : {} } };
      if (!Object.keys(merged.retry_policy).length) delete merged.retry_policy;
      Object.assign(profile, JSON.parse(JSON.stringify(merged)));
    }
    if (Object.keys(profile).length) agents[role] = profile;
    else delete agents[role];
  }
  // Mirrors Config.runtime: provider settings, then the agent's recommendation, then
  // global defaults (a null model/effort there means no global choice), then the agent.
  resolved(role) {
    const inherited = role !== void 0 && role in inherits && !(role in this.request.agents);
    const profile = role ? this.profile(inherited ? inherits[role] : role) : {};
    const provider = String(profile.provider ?? this.request.default_provider);
    const base = isRecord(this.report.provider_defaults) && isRecord(this.report.provider_defaults[provider]) ? this.report.provider_defaults[provider] : {};
    const global = Object.fromEntries(Object.entries(this.request.defaults).filter(([key, value]) => !(value === null && (key === "model" || key === "reasoning_effort"))));
    return { ...base, ...role ? this.recommendation(provider, role, base) : {}, ...global, ...profile, provider };
  }
  recommendation(provider, role, base) {
    if (this.request.recommended_defaults === false) return {};
    const tables = isRecord(this.report.recommended) ? this.report.recommended : {};
    const table = isRecord(tables[provider]) && isRecord(tables[provider][role]) ? tables[provider][role] : {};
    const result = {};
    if (base.model == null && base.reasoning_effort == null) {
      if (table.model) result.model = table.model;
      if (table.reasoning_effort) result.reasoning_effort = table.reasoning_effort;
    }
    if (typeof table.timeout_seconds === "number") result.timeout_seconds = Math.max(Number(base.timeout_seconds ?? 600), table.timeout_seconds);
    return result;
  }
  recommendedLabel(role, resolved) {
    const provider = String(resolved.provider);
    const base = isRecord(this.report.provider_defaults) && isRecord(this.report.provider_defaults[provider]) ? this.report.provider_defaults[provider] : {};
    const recommended = this.recommendation(provider, role, base);
    return recommended.model ? ` Recommended for this agent: ${String(recommended.model)}, ${String(recommended.reasoning_effort)} intensity.` : "";
  }
  models(provider) {
    const status = this.providers()[provider];
    return isRecord(status) && Array.isArray(status.models) ? status.models.filter(isRecord) : [];
  }
  /** Rebuild after a change: inherited values and options depend on every choice. */
  render() {
    keepScroll(this.el, () => this.build());
  }
  build() {
    const el = this.el;
    el.empty();
    el.createEl("h2", { text: "Agent settings" });
    el.createEl("p", { text: "Optional: the recommended models work without changes. You need to be signed in to at least one provider." });
    for (const [provider, label] of Object.entries(labels)) {
      const status = this.providers()[provider];
      el.createEl("p", { text: `${label}: ${isRecord(status) ? String(status.message) : "Login has not been checked."}${this.authenticated(provider) ? "" : ` Sign in with ${provider === "codex" ? "codex login" : "claude auth login"}, then refresh.`}` });
    }
    if (this.refresh) new import_obsidian2.Setting(el).setName("Provider login status and model lists").setDesc("Refresh preserves staged choices and sends no inference requests.").addButton((button2) => button2.setButtonText("Refresh login and models").onClick(async () => {
      button2.setDisabled(true);
      try {
        const report = await this.refresh();
        if (report) {
          this.report = { ...this.report, providers: report.providers };
          if (report.plan_token !== this.request.plan_token) new import_obsidian2.Notice("Configuration changed externally. Reopen settings before saving; staged choices are retained here.");
          this.render();
        }
      } finally {
        button2.setDisabled(false);
      }
    }));
    new import_obsidian2.Setting(el).setName("Default provider").setDesc("Changing provider clears model and intensity choices of agents that follow it, so they use the new provider's recommended settings (or its CLI defaults when recommendations are off). Agents with their own provider keep their choices.").addDropdown((control) => {
      this.providerOptions(control);
      control.setValue(String(this.request.default_provider)).onChange((value) => {
        if (!this.authenticated(value)) return;
        this.request.default_provider = value;
        const defaults2 = this.request.defaults;
        delete defaults2.model;
        delete defaults2.reasoning_effort;
        if (value === "codex") delete defaults2.max_output_tokens;
        for (const [role, entry] of Object.entries(this.request.agents)) {
          if (isRecord(entry) && !entry.provider) {
            delete entry.model;
            delete entry.reasoning_effort;
            if (value === "codex") delete entry.max_output_tokens;
            this.store(role, entry);
          }
        }
        this.render();
      });
    });
    new import_obsidian2.Setting(el).setName("Recommended models per agent").setDesc("On: each agent without its own choice uses a suggested model and intensity for its provider (stronger models for rare, high-stakes agents; lighter ones for frequent or advisory agents). Off: agents use the CLI defaults. Explicit choices always win. Changing this never reprocesses completed notes.").addToggle((control) => control.setValue(this.request.recommended_defaults !== false).onChange((value) => {
      this.request.recommended_defaults = value;
      this.render();
    }));
    const defaultsSection = section(el, "Global model and advanced defaults", this.expanded);
    this.modelFields(defaultsSection, this.request.defaults, this.resolved(), () => this.render(), false);
    this.advanced(defaultsSection, this.request.defaults, this.resolved());
    for (const [role, [title, purpose]] of Object.entries(roles)) {
      const agent = el.createDiv({ cls: "research-vault-agent-settings" });
      agent.createEl("h4", { text: title });
      agent.createEl("p", { text: purpose, cls: "setting-item-description" });
      const profile = this.profile(role);
      const resolved = this.resolved(role);
      new import_obsidian2.Setting(agent).setName("Provider").setDesc(`${role in inherits ? `Follows \u201C${roles[inherits[role]][0]}\u201D unless changed here.` : "Inherits the default provider unless overridden."} Changing provider resets its model and intensity to provider defaults.`).addDropdown((control) => {
        control.addOption("", "Inherit");
        this.providerOptions(control);
        control.setValue(String(profile.provider ?? "")).onChange((value) => {
          if (value && !this.authenticated(value)) return;
          if (value) profile.provider = value;
          else delete profile.provider;
          delete profile.model;
          delete profile.reasoning_effort;
          if (String(profile.provider ?? this.request.default_provider) === "codex") delete profile.max_output_tokens;
          this.store(role, profile);
          this.render();
        });
      });
      this.modelFields(agent, profile, resolved, () => {
        this.store(role, profile);
        this.render();
      }, true, this.recommendedLabel(role, resolved));
      const advanced = section(agent, "Limits, timeout and retries", this.expanded, `${role} limits`);
      this.advanced(advanced, profile, resolved, () => this.store(role, profile));
    }
    el.createEl("p", { text: "Login is checked in the selected execution environment. Model access is verified on actual requests. Codex choices use local model metadata; Claude aliases do not certify account access. Configured model catalogs take precedence. Changes apply after Save to future tasks; completed scientific notes are retained." });
    new import_obsidian2.Setting(el).addButton((button2) => button2.setButtonText("Save agent settings").setCta().onClick(async () => {
      button2.setDisabled(true);
      try {
        const result = await this.save(this.request);
        if (result) {
          if (isRecord(result)) {
            this.load(result);
            this.render();
          }
          new import_obsidian2.Notice("Agent settings saved.");
          this.saved?.();
        }
      } catch (error) {
        new import_obsidian2.Notice(String(error));
      } finally {
        button2.setDisabled(false);
      }
    }));
  }
  providerOptions(control) {
    for (const [provider, label] of Object.entries(labels)) {
      control.addOption(provider, this.authenticated(provider) ? label : `${label} (login required)`);
      const option = Array.from(control.selectEl.options).find((item) => item.value === provider);
      if (option) option.disabled = !this.authenticated(provider);
    }
  }
  modelFields(el, profile, resolved, changed, allowProviderDefault = true, note = "") {
    const provider = String(resolved.provider);
    const enabled = this.authenticated(provider);
    const models = this.models(provider);
    const model = models.find((row) => row.id === resolved.model);
    const selected = profile.model === null ? providerDefault : String(profile.model ?? "");
    new import_obsidian2.Setting(el).setName("Model").setDesc(`Models for ${labels[provider] ?? provider}. Inherited: ${resolved.model ?? "CLI default"}.${note}`).addDropdown((control) => {
      control.addOption("", "Inherit");
      if (allowProviderDefault || selected === providerDefault) control.addOption(providerDefault, "CLI default");
      for (const row of models) control.addOption(String(row.id), `${row.label ?? row.id} (${row.id})`);
      if (selected && selected !== providerDefault && !models.some((row) => row.id === selected)) control.addOption(selected, `${selected} (saved; not in current list)`);
      control.setValue(selected).setDisabled(!enabled).onChange((value) => {
        if (!enabled) return;
        if (value === providerDefault && allowProviderDefault) profile.model = null;
        else if (value && value !== providerDefault) profile.model = value;
        else delete profile.model;
        changed();
      });
    });
    const supported = model && Array.isArray(model.reasoning_efforts) ? model.reasoning_efforts.filter((v) => typeof v === "string") : [];
    const intensity = profile.reasoning_effort === null ? providerDefault : String(profile.reasoning_effort ?? "");
    new import_obsidian2.Setting(el).setName("Reasoning intensity").setDesc(model ? `Options for this model from ${model.source}.` : "Select a model to choose its supported intensity. Inherit/provider default leave the choice to configuration or the CLI.").addDropdown((control) => {
      control.addOption("", "Inherit");
      if (allowProviderDefault || intensity === providerDefault) control.addOption(providerDefault, "CLI default");
      for (const effort of supported) control.addOption(effort, effort);
      if (intensity && intensity !== providerDefault && !supported.includes(intensity)) {
        control.addOption(intensity, `${intensity} (saved; support unverified)`);
        const option = Array.from(control.selectEl.options).find((item) => item.value === intensity);
        if (option) option.disabled = true;
      }
      control.setValue(intensity).setDisabled(!enabled).onChange((value) => {
        if (!enabled) return;
        if (value === providerDefault && allowProviderDefault) profile.reasoning_effort = null;
        else if (value && supported.includes(value)) profile.reasoning_effort = value;
        else if (!value || value === providerDefault) delete profile.reasoning_effort;
        changed();
      });
    });
  }
  advanced(el, profile, inherited, changed = () => {
  }) {
    for (const [key, label] of [["max_input_chars", "Input character limit"], ["output_reserve_chars", "Output character reserve"], ["max_output_tokens", "Native output-token cap (Claude only)"], ["timeout_seconds", "Timeout in seconds"]]) {
      if (key === "max_output_tokens" && inherited.provider !== "claude") continue;
      new import_obsidian2.Setting(el).setName(label).setDesc("Blank inherits.").addText((control) => control.setValue(String(profile[key] ?? "")).setPlaceholder(String(inherited[key] ?? "Inherit")).onChange((value) => {
        if (value.trim()) profile[key] = Number(value);
        else delete profile[key];
        changed();
      }));
    }
    const policy = isRecord(profile.retry_policy) ? profile.retry_policy : {};
    for (const [key, label] of [["max_attempts", "Maximum attempts"], ["retry_after_seconds", "Rate-limit retry delay (seconds)"]]) {
      new import_obsidian2.Setting(el).setName(label).setDesc("Retries occur on the next eligible run.").addText((control) => control.setValue(String(policy[key] ?? "")).onChange((value) => {
        if (value.trim()) policy[key] = Number(value);
        else delete policy[key];
        if (Object.keys(policy).length) profile.retry_policy = policy;
        else delete profile.retry_policy;
        changed();
      }));
    }
  }
};
var AgentSettingsModal = class extends import_obsidian2.Modal {
  constructor(app, report, save, refresh) {
    super(app);
    this.report = report;
    this.save = save;
    this.refresh = refresh;
  }
  onOpen() {
    new AgentSettingsEditor(this.contentEl, this.report, this.save, this.refresh, () => this.close());
  }
  onClose() {
    this.contentEl.empty();
  }
};

// src/dialogs.ts
var import_obsidian3 = require("obsidian");
var strings = (value) => Array.isArray(value) ? value.filter((v) => typeof v === "string") : [];
var ConfirmModal = class extends import_obsidian3.Modal {
  constructor(app, title, message, label, proceed) {
    super(app);
    this.title = title;
    this.message = message;
    this.label = label;
    this.proceed = proceed;
  }
  onOpen() {
    this.contentEl.createEl("h2", { text: this.title });
    this.contentEl.createEl("p", { text: this.message });
    new import_obsidian3.Setting(this.contentEl.createDiv({ cls: "research-vault-modal-footer" })).addButton((button2) => button2.setButtonText("Cancel").onClick(() => this.close())).addButton((button2) => button2.setButtonText(this.label).setCta().onClick(() => {
      this.close();
      this.proceed();
    }));
  }
  onClose() {
    this.contentEl.empty();
  }
};
var PreviewModal = class extends import_obsidian3.Modal {
  constructor(app, report, update) {
    super(app);
    this.report = report;
    this.update = update;
  }
  onOpen() {
    const el = this.contentEl;
    const rows = Array.isArray(this.report.to_read) ? this.report.to_read.filter(isRecord) : [];
    const failed = isRecord(this.report.unreadable) ? Object.entries(this.report.unreadable) : [];
    el.createEl("h2", { text: "Next update" });
    el.createEl("p", { text: rows.length ? `It reads ${rows.length} of ${String(this.report.documents)} documents:` : "Every chosen document is already read. An Update would only look for connections still missing." });
    const list2 = el.createEl("ul");
    for (const row of rows) list2.createEl("li", { text: `${String(row.label)}: ${String(row.title)} (${String(row.reason)})` });
    if (failed.length) {
      el.createEl("p", { text: "These cannot be read:" });
      const errors = el.createEl("ul");
      for (const [id, error] of failed) errors.createEl("li", { text: `${id}: ${redact(String(error))}` });
    }
    new import_obsidian3.Setting(el.createDiv({ cls: "research-vault-modal-footer" })).addButton((button2) => button2.setButtonText("Close").onClick(() => this.close())).addButton((button2) => button2.setButtonText("Update now").setCta().onClick(() => {
      this.close();
      this.update();
    }));
  }
  onClose() {
    this.contentEl.empty();
  }
};
var DocumentPicker = class extends import_obsidian3.SuggestModal {
  constructor(app, documents, changed, choose) {
    super(app);
    this.documents = documents;
    this.changed = changed;
    this.choose = choose;
    this.setPlaceholder("Choose a paper or work to read again");
  }
  getSuggestions(query) {
    const wanted = query.toLowerCase();
    return this.documents.filter((row) => `${row.label} ${row.title}`.toLowerCase().includes(wanted)).sort((a, b) => Number(this.changed.has(b.id)) - Number(this.changed.has(a.id)) || a.label.localeCompare(b.label));
  }
  renderSuggestion(row, el) {
    el.createEl("div", { text: row.label });
    el.createEl("small", { text: `${row.title}${this.changed.has(row.id) ? " \xB7 source changed" : ""}` });
  }
  onChooseSuggestion(row) {
    this.choose(row);
  }
};
var StartOverModal = class extends import_obsidian3.Modal {
  constructor(app, plan, proceed) {
    super(app);
    this.plan = plan;
    this.proceed = proceed;
    this.keepCache = true;
    // One plan per cache choice; null when Python could not prepare it.
    this.plans = /* @__PURE__ */ new Map();
    this.closed = false;
  }
  onOpen() {
    void this.load();
  }
  onClose() {
    this.closed = true;
    this.contentEl.empty();
  }
  async load() {
    const keepCache = this.keepCache;
    this.render();
    if (this.plans.has(keepCache)) return;
    let plan;
    try {
      plan = await this.plan(keepCache);
    } catch {
      plan = void 0;
    }
    this.plans.set(keepCache, plan ?? null);
    if (!this.closed) this.render();
  }
  render() {
    keepScroll(this.contentEl, () => this.build());
  }
  build() {
    const el = this.contentEl;
    el.empty();
    const keepCache = this.keepCache, plan = this.plans.get(keepCache);
    el.createEl("h2", { text: "Start over" });
    el.createEl("p", { text: "Removes the notes the tool generated, all reviews and its memory, after a verified backup. Your own notes, rumors, fields, topics, settings, manuscripts and Zotero stay." });
    new import_obsidian3.Setting(el).setName("Keep the answers of the agents").setDesc("Unchanged work is reused instead of paid for again.").addToggle((toggle) => toggle.setValue(keepCache).setDisabled(plan === void 0).onChange((value) => {
      this.keepCache = value;
      void this.load();
    }));
    if (plan === void 0) el.createEl("p", { text: "Checking what would be removed\u2026" });
    else if (plan === null) el.createEl("p", { text: "Could not list what would be removed. See the Research sidebar for the reason." });
    else this.details(el, plan);
    new import_obsidian3.Setting(el.createDiv({ cls: "research-vault-modal-footer" })).addButton((button2) => button2.setButtonText("Cancel").onClick(() => this.close())).addButton((button2) => button2.setButtonText("Delete and start over").setWarning().setDisabled(!plan).onClick(() => {
      if (!plan) return;
      this.close();
      this.proceed(plan, keepCache);
    }));
  }
  details(el, plan) {
    const notes = strings(plan.generated_notes), additions = strings(plan.notes_with_your_additions), linked = strings(plan.personal_notes_with_links);
    el.createEl("p", { text: `${String(plan.files)} files will be deleted: ${notes.length} generated notes and ${String(plan.pipeline_files)} internal files.` });
    const files = (title, text4, names2) => {
      if (!names2.length) return;
      el.createEl("h3", { text: title });
      if (text4) el.createEl("p", { text: text4 });
      el.createEl("pre", { text: redact(names2.join("\n")), cls: "research-vault-diagnostic" });
    };
    files("Generated notes you added to", "Your additions are deleted with them; they remain in the backup.", additions);
    files("Your notes with approved links", "The links stay and may point to notes that no longer exist.", linked);
    files("Generated notes to delete", "", notes);
  }
};
var forbidden = /[<>:"/\\|?*[\]#^\u0000-\u001f]/g;
function noteName(title) {
  return title.normalize("NFC").replace(forbidden, " ").replace(/\s+/g, " ").trim().replace(/^\.+|[ .]+$/g, "").slice(0, 120).trim();
}
var line = (text4) => text4.replace(/\s+/g, " ").trim();
var linkTo = (path3) => `[[${path3.replace(/\.md$/, "")}]]`;
function leadNote(lead) {
  return [
    "---",
    "kind: concept",
    "status: lead",
    ...lead.field ? [`field: ${JSON.stringify(linkTo(lead.field))}`] : [],
    ...lead.topic ? [`topics: ${JSON.stringify([linkTo(lead.topic)])}`] : [],
    "---",
    `# ${line(lead.name)}`,
    "",
    ...lead.why.trim() ? [`**Why it matters:** ${line(lead.why)}`, ""] : [],
    ...lead.found.trim() ? [`**Found in:** ${line(lead.found)}`, ""] : []
  ].join("\n");
}
var LeadModal = class extends import_obsidian3.Modal {
  constructor(app, map, found, create) {
    super(app);
    this.map = map;
    this.found = found;
    this.create = create;
  }
  onOpen() {
    const el = this.contentEl, lead = { name: "", why: "", found: this.found, field: "", topic: "" };
    el.createEl("h2", { text: "New rumor" });
    el.createEl("p", { text: "A notion you met and want to explore later. It becomes a full concept when your documents say enough about it." });
    new import_obsidian3.Setting(el).setName("Name").addText((input) => input.setPlaceholder("For example, large deviations").onChange((value) => {
      lead.name = value;
    }));
    new import_obsidian3.Setting(el).setName("Where you found it").setDesc("Optional. A note link, a paper or a conversation.").addText((input) => input.setValue(lead.found).onChange((value) => {
      lead.found = value;
    }));
    new import_obsidian3.Setting(el).setName("Why it may matter").setDesc("Optional.").addTextArea((input) => input.onChange((value) => {
      lead.why = value;
    }));
    for (const [kind, name] of [["field", "Field"], ["topic", "Topic"]]) {
      if (!this.map[kind].length) continue;
      new import_obsidian3.Setting(el).setName(name).addDropdown((input) => {
        input.addOption("", "None");
        for (const note of this.map[kind]) input.addOption(note.path, note.title);
        input.onChange((value) => {
          lead[kind] = value;
        });
      });
    }
    new import_obsidian3.Setting(el.createDiv({ cls: "research-vault-modal-footer" })).addButton((button2) => button2.setButtonText("Cancel").onClick(() => this.close())).addButton((button2) => button2.setButtonText("Add rumor").setCta().onClick(() => {
      if (!noteName(lead.name)) {
        new import_obsidian3.Notice("Give the rumor a name.");
        return;
      }
      this.close();
      this.create(lead);
    }));
  }
  onClose() {
    this.contentEl.empty();
  }
};
var MAP = {
  field: {
    title: "New field",
    about: "The few disciplines your project draws on. Each paper and concept belongs to one of them, so they should not overlap.",
    example: "For example, information geometry",
    hint: "Optional. A few sentences on what belongs to it, and what does not, help the agents."
  },
  topic: {
    title: "New topic",
    about: "What several papers and concepts are about. An entry can have a few topics; each topic has a color and a region in the network.",
    example: "For example, entropy",
    hint: "Optional. A few sentences help the agents recognize what belongs to it."
  }
};
var MapModal = class extends import_obsidian3.Modal {
  constructor(app, kind, create) {
    super(app);
    this.kind = kind;
    this.create = create;
  }
  onOpen() {
    const el = this.contentEl, words = MAP[this.kind];
    let name = "", about = "";
    el.createEl("h2", { text: words.title });
    el.createEl("p", { text: words.about });
    new import_obsidian3.Setting(el).setName("Name").addText((input) => input.setPlaceholder(words.example).onChange((value) => {
      name = value;
    }));
    new import_obsidian3.Setting(el).setName("What belongs to it").setDesc(words.hint).addTextArea((input) => input.onChange((value) => {
      about = value;
    }));
    new import_obsidian3.Setting(el.createDiv({ cls: "research-vault-modal-footer" })).addButton((button2) => button2.setButtonText("Cancel").onClick(() => this.close())).addButton((button2) => button2.setButtonText(`Add ${this.kind}`).setCta().onClick(() => {
      if (!noteName(name)) {
        new import_obsidian3.Notice(`Give the ${this.kind} a name.`);
        return;
      }
      this.close();
      this.create(name, about);
    }));
  }
  onClose() {
    this.contentEl.empty();
  }
};

// src/execution.ts
var import_node_child_process = require("node:child_process");
var import_node_fs = require("node:fs");
var import_node_path = __toESM(require("node:path"));
var import_node_string_decoder = require("node:string_decoder");
var import_node_crypto = require("node:crypto");

// src/log/hex.ts
var CARD = { width: 200, height: 76 };
var HEX = { pitch: 281 };
var snug = (width, height) => (Math.sqrt(3) * width + height) / 2;
var sameRoom = (width, height, cell) => Math.sqrt(cell.x * cell.y * 2 / Math.sqrt(3)) - snug(width, height);
function setSizes(sizes) {
  CARD.width = sizes.cardWidth;
  CARD.height = sizes.cardHeight;
  HEX.pitch = Math.round(snug(sizes.cardWidth, sizes.cardHeight) + sizes.gap);
}
var HALF = Math.sqrt(3) / 2;
var center = (place2) => ({ x: place2.x + CARD.width / 2, y: place2.y + CARD.height / 2 });
var unit = ({ column, row }) => ({ x: column * HALF, y: row + (column & 1) / 2 });
var placeIn = (hex) => {
  const { x, y } = unit(hex);
  return { x: x * HEX.pitch, y: y * HEX.pitch };
};
var keyOf = ({ column, row }) => `${column} ${row}`;
function hexAt(place2) {
  const x = place2.x / HEX.pitch, y = place2.y / HEX.pitch, near = Math.round(x / HALF) + 0;
  let best = { column: near, row: 0 }, distance = Infinity;
  for (const column of [near, near - 1, near + 1]) {
    const hex = { column, row: Math.round(y - (column & 1) / 2) + 0 }, middle2 = unit(hex), away = Math.hypot(middle2.x - x, middle2.y - y);
    if (away < distance - 1e-9) {
      best = hex;
      distance = away;
    }
  }
  return best;
}
function around({ column, row }) {
  const low = column & 1;
  return [
    { column, row: row - 1 },
    { column: column + 1, row: row - 1 + low },
    { column: column + 1, row: row + low },
    { column, row: row + 1 },
    { column: column - 1, row: row + low },
    { column: column - 1, row: row - 1 + low }
  ];
}
function freeNear(places, wanted) {
  const taken = new Set([...places].map((place2) => keyOf(hexAt(place2)))), start = hexAt(wanted);
  let best, distance = Infinity;
  for (let ring = 0; !best || (ring - 1) * HALF * HEX.pitch < distance; ring++) {
    for (let dx = -ring; dx <= ring; dx++) {
      for (let dy = -ring; dy <= ring; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const hex = { column: start.column + dx, row: start.row + dy }, point = placeIn(hex);
        const away = Math.hypot(point.x - wanted.x, point.y - wanted.y);
        if (away < distance - 1e-6 && !taken.has(keyOf(hex))) {
          best = point;
          distance = away;
        }
      }
    }
  }
  return best;
}
var text = (value) => String(Math.round(value * 10) / 10);
function outline(hexes, inset, round2 = 16) {
  const own = new Set(hexes.map(keyOf)), radius = HEX.pitch / Math.sqrt(3);
  const name = (point) => `${Math.round(point.x)} ${Math.round(point.y)}`;
  const sides = /* @__PURE__ */ new Map();
  for (const hex of hexes) {
    const middle2 = center(placeIn(hex));
    const corner = (index) => ({ x: middle2.x + radius * Math.cos((index - 2) * Math.PI / 3), y: middle2.y + radius * Math.sin((index - 2) * Math.PI / 3) });
    around(hex).forEach((other, index) => {
      if (!own.has(keyOf(other))) {
        const from = corner(index);
        sides.set(name(from), { from, to: corner(index + 1) });
      }
    });
  }
  const paths = [];
  while (sides.size) {
    const loop = [];
    for (let key = sides.keys().next().value; key !== void 0 && sides.has(key); ) {
      const side = sides.get(key);
      sides.delete(key);
      loop.push(side.from);
      key = name(side.to);
    }
    const inner = loop.map((point, index) => {
      const before = loop.at(index - 1), after = loop[(index + 1) % loop.length];
      const normal = (a2, b2) => {
        const length = Math.hypot(b2.x - a2.x, b2.y - a2.y);
        return { x: -(b2.y - a2.y) / length, y: (b2.x - a2.x) / length };
      };
      const a = normal(before, point), b = normal(point, after), scale = inset / (1 + a.x * b.x + a.y * b.y);
      return { x: point.x + (a.x + b.x) * scale, y: point.y + (a.y + b.y) * scale };
    });
    const towards = (a, b) => {
      const part = Math.min(0.5, round2 / Math.hypot(b.x - a.x, b.y - a.y));
      return `${text(a.x + (b.x - a.x) * part)} ${text(a.y + (b.y - a.y) * part)}`;
    };
    paths.push(inner.map((point, index) => {
      const before = inner.at(index - 1), after = inner[(index + 1) % inner.length];
      return `${index ? "L" : "M"} ${towards(point, before)} Q ${text(point.x)} ${text(point.y)} ${towards(point, after)}`;
    }).join(" ") + " Z");
  }
  return paths.join(" ");
}

// src/log/relations.ts
var LINES = [
  ["applies", "applies"],
  ["special case of", "special case of"],
  ["supports", "supports"],
  ["contradicts", "contradicts"],
  ["same idea as", "same idea as"],
  ["", "mentions"]
];

// src/log/model.ts
var STATUSES = { lead: "Rumor", "in-progress": "Documented" };
var KINDS = {
  literature: { label: "Paper", plural: "Papers", icon: "file-text" },
  manuscript: { label: "My work", plural: "My works", icon: "pen-tool" },
  personal: { label: "My note", plural: "My notes", icon: "sticky-note" },
  concept: { label: "Concept", plural: "Concepts", icon: "lightbulb" },
  field: { label: "Field", plural: "Fields", icon: "globe" },
  topic: { label: "Topic", plural: "Topics", icon: "tag" }
};
var folders = [
  ["Literature/", "literature"],
  ["My Work/", "manuscript"],
  ["My Notes/", "personal"],
  ["Concepts/", "concept"],
  ["Fields/", "field"],
  ["Topics/", "topic"]
];
var arranges = (kind) => kind === "field" || kind === "topic";
var RELATIONS = {
  applies: "applied by",
  generalizes: "special case of",
  "special case of": "generalizes",
  supports: "supported by",
  contradicts: "contradicts",
  "same idea as": "same idea as"
};
var wikilink = /\[\[([^\]|#]*)(?:#([^\]|]*))?(?:\|([^\]]*))?\]\]/g;
var texts = (value) => (Array.isArray(value) ? value : [value]).filter((v) => typeof v === "string" || typeof v === "number").map((v) => String(v).trim()).filter(Boolean);
function kindOf(path3) {
  return path3.endsWith(".md") ? folders.find(([folder]) => path3.startsWith(folder))?.[1] : void 0;
}
function hash(text4) {
  let value = 5381;
  for (let i = 0; i < text4.length; i++) value = (value * 33 ^ text4.charCodeAt(i)) >>> 0;
  return value.toString(36);
}
function splitNote(text4) {
  const clean = text4.replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?\n)?---(?:\n|$)/.exec(clean);
  return match ? { properties: match[1] ?? "", body: clean.slice(match[0].length) } : { properties: "", body: clean };
}
function plainText(markdown2) {
  return markdown2.replace(wikilink, (_all, target, _block, label) => label || target.split("/").pop() || "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\s\^[A-Za-z0-9-]+\s*$/, "").replace(/\*\*?|__/g, "").replace(/\s+/g, " ").trim();
}
function statement(line2) {
  let text4 = line2.replace(/^\s*(?:[-*+]|\d+\.)\s+/, "").replace(/\s\^[A-Za-z0-9-]+\s*$/, "");
  const arrow = text4.search(/ → (?=\*[^*]+\* \[\[|\[\[)/);
  if (arrow >= 0) text4 = text4.slice(0, arrow);
  return text4.replace(/\s*\((?=\[\[|\[[^\]]*\]\(|[^()]*\.(?:tex|pdf)\b)(?:[^()]|\([^()]*\))*\)\s*$/, "").trim();
}
function parseNote(path3, text4, properties, resolve) {
  const kind = kindOf(path3);
  if (!kind) return void 0;
  const { body } = splitNote(text4);
  const facts = {};
  const links = [];
  let title = "", gist = "", section2 = "", questions = 0, fence = "";
  for (const raw of body.split("\n")) {
    const mark = /^\s*(```+|~~~+)/.exec(raw)?.[1];
    if (mark) {
      fence = fence ? mark.startsWith(fence) ? "" : fence : mark;
      continue;
    }
    if (fence) continue;
    const line2 = raw.replace(/<!--.*?-->/g, "").replace(/`[^`]*`/g, (code) => code.replace(/[[\]]/g, " "));
    const heading = /^(#{1,6})\s+(.*)$/.exec(line2);
    if (heading) {
      if (heading[1].length === 1 && !title) title = plainText(heading[2]);
      else section2 = heading[2].trim().toLowerCase();
      continue;
    }
    if (!line2.trim()) continue;
    const bullet = /^\s*(?:[-*+]|\d+\.)\s/.test(line2);
    if (/^\*\*Gist:\*\*/.test(line2)) gist = line2.replace(/^\*\*Gist:\*\*\s*/, "").trim();
    if (bullet && section2 === "open questions") questions++;
    const said = statement(line2);
    const block = /\s\^([A-Za-z0-9-]+)\s*$/.exec(line2)?.[1];
    if (block) facts[block] = said;
    for (const match of line2.matchAll(wikilink)) {
      const target = resolve(match[1].trim(), path3);
      if (!target || target === path3 || !kindOf(target)) continue;
      const before = /\*([^*]+)\*\s*$/.exec(line2.slice(0, match.index))?.[1].trim().toLowerCase() ?? "";
      const relation = before in RELATIONS ? before : "";
      const only = line2.slice(0, match.index).replace(/^\s*(?:[-*+]|\d+\.)\s+/, "").replace(/\*[^*]+\*\s*$/, "").trim() === "";
      const why = only ? /^\s*:\s*(.+)$/.exec(line2.slice(match.index + match[0].length))?.[1].trim() ?? "" : "";
      links.push({
        target,
        block: match[2]?.startsWith("^") ? match[2].slice(1) : void 0,
        label: match[3] ?? "",
        relation,
        text: only ? "" : said,
        explanation: why,
        ...block ? { idea: block } : {}
      });
    }
  }
  const name = path3.split("/").pop().replace(/\.md$/, "");
  title ||= name;
  if (!gist) gist = firstText(body);
  const authors = texts(properties.authors), year = Number(texts(properties.year)[0]);
  const status = texts(properties.status)[0]?.toLowerCase();
  const linked = (value, wanted) => [...new Set(texts(value).flatMap((link) => {
    const target = resolve(link.replace(/^\[\[|\]\]$/g, "").split(/[|#]/)[0].trim(), path3);
    return target && kindOf(target) === wanted ? [target] : [];
  }))];
  const fields = linked(properties.field, "field"), topics = linked(properties.topics, "topic");
  const named2 = [...texts(properties.field), ...texts(properties.topics)].map(plainText);
  const label = kind === "literature" ? texts(properties.aliases)[0] ?? title : title;
  return {
    links,
    entry: {
      path: path3,
      kind,
      title,
      label,
      gist,
      questions,
      facts,
      topics: kind === "topic" ? [path3] : arranges(kind) ? [] : topics,
      status: arranges(kind) ? void 0 : status && status in STATUSES ? status : "in-progress",
      field: kind === "field" ? path3 : arranges(kind) ? void 0 : fields[0],
      manyFields: fields.length > 1,
      year: Number.isFinite(year) && year ? year : void 0,
      version: hash(body),
      search: [title, label, ...authors, ...named2, plainText(body)].join(" ").toLocaleLowerCase()
    }
  };
}
function firstText(body) {
  for (const line2 of body.split("\n")) {
    const clean = line2.replace(/<!--.*?-->/g, "").trim();
    if (!clean || /^(#|>|```|~~~|---|\|)/.test(clean)) continue;
    return plainText(statement(clean)).slice(0, 300);
  }
  return "";
}
function buildLog(notes) {
  const entries = new Map(notes.map((note) => [note.entry.path, note.entry]));
  const byEntry = new Map([...entries.keys()].map((path3) => [path3, []]));
  const edges = /* @__PURE__ */ new Map();
  for (const { entry, links } of notes) {
    for (const link of links) {
      const target = entries.get(link.target);
      if (!target) continue;
      const connection = {
        source: entry.path,
        target: link.target,
        relation: link.relation,
        text: link.text,
        explanation: link.explanation,
        targetText: link.block ? target.facts[link.block] ?? "" : "",
        ...link.idea ? { idea: link.idea } : {}
      };
      byEntry.get(entry.path).push(connection);
      byEntry.get(link.target).push(connection);
      const [a, b] = [entry.path, link.target].sort();
      const key = `${a}
${b}`;
      const edge = edges.get(key) ?? { key, a, b, connections: [] };
      edge.connections.push(connection);
      edges.set(key, edge);
    }
  }
  return { entries, edges: [...edges.values()], byEntry };
}
function mainConnection(edge) {
  return edge.connections.find((c) => c.relation === "contradicts") ?? edge.connections.find((c) => c.relation) ?? edge.connections[0];
}
var noFilters = () => ({ query: "", kind: "", status: "", field: "", topic: "", only: "" });
var filtering = (filters) => Object.values(filters).some((value) => value.trim() !== "");
function matching(log, filters, viewed) {
  const words = filters.query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return [...log.entries.values()].filter((entry) => !arranges(entry.kind) && (!filters.kind || entry.kind === filters.kind) && (!filters.status || entry.status === filters.status) && (!filters.field || (entry.field ?? "none") === filters.field) && (!filters.topic || (filters.topic === "none" ? !entry.topics.length : entry.topics.includes(filters.topic))) && (filters.only !== "new" || viewed[entry.path] !== entry.version) && (filters.only !== "questions" || entry.questions > 0) && (filters.only !== "unlinked" || !log.byEntry.get(entry.path)?.length) && words.every((word) => entry.search.includes(word)));
}
function byField(log, entries, empty) {
  const byTitle = (a, b) => a.label.localeCompare(b.label) || a.path.localeCompare(b.path);
  const fields = [...log.entries.values()].filter((entry) => entry.kind === "field").sort(byTitle);
  const branch = (title, field) => ({ field, title, entries: entries.filter((entry) => entry.field === field).sort(byTitle) });
  const without = branch("No field");
  return [...fields.map((field) => branch(field.title, field.path)).filter(({ entries: entries2 }) => empty || entries2.length), ...without.entries.length ? [without] : []];
}

// src/log/look.ts
var PALETTE = {
  blue: "#086ddd",
  orange: "#ec7500",
  green: "#08b94e",
  purple: "#7852ee",
  red: "#e93147",
  cyan: "#00bfbc",
  yellow: "#e0ac00",
  pink: "#d53984",
  gray: "#8a8a8a"
};
var STROKES = { solid: "Solid", dashed: "Dashed", dotted: "Dotted", double: "Double" };
var HEADS = { arrow: "Open arrow", hollow: "Hollow triangle", filled: "Filled triangle", cross: "Cross in the middle", none: "None" };
var SIZES = {
  cardWidth: { name: "Card width", min: 140, max: 360, step: 10, value: 200 },
  cardHeight: { name: "Card height", min: 56, max: 180, step: 4, value: 76 },
  gap: { name: "Space around cards", min: 40, max: 300, step: 10, value: 70 },
  thickness: { name: "Line thickness", min: 0.5, max: 4, step: 0.25, value: 1.25 }
};
var lines = {
  applies: { color: "cyan", stroke: "solid", head: "arrow" },
  "special case of": { color: "purple", stroke: "solid", head: "hollow" },
  supports: { color: "yellow", stroke: "solid", head: "filled" },
  contradicts: { color: "red", stroke: "dashed", head: "cross" },
  "same idea as": { color: "pink", stroke: "double", head: "none" },
  "": { color: "gray", stroke: "dotted", head: "none" }
};
var has = (table, key) => Object.keys(table).includes(key);
var keys = (value) => Object.keys(value);
var defaultLook = () => ({
  lines: Object.fromEntries(LINES.map(([relation]) => [relation, { ...lines[relation] }])),
  icons: Object.fromEntries(keys(KINDS).map((kind) => [kind, KINDS[kind].icon])),
  sizes: Object.fromEntries(keys(SIZES).map((size) => [size, SIZES[size].value]))
});
var isColor = (value) => typeof value === "string" && (has(PALETTE, value) || /^#[0-9a-f]{6}$/i.test(value));
var css = (color) => color === "gray" ? "var(--text-muted)" : color in PALETTE ? `var(--color-${color})` : color;
function readLook(value) {
  const look = defaultLook();
  if (!isRecord(value)) return look;
  const part = (key) => {
    const item = value[key];
    return isRecord(item) ? item : {};
  };
  for (const [relation, line2] of Object.entries(look.lines)) {
    const saved = part("lines")[relation];
    if (!isRecord(saved)) continue;
    if (isColor(saved.color)) line2.color = saved.color;
    if (typeof saved.stroke === "string" && has(STROKES, saved.stroke)) line2.stroke = saved.stroke;
    if (typeof saved.head === "string" && has(HEADS, saved.head)) line2.head = saved.head;
  }
  for (const kind of keys(look.icons)) {
    const icon = part("icons")[kind];
    if (typeof icon === "string" && /^[a-z0-9-]{1,80}$/.test(icon)) look.icons[kind] = icon;
  }
  for (const size of keys(SIZES)) {
    const saved = part("sizes")[size];
    if (typeof saved === "number" && Number.isFinite(saved)) look.sizes[size] = Math.min(SIZES[size].max, Math.max(SIZES[size].min, saved));
  }
  const { gapX, gapY, gap } = part("sizes");
  if (gap === void 0 && typeof gapX === "number" && typeof gapY === "number" && gapX > 0 && gapY > 0) {
    const { cardWidth, cardHeight } = look.sizes, room = sameRoom(cardWidth, cardHeight, { x: cardWidth + gapX, y: cardHeight + gapY });
    look.sizes.gap = Math.min(SIZES.gap.max, Math.max(SIZES.gap.min, Math.round(room / SIZES.gap.step) * SIZES.gap.step));
  }
  return look;
}

// src/settings.ts
function defaults(platform) {
  return {
    mode: platform === "win32" ? "wsl" : "native",
    distribution: "",
    python: "",
    script: "",
    openSidebar: true,
    notifications: true,
    ribbon: true,
    maxLogLines: 200,
    look: defaultLook()
  };
}
function loadSettings(data, platform) {
  const result = defaults(platform);
  if (!data || typeof data !== "object") return result;
  const value = data;
  if (value.mode === "wsl" || value.mode === "native") result.mode = value.mode;
  for (const key of ["distribution", "python", "script"]) {
    if (typeof value[key] === "string") result[key] = value[key];
  }
  for (const key of ["openSidebar", "notifications", "ribbon"]) {
    if (typeof value[key] === "boolean") result[key] = value[key];
  }
  if (typeof value.maxLogLines === "number" && Number.isFinite(value.maxLogLines)) {
    result.maxLogLines = Math.max(20, Math.min(2e3, Math.floor(value.maxLogLines)));
  }
  result.look = readLook(value.look);
  return result;
}
function defaultPython(settings, platform) {
  return settings.mode === "native" && platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python";
}

// src/execution.ts
var ACTION_ARGS = {
  update: ["sync"],
  organize: ["organize"],
  preview: ["sync", "--dry-run"],
  reviews: ["review", "list"],
  decide: ["review", "decide"],
  addLink: ["link", "add"],
  removeLink: ["link", "remove"],
  status: ["status"],
  doctor: ["doctor"],
  resetPlan: ["reset"],
  reset: ["reset", "--execute"],
  agentSettings: ["settings", "show"],
  saveAgentSettings: ["settings", "save"],
  projectSettings: ["settings", "project"],
  saveProjectSettings: ["settings", "save-project"]
};
var nodeSpawn = (command, args, options) => (0, import_node_child_process.spawn)(command, args, options);
var LIBRARY = /^(users|groups)\/\d+$/;
var REQUEST = /^[a-f0-9]{32}$/;
var DOCUMENT = /^(zotero|work):[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
function actionArgs(action, selection = {}) {
  const args = [...ACTION_ARGS[action]];
  const only = (value, ...actions) => {
    if (value === void 0 || value === false) return false;
    if (!actions.includes(action)) throw new Error(`Invalid options for ${action}.`);
    return true;
  };
  if (action === "saveAgentSettings" || action === "saveProjectSettings") {
    if (!REQUEST.test(selection.settingsRequestId ?? "")) throw new Error("Invalid settings request.");
    args.push("--request-id", selection.settingsRequestId);
  } else only(selection.settingsRequestId, "saveAgentSettings");
  if (action === "decide") {
    if (!REQUEST.test(selection.reviewRequestId ?? "")) throw new Error("Invalid review request.");
    args.push("--request-id", selection.reviewRequestId);
  } else only(selection.reviewRequestId, "decide");
  if (action === "addLink" || action === "removeLink") {
    if (!REQUEST.test(selection.linkRequestId ?? "")) throw new Error("Invalid link request.");
    args.push("--request-id", selection.linkRequestId);
  } else only(selection.linkRequestId, "addLink");
  if (only(selection.library, "projectSettings")) {
    if (!LIBRARY.test(selection.library)) throw new Error("Enter a Zotero library such as users/0 or groups/123.");
    args.push("--library", selection.library);
  }
  if (only(selection.localSetup, "projectSettings")) args.push("--no-collections");
  if (only(selection.literature, "projectSettings")) {
    args.push("--literature");
    if (selection.literature !== true) {
      const { library, collection, subcollections } = selection.literature;
      if (!LIBRARY.test(library) || !/^[A-Z0-9]{8}$/.test(collection)) throw new Error("Choose a Zotero collection.");
      args.push("--library", library, "--collection", collection);
      if (subcollections) args.push("--subcollections");
    }
  }
  if (only(selection.update, "update", "preview")) {
    const update = selection.update;
    if (update.background && (action === "preview" || selection.controlId)) throw new Error("A background update cannot be a preview or be interrupted from Obsidian.");
    if (update.retry) args.push("--retry");
    if (update.background) args.push("--background");
    for (const id of update.reread ?? []) {
      if (!DOCUMENT.test(id)) throw new Error("Choose the documents to read again.");
      args.push("--reread", id);
    }
  }
  if (only(selection.controlId, "update", "organize")) {
    if (!REQUEST.test(selection.controlId)) throw new Error("Invalid update control identifier.");
    args.push("--control-id", selection.controlId);
  }
  if (action === "reset") {
    if (!/^[a-f0-9]{64}$/.test(selection.planToken ?? "")) throw new Error("Invalid preview token.");
    args.push("--plan-token", selection.planToken);
  } else only(selection.planToken, "reset");
  if (only(selection.keepCache, "reset", "resetPlan")) args.push("--keep-cache");
  return args;
}
function validText(value, label) {
  if (/[\u0000-\u001f]/.test(value)) throw new Error(`${label} contains control characters.`);
}
function resolvePath(root, value, windows) {
  validText(value, "Path");
  if (!value || value.startsWith("~")) throw new Error("Use a project-relative or absolute path; ~ is not expanded.");
  const api = windows ? import_node_path.default.win32 : import_node_path.default.posix;
  if (!windows && /^[a-z]:|\\/i.test(value)) throw new Error("Use a Linux path in this execution environment.");
  return api.resolve(root, value);
}
async function capture(command, launch, limit = 128 * 1024) {
  return new Promise((resolve, reject) => {
    const child = launch(command.executable, command.args, command.options);
    let stdout = "", stderr = "", settled = false;
    const out = new import_node_string_decoder.StringDecoder("utf8"), err = new import_node_string_decoder.StringDecoder("utf8");
    const timer = setTimeout(() => {
      child.kill();
      done(new Error("WSL validation timed out. Check the distribution and wsl.exe."));
    }, 15e3);
    const done = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(stdout + out.end());
    };
    const append = (data, isError) => {
      if (settled) return;
      if (isError) stderr += err.write(data);
      else stdout += out.write(data);
      if (stdout.length + stderr.length > limit) {
        child.kill();
        done(new Error("WSL validation returned too much output."));
      }
    };
    child.stdout?.on("data", (data) => append(data, false));
    child.stderr?.on("data", (data) => append(data, true));
    child.once("error", (error) => done(new Error(`Cannot launch ${command.executable}: ${error.message}`)));
    child.once("close", (code) => done(code === 0 ? void 0 : new Error(`WSL validation failed (${code}): ${redact(stderr + err.end()).slice(0, 4e3)}`)));
  });
}
var WslPreflightCache = class {
  constructor() {
    this.entries = /* @__PURE__ */ new Map();
  }
  get(key) {
    return this.entries.get(key);
  }
  set(key, value) {
    this.entries.set(key, value);
  }
  clear() {
    this.entries.clear();
  }
};
async function prepare(vault, settings, platform, action, launch = nodeSpawn, checkFile = async (file, executable) => {
  if (!(await import_node_fs.promises.stat(file)).isFile()) throw new Error("not a regular file");
  await import_node_fs.promises.access(file, executable && platform !== "win32" ? import_node_fs.constants.X_OK : import_node_fs.constants.R_OK);
}, selection, preflight) {
  validText(vault, "Vault");
  validText(settings.distribution, "Distribution");
  if (settings.mode !== "native" && settings.mode !== "wsl") throw new Error("Invalid execution mode.");
  if (!Object.prototype.hasOwnProperty.call(ACTION_ARGS, action)) throw new Error("Unsupported research operation.");
  const windows = platform === "win32";
  if (!(windows ? import_node_path.default.win32 : import_node_path.default.posix).isAbsolute(vault)) throw new Error("Vault must have an absolute filesystem path.");
  const options = { cwd: vault, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] };
  let root = vault;
  const preflightKey = JSON.stringify([vault, settings.distribution, settings.python, settings.script]);
  const cached = settings.mode === "wsl" ? preflight?.get(preflightKey) : void 0;
  const wsl = (args2) => ({
    executable: "wsl.exe",
    args: [...settings.distribution ? ["--distribution", settings.distribution] : [], ...args2],
    options
  });
  if (cached) root = cached.root;
  else if (settings.mode === "wsl") {
    if (!windows) throw new Error("WSL mode requires Windows Obsidian. Select Native for Linux Obsidian.");
    if (settings.distribution.startsWith("-")) throw new Error("WSL distribution must be a name, not an option.");
    const translated = await capture(wsl(["--cd", "~", "--exec", "wslpath", "-a", "-u", vault]), launch);
    root = translated.replace(/[\r\n]+$/, "");
    if (!root.startsWith("/") || /[\u0000-\u001f]/.test(root)) throw new Error("wslpath returned an invalid Linux path.");
  }
  const python = resolvePath(root, settings.python || defaultPython(settings, platform), windows && settings.mode === "native");
  const script = resolvePath(root, settings.script || "scripts/research.py", windows && settings.mode === "native");
  if (!script.toLowerCase().endsWith(".py")) throw new Error("CLI script must be a Python .py file.");
  if (settings.mode === "wsl" && /\.(exe|cmd|bat)$/i.test(python)) throw new Error("WSL requires a Linux Python virtual environment.");
  const api = windows && settings.mode === "native" ? import_node_path.default.win32 : import_node_path.default.posix;
  const bin = api.dirname(python);
  const venvLayout = /^(bin|scripts)$/i.test(api.basename(bin));
  const venvConfig = api.join(api.dirname(bin), "pyvenv.cfg");
  let isVenv = false;
  const args = ["-u", script, "--vault", root, ...actionArgs(action, selection)];
  const required = [[python, true], [script, false]];
  if (!["status", "reviews", "projectSettings", "saveProjectSettings", "agentSettings", "saveAgentSettings"].includes(action)) {
    required.push([api.join(root, "config.yaml"), false]);
  }
  if (settings.mode === "native") {
    for (const [file, executable] of required) {
      try {
        await checkFile(file, executable);
      } catch {
        throw new Error(`Missing or inaccessible ${executable ? "Python executable" : "project file"}: ${file}. Configure the project virtual environment and install Python dependencies.`);
      }
    }
    if (venvLayout) {
      try {
        await checkFile(venvConfig, false);
        isVenv = true;
      } catch {
        if (!settings.python) throw new Error(`Project virtual environment is incomplete: missing ${venvConfig}. Recreate it with this environment's Python.`);
      }
    }
    return { executable: python, args, options: {
      ...options,
      env: {
        ...process.env,
        PYTHONUNBUFFERED: "1",
        PYTHONIOENCODING: "utf-8",
        PATH: bin + api.delimiter + (process.env.PATH || ""),
        VIRTUAL_ENV: isVenv ? api.dirname(bin) : void 0
      }
    } };
  }
  const verified = new Set(cached?.verified);
  for (const [file, executable] of required) {
    if (verified.has(file)) continue;
    try {
      await capture(wsl(["--cd", root, "--exec", "/usr/bin/test", "-f", file]), launch);
      if (executable) await capture(wsl(["--cd", root, "--exec", "/usr/bin/test", "-x", file]), launch);
    } catch (error) {
      throw new Error(`Missing or inaccessible WSL ${executable ? "Python executable" : "project file"}: ${file}. ${String(error)}`);
    }
    verified.add(file);
  }
  if (cached) isVenv = cached.isVenv;
  else if (venvLayout) {
    try {
      await capture(wsl(["--cd", root, "--exec", "/usr/bin/test", "-f", venvConfig]), launch);
      isVenv = true;
    } catch {
      if (!settings.python) throw new Error(`WSL virtual environment is incomplete: missing ${venvConfig}. Create a Linux venv inside this distribution.`);
    }
  }
  let linuxPath = cached?.linuxPath;
  if (!linuxPath) {
    const environment = await capture(wsl(["--cd", root, "--exec", "/usr/bin/env", "-0"]), launch);
    linuxPath = environment.split("\0").find((line2) => line2.startsWith("PATH="))?.slice(5);
    if (!linuxPath) throw new Error("WSL did not supply PATH; repair the distribution environment.");
  }
  preflight?.set(preflightKey, { root, linuxPath, isVenv, verified });
  return wsl([
    "--cd",
    root,
    "--exec",
    "/usr/bin/env",
    "-u",
    "VIRTUAL_ENV",
    `PATH=${bin}:${linuxPath}`,
    "PYTHONUNBUFFERED=1",
    "PYTHONIOENCODING=utf-8",
    ...isVenv ? [`VIRTUAL_ENV=${import_node_path.default.posix.dirname(bin)}`] : [],
    python,
    ...args
  ]);
}
var activeVaults = /* @__PURE__ */ new Set();
var Runner = class {
  constructor(changed, launch = nodeSpawn) {
    this.changed = changed;
    this.launch = launch;
    this.snapshot = { status: "idle", stage: "Ready", problems: [], sourceChanged: [], documents: [], logs: [], diagnostics: [] };
    this.preflight = new WslPreflightCache();
    this.busy = false;
    this.disposed = false;
  }
  get canInterrupt() {
    return this.busy && !!this.control && !this.control.interrupted;
  }
  async interrupt() {
    const control = this.control;
    if (!this.canInterrupt || !control) return;
    control.interrupted = true;
    try {
      this.interrupting = (async () => {
        for (const directory of [import_node_path.default.join(control.vault, ".pipeline"), import_node_path.default.join(control.vault, ".pipeline", "cancel")]) {
          await import_node_fs.promises.mkdir(directory).catch((error) => {
            if (error.code !== "EEXIST") throw error;
          });
          const info = await import_node_fs.promises.lstat(directory);
          if (info.isSymbolicLink() || !info.isDirectory()) throw new Error("Cancellation directory must be a local directory, without symlinks.");
        }
        await import_node_fs.promises.writeFile(import_node_path.default.join(control.vault, ".pipeline", "cancel", control.id), "interrupt\n", { flag: "wx" });
        this.snapshot.stage = "Stopping after the current step";
        this.changed();
      })();
      await this.interrupting;
    } catch (error) {
      control.interrupted = false;
      throw error;
    }
  }
  log(line2, max) {
    this.snapshot.logs.push(redact(line2).slice(0, 4e3));
    if (this.snapshot.logs.length > max) this.snapshot.logs.splice(0, this.snapshot.logs.length - max);
  }
  async run(vault, settings, platform, action, selection) {
    settings = { ...settings };
    const key = platform === "win32" ? import_node_path.default.win32.normalize(vault).toLowerCase() : import_node_path.default.posix.normalize(vault);
    if (this.disposed) throw new Error("Research Vault is unloaded.");
    if (this.busy || activeVaults.has(key)) throw new Error("A Research Vault command is already running in this vault.");
    activeVaults.add(key);
    this.busy = true;
    if (action === "organize" || action === "update" && !selection?.update?.background) {
      this.control = { vault, id: (0, import_node_crypto.randomBytes)(16).toString("hex"), interrupted: false };
      selection = { ...selection, controlId: this.control.id };
    }
    this.snapshot = {
      ...this.snapshot,
      status: "running",
      action,
      stage: "Starting",
      processed: void 0,
      remaining: void 0,
      diagnostics: []
    };
    this.log(`Starting ${action}`, settings.maxLogLines);
    this.changed();
    let result;
    try {
      const command = await prepare(vault, settings, platform, action, this.launch, void 0, selection, this.preflight);
      if (this.disposed) throw new Error("Plugin unloaded before the command started.");
      if (this.control?.interrupted) throw new Error("Update interrupted before launch.");
      const code = await new Promise((resolve, reject) => {
        const child = this.launch(command.executable, command.args, command.options);
        const consume = (value, stdout) => {
          if (typeof value.stage === "string") progress(this.snapshot, value);
          else if (stdout) result = value;
          else this.log(JSON.stringify(value), settings.maxLogLines);
          this.changed();
        };
        const log = (line2) => {
          this.log(line2, settings.maxLogLines);
          this.changed();
        };
        const out = new OutputParser((v) => consume(v, true), log);
        const err = new OutputParser((v) => consume(v, false), (line2) => {
          log(line2);
          this.snapshot.diagnostics.push(redact(line2).slice(0, 4e3));
          if (this.snapshot.diagnostics.length > 20) this.snapshot.diagnostics.shift();
        });
        const outDecoder = new import_node_string_decoder.StringDecoder("utf8"), errDecoder = new import_node_string_decoder.StringDecoder("utf8");
        child.stdout?.on("data", (data) => out.feed(outDecoder.write(data)));
        child.stderr?.on("data", (data) => err.feed(errDecoder.write(data)));
        child.once("error", (error) => reject(new Error(`Cannot launch pipeline: ${error.message}. Check Python or WSL settings.`)));
        child.once("close", (exitCode, signal) => {
          out.feed(outDecoder.end());
          err.feed(errDecoder.end());
          out.finish();
          err.finish();
          log(`Process exited: ${exitCode ?? `signal ${signal ?? "unknown"}`}`);
          resolve(exitCode);
        });
      });
      if (settings.mode === "wsl" && code !== 0 && !result) {
        this.preflight.clear();
        await prepare(vault, settings, platform, action, this.launch, void 0, selection, this.preflight);
      }
      this.snapshot.status = this.control?.interrupted ? "failed" : outcome(code, result);
      if (result) {
        if (isRecord(result.usage_by_agent)) this.snapshot.usage = result.usage_by_agent;
        if ("resume_instructions" in result) {
          this.snapshot.resumeInstructions = typeof result.resume_instructions === "string" ? result.resume_instructions : void 0;
        }
      }
      const background = action === "update" && !!selection?.update?.background;
      this.snapshot.stage = background && code === 0 ? "Update running in the background" : `Finished: ${this.snapshot.status}`;
      if (background && typeof result?.status === "string") this.snapshot.backgroundStatus = result.status;
      if (!result) this.log("No final JSON report was available; see the lines above.", settings.maxLogLines);
      if (result) {
        for (const field of ["warnings", "blocking_errors", "problems", "unreadable", "evaluation_failures", "message"]) {
          const detail = result[field];
          if (detail && (!Array.isArray(detail) || detail.length) && (!isRecord(detail) || Object.keys(detail).length)) {
            this.snapshot.diagnostics.push(redact(`${field}: ${JSON.stringify(detail)}`).slice(0, 16e3));
          }
        }
        const report = redact(JSON.stringify(result, null, 2));
        for (const line2 of report.slice(0, 16e3).split("\n")) this.log(line2, settings.maxLogLines);
        if (report.length > 16e3) this.log("Final report display truncated; use the CLI for the full report.", settings.maxLogLines);
      }
      return result;
    } catch (error) {
      this.preflight.clear();
      this.snapshot.status = "failed";
      this.snapshot.stage = "The command could not run";
      this.log(String(error), settings.maxLogLines);
      this.snapshot.diagnostics.push(redact(String(error)).slice(0, 4e3));
      throw error;
    } finally {
      await this.interrupting?.catch(() => void 0);
      if (this.control) await import_node_fs.promises.unlink(import_node_path.default.join(this.control.vault, ".pipeline", "cancel", this.control.id)).catch(() => void 0);
      this.interrupting = void 0;
      this.control = void 0;
      this.busy = false;
      activeVaults.delete(key);
      this.changed();
    }
  }
};

// src/log/appearance.ts
var import_obsidian4 = require("obsidian");

// src/log/lines.ts
var SVG = "http://www.w3.org/2000/svg";
function drawn({ source, target, relation }) {
  return relation === "generalizes" ? { from: target, to: source, relation: "special case of" } : { from: source, to: target, relation };
}
var midway = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
var direct = (start, end) => ({ start, pull: midway(start, end), end });
var along = ({ start, pull, end }, t) => ({
  x: (1 - t) ** 2 * start.x + 2 * t * (1 - t) * pull.x + t ** 2 * end.x,
  y: (1 - t) ** 2 * start.y + 2 * t * (1 - t) * pull.y + t ** 2 * end.y
});
var middle = (route2) => along(route2, 0.5);
function border(from, to) {
  const dx = to.x - from.x, dy = to.y - from.y;
  if (!dx && !dy) return from;
  const scale = Math.min(dx ? (CARD.width / 2 + 4) / Math.abs(dx) : Infinity, dy ? (CARD.height / 2 + 4) / Math.abs(dy) : Infinity, 0.5);
  return { x: from.x + dx * scale, y: from.y + dy * scale };
}
function route(from, to, others) {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const straight = direct(border(from, to), border(to, from));
  if (!length) return straight;
  const side = { x: -(to.y - from.y) / length, y: (to.x - from.x) / length };
  const crossed = (way) => others.filter((card) => {
    for (let step = 1; step < 32; step++) {
      const point = along(way, step / 32);
      if (Math.abs(point.x - card.x) < CARD.width / 2 + 6 && Math.abs(point.y - card.y) < CARD.height / 2 + 6) return true;
    }
    return false;
  }).length;
  let best = straight, fewest = crossed(straight);
  const bend = CARD.width * Math.abs(side.x) + CARD.height * Math.abs(side.y) + 50;
  for (const size of [bend, -bend, 1.6 * bend, -1.6 * bend]) {
    if (!fewest) break;
    const center2 = midway(from, to), pull = { x: center2.x + side.x * size, y: center2.y + side.y * size };
    const way = { start: border(from, pull), pull, end: border(to, pull) }, count = crossed(way);
    if (count < fewest) {
      best = way;
      fewest = count;
    }
  }
  return best;
}
function apart(wanted, gap, half) {
  const blocks = [];
  wanted.forEach((value, index) => {
    let block = { sum: value - index * gap, count: 1 };
    for (let last = blocks.at(-1); last && last.sum / last.count > block.sum / block.count; last = blocks.at(-1)) {
      block = { sum: block.sum + last.sum, count: block.count + last.count };
      blocks.pop();
    }
    blocks.push(block);
  });
  const first = blocks.flatMap(({ sum, count }) => Array(count).fill(sum / count));
  return first.map((value, index) => Math.min(half - (wanted.length - 1) * gap, Math.max(-half, value)) + index * gap);
}
function spread(lines2) {
  const sides = /* @__PURE__ */ new Map();
  const ways = lines2.map(({ way }) => ({ ...way }));
  lines2.forEach(({ from, to, way }, line2) => {
    for (const [end, card] of [["start", from], ["end", to]]) {
      const dx = (way[end].x - card.x) / (CARD.width / 2 + 4), dy = (way[end].y - card.y) / (CARD.height / 2 + 4);
      const axis = Math.abs(dy) >= Math.abs(dx) ? "x" : "y";
      const key = `${card.x} ${card.y} ${axis} ${Math.sign(axis === "x" ? dy : dx)}`;
      sides.set(key, [...sides.get(key) ?? [], { line: line2, end, card, axis }]);
    }
  });
  for (const side of sides.values()) {
    if (side.length < 2) continue;
    const { card, axis } = side[0], half = (axis === "x" ? CARD.width : CARD.height) / 2 - 8;
    const at = ({ line: line2, end }) => lines2[line2].way[end][axis] - card[axis];
    side.sort((a, b) => at(a) - at(b) || a.line - b.line);
    apart(side.map(at), Math.min(22, 2 * half / (side.length - 1)), half).forEach((value, index) => {
      const { line: line2, end } = side[index];
      ways[line2][end] = { ...ways[line2][end], [axis]: card[axis] + value };
    });
  }
  return ways.map((way, line2) => {
    const { start, pull, end } = lines2[line2].way, center2 = midway(start, end);
    return pull.x === center2.x && pull.y === center2.y ? direct(way.start, way.end) : way;
  });
}
function labels2(ways) {
  const placed2 = [];
  for (const way of ways) {
    const spots = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8].map((part) => along(way, part));
    placed2.push(spots.find((spot2) => placed2.every((other) => Math.abs(spot2.x - other.x) > 110 || Math.abs(spot2.y - other.y) > 18)) ?? spots[0]);
  }
  return placed2;
}
function shape({ stroke, head }, way) {
  const { start, pull, end } = way, center2 = middle(way);
  const from = (a, b) => {
    const angle = Math.atan2(b.y - a.y, b.x - a.x), cos = Math.cos(angle), sin = Math.sin(angle);
    return (origin, ahead, aside) => `${round(origin.x + ahead * cos - aside * sin)} ${round(origin.y + ahead * sin + aside * cos)}`;
  };
  const whole = from(start, end), tip = from(pull, end);
  const line2 = (aside = 0) => `M ${whole(start, 0, aside)} Q ${whole(pull, 0, aside)} ${whole(end, 0, aside)}`;
  const heads = {
    arrow: `M ${tip(end, -12, 7)} L ${tip(end, 0, 0)} L ${tip(end, -12, -7)}`,
    hollow: `M ${tip(end, -15, 8)} L ${tip(end, 0, 0)} L ${tip(end, -15, -8)} Z`,
    filled: `M ${tip(end, -15, 8)} L ${tip(end, 0, 0)} L ${tip(end, -15, -8)} Z`,
    cross: `M ${whole(center2, -6, -6)} L ${whole(center2, 6, 6)} M ${whole(center2, -6, 6)} L ${whole(center2, 6, -6)}`,
    none: ""
  };
  return { line: stroke === "double" ? `${line2(-3)} ${line2(3)}` : line2(), head: heads[head] };
}
var round = (value) => Math.round(value * 100) / 100;
function lineGroup(relation, look) {
  const group = document.createElementNS(SVG, "g");
  group.classList.add("research-log-line", relation ? `is-${relation.replace(/ /g, "-")}` : "is-mention", `stroke-${look.stroke}`, `head-${look.head}`);
  group.style.setProperty("color", css(look.color));
  for (const part of ["hit", "shown", "head"]) {
    const path3 = document.createElementNS(SVG, "path");
    path3.classList.add(`research-log-line-${part}`);
    group.appendChild(path3);
  }
  return group;
}
function reshape(group, look, way) {
  const { line: line2, head } = shape(look, way);
  const [hit, shown, tip] = Array.from(group.querySelectorAll("path"));
  hit?.setAttribute("d", shape({ stroke: "solid", head: "none" }, way).line);
  shown?.setAttribute("d", line2);
  tip?.setAttribute("d", head);
}
function sample(relation, look) {
  const svg = document.createElementNS(SVG, "svg");
  svg.classList.add("research-log-sample");
  for (const [name, value] of [["width", "56"], ["height", "18"], ["viewBox", "0 0 56 18"], ["aria-hidden", "true"]]) svg.setAttribute(name, value);
  const group = lineGroup(relation, look);
  reshape(group, look, direct({ x: 2, y: 9 }, { x: 54, y: 9 }));
  svg.appendChild(group);
  return svg;
}
function legend(parent, look, state, folded) {
  const box = parent.createEl("details", { cls: "research-log-legend" });
  box.open = state.legend;
  box.createEl("summary", { text: "Legend" });
  box.addEventListener("toggle", () => {
    if (state.legend !== box.open) {
      state.legend = box.open;
      folded();
    }
  });
  for (const [relation, meaning] of LINES) {
    const row = box.createDiv({ cls: "research-log-legend-row" });
    row.appendChild(sample(relation, look.lines[relation]));
    row.createEl("span", { text: meaning });
  }
  box.createEl("small", { text: "Read along the arrow: A \u2192 B means \u201CA applies B\u201D." });
  const marks = box.createDiv({ cls: "research-log-legend-marks" });
  for (const [cls, text4, meaning] of [["research-log-new", "", "new or changed since you opened it"], ["research-log-badge", "? 2", "open questions"]]) {
    const row = marks.createDiv({ cls: "research-log-legend-row" });
    row.createEl("span", { cls, text: text4 });
    row.createEl("span", { text: meaning });
  }
}

// src/log/appearance.ts
var IconPicker = class extends import_obsidian4.SuggestModal {
  constructor(app, choose) {
    super(app);
    this.choose = choose;
    this.setPlaceholder("Search icons by their English name, such as book or flame");
  }
  getSuggestions(query) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const names2 = (0, import_obsidian4.getIconIds)().map((id) => id.replace(/^lucide-/, "")).filter((id) => /^[a-z0-9-]{1,80}$/.test(id));
    return [...new Set(names2)].filter((name) => words.every((word) => name.includes(word))).slice(0, 200);
  }
  renderSuggestion(icon, el) {
    el.addClass("research-log-icon-choice");
    (0, import_obsidian4.setIcon)(el.createEl("span"), icon);
    el.createEl("span", { text: icon });
  }
  onChooseSuggestion(icon) {
    this.choose(icon);
  }
};
function appearance(parent, host) {
  const el = parent.createDiv();
  const build = () => keepScroll(el, () => {
    el.empty();
    content(el, host, build);
  });
  build();
}
function content(el, host, rebuild) {
  const { look, store } = host;
  const change = (apply) => {
    apply();
    host.changed();
    rebuild();
  };
  const color = (setting, value, set) => {
    const custom = value.startsWith("#");
    setting.addDropdown((input) => {
      for (const name of Object.keys(PALETTE)) input.addOption(name, name[0].toUpperCase() + name.slice(1));
      input.addOption("custom", "Custom color").setValue(custom ? "custom" : value).onChange((next) => change(() => set(next === "custom" ? PALETTE[value] ?? value : next)));
    });
    if (custom) setting.addColorPicker((input) => input.setValue(value).onChange((next) => {
      set(next);
      host.changed();
    }));
  };
  const slider = (parent, size) => {
    const { name, min, max, step } = SIZES[size];
    new import_obsidian4.Setting(parent).setName(name).addSlider((input) => input.setLimits(min, max, step).setValue(look.sizes[size]).setDynamicTooltip().onChange((value) => {
      look.sizes[size] = value;
      host.changed();
    }));
  };
  const arrows = section(el, "Arrows", host.open);
  for (const [relation, meaning] of LINES) {
    const line2 = look.lines[relation], setting = new import_obsidian4.Setting(arrows).setName(meaning[0].toUpperCase() + meaning.slice(1));
    setting.controlEl.appendChild(sample(relation, line2));
    color(setting, line2.color, (value) => {
      line2.color = value;
    });
    setting.addDropdown((input) => {
      for (const [key, name] of Object.entries(STROKES)) input.addOption(key, name);
      input.setValue(line2.stroke).onChange((value) => change(() => {
        line2.stroke = value;
      }));
    });
    setting.addDropdown((input) => {
      for (const [key, name] of Object.entries(HEADS)) input.addOption(key, name);
      input.setValue(line2.head).onChange((value) => change(() => {
        line2.head = value;
      }));
    });
  }
  slider(arrows, "thickness");
  const cards = section(el, "Cards and spacing", host.open);
  cards.createEl("p", { text: "Cards keep their arrangement: it grows or shrinks as a whole.", cls: "setting-item-description" });
  for (const size of ["cardWidth", "cardHeight", "gap"]) slider(cards, size);
  const icons = section(el, "Icons", host.open);
  for (const kind of Object.keys(KINDS)) {
    const setting = new import_obsidian4.Setting(icons).setName(KINDS[kind].label).setDesc(look.icons[kind]);
    (0, import_obsidian4.setIcon)(setting.controlEl.createEl("span", { cls: "research-log-icon" }), look.icons[kind]);
    setting.addButton((button2) => button2.setButtonText("Choose").onClick(() => new IconPicker(host.app, (icon) => change(() => {
      look.icons[kind] = icon;
    })).open()));
  }
  const topics = section(el, "Colors of your topics", host.open);
  const list2 = topics.createDiv();
  const rows = [...store.log.entries.values()].filter((entry) => entry.kind === "topic");
  if (!rows.length) list2.createEl("p", { text: "No topics yet. Add one with New topic in the Research Log, or approve one that an update suggests.", cls: "setting-item-description" });
  for (const entry of rows) {
    const setting = new import_obsidian4.Setting(list2).setName(entry.title), dot = setting.controlEl.createEl("span", { cls: "research-log-swatch" });
    const paint = () => dot.style.setProperty("--entry-color", store.color(entry.path));
    paint();
    color(setting, store.colorName(entry.path), (value) => {
      store.paint(entry.path, value);
      paint();
    });
  }
  new import_obsidian4.Setting(el).setName("Default appearance").setDesc("Arrows, cards, spacing and icons. The colors of your topics stay.").addButton((button2) => button2.setButtonText("Restore defaults").onClick(() => host.confirm(
    "Restore the default appearance?",
    "Your changes to arrows, cards, spacing and icons are lost. Notes and the arrangement of the cards stay.",
    "Restore",
    () => change(() => {
      Object.assign(look, defaultLook());
    })
  )));
}

// src/log/index.ts
var import_obsidian5 = require("obsidian");
var emptyState = () => ({
  mode: "catalogue",
  filters: noFilters(),
  closed: [],
  map: {},
  pitch: HEX.pitch,
  legend: true,
  viewed: {},
  colors: {}
});
var COLORS = Object.keys(PALETTE).filter((name) => name !== "gray");
function regrid(state) {
  if (state.pitch === HEX.pitch) return;
  const scale = HEX.pitch / state.pitch;
  state.map = Object.fromEntries(Object.entries(state.map).map(([path3, place2]) => [path3, { ...place2, x: place2.x * scale, y: place2.y * scale }]));
  state.pitch = HEX.pitch;
  state.camera = void 0;
}
function readPlaces(value) {
  const places = {};
  if (isRecord(value)) for (const [path3, place2] of Object.entries(value)) {
    if (!isRecord(place2) || !Number.isFinite(place2.x) || !Number.isFinite(place2.y)) continue;
    places[path3] = { x: Number(place2.x), y: Number(place2.y), ...place2.pinned === true ? { pinned: true } : {}, ...Array.isArray(place2.groups) ? { groups: place2.groups.filter((group) => typeof group === "string") } : {} };
  }
  return places;
}
function readState(value) {
  const state = emptyState();
  if (!isRecord(value)) return state;
  if (value.mode === "network") state.mode = "network";
  if (typeof value.selected === "string") state.selected = value.selected;
  if (isRecord(value.filters)) {
    for (const key of Object.keys(state.filters)) {
      const item = value.filters[key];
      if (typeof item === "string") state.filters[key] = item;
    }
  }
  if (!(state.filters.status in STATUSES)) state.filters.status = "";
  if (Array.isArray(value.closed)) state.closed = value.closed.filter((key) => typeof key === "string");
  const camera = value.camera;
  if (isRecord(camera) && [camera.x, camera.y, camera.zoom].every(Number.isFinite)) {
    state.camera = { x: Number(camera.x), y: Number(camera.y), zoom: Math.min(2, Math.max(0.15, Number(camera.zoom))) };
  }
  if (value.legend === false) state.legend = false;
  state.map = readPlaces(value.map);
  if (Number.isFinite(value.pitch) && Number(value.pitch) > 0) state.pitch = Number(value.pitch);
  if (!isRecord(value.map)) state.camera = void 0;
  if (isRecord(value.viewed)) {
    for (const [path3, version] of Object.entries(value.viewed)) if (typeof version === "string") state.viewed[path3] = version;
  }
  if (isRecord(value.colors)) {
    for (const [path3, color] of Object.entries(value.colors)) if (Number.isInteger(color)) state.colors[path3] = Number(color);
    else if (isColor(color)) state.colors[path3] = color;
  }
  regrid(state);
  return state;
}
var LogStore = class {
  constructor(app, file) {
    this.app = app;
    this.file = file;
    this.state = emptyState();
    this.look = defaultLook();
    this.log = buildLog([]);
    this.parsed = /* @__PURE__ */ new Map();
    this.listeners = /* @__PURE__ */ new Set();
    this.loaded = false;
  }
  /** Takes over another look and redraws; the cards keep their arrangement. */
  restyle(look) {
    this.look = look;
    setSizes(look.sizes);
    if (!this.loaded) return;
    regrid(this.state);
    this.save();
    this.tell();
  }
  tell() {
    for (const listener of this.listeners) listener();
  }
  /** Call `changed` whenever the notes do; the result stops it. */
  listen(changed) {
    this.listeners.add(changed);
    return () => {
      this.listeners.delete(changed);
    };
  }
  async load() {
    if (!this.loaded) {
      this.loaded = true;
      try {
        this.state = readState(JSON.parse(await this.app.vault.adapter.read(this.file)));
      } catch {
        this.state = emptyState();
      }
    }
    await this.rebuild();
  }
  /** A note changed; several changes in a row are read once. */
  touched(file) {
    if (!this.loaded || !kindOf(file.path)) return;
    if (this.rebuilding) clearTimeout(this.rebuilding);
    this.rebuilding = setTimeout(() => {
      this.rebuilding = void 0;
      void this.rebuild();
    }, 300);
  }
  /** A renamed note keeps its place, its color and what was seen of it. */
  renamed(file, old) {
    for (const table of [this.state.map, this.state.viewed, this.state.colors]) {
      if (old in table) {
        table[file.path] = table[old];
        delete table[old];
      }
    }
    for (const place2 of Object.values(this.state.map)) if (place2.groups) place2.groups = place2.groups.map((group) => group === old ? file.path : group);
    if (this.state.selected === old) this.state.selected = file.path;
    for (const key of ["field", "topic"]) if (this.state.filters[key] === old) this.state.filters[key] = file.path;
    if (this.loaded) this.save();
    this.touched(file);
  }
  async rebuild() {
    while (this.running) await this.running;
    this.running = this.read();
    try {
      await this.running;
    } finally {
      this.running = void 0;
    }
    this.tell();
  }
  async read() {
    const files = this.app.vault.getMarkdownFiles().filter((file) => kindOf(file.path));
    const present = new Set(files.map((file) => file.path));
    for (const path3 of [...this.parsed.keys()]) if (!present.has(path3)) this.parsed.delete(path3);
    await Promise.all(files.map(async (file) => {
      const stamp = `${file.stat.mtime} ${file.stat.size}`;
      if (this.parsed.get(file.path)?.stamp === stamp) return;
      try {
        const text4 = await this.app.vault.cachedRead(file);
        this.parsed.set(file.path, { stamp, text: text4, properties: yaml(splitNote(text4).properties) });
      } catch {
        this.parsed.delete(file.path);
      }
    }));
    const resolve = (link, source) => this.app.metadataCache.getFirstLinkpathDest(link, source)?.path;
    const notes = files.flatMap((file) => {
      const note = this.parsed.get(file.path);
      const parsed = note && parseNote(file.path, note.text, note.properties, resolve);
      return parsed ? [parsed] : [];
    });
    this.log = buildLog(notes);
    this.assignColors();
  }
  assignColors() {
    const topics = [...this.log.entries.values()].filter((entry) => entry.kind === "topic").map((entry) => entry.path).sort();
    const colors = this.state.colors;
    for (const path3 of topics) {
      if (path3 in colors) continue;
      const used = topics.filter((other) => other in colors).map((other) => typeof colors[other] === "number" ? colors[other] : COLORS.indexOf(colors[other]));
      const free = COLORS.findIndex((_, index) => !used.includes(index));
      colors[path3] = free >= 0 ? free : used.length % COLORS.length;
      this.save();
    }
  }
  /** The color of a topic: a name of the palette or a #rrggbb. */
  colorName(path3) {
    const color = this.state.colors[path3] ?? "gray";
    return typeof color === "number" ? COLORS[color % COLORS.length] : color;
  }
  paint(path3, color) {
    this.state.colors[path3] = color;
    this.save();
  }
  /** The CSS color of an entry: that of its main topic. */
  color(path3) {
    return path3 === void 0 || !(path3 in this.state.colors) ? "var(--text-faint)" : css(this.colorName(path3));
  }
  isNew(path3) {
    const entry = this.log.entries.get(path3);
    return !!entry && this.state.viewed[path3] !== entry.version;
  }
  see(path3) {
    const entry = this.log.entries.get(path3);
    if (!entry || this.state.viewed[path3] === entry.version) return;
    this.state.viewed[path3] = entry.version;
    this.save();
  }
  save() {
    if (this.saving) return;
    this.saving = setTimeout(() => {
      void this.flush();
    }, 1e3);
  }
  async flush() {
    if (!this.saving) return;
    clearTimeout(this.saving);
    this.saving = void 0;
    await this.app.vault.adapter.write(this.file, JSON.stringify(this.state)).catch(() => void 0);
  }
  note(path3) {
    const file = this.app.vault.getAbstractFileByPath(path3);
    return file instanceof import_obsidian5.TFile ? file : void 0;
  }
};
function yaml(text4) {
  try {
    const value = (0, import_obsidian5.parseYaml)(text4);
    return isRecord(value) ? value : {};
  } catch {
    return {};
  }
}

// src/log/link.ts
var import_obsidian6 = require("obsidian");
var inIdea = (entry) => entry.kind === "literature" || entry.kind === "manuscript";
var short = (text4) => {
  const plain = plainText(text4);
  return plain.length > 110 ? `${plain.slice(0, 109)}\u2026` : plain;
};
var LinkModal = class extends import_obsidian6.Modal {
  constructor(app, log, from, to, save) {
    super(app);
    this.log = log;
    this.from = from;
    this.to = to;
    this.save = save;
    this.relation = "applies";
    this.ideas = /* @__PURE__ */ new Map();
    this.why = "";
    // An existing concept, or the name and place of a new one.
    this.concept = "";
    this.saving = false;
    if (from.kind === "concept" && to.kind !== "concept") [this.from, this.to] = [to, from];
    this.shared = this.canShare();
    this.fresh = { name: "", field: from.field && from.field === to.field ? from.field : "", topic: from.topics.find((topic) => to.topics.includes(topic)) ?? "" };
  }
  onOpen() {
    this.render();
  }
  onClose() {
    this.contentEl.empty();
  }
  canShare() {
    return this.from.kind !== "concept" && this.to.kind !== "concept";
  }
  render() {
    keepScroll(this.contentEl, () => this.build());
  }
  build() {
    const el = this.contentEl, { from, to } = this;
    el.empty();
    el.createEl("h2", { text: "Link two entries" });
    el.createEl("p", { text: `${from.label} and ${to.label}` });
    if (this.canShare()) new import_obsidian6.Setting(el).setName("Connection").addDropdown((input) => {
      input.addOption("shared", "They share a concept").addOption("direct", "One relates to the other").setValue(this.shared ? "shared" : "direct").onChange((value) => {
        this.shared = value === "shared";
        this.render();
      });
    });
    if (this.shared) this.buildShared(el);
    else this.buildDirect(el);
    new import_obsidian6.Setting(el.createDiv({ cls: "research-vault-modal-footer" })).addButton((button2) => button2.setButtonText("Cancel").onClick(() => this.close())).addButton((button2) => button2.setButtonText(this.saving ? "Adding\u2026" : "Add link").setCta().setDisabled(this.saving).onClick(() => {
      void this.submit();
    }));
  }
  buildShared(el) {
    const notes = (kind) => [...this.log.entries.values()].filter((entry) => entry.kind === kind).sort((a, b) => a.title.localeCompare(b.title));
    new import_obsidian6.Setting(el).setName("Concept").addDropdown((input) => {
      input.addOption("", "New concept\u2026");
      for (const entry of notes("concept")) input.addOption(entry.path, entry.title);
      input.setValue(this.concept).onChange((value) => {
        this.concept = value;
        this.render();
      });
    });
    if (!this.concept) {
      new import_obsidian6.Setting(el).setName("Name").setDesc("It starts as a rumor. The next update drafts it from the ideas you choose here.").addText((input) => input.setPlaceholder("For example, large deviations").setValue(this.fresh.name).onChange((value) => {
        this.fresh.name = value;
      }));
      for (const [kind, name] of [["field", "Field"], ["topic", "Topic"]]) {
        if (!notes(kind).length) continue;
        new import_obsidian6.Setting(el).setName(name).addDropdown((input) => {
          input.addOption("", "None");
          for (const entry of notes(kind)) input.addOption(entry.path, entry.title);
          input.setValue(this.fresh[kind]).onChange((value) => {
            this.fresh[kind] = value;
          });
        });
      }
    }
    for (const entry of [this.from, this.to]) if (inIdea(entry)) this.idea(el, entry, `Idea of ${entry.label} that involves it`, "Choose an idea\u2026");
    this.reason(el);
  }
  buildDirect(el) {
    const { from, to } = this;
    const row = new import_obsidian6.Setting(el).setName("Relationship").setDesc(`${from.label} \u2026 ${to.label}`).addDropdown((input) => {
      for (const relation of Object.keys(RELATIONS)) input.addOption(relation, relation);
      input.setValue(this.relation).onChange((value) => {
        this.relation = value;
      });
    });
    if (from.kind === "concept" === (to.kind === "concept")) row.addButton((button2) => button2.setButtonText("Swap the two").onClick(() => {
      [this.from, this.to] = [to, from];
      this.render();
    }));
    if (inIdea(from)) this.idea(el, from, `Idea of ${from.label} that carries the link`, "Choose an idea\u2026");
    if (inIdea(to)) this.idea(el, to, `Idea of ${to.label} it points to`, "The whole note");
    if (!inIdea(from) || to.kind === "concept") this.reason(el);
  }
  idea(el, entry, name, none) {
    new import_obsidian6.Setting(el).setName(name).addDropdown((input) => {
      input.addOption("", none);
      for (const [block, text4] of Object.entries(entry.facts)) input.addOption(block, short(text4));
      input.setValue(this.ideas.get(entry.path) ?? "").onChange((value) => {
        this.ideas.set(entry.path, value);
      });
    });
  }
  reason(el) {
    new import_obsidian6.Setting(el).setName("Why").setDesc("Optional. One sentence.").addTextArea((input) => input.setValue(this.why).onChange((value) => {
      this.why = value;
    }));
  }
  /** What to write, or what is still missing. */
  request() {
    const { from, to } = this, explanation = this.why.trim();
    const link = (source, relation, target) => ({
      source: source.path,
      relation,
      ...target ? { target: target.path } : {},
      ...explanation ? { explanation } : {},
      ...inIdea(source) ? { idea: this.ideas.get(source.path) } : {},
      ...target && inIdea(target) && this.ideas.get(target.path) ? { target_idea: this.ideas.get(target.path) } : {}
    });
    const missing = (this.shared ? [from, to] : [from]).find((entry) => inIdea(entry) && !this.ideas.get(entry.path));
    if (this.shared && !this.concept && !this.fresh.name.trim()) return "Give the concept a name.";
    if (missing) return `Choose an idea of ${missing.label}.`;
    if (!this.shared) return { links: [link(from, this.relation, to)] };
    const concept = this.log.entries.get(this.concept);
    const links = [from, to].map((entry) => link(entry, "applies", concept));
    return concept ? { links } : { links, concept: { ...this.fresh, name: this.fresh.name.trim(), why: explanation } };
  }
  async submit() {
    const request = this.request();
    if (typeof request === "string") {
      new import_obsidian6.Notice(request);
      return;
    }
    this.saving = true;
    this.render();
    const done = await this.save(request);
    this.saving = false;
    if (done) this.close();
    else this.render();
  }
};

// src/log/view.ts
var import_obsidian10 = require("obsidian");

// src/log/catalogue.ts
var import_obsidian7 = require("obsidian");
function badges(el, store, entry) {
  if (entry.status && entry.status !== "in-progress") el.createEl("span", { text: STATUSES[entry.status], cls: `research-log-badge is-${entry.status}` });
  if (entry.questions) el.createEl("span", { text: `? ${entry.questions}`, cls: "research-log-badge" });
  if (store.isNew(entry.path)) el.createEl("span", { cls: "research-log-new" });
}
function catalogue(el, store, select) {
  const { state, log } = store;
  const entries = matching(log, state.filters, state.viewed);
  const branches = byField(log, entries, !filtering(state.filters));
  if (!branches.length) {
    el.createEl("p", { cls: "research-log-empty", text: filtering(state.filters) ? "No entry matches the filters." : "Nothing here yet. Approved papers, concepts and your own notes appear as entries. Start with Update in the Research sidebar, or add a rumor." });
    return;
  }
  for (const branch of branches) {
    const key = branch.field ?? "";
    const details = el.createEl("details", { cls: "research-log-branch" });
    details.open = !state.closed.includes(key);
    const summary = details.createEl("summary");
    summary.createEl("span", { text: branch.title });
    summary.createEl("small", { text: ` ${branch.entries.length}` });
    details.addEventListener("toggle", () => {
      state.closed = state.closed.filter((other) => other !== key);
      if (!details.open) state.closed.push(key);
      store.save();
    });
    if (branch.field) {
      const field = branch.field;
      const open = details.createDiv({ cls: `research-log-row is-about${state.selected === field ? " is-selected" : ""}`, text: "About this field" });
      activate(open, branch.title, () => select(field));
    }
    for (const entry of branch.entries) {
      const row = details.createDiv({ cls: `research-log-row is-${entry.status ?? entry.kind}${state.selected === entry.path ? " is-selected" : ""}` });
      row.style.setProperty("--entry-color", store.color(entry.topics[0]));
      (0, import_obsidian7.setIcon)(row.createEl("span", { cls: "research-log-icon" }), store.look.icons[entry.kind]);
      const body = row.createDiv({ cls: "research-log-row-text" });
      body.createEl("span", { text: entry.label });
      if (entry.title !== entry.label) body.createEl("small", { text: entry.title });
      else if (entry.gist) body.createEl("small", { text: plainText(entry.gist).slice(0, 140) });
      badges(row, store, entry);
      activate(row, `${KINDS[entry.kind].label}: ${entry.title}`, () => select(entry.path));
    }
    if (!branch.entries.length) details.createEl("p", { text: "No entries yet.", cls: "setting-item-description" });
  }
}

// src/log/network.ts
var import_obsidian8 = require("obsidian");

// src/log/topics.ts
var regions = (card) => card.groups.length ? card.groups : [""];
var unlike = (a, b) => {
  const common = a.filter((group) => b.includes(group)).length;
  return 1 - common / (a.length + b.length - common);
};
var chance = (seed) => () => {
  seed = seed + 1831565813 | 0;
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
};
var WEIGHT = { pieces: 12, stranger: 2.5, unlike: 1, spread: 1, tie: 0.06 };
var spot = (column, row) => (column + 32768) * 65536 + row + 32768;
var Board = class {
  constructor() {
    this.pieces = [];
    this.taken = /* @__PURE__ */ new Map();
    this.members = /* @__PURE__ */ new Map();
    this.sums = /* @__PURE__ */ new Map();
    this.mark = 0;
  }
  at({ column, row }) {
    return this.taken.get(spot(column, row));
  }
  mates(group) {
    return this.members.get(group) ?? [];
  }
  add(piece) {
    this.pieces.push(piece);
    this.put(piece, piece.hex);
    if (!piece.fixed) for (const group of piece.groups) this.members.set(group, [...this.mates(group), piece]);
  }
  remove(piece) {
    this.lift(piece);
    this.pieces.splice(this.pieces.indexOf(piece), 1);
    for (const group of piece.groups) this.members.set(group, this.mates(group).filter((other) => other !== piece));
  }
  /** A card the user moved keeps its hexagon, and does not pull its topics there. */
  count({ groups: groups2, at, fixed }, sign) {
    if (!fixed) for (const group of groups2) {
      let sum = this.sums.get(group);
      if (!sum) this.sums.set(group, sum = { x: 0, y: 0, square: 0, count: 0 });
      sum.x += sign * at.x;
      sum.y += sign * at.y;
      sum.square += sign * (at.x * at.x + at.y * at.y);
      sum.count += sign;
    }
  }
  lift(piece) {
    this.taken.delete(spot(piece.hex.column, piece.hex.row));
    this.count(piece, -1);
  }
  put(piece, hex) {
    piece.hex = hex;
    piece.at = unit(hex);
    this.taken.set(spot(hex.column, hex.row), piece);
    this.count(piece, 1);
  }
  /** Puts a card in another hexagon; one that stands there takes its place. */
  move(piece, hex) {
    const other = this.at(hex), from = piece.hex;
    this.lift(piece);
    if (other) {
      this.lift(other);
      this.put(other, from);
    }
    this.put(piece, hex);
  }
  /** What it costs that the regions of these topics are in pieces. */
  broken(groups2) {
    let extra = 0;
    for (const group of groups2) {
      const mates = this.mates(group), mark = ++this.mark;
      let parts = 0;
      for (const mate of mates) mate.mark = mark;
      for (const first of mates) {
        if (first.mark !== mark) continue;
        parts++;
        first.mark = 0;
        for (const queue = [first]; queue.length; ) {
          for (const hex of around(queue.pop().hex)) {
            const next = this.at(hex);
            if (next?.mark === mark) {
              next.mark = 0;
              queue.push(next);
            }
          }
        }
      }
      extra += Math.max(0, parts - 1);
    }
    return WEIGHT.pieces * extra;
  }
  /** The rest of the cost, as far as it depends on where these cards are; lower is better. */
  cost(pieces, groups2) {
    let cost = 0;
    for (const group of groups2) {
      const sum = this.sums.get(group);
      if (sum?.count) cost += WEIGHT.spread * (sum.square - (sum.x * sum.x + sum.y * sum.y) / sum.count) / Math.sqrt(sum.count);
    }
    for (const piece of pieces) {
      for (const hex of around(piece.hex)) {
        const other = this.at(hex);
        if (other) {
          const far = unlike(piece.groups, other.groups);
          cost += far === 1 ? WEIGHT.stranger : WEIGHT.unlike * far;
        }
      }
      for (const other of piece.ties) cost += WEIGHT.tie * Math.sqrt((piece.at.x - other.at.x) ** 2 + (piece.at.y - other.at.y) ** 2);
    }
    return cost;
  }
  total() {
    const groups2 = [...this.members.keys()];
    return this.cost(this.pieces, groups2) + this.broken(groups2);
  }
};
function anchors(cards, random) {
  const size = /* @__PURE__ */ new Map(), shared = /* @__PURE__ */ new Map(), pair = (a, b) => `${a}
${b}`;
  for (const card of cards) {
    const own = regions(card);
    for (const a of own) {
      size.set(a, (size.get(a) ?? 0) + 1);
      for (const b of own) shared.set(pair(a, b), (shared.get(pair(a, b)) ?? 0) + 1);
    }
  }
  const names2 = [...size.keys()].sort(), points = new Map(names2.map((name) => [name, { x: random() * 4, y: random() * 4 }]));
  const wanted = (a, b) => {
    const [p, q] = [size.get(a), size.get(b)], common = shared.get(pair(a, b)) ?? 0, apart2 = 0.525 * (Math.sqrt(p) + Math.sqrt(q));
    return common ? apart2 * (1 - common / (p + q - common)) : apart2 + 1.5;
  };
  for (let step = 0; step < 300; step++) {
    for (const a of names2) for (const b of names2) {
      if (a >= b) continue;
      const p = points.get(a), q = points.get(b), dx = q.x - p.x || 0.01, dy = q.y - p.y, distance = Math.hypot(dx, dy);
      const change = (distance - wanted(a, b)) / distance * (shared.has(pair(a, b)) ? 0.2 : 0.08);
      p.x += dx * change;
      p.y += dy * change;
      q.x -= dx * change;
      q.y -= dy * change;
    }
  }
  return points;
}
function arrangeTopics(existing, cards, ties) {
  const sorted = [...cards].sort((a, b) => a.path.localeCompare(b.path));
  const tries = sorted.length > 150 ? 1 : 4;
  let best, lowest = Infinity;
  for (let seed = 1; seed <= tries; seed++) {
    const board = attempt(existing, sorted, ties, chance(seed)), cost = board.total();
    if (cost < lowest - 1e-9) {
      best = board;
      lowest = cost;
    }
  }
  return Object.fromEntries((best?.pieces ?? []).map(({ path: path3, hex, groups: groups2, fixed }) => [path3, place(hex, groups2, fixed)]));
}
var place = (hex, groups2, pinned) => ({ ...placeIn(hex), groups: groups2.filter(Boolean), ...pinned ? { pinned } : {} });
function attempt(existing, cards, ties, random) {
  const board = new Board(), middles = anchors(cards, random), pieces = /* @__PURE__ */ new Map();
  const free = (wanted) => hexAt({ x: wanted.x * HEX.pitch, y: wanted.y * HEX.pitch });
  const settle = (card, hex, fixed) => {
    const free2 = nearest(board, hex), piece = { path: card.path, groups: regions(card), ties: [], hex: free2, at: unit(free2), fixed };
    pieces.set(card.path, piece);
    board.add(piece);
  };
  for (const card of cards) if (existing[card.path]?.pinned) settle(card, hexAt(existing[card.path]), true);
  for (const card of cards.filter((card2) => !pieces.has(card2.path)).sort((a, b) => b.groups.length - a.groups.length)) {
    const own = regions(card).map((group) => middles.get(group));
    settle(card, free({ x: own.reduce((sum, p) => sum + p.x, 0) / own.length, y: own.reduce((sum, p) => sum + p.y, 0) / own.length }), false);
  }
  for (const { a, b } of ties) {
    const [p, q] = [pieces.get(a), pieces.get(b)];
    if (p && q) {
      p.ties.push(q);
      q.ties.push(p);
    }
  }
  const loose = board.pieces.filter((piece) => !piece.fixed), pick = (list2) => list2[Math.floor(random() * list2.length)];
  const broken = new Map([...middles.keys()].map((group) => [group, board.broken([group])]));
  const steps = loose.length > 1 ? Math.min(2e4, 400 * loose.length) : 0;
  for (let step = 0; step < steps; step++) {
    const heat = 2.5 * (1 - step / steps) ** 2 + 0.01, piece = pick(loose);
    const beside = random() < 0.6 ? pick(board.mates(pick(piece.groups))) : piece, hex = random() < 0.2 ? pick(loose).hex : pick(around(beside.hex));
    const other = board.at(hex);
    if (other === piece || other?.fixed) continue;
    const both = other ? [piece, other] : [piece], groups2 = other ? /* @__PURE__ */ new Set([...piece.groups, ...other.groups]) : piece.groups;
    const from = piece.hex, before = board.cost(both, groups2), limit = -heat * Math.log(random() || 1e-12);
    board.move(piece, hex);
    const worse = board.cost(both, groups2) - before;
    let old = 0;
    for (const group of groups2) old += broken.get(group) ?? 0;
    if (worse - old > limit) {
      board.move(piece, from);
      continue;
    }
    const now = new Map([...groups2].map((group) => [group, board.broken([group])]));
    if (worse - old + [...now.values()].reduce((sum, cost) => sum + cost, 0) > limit) board.move(piece, from);
    else for (const [group, cost] of now) broken.set(group, cost);
  }
  return board;
}
function nearest(board, start) {
  const seen = /* @__PURE__ */ new Set([keyOf(start)]);
  for (let ring = [start]; ; ) {
    const free = ring.find((hex) => !board.at(hex));
    if (free) return free;
    ring = ring.flatMap(around).filter((hex) => !seen.has(keyOf(hex)) && seen.add(keyOf(hex)));
  }
}
var same = (a = [], b) => a.length === b.length && a.every((group) => b.includes(group));
function placeByTopic(existing, cards, ties) {
  const places = {}, waiting = [];
  for (const card of cards) {
    const old = existing[card.path];
    if (old && same(old.groups, card.groups)) places[card.path] = old;
    else if (old?.pinned) places[card.path] = { ...old, groups: card.groups };
    else waiting.push(card);
  }
  if (!waiting.length) return places;
  if (!Object.values(places).some((place2) => !place2.pinned) && waiting.length > Object.keys(places).length) return arrangeTopics(places, cards, ties);
  const board = new Board(), pieces = /* @__PURE__ */ new Map();
  const add = (card, hex, fixed) => {
    const piece = { path: card.path, groups: regions(card), ties: [], hex, at: unit(hex), fixed };
    for (const { a, b } of ties) {
      const other = a === card.path ? pieces.get(b) : b === card.path ? pieces.get(a) : void 0;
      if (other) {
        piece.ties.push(other);
        other.ties.push(piece);
      }
    }
    pieces.set(card.path, piece);
    board.add(piece);
    return piece;
  };
  for (const card of cards) if (places[card.path]) add(card, hexAt(places[card.path]), !!places[card.path].pinned);
  for (const card of waiting.sort((a, b) => a.path.localeCompare(b.path))) {
    const own = regions(card), mates = board.pieces.filter((piece) => piece.groups.some((group) => own.includes(group))), loose = mates.filter((piece) => !piece.fixed);
    const spots = /* @__PURE__ */ new Map();
    for (const mate of loose.length ? loose : mates) for (const hex of around(mate.hex)) if (!board.at(hex)) spots.set(keyOf(hex), hex);
    if (!spots.size) {
      const hexes = board.pieces.map((piece) => piece.hex), hex = nearest(board, hexes.length ? { column: Math.max(...hexes.map((hex2) => hex2.column)) + 2, row: Math.min(...hexes.map((hex2) => hex2.row)) } : { column: 0, row: 0 });
      spots.set(keyOf(hex), hex);
    }
    let best, lowest = Infinity;
    for (const hex of spots.values()) {
      const piece = add(card, hex, false), cost = board.cost([piece], own) + board.broken(own);
      board.remove(piece);
      for (const other of piece.ties) other.ties.pop();
      if (cost < lowest - 1e-9) {
        best = hex;
        lowest = cost;
      }
    }
    add(card, best, false);
    places[card.path] = place(best, own, false);
  }
  return places;
}

// src/log/network.ts
var SVG2 = "http://www.w3.org/2000/svg";
var zooms = { min: 0.15, max: 2 };
var Network = class {
  constructor(el, store, select, selectEdge, selectedEdge, clear) {
    this.store = store;
    this.select = select;
    this.selectEdge = selectEdge;
    this.selectedEdge = selectedEdge;
    this.clear = clear;
    this.areas = [];
    this.cards = /* @__PURE__ */ new Map();
    this.lines = /* @__PURE__ */ new Map();
    this.edges = [];
    this.ways = /* @__PURE__ */ new Map();
    // The same ways as drawn, with ends apart.
    this.final = /* @__PURE__ */ new Map();
    this.entries = [];
    // The entries the filters let through.
    this.matches = /* @__PURE__ */ new Set();
    this.stage = el.createDiv({ cls: "research-log-stage" });
    this.world = this.stage.createDiv({ cls: "research-log-world" });
    this.world.style.setProperty("--research-log-line-width", `${store.look.sizes.thickness}px`);
    this.ground = document.createElementNS(SVG2, "svg");
    this.svg = document.createElementNS(SVG2, "svg");
    for (const layer of [this.ground, this.svg]) {
      layer.classList.add("research-log-lines");
      this.world.appendChild(layer);
    }
    const tools = el.createDiv({ cls: "research-log-zoom" });
    for (const [icon, label, action] of [
      ["plus", "Zoom in", () => this.zoom(1.25)],
      ["minus", "Zoom out", () => this.zoom(0.8)],
      ["maximize", "Show everything", () => this.fit()]
    ]) {
      const button2 = tools.createEl("button", { cls: "clickable-icon" });
      button2.setAttribute("aria-label", label);
      (0, import_obsidian8.setIcon)(button2, icon);
      button2.addEventListener("click", action);
    }
    legend(el, store.look, store.state, () => store.save());
    this.pan();
    this.draw();
  }
  /** Redraws after a change of notes, filters or selection; cards do not move. */
  draw() {
    const { state, log } = this.store;
    this.entries = [...log.entries.values()].filter((entry) => !arranges(entry.kind));
    const shown = new Set(this.entries.map((entry) => entry.path));
    this.edges = log.edges.filter((edge) => shown.has(edge.a) && shown.has(edge.b));
    const before = state.map, placed2 = placeByTopic(before, this.placed(), this.edges);
    if (Object.keys(placed2).some((path3) => placed2[path3] !== before[path3])) {
      state.map = { ...before, ...placed2 };
      this.store.save();
    }
    const focused = [...this.cards].find(([, card]) => card === document.activeElement)?.[0];
    for (const card of this.cards.values()) card.remove();
    for (const line2 of this.lines.values()) line2.remove();
    this.cards.clear();
    this.lines.clear();
    this.ways.clear();
    this.final.clear();
    const matches = this.matches = new Set(matching(log, state.filters, state.viewed).map((entry) => entry.path));
    for (const edge of this.edges) this.line(edge, matches);
    this.drawLines();
    this.drawAreas();
    for (const entry of this.entries) this.card(entry, matches.has(entry.path));
    if (focused) this.cards.get(focused)?.focus({ preventScroll: true });
    this.highlight();
    if (state.camera) this.apply();
    else this.fit();
  }
  placed() {
    return this.entries.map((entry) => ({ path: entry.path, groups: entry.topics }));
  }
  place(path3) {
    return this.store.state.map[path3];
  }
  /** The ground: a hexagon for each card and the region of each topic. Regions overlap where
   * cards have several topics; their borders run beside each other there.
   * What the filters leave out fades, as its cards do. */
  drawAreas() {
    for (const area of this.areas) area.remove();
    this.areas = [];
    const add = (cls, hexes, inset, shown, color) => {
      const area = document.createElementNS(SVG2, "path");
      area.classList.add(cls);
      area.classList.toggle("is-dimmed", !shown);
      area.setAttribute("d", outline(hexes, inset));
      if (color) area.style.setProperty("--entry-color", color);
      this.ground.appendChild(area);
      this.areas.push(area);
    };
    const regions2 = /* @__PURE__ */ new Map(), bright = /* @__PURE__ */ new Set(), chosen = this.store.state.filters.topic;
    for (const { path: path3, groups: groups2 } of this.placed()) {
      const hex = hexAt(this.place(path3));
      for (const group of groups2.length ? groups2 : [""]) {
        regions2.set(group, [...regions2.get(group) ?? [], hex]);
        if (this.matches.has(path3) && (!chosen || group === (chosen === "none" ? "" : chosen))) bright.add(group);
      }
      add("research-log-cell", [hex], 22, this.matches.has(path3));
    }
    const lanes = /* @__PURE__ */ new Map();
    for (const [topic, hexes] of [...regions2].sort(([, a], [, b]) => b.length - a.length)) {
      const own = new Set(hexes.map(keyOf)), used = [...lanes].filter(([other]) => regions2.get(other).some((hex) => own.has(keyOf(hex)))).map(([, lane2]) => lane2);
      let lane = 0;
      while (used.includes(lane)) lane++;
      lanes.set(topic, lane);
      add("research-log-area", hexes, 4 + 7 * lane, bright.has(topic), this.store.color(topic || void 0));
    }
    for (const area of this.areas) if (!area.classList.contains("is-dimmed")) this.ground.appendChild(area);
  }
  card(entry, matches) {
    const card = this.world.createDiv({ cls: `research-log-card is-${entry.status ?? entry.kind}${matches ? "" : " is-dimmed"}` });
    card.style.setProperty("--entry-color", this.store.color(entry.topics[0]));
    card.style.setProperty("--research-log-title-lines", String(Math.max(1, Math.floor((CARD.height - 40) / 16))));
    if (entry.topics.length > 1) {
      const part = 100 / entry.topics.length;
      card.createDiv({ cls: "research-log-card-edge" }).style.setProperty("background", `linear-gradient(${entry.topics.map((topic, index) => `${this.store.color(topic)} ${index * part}% ${(index + 1) * part}%`).join(", ")})`);
    }
    card.style.width = `${CARD.width}px`;
    card.style.height = `${CARD.height}px`;
    const head = card.createDiv({ cls: "research-log-card-head" });
    (0, import_obsidian8.setIcon)(head.createEl("span", { cls: "research-log-icon" }), this.store.look.icons[entry.kind]);
    head.createEl("span", { text: entry.label, cls: "research-log-card-label" });
    badges(head, this.store, entry);
    card.createDiv({ cls: "research-log-card-title", text: entry.title === entry.label ? KINDS[entry.kind].label : entry.title });
    this.move(card, this.place(entry.path));
    this.cards.set(entry.path, card);
    this.drag(card, entry);
    card.setAttribute("role", "button");
    card.setAttribute("tabindex", "0");
    named(card, `${KINDS[entry.kind].label}: ${entry.title}`);
    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter") this.select(entry.path);
    });
    card.addEventListener("pointerenter", () => this.highlight({ path: entry.path }));
    card.addEventListener("pointerleave", () => this.highlight());
  }
  move(card, place2) {
    card.style.transform = `translate(${place2.x}px, ${place2.y}px)`;
  }
  line(edge, matches) {
    const { from, to, relation } = drawn(mainConnection(edge));
    const group = lineGroup(relation, this.store.look.lines[relation]);
    if (!matches.has(edge.a) || !matches.has(edge.b)) group.classList.add("is-dimmed");
    const label = document.createElementNS(SVG2, "text");
    label.textContent = `${relation || "mentions"}${edge.connections.length > 1 ? ` +${edge.connections.length - 1}` : ""}`;
    group.appendChild(label);
    const names2 = [from, to].map((path3) => this.store.log.entries.get(path3)?.label ?? path3);
    activate(group, `${names2[0]} ${relation || "mentions"} ${names2[1]}`, () => this.selectEdge(edge));
    group.addEventListener("pointerenter", () => this.highlight({ edge: edge.key }));
    group.addEventListener("pointerleave", () => this.highlight());
    this.lines.set(edge.key, group);
    this.svg.appendChild(group);
  }
  /** Puts the lines where the cards are. While a card moves, only its own find a new way. */
  drawLines(moved) {
    for (const edge of this.edges) {
      if (moved && edge.a !== moved && edge.b !== moved) continue;
      const line2 = drawn(mainConnection(edge));
      const others = this.entries.filter((entry) => entry.path !== edge.a && entry.path !== edge.b).map((entry) => center(this.place(entry.path)));
      this.ways.set(edge.key, { ...line2, way: route(center(this.place(line2.from)), center(this.place(line2.to)), others) });
    }
    const lines2 = [...this.ways];
    const ways = spread(lines2.map(([, { from, to, way }]) => ({ from: center(this.place(from)), to: center(this.place(to)), way })));
    lines2.forEach(([key, { relation }], index) => {
      const group = this.lines.get(key);
      if (group) reshape(group, this.store.look.lines[relation], ways[index]);
      this.final.set(key, ways[index]);
    });
    this.placeLabels();
  }
  /** Only emphasized lines show their label, so only those make room for each other. */
  placeLabels() {
    const shown = [...this.lines].filter(([key, line2]) => line2.classList.contains("is-near") && this.final.has(key));
    labels2(shown.map(([key]) => this.final.get(key))).forEach((at, index) => {
      const label = shown[index][1].querySelector("text");
      label?.setAttribute("x", String(at.x));
      label?.setAttribute("y", String(at.y - 11));
    });
  }
  /** Emphasizes a card with its lines, or a line with its cards: what is pointed at, or else selected. */
  highlight(hovered) {
    const edge = hovered ? hovered.edge : this.selectedEdge(), focus = hovered ? hovered.path : this.store.state.selected;
    const near = /* @__PURE__ */ new Set();
    for (const item of this.edges) {
      const on = edge ? item.key === edge : item.a === focus || item.b === focus;
      this.lines.get(item.key)?.classList.toggle("is-near", on);
      if (on) {
        near.add(item.a);
        near.add(item.b);
      }
    }
    if (!edge && focus) {
      for (const { path: path3, groups: groups2 } of this.placed()) if (groups2.includes(focus) || this.store.log.entries.get(path3)?.field === focus) near.add(path3);
    }
    if (!edge && focus && this.cards.has(focus)) near.add(focus);
    this.world.classList.toggle("has-focus", near.size > 0);
    this.placeLabels();
    const raised = [...this.lines.values()].filter((line2) => line2.classList.contains("is-near"));
    const top = new Set(Array.from(this.svg.children).slice(-raised.length || Infinity));
    if (raised.some((line2) => !top.has(line2))) for (const line2 of raised) this.svg.appendChild(line2);
    for (const [path3, card] of this.cards) {
      card.classList.toggle("is-selected", !this.selectedEdge() && path3 === this.store.state.selected);
      card.classList.toggle("is-near", near.has(path3));
    }
  }
  drag(card, entry) {
    card.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.stopPropagation();
      const start = { x: event.clientX, y: event.clientY }, origin = { ...this.place(entry.path) };
      let moved = false;
      card.setPointerCapture(event.pointerId);
      const move = (next) => {
        const zoom = this.store.state.camera?.zoom ?? 1;
        const dx = next.clientX - start.x, dy = next.clientY - start.y;
        if (!moved && Math.hypot(dx, dy) < 5) return;
        moved = true;
        this.store.state.map[entry.path] = { ...origin, x: origin.x + dx / zoom, y: origin.y + dy / zoom, pinned: true };
        this.move(card, this.place(entry.path));
        this.drawLines(entry.path);
        this.drawAreas();
      };
      const end = (last) => {
        card.removeEventListener("pointermove", move);
        card.removeEventListener("pointerup", end);
        card.removeEventListener("pointercancel", end);
        if (moved) {
          const others = this.entries.filter((other) => other.path !== entry.path).map((other) => this.place(other.path));
          this.store.state.map[entry.path] = { ...this.place(entry.path), ...freeNear(others, this.place(entry.path)) };
          this.move(card, this.place(entry.path));
          this.store.save();
          this.drawLines();
          this.drawAreas();
        } else if (last.type === "pointerup") this.select(entry.path);
      };
      card.addEventListener("pointermove", move);
      card.addEventListener("pointerup", end);
      card.addEventListener("pointercancel", end);
    });
  }
  pan() {
    this.stage.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || event.target.closest?.(".research-log-line")) return;
      const start = { x: event.clientX, y: event.clientY }, camera = { ...this.camera() };
      let moved = false;
      this.stage.setPointerCapture(event.pointerId);
      const move = (next) => {
        if (!moved && Math.hypot(next.clientX - start.x, next.clientY - start.y) < 5) return;
        moved = true;
        this.store.state.camera = { ...camera, x: camera.x + next.clientX - start.x, y: camera.y + next.clientY - start.y };
        this.apply();
      };
      const end = (last) => {
        this.stage.removeEventListener("pointermove", move);
        this.stage.removeEventListener("pointerup", end);
        this.stage.removeEventListener("pointercancel", end);
        if (moved) this.store.save();
        else if (last.type === "pointerup") this.clear();
      };
      this.stage.addEventListener("pointermove", move);
      this.stage.addEventListener("pointerup", end);
      this.stage.addEventListener("pointercancel", end);
    });
    this.stage.addEventListener("wheel", (event) => {
      event.preventDefault();
      const box = this.stage.getBoundingClientRect();
      this.zoom(Math.exp(-event.deltaY * (event.deltaMode ? 0.05 : 15e-4)), { x: event.clientX - box.left, y: event.clientY - box.top });
    }, { passive: false });
  }
  camera() {
    return this.store.state.camera ?? { x: 0, y: 0, zoom: 1 };
  }
  apply() {
    const { x, y, zoom } = this.camera();
    this.world.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
    this.stage.classList.toggle("is-far", zoom < 0.45);
  }
  /** Zoom around a point of the window, by default its middle. */
  zoom(factor, at = { x: this.stage.clientWidth / 2, y: this.stage.clientHeight / 2 }) {
    const camera = this.camera(), zoom = Math.min(zooms.max, Math.max(zooms.min, camera.zoom * factor));
    const ratio = zoom / camera.zoom;
    this.store.state.camera = { zoom, x: at.x - (at.x - camera.x) * ratio, y: at.y - (at.y - camera.y) * ratio };
    this.apply();
    this.store.save();
  }
  fit() {
    const places = this.entries.map((entry) => this.place(entry.path));
    const { clientWidth: width, clientHeight: height } = this.stage;
    if (!places.length || !width || !height) {
      this.apply();
      return;
    }
    const x = HEX.pitch / Math.sqrt(3) - CARD.width / 2 + 10, y = (HEX.pitch - CARD.height) / 2 + 10;
    const left = Math.min(...places.map((p) => p.x)) - x, right = Math.max(...places.map((p) => p.x)) + CARD.width + x;
    const top = Math.min(...places.map((p) => p.y)) - y, bottom = Math.max(...places.map((p) => p.y)) + CARD.height + y;
    const zoom = Math.max(zooms.min, Math.min(1, width / (right - left), height / (bottom - top)));
    this.store.state.camera = { zoom, x: (width - (left + right) * zoom) / 2, y: (height - (top + bottom) * zoom) / 2 };
    this.apply();
    this.store.save();
  }
  /** Bring an entry chosen elsewhere into view, without zooming. */
  reveal(path3) {
    const place2 = this.place(path3), { clientWidth: width, clientHeight: height } = this.stage;
    if (!place2 || !width) return;
    const { x, y, zoom } = this.camera(), middle2 = center(place2);
    const seen = { x: middle2.x * zoom + x, y: middle2.y * zoom + y };
    if (seen.x > 60 && seen.y > 40 && seen.x < width - 60 && seen.y < height - 40) return;
    this.store.state.camera = { zoom, x: width / 2 - middle2.x * zoom, y: height / 2 - middle2.y * zoom };
    this.apply();
    this.store.save();
  }
};

// src/log/panel.ts
var import_obsidian9 = require("obsidian");
function button(el, label, action) {
  el.createEl("button", { text: label }).addEventListener("click", action);
}
function chip(el, host, entry) {
  const link = el.createEl("span", { cls: "research-log-chip" });
  link.style.setProperty("--entry-color", host.store.color(entry.topics[0]));
  (0, import_obsidian9.setIcon)(link.createEl("span", { cls: "research-log-icon" }), host.store.look.icons[entry.kind]);
  link.createEl("span", { text: entry.label });
  activate(link, `${KINDS[entry.kind].label}: ${entry.title}`, () => host.select(entry.path));
}
function say(el, host, text4, source) {
  markdown(host.app, text4, el, source, host.component, (link) => {
    const target = host.app.metadataCache.getFirstLinkpathDest(link.split("#")[0], source)?.path;
    if (target && host.store.log.entries.has(target)) host.select(target);
    else if (target) host.openNote(target);
  });
}
function readable(text4) {
  return splitNote(text4).body.replace(/<!--[\s\S]*?-->\n?/g, "").replace(/^\s*# .*\n/, "").replace(/[ \t]\^[A-Za-z0-9-]+[ \t]*$/gm, "").replace(/\n## Your additions\n+Write here\. This section is never changed by the tool\.\s*$/, "\n").trim();
}
function entryPanel(el, host, entry) {
  const { store } = host;
  const head = el.createDiv({ cls: "research-log-panel-head" });
  head.style.setProperty("--entry-color", store.color(entry.topics[0]));
  head.createEl("small", { text: KINDS[entry.kind].label });
  head.createEl("h3", { text: entry.title });
  if (!arranges(entry.kind)) {
    const places = [entry.field ?? "", ...entry.topics].flatMap((path3) => store.log.entries.get(path3) ?? []);
    if (places.length) {
      const row = head.createDiv();
      for (const place2 of places) chip(row, host, place2);
    }
    if (entry.manyFields) head.createEl("p", { text: "This note names several fields. Only the first one counts.", cls: "research-vault-warning" });
  }
  const actions = head.createDiv({ cls: "research-vault-controls" });
  button(actions, "Open note", () => host.openNote(entry.path));
  if (!arranges(entry.kind)) button(actions, host.linking ? "Cancel link" : "Link to\u2026", () => host.link(entry.path));
  if (entry.status) {
    const status = actions.createEl("select", { cls: "dropdown" });
    status.setAttribute("aria-label", "Status of this entry");
    for (const [value, label] of Object.entries(STATUSES)) status.createEl("option", { text: label, value });
    status.value = entry.status;
    status.addEventListener("change", () => host.setStatus(entry.path, status.value));
  }
  if (store.state.map[entry.path]?.pinned) {
    button(actions, "Unpin card", () => {
      delete store.state.map[entry.path];
      store.save();
      host.redraw();
    });
  }
  if (host.linking) head.createEl("p", { text: "Now choose the other entry, in the network or in the catalogue. Esc cancels.", cls: "research-log-linking" });
  const body = el.createDiv({ cls: "research-log-note" });
  const file = store.note(entry.path);
  if (file instanceof import_obsidian9.TFile) {
    void host.app.vault.cachedRead(file).then((text4) => say(body, host, readable(text4), entry.path));
  }
  const members = arranges(entry.kind) ? [...store.log.entries.values()].filter((other) => !arranges(other.kind) && (other.field === entry.path || other.topics.includes(entry.path))) : [];
  if (members.length) {
    el.createEl("h4", { text: `Entries of this ${entry.kind} (${members.length})` });
    const row = el.createDiv();
    for (const member of members) chip(row, host, member);
  }
  const incoming = (store.log.byEntry.get(entry.path) ?? []).filter((connection) => connection.target === entry.path);
  if (incoming.length) {
    el.createEl("h4", { text: `Linked from (${incoming.length})` });
    for (const connection of incoming) {
      const from = store.log.entries.get(connection.source);
      if (!from) continue;
      const row = el.createDiv({ cls: "research-log-incoming" });
      row.createEl("small", { text: connection.relation ? RELATIONS[connection.relation] : "mentioned by" });
      chip(row, host, from);
      const said = connection.explanation || connection.text;
      if (said) say(row.createDiv({ cls: "setting-item-description" }), host, said, connection.source);
    }
  }
}
function edgePanel(el, host, edge) {
  el.createEl("h3", { text: "Connection" });
  const part = (path3, said, source) => {
    const entry = host.store.log.entries.get(path3);
    if (!entry) return;
    const row = el.createDiv({ cls: "research-log-incoming" });
    chip(row, host, entry);
    if (said) say(row.createDiv(), host, said, source);
  };
  for (const connection of [...edge.connections].sort((a, b) => Number(!a.relation) - Number(!b.relation))) {
    part(connection.source, connection.text, connection.source);
    el.createEl("p", { text: `\u2193 ${connection.relation || "mentions"}`, cls: "research-log-relation" });
    part(connection.target, connection.targetText, connection.target);
    if (connection.explanation) say(el.createDiv({ cls: "setting-item-description" }), host, connection.explanation, connection.source);
    const actions = el.createDiv({ cls: "research-vault-controls" });
    button(actions, "Open where it is written", () => host.openNote(connection.source));
    if (connection.relation) button(actions, "Remove link", () => host.removeLink(connection));
  }
}

// src/log/view.ts
var LOG_VIEW = "research-vault-log";
var LogView = class extends import_obsidian10.ItemView {
  constructor(leaf, store, host) {
    super(leaf);
    this.store = store;
    this.host = host;
    this.closed = false;
    /** Resolves when the entries are shown; before that a selection would be lost. */
    this.ready = new Promise((resolve) => {
      this.shown = resolve;
    });
  }
  getViewType() {
    return LOG_VIEW;
  }
  getDisplayText() {
    return "Research Log";
  }
  getIcon() {
    return "waypoints";
  }
  async onOpen() {
    this.contentEl.empty();
    this.contentEl.addClass("research-log");
    this.contentEl.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && this.from) this.link(this.from);
    });
    this.contentEl.createEl("p", { text: "Reading your notes\u2026" });
    this.app.workspace.onLayoutReady(() => {
      void this.start();
    });
  }
  async start() {
    await this.store.load();
    if (this.closed) return;
    this.stop = this.store.listen(() => this.refresh());
    this.build();
    this.shown();
  }
  async onClose() {
    this.closed = true;
    this.stop?.();
    this.stop = void 0;
    this.network = void 0;
    if (this.rendered) this.removeChild(this.rendered);
    this.rendered = void 0;
    await this.store.flush();
  }
  /** Obsidian calls this when the pane gets a new size, also when it is first shown. */
  onResize() {
    if (this.network && !this.store.state.camera) this.network.fit();
  }
  build() {
    const el = this.contentEl, { state, log } = this.store;
    el.empty();
    el.addClass("research-log");
    const bar = el.createDiv({ cls: "research-log-bar" });
    const modes = bar.createDiv({ cls: "research-log-modes" });
    for (const [mode, icon, label] of [["catalogue", "list-tree", "Catalogue"], ["network", "waypoints", "Network"]]) {
      const button2 = modes.createEl("button", { cls: state.mode === mode ? "mod-cta" : "" });
      (0, import_obsidian10.setIcon)(button2.createEl("span", { cls: "research-log-icon" }), icon);
      button2.createEl("span", { text: label });
      button2.setAttribute("aria-pressed", String(state.mode === mode));
      button2.addEventListener("click", () => {
        state.mode = mode;
        this.store.save();
        this.build();
      });
    }
    const search = bar.createEl("input", { type: "search", placeholder: "Search entries" });
    search.value = state.filters.query;
    search.setAttribute("aria-label", "Search entries");
    search.addEventListener("input", () => {
      state.filters.query = search.value;
      this.store.save();
      this.show();
    });
    const choice = (label, value, options, change) => {
      const input = bar.createEl("select", { cls: "dropdown" });
      input.setAttribute("aria-label", label);
      for (const [key, name] of options) input.createEl("option", { text: name, value: key });
      input.value = value;
      input.addEventListener("change", () => {
        change(input.value);
        this.store.save();
        this.show();
      });
    };
    const filter = (key) => (value) => {
      state.filters[key] = value;
    };
    for (const kind of ["field", "topic"]) {
      const notes = [...log.entries.values()].filter((entry) => entry.kind === kind).sort((a, b) => a.title.localeCompare(b.title)), chosen = state.filters[kind];
      if (chosen && chosen !== "none" && !notes.some((note) => note.path === chosen)) state.filters[kind] = "";
      choice(KINDS[kind].label, state.filters[kind], [["", `All ${kind}s`], ...notes.map((note) => [note.path, note.title]), ["none", `No ${kind}`]], filter(kind));
    }
    const kinds = Object.keys(KINDS).filter((kind) => !arranges(kind));
    if (state.filters.kind && !kinds.includes(state.filters.kind)) state.filters.kind = "";
    choice("Type", state.filters.kind, [["", "All types"], ...kinds.map((kind) => [kind, KINDS[kind].plural])], filter("kind"));
    choice("Status", state.filters.status, [["", "Any status"], ...Object.entries(STATUSES)], filter("status"));
    choice("Show only", state.filters.only, [["", "Everything"], ["new", "New or changed"], ["questions", "With open questions"], ["unlinked", "Not linked yet"]], filter("only"));
    this.count = bar.createEl("small");
    const add = bar.createDiv({ cls: "research-vault-controls" });
    add.createEl("button", { text: "New rumor" }).addEventListener("click", () => this.host.newLead());
    add.createEl("button", { text: "New field" }).addEventListener("click", () => this.host.newField());
    add.createEl("button", { text: "New topic" }).addEventListener("click", () => this.host.newTopic());
    const body = el.createDiv({ cls: "research-log-body" });
    this.main = body.createDiv({ cls: `research-log-main is-${state.mode}${this.from ? " is-linking" : ""}` });
    this.side = body.createDiv({ cls: "research-log-panel" });
    this.network = state.mode === "network" ? new Network(this.main, this.store, (path3) => this.pick(path3), (edge) => this.selectEdge(edge), () => this.edge, () => this.deselect()) : void 0;
    this.show(true);
    this.showPanel();
  }
  /** The entries in the current mode; the network is already drawn when it was just made. */
  show(fresh = false) {
    if (!this.main) return;
    if (this.network) {
      if (!fresh) this.network.draw();
    } else {
      const main = this.main, focused = main.contains(document.activeElement);
      keepScroll(main, () => {
        main.empty();
        catalogue(main, this.store, (path3) => this.pick(path3));
      });
      if (focused) main.querySelector(".is-selected")?.focus({ preventScroll: true });
    }
    const { log, state } = this.store, all = [...log.entries.values()].filter((entry) => !arranges(entry.kind)).length;
    this.count?.setText(`${matching(log, state.filters, state.viewed).length} of ${all}`);
  }
  /** Notes changed: the same place, filters and selection, with the new content. */
  refresh() {
    if (!this.main) return;
    const typing = this.contentEl.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement;
    if (typing) {
      this.show();
      this.showPanel();
    } else keepScroll(this.contentEl, () => this.build());
  }
  /** Starts a link from an entry, or gives it up. */
  link(path3) {
    this.from = this.from ? void 0 : path3;
    this.main?.classList.toggle("is-linking", !!this.from);
    this.showPanel();
  }
  /** The user chose an entry: to read it, or as the other end of a link. */
  pick(path3) {
    const { entries } = this.store.log, from = entries.get(this.from ?? ""), to = entries.get(path3);
    if (!from || !to || arranges(to.kind)) {
      this.select(path3);
      return;
    }
    this.link(from.path);
    if (from !== to) this.host.addLink(from, to);
  }
  select(path3) {
    const { state } = this.store;
    if (this.from) this.link(this.from);
    this.edge = void 0;
    state.selected = path3;
    this.store.see(path3);
    this.store.save();
    this.show();
    this.showPanel(true);
    this.network?.reveal(path3);
  }
  deselect() {
    if (!this.edge && !this.store.state.selected) return;
    this.from = void 0;
    this.main?.classList.toggle("is-linking", false);
    this.edge = void 0;
    this.store.state.selected = void 0;
    this.store.save();
    this.show();
    this.showPanel(true);
  }
  selectEdge(edge) {
    if (this.from) this.link(this.from);
    this.edge = edge.key;
    this.network?.draw();
    this.showPanel(true);
  }
  showPanel(top = false) {
    const side = this.side;
    if (!side) return;
    if (this.rendered) this.removeChild(this.rendered);
    this.rendered = this.addChild(new import_obsidian10.Component());
    const host = {
      app: this.app,
      store: this.store,
      component: this.rendered,
      select: (path3) => this.pick(path3),
      openNote: (path3) => this.host.openNote(path3),
      setStatus: (path3, status) => this.host.setStatus(path3, status),
      redraw: () => {
        this.show();
        this.showPanel();
      },
      linking: this.from,
      link: (path3) => this.link(path3),
      removeLink: (connection) => this.host.removeLink(connection)
    };
    const build = () => {
      side.empty();
      const edge = this.edge ? this.store.log.edges.find((item) => item.key === this.edge) : void 0;
      const entry = this.store.log.entries.get(this.store.state.selected ?? "");
      if (edge) edgePanel(side, host, edge);
      else if (entry) entryPanel(side, host, entry);
      else {
        side.createEl("h3", { text: "Research Log" });
        side.createEl("p", { text: "Choose an entry to read it here. In the network, choose a line to see why two entries are connected." });
        const kinds = new Set([...this.store.log.entries.values()].map((item) => item.kind));
        if (!kinds.has("field")) side.createEl("p", { text: "Tip: add the few fields of your project with New field. The catalogue lists each entry under one of them." });
        if (!kinds.has("topic")) side.createEl("p", { text: "Tip: add topics with New topic, or approve those an update suggests. Each has a color and a region in the network." });
      }
    };
    if (top) {
      build();
      side.scrollTop = 0;
    } else keepScroll(side, build);
  }
};

// src/project-settings.ts
var import_obsidian11 = require("obsidian");
var text2 = (value) => typeof value === "string" ? value : "";
var list = (value) => Array.isArray(value) ? value.map(text2).filter(Boolean) : [];
var records = (value) => Array.isArray(value) ? value.filter(isRecord) : [];
var zoteroKey = /^[A-Z0-9]{8}$/;
var plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
var pageSize = 100;
function paperLists(papers, chosen, includeNew, saved) {
  const known = new Set(papers.map((row) => text2(row.key)));
  const result = {
    full: saved.full.filter((key) => !known.has(key)),
    summary_only: saved.summary_only.filter((key) => !known.has(key)),
    skip: saved.skip.filter((key) => !known.has(key))
  };
  for (const row of papers) {
    const key = text2(row.key), reading = chosen.get(key);
    if (reading === "full") result.full.push(key);
    else if (reading === "opening") result.summary_only.push(key);
    else if (includeNew || row.tagged === true) result.skip.push(key);
  }
  return result;
}
function workId(title, taken) {
  const base = title.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "") || "work";
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}
var ProjectSettingsModal = class extends import_obsidian11.Modal {
  constructor(app, report, browse, readPapers, save, saved) {
    super(app);
    this.report = report;
    this.browse = browse;
    this.readPapers = readPapers;
    this.save = save;
    this.saved = saved;
    this.papers = [];
    // Papers whose saved choice was already taken over; later edits of them are the user's.
    this.seen = /* @__PURE__ */ new Set();
    this.chosen = /* @__PURE__ */ new Map();
    this.papersMessage = "";
    this.filter = "";
    this.shown = "all";
    this.limit = pageSize;
    this.expanded = /* @__PURE__ */ new Set();
    this.refreshRows = () => {
    };
    this.busy = false;
    this.closed = false;
    this.zotero = isRecord(report.zotero) ? { ...report.zotero } : {};
    this.library = text2(this.zotero.library) || "users/0";
    this.question = text2(report.main_question);
    this.catalog = report;
    this.works = records(report.works).map((work) => ({ ...work }));
    this.savedWorks = new Set(this.works);
    this.roots = list(report.source_roots).join("\n");
    this.includeNew = report.include_new === true;
    const ocr = isRecord(report.ocr) ? report.ocr : {};
    this.ocr = { ...ocr, dpi: String(ocr.dpi ?? ""), timeout_seconds: String(ocr.timeout_seconds ?? "") };
    this.usePapers(report);
  }
  onOpen() {
    this.render();
    if (this.report.collection_locked !== true) void this.loadCollections(true);
    else void this.loadPapers();
  }
  onClose() {
    this.closed = true;
    this.contentEl.empty();
  }
  collection() {
    const key = text2(this.zotero.collection_key);
    return zoteroKey.test(key) ? key : "";
  }
  async loadCollections(thenPapers) {
    await this.run(async () => {
      const report = await this.browse(this.library);
      if (report) this.catalog = report;
    });
    if (thenPapers && !this.closed) await this.loadPapers();
  }
  async loadPapers() {
    const collection = this.collection();
    if (!collection) return;
    this.papersMessage = "Reading the papers of this collection from Zotero\u2026";
    await this.run(async () => {
      try {
        const report = await this.readPapers({
          library: text2(this.zotero.library),
          collection,
          subcollections: this.zotero.include_subcollections === true
        });
        this.papersMessage = "";
        if (report) this.usePapers(report);
        else this.papersMessage = "The papers could not be read. See the Research sidebar, then press Reload papers.";
      } catch (error) {
        this.papersMessage = "";
        throw error;
      }
    });
  }
  usePapers(report) {
    this.papers = records(report.literature);
    const full = new Set(list(this.report.full)), opening = new Set(list(this.report.summary_only)), skip = new Set(list(this.report.skip));
    for (const row of this.papers) {
      const key = text2(row.key);
      if (this.seen.has(key)) continue;
      this.seen.add(key);
      if (skip.has(key)) continue;
      if (opening.has(key) || row.tagged === true && !full.has(key)) this.chosen.set(key, "opening");
      else if (full.has(key) || this.includeNew) this.chosen.set(key, "full");
    }
    if (typeof report.literature_error === "string") {
      this.papersMessage = `Zotero could not be read (${redact(report.literature_error)}). Showing only papers already read.`;
    }
  }
  render() {
    keepScroll(this.contentEl, () => this.build());
  }
  build() {
    const el = this.contentEl;
    el.empty();
    el.createEl("h2", { text: "Project setup" });
    new import_obsidian11.Setting(el).setName("Main question").setDesc("Optional. What the project asks, in a sentence or two. The agents that link, write concepts and choose topics use it to judge what matters; it is never evidence, and changing it reads nothing again.").addTextArea((input) => {
      input.setPlaceholder("For example, how do cities change the local climate?").setValue(this.question).setDisabled(this.busy).onChange((value) => {
        this.question = value;
      });
      input.inputEl.addClass("research-vault-question");
    });
    this.buildCollection(el);
    this.buildPapers(el);
    this.buildWorks(el);
    this.buildOcr(section(el, "Scanned PDFs (OCR)", this.expanded));
    const footer = el.createDiv({ cls: "research-vault-modal-footer" });
    new import_obsidian11.Setting(footer).setDesc(this.busy ? "Working\u2026" : "").addButton((button2) => button2.setButtonText("Cancel").onClick(() => this.close())).addButton((button2) => button2.setButtonText("Save").setCta().setDisabled(this.busy).onClick(() => {
      void this.persist();
    }));
  }
  buildCollection(el) {
    const locked = this.report.collection_locked === true;
    el.createEl("h3", { text: "1. Zotero collection" });
    if (locked) el.createEl("p", { text: "This vault belongs to its collection. Use a new vault for another project.", cls: "setting-item-description" });
    if (this.report.collection_needs_repair === true) {
      el.createEl("p", { text: "The configuration no longer matches the collection this vault was built from. Choose the original library, collection and subcollection setting." });
    }
    const choices = records(this.catalog.collections);
    const sameLibrary = text2(this.catalog.collection_library) === text2(this.zotero.library);
    const selected = sameLibrary ? this.collection() : "";
    new import_obsidian11.Setting(el).setName("Collection").setDesc("Zotero must be open, with \u201CAllow other applications to communicate with Zotero\u201D enabled in its advanced settings.").addDropdown((input) => {
      input.addOption("", "Choose a collection");
      if (selected && !choices.some((row) => row.key === selected)) input.addOption(selected, selected);
      for (const row of choices) input.addOption(text2(row.key), text2(row.name));
      input.setValue(selected).setDisabled(locked || this.busy || !choices.length).onChange((value) => {
        this.zotero.collection_key = value;
        this.zotero.library = this.catalog.collection_library;
        this.papers = [];
        this.limit = pageSize;
        if (value) void this.loadPapers();
        else this.render();
      });
    }).addButton((button2) => button2.setButtonText("Reload").setDisabled(locked || this.busy).onClick(() => {
      void this.loadCollections(false);
    }));
    if (typeof this.catalog.collection_error === "string") {
      el.createEl("p", { text: `Zotero could not be reached: ${redact(this.catalog.collection_error)}`, cls: "research-vault-warning" });
    }
    new import_obsidian11.Setting(el).setName("Include subcollections").addToggle((input) => input.setValue(this.zotero.include_subcollections === true).setDisabled(locked || this.busy).onChange((value) => {
      this.zotero.include_subcollections = value;
      void this.loadPapers();
    }));
    if (!locked) {
      const group = section(el, "Group library", this.expanded);
      new import_obsidian11.Setting(group).setName("Library").setDesc("users/0 is My Library; a group library is groups/<id>. Press Load after changing it.").addText((input) => input.setValue(this.library).setDisabled(this.busy).onChange((value) => {
        this.library = value.trim();
      })).addButton((button2) => button2.setButtonText("Load").setDisabled(this.busy).onClick(() => {
        void this.loadCollections(false);
      }));
    }
  }
  buildPapers(el) {
    el.createEl("h3", { text: "2. Papers to read" });
    el.createEl("p", { text: "Tick the papers this project needs. \u201COnly opening pages\u201D suits books and long reviews: a short overview at low cost, with few links. Unticking a paper that already has a note keeps the note.", cls: "setting-item-description" });
    if (this.papersMessage) el.createEl("p", { text: this.papersMessage });
    if (!this.collection()) {
      el.createEl("p", { text: "Choose a collection first." });
      return;
    }
    const tools = new import_obsidian11.Setting(el.createDiv());
    const count = el.createEl("p");
    const rows = el.createDiv();
    const refresh = this.refreshRows = () => {
      keepScroll(rows, () => this.buildRows(rows));
      count.setText(this.summary());
    };
    tools.addText((input) => input.setPlaceholder("Search title, author or year").setValue(this.filter).onChange((value) => {
      this.filter = value;
      this.limit = pageSize;
      refresh();
    })).addDropdown((input) => input.addOption("all", "All").addOption("chosen", "Ticked").addOption("other", "Not ticked").setValue(this.shown).onChange((value) => {
      this.shown = value;
      this.limit = pageSize;
      refresh();
    })).addButton((button2) => button2.setButtonText("Tick all found").setDisabled(this.busy).onClick(() => {
      for (const row of this.matches()) if (!this.chosen.has(text2(row.key))) this.chosen.set(text2(row.key), row.tagged === true ? "opening" : "full");
      refresh();
    })).addButton((button2) => button2.setButtonText("Untick all found").setDisabled(this.busy).onClick(() => {
      for (const row of this.matches()) this.chosen.delete(text2(row.key));
      refresh();
    })).addButton((button2) => button2.setButtonText("Reload papers").setDisabled(this.busy).onClick(() => {
      void this.loadPapers();
    }));
    refresh();
    new import_obsidian11.Setting(el).setName("Also read papers added to the collection later").setDesc("Off: a paper added in Zotero waits here until you tick it. On: the next Update reads it, except the ones you untick now.").addToggle((input) => input.setValue(this.includeNew).setDisabled(this.busy).onChange((value) => {
      this.includeNew = value;
    }));
  }
  summary() {
    const here = this.papers.filter((row) => this.chosen.has(text2(row.key)));
    const unread = here.filter((row) => !row.read_as).length;
    return `${here.length} of ${plural(this.papers.length, "paper")} ticked${unread ? `; the next Update reads ${unread}` : ""}.`;
  }
  matches() {
    const words = this.filter.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return this.papers.filter((row) => {
      const ticked = this.chosen.has(text2(row.key));
      if (this.shown !== "all" && ticked !== (this.shown === "chosen")) return false;
      const all = [row.title, row.byline, row.key].map(text2).join(" ").toLocaleLowerCase();
      return words.every((word) => all.includes(word));
    });
  }
  /** Rebuilds only the rows, so typing in the search field keeps its focus. */
  buildRows(el) {
    el.empty();
    const matches = this.matches();
    for (const row of matches.slice(0, this.limit)) {
      const key = text2(row.key), reading = this.chosen.get(key);
      const state = row.read_as === "full" ? "read" : row.read_as === "summary_only" ? "opening pages read" : "";
      const setting = new import_obsidian11.Setting(el).setName(text2(row.title) || key).setDesc([text2(row.byline), state, row.tagged === true ? "tagged for opening pages in Zotero" : ""].filter(Boolean).join(" \xB7 "));
      if (reading) {
        setting.addDropdown((input) => input.addOption("full", "Read completely").addOption("opening", "Only opening pages").setValue(reading).setDisabled(this.busy).onChange((value) => {
          this.chosen.set(key, value);
        }));
      }
      setting.addToggle((input) => input.setValue(!!reading).setDisabled(this.busy).onChange((value) => {
        if (value) this.chosen.set(key, row.tagged === true ? "opening" : "full");
        else this.chosen.delete(key);
        this.refreshRows();
      }));
    }
    if (!matches.length) el.createEl("p", { text: this.papers.length ? "No paper matches." : "No papers to show yet." });
    if (matches.length > this.limit) {
      new import_obsidian11.Setting(el).setName(`${matches.length - this.limit} more`).addButton((button2) => button2.setButtonText("Show more").onClick(() => {
        this.limit += pageSize;
        this.refreshRows();
      }));
    }
  }
  buildWorks(el) {
    el.createEl("h3", { text: "3. Your own works (optional)" });
    el.createEl("p", { text: "Theses, drafts and papers of yours, as LaTeX or PDF. They are read like papers but count together as one work, and are never changed.", cls: "setting-item-description" });
    if (this.works.length) {
      new import_obsidian11.Setting(el).setName("Folders that may be read").setDesc("One per line. Every file below, and what it includes, must be inside one of them.").addTextArea((input) => input.setValue(this.roots).setDisabled(this.busy).onChange((value) => {
        this.roots = value;
      }));
    }
    for (const [index, work] of this.works.entries()) {
      const group = section(el, text2(work.title) || `New work ${index + 1}`, this.expanded, `work ${index}`);
      const field = (key, name, description = "") => new import_obsidian11.Setting(group).setName(name).setDesc(description).addText((input) => input.setValue(text2(work[key])).setDisabled(this.busy).onChange((value) => {
        if (value.trim() || key !== "macros_path") work[key] = value.trim();
        else delete work[key];
      }));
      field("title", "Title");
      field("source_path", "File", "The main .tex file, or a .pdf; an absolute path or one relative to the vault.");
      field("document_type", "Kind", "For example thesis, manuscript or report.");
      field("status", "State", "For example draft or submitted.");
      field("macros_path", "LaTeX macros file", "Only for a chapter registered on its own: the file that defines its commands.");
      new import_obsidian11.Setting(group).setName("Remove").setDesc("It is no longer read. Its note and your file stay.").addButton((button2) => button2.setButtonText("Remove").setDisabled(this.busy).onClick(() => {
        this.works.splice(index, 1);
        this.expanded.delete(`work ${index}`);
        this.render();
      }));
    }
    new import_obsidian11.Setting(el).addButton((button2) => button2.setButtonText("Add a work").setDisabled(this.busy).onClick(() => {
      this.works.push({ id: "", title: "", document_type: "manuscript", status: "draft", source_type: "latex", source_path: "" });
      this.expanded.add(`work ${this.works.length - 1}`);
      this.render();
    }));
  }
  buildOcr(el) {
    const ocr = this.ocr;
    el.createEl("p", { text: "Reads pages without selectable text with Tesseract on this computer; nothing is uploaded. Recognized text is marked as such in the notes, and figures are not interpreted." });
    const check = isRecord(this.report.ocr_check) ? this.report.ocr_check : {};
    const languages = list(check.languages);
    el.createEl("p", { text: typeof check.error === "string" ? `Tesseract cannot be used: ${redact(check.error)}` : `Tesseract found at ${text2(check.executable)}. Languages: ${languages.join(", ") || "none"}.` });
    const documents = records(this.report.ocr_documents);
    if (documents.length) {
      el.createEl("p", { text: "Documents with such pages:" });
      const rows = el.createEl("ul");
      for (const row of documents) {
        const missing = Number(row.missing_pages) || 0, recognized = Number(row.ocr_pages) || 0;
        rows.createEl("li", { text: `${text2(row.title)}: ${[missing ? `${plural(missing, "page")} not read` : "", recognized ? `${recognized} read by OCR` : ""].filter(Boolean).join(", ")}` });
      }
    }
    new import_obsidian11.Setting(el).setName("Use OCR").setDesc("A long scanned book can take many minutes the first time.").addToggle((input) => input.setValue(ocr.enabled === true).setDisabled(this.busy).onChange((value) => {
      ocr.enabled = value;
    }));
    for (const [key, name, description] of [
      ["language", "Languages", "Tesseract codes joined with +, such as eng+ita."],
      ["executable", "Tesseract", "A command or the path of the executable, without arguments."],
      ["dpi", "Resolution (DPI)", "Up to 600; higher reads small print better and takes longer."],
      ["timeout_seconds", "Time limit per page (seconds)", ""]
    ]) {
      new import_obsidian11.Setting(el).setName(name).setDesc(description).addText((input) => input.setValue(text2(ocr[key])).setDisabled(this.busy).onChange((value) => {
        ocr[key] = value.trim();
      }));
    }
  }
  request() {
    const whole = (value, label, max = Infinity) => {
      const number = Number(value);
      if (!Number.isInteger(number) || number <= 0 || number > max) throw new Error(`${label} must be a whole number above 0${max < Infinity ? ` and at most ${max}` : ""}.`);
      return number;
    };
    const works = this.works.map((work) => ({ ...work }));
    for (const [index, work] of works.entries()) {
      if (!text2(work.title) || !text2(work.source_path)) throw new Error(`Give work ${index + 1} a title and a file, or remove it.`);
      if (/\.pdf$/i.test(text2(work.source_path))) work.source_type = "pdf";
      else if (/\.tex$/i.test(text2(work.source_path))) work.source_type = "latex";
      else throw new Error(`${text2(work.title)}: choose a .tex or .pdf file.`);
      if (!this.savedWorks.has(this.works[index])) {
        work.id = workId(text2(work.title), works.filter((other) => other !== work).map((other) => text2(other.id)));
      }
    }
    const before = isRecord(this.report.zotero) ? this.report.zotero : {};
    const moved = ["library", "collection_key", "include_subcollections"].some((key) => this.zotero[key] !== before[key]);
    const elsewhere = this.zotero.collection_key !== before.collection_key;
    const saved = elsewhere ? { full: [], summary_only: [], skip: [] } : { full: list(this.report.full), summary_only: list(this.report.summary_only), skip: list(this.report.skip) };
    return {
      plan_token: this.report.plan_token,
      main_question: this.question,
      // Unchanged, it is left out: other settings can be saved while Zotero is closed.
      ...moved && this.collection() ? { zotero: this.zotero } : {},
      source_roots: this.roots.split(/\r?\n/).map((line2) => line2.trim()).filter(Boolean),
      works,
      ...paperLists(this.papers, this.chosen, this.includeNew, saved),
      include_new: this.includeNew,
      ocr: {
        enabled: this.ocr.enabled === true,
        executable: text2(this.ocr.executable),
        language: text2(this.ocr.language),
        dpi: whole(this.ocr.dpi, "Resolution", 600),
        timeout_seconds: whole(this.ocr.timeout_seconds, "Time limit per page")
      }
    };
  }
  async persist() {
    let done = false;
    await this.run(async () => {
      done = !!await this.save(this.request());
    });
    if (!done) return;
    const count = this.papers.filter((row) => this.chosen.has(text2(row.key))).length;
    new import_obsidian11.Notice(this.collection() ? `Project saved: ${plural(count, "paper")} chosen.` : "Saved. Choose a Zotero collection to start reading papers.");
    this.close();
    this.saved?.();
  }
  async run(operation) {
    if (this.busy) return;
    this.busy = true;
    this.render();
    try {
      await operation();
    } catch (error) {
      new import_obsidian11.Notice(redact(String(error)).slice(0, 500));
    } finally {
      this.busy = false;
      if (!this.closed) this.render();
    }
  }
};

// src/reviews.ts
var import_obsidian12 = require("obsidian");
var REVIEW_VIEW = "research-vault-reviews";
var text3 = (value) => typeof value === "string" ? value : "";
var records2 = (value) => Array.isArray(value) ? value.filter(isRecord) : [];
var strings2 = (value) => Array.isArray(value) ? value.filter((v) => typeof v === "string") : [];
var plural2 = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
var placeOf = (row) => ({ field: text3(row.field), topics: strings2(row.topics) });
var placed = ({ field, topics }) => ({ field: field || null, topics: [...topics] });
var statements = (review) => records2(review.sections).flatMap((section2) => records2(section2.statements));
var linksOf = (review) => records2(review.kind === "concept" ? review.uses : review.links);
function draftOf(review) {
  const items = review.kind === "concept" ? statements(review) : records2(review.ideas), entries = review.kind === "organize" ? records2(review.entries) : [];
  return {
    title: text3(review.title),
    gist: text3(review.gist),
    items: new Set([...items, ...entries].map((item) => text3(item.id))),
    texts: /* @__PURE__ */ new Map(),
    links: new Set(linksOf(review).map((link) => text3(link.id))),
    related: new Set(records2(review.related).map((link) => text3(link.id))),
    questions: new Set(strings2(review.questions)),
    place: placeOf(review),
    places: new Map(entries.map((entry) => [text3(entry.id), placeOf(entry)]))
  };
}
function decisionOf(review, draft) {
  const kept = (rows, set) => rows.map((row) => text3(row.id)).filter((id) => set.has(id));
  const decision = { id: review.id, decision: "approved" };
  if (review.kind === "organize") return { ...decision, entries: kept(records2(review.entries), draft.items).map((id) => ({ id, ...placed(draft.places.get(id)) })) };
  if (review.kind === "links") return { ...decision, links: kept(records2(review.links), draft.links) };
  const edited = (rows) => Object.fromEntries(rows.map((row) => [text3(row.id), draft.texts.get(text3(row.id))]).filter((row) => row[1] !== void 0 && draft.items.has(row[0])));
  if (review.kind === "concept") {
    return {
      ...decision,
      ...review.mode === "new" ? { title: draft.title } : {},
      statements: kept(statements(review), draft.items),
      statement_texts: edited(statements(review)),
      links: kept(records2(review.uses), draft.links),
      related: kept(records2(review.related), draft.related),
      ...review.mode === "update" ? {} : placed(draft.place)
    };
  }
  return {
    ...decision,
    gist: draft.gist,
    ideas: kept(records2(review.ideas), draft.items),
    idea_texts: edited(records2(review.ideas)),
    links: records2(review.links).filter((link) => draft.links.has(text3(link.id)) && draft.items.has(text3(link.idea))).map((link) => text3(link.id)),
    questions: strings2(review.questions).filter((question) => draft.questions.has(question)),
    ...placed(draft.place)
  };
}
var groups = [
  ["paper", "Papers and works", "Each becomes a note with the ideas and links you keep."],
  ["links", "New links", "Found later between notes you already have."],
  ["concept", "Concepts", "Notions used by several works, or rumors you asked about."],
  ["organize", "Fields and topics", "A better place on the map for notes you already have."]
];
var ReviewsView = class extends import_obsidian12.ItemView {
  constructor(leaf, host) {
    super(leaf);
    this.host = host;
    this.drafts = /* @__PURE__ */ new Map();
    this.editing = /* @__PURE__ */ new Set();
    this.message = "";
  }
  getViewType() {
    return REVIEW_VIEW;
  }
  getDisplayText() {
    return "Research reviews";
  }
  getIcon() {
    return "list-checks";
  }
  async onOpen() {
    this.render();
  }
  async reload() {
    if (this.host.busy()) {
      this.message = "Another Research Vault command is running. Reload when it has finished.";
      this.render();
      return;
    }
    this.message = "Loading\u2026";
    this.render();
    const report = await this.host.load();
    this.message = report ? "" : "The reviews could not be loaded. See the Research sidebar.";
    if (report) this.show(report);
    this.render();
  }
  /** Shows the pending reviews; edits of those still pending are kept. */
  show(report) {
    this.reviews = records2(report.reviews);
    const ids = new Set(this.reviews.map((review) => text3(review.id)));
    for (const id of [...this.drafts.keys()]) if (!ids.has(id)) this.drafts.delete(id);
    if (!this.open || !ids.has(this.open)) this.open = this.reviews.length ? text3(this.reviews[0].id) : void 0;
    this.render();
  }
  draft(review) {
    const id = text3(review.id);
    let draft = this.drafts.get(id);
    if (!draft) this.drafts.set(id, draft = draftOf(review));
    return draft;
  }
  async decide(decisions) {
    if (this.host.busy()) {
      new import_obsidian12.Notice("Wait for the running command to finish.");
      return;
    }
    this.message = "Saving\u2026";
    this.render();
    let result;
    try {
      result = await this.host.decide(decisions);
    } catch (error) {
      new import_obsidian12.Notice(redact(String(error)).slice(0, 500));
    }
    this.message = result ? "" : "Nothing was saved. See the Research sidebar for the reason; your choices are still here.";
    if (result) this.show(result);
    else this.render();
  }
  render() {
    keepScroll(this.contentEl, () => this.build());
  }
  build() {
    const el = this.contentEl;
    el.empty();
    el.addClass("research-vault-view");
    el.createEl("h2", { text: "Reviews" });
    const top = new import_obsidian12.Setting(el).setDesc(this.reviews ? this.reviews.length ? `${plural2(this.reviews.length, "review")} waiting. Untick what you do not want; click a text to edit it.` : "Nothing to review. New drafts appear here after an Update." : "Load the drafts waiting for your decision.");
    top.addButton((button2) => button2.setButtonText(this.reviews ? "Reload" : "Load reviews").onClick(() => {
      void this.reload();
    }));
    if (this.message) el.createEl("p", { text: this.message, cls: "research-vault-warning" });
    for (const [kind, title, description] of groups) {
      const rows = (this.reviews ?? []).filter((review) => review.kind === kind);
      if (!rows.length) continue;
      const heading = new import_obsidian12.Setting(el).setName(`${title} (${rows.length})`).setDesc(description);
      const ready = rows.filter((review) => !strings2(review.waiting_for).length);
      if (ready.length > 1) {
        heading.addButton((button2) => button2.setButtonText(`Approve all ${ready.length}`).onClick(() => this.host.confirm(
          `Approve ${plural2(ready.length, "review")}?`,
          "Everything still ticked is written into the notes, including the parts you have not opened.",
          "Approve all",
          () => {
            void this.decide(ready.map((review) => decisionOf(review, this.draft(review))));
          }
        )));
      }
      for (const review of rows) this.card(el, review);
    }
  }
  card(parent, review) {
    const id = text3(review.id), open = this.open === id;
    const card = parent.createDiv({ cls: `research-vault-review${open ? " is-open" : ""}` });
    const prefix = review.kind === "concept" ? { new: "New concept: ", lead: "Your rumor: ", update: "Addition to " }[text3(review.mode)] ?? "" : "";
    const title = card.createEl("button", { text: `${open ? "\u25BE" : "\u25B8"} ${prefix}${text3(review.title)}`, cls: "research-vault-review-title" });
    if (text3(review.label) && review.label !== review.title) title.createEl("small", { text: ` ${text3(review.label)}` });
    title.addEventListener("click", () => {
      this.open = open ? void 0 : id;
      this.render();
    });
    if (!open) return;
    if (review.kind === "concept") this.concept(card, review);
    else if (review.kind === "organize") this.organize(card, review);
    else this.paper(card, review);
    const waiting = strings2(review.waiting_for);
    if (waiting.length) card.createEl("p", { text: `Decide these drafts first: ${waiting.join(", ")}.`, cls: "research-vault-warning" });
    new import_obsidian12.Setting(card.createDiv({ cls: "research-vault-modal-footer" })).addButton((button2) => button2.setButtonText("Reject").onClick(() => {
      const reject = () => {
        void this.decide([{ id, decision: "rejected" }]);
      };
      const [question, effect] = review.kind === "concept" && review.mode === "lead" ? ["Reject this draft?", "Your rumor stays as it is. A new draft comes when another document adds to it."] : review.kind === "concept" ? ["Reject this concept?", "No note is changed, and this proposal does not come back."] : review.kind === "organize" ? ["Reject these suggestions?", "No note is changed. You can ask for new suggestions at any time."] : review.kind === "links" ? ["Reject these links?", "No note is changed, and these links are not proposed again."] : review.replaces === true ? ["Reject the new reading?", "The note stays as it is."] : ["Reject this draft?", "No note is written. You can ask for a new reading later."];
      this.host.confirm(question, effect, "Reject", reject);
    })).addButton((button2) => button2.setButtonText("Approve").setCta().setDisabled(waiting.length > 0).onClick(() => {
      void this.decide([decisionOf(review, this.draft(review))]);
    }));
  }
  tick(parent, checked, label, change) {
    const row = parent.createDiv({ cls: `research-vault-choice${checked ? "" : " is-off"}` });
    const input = row.createEl("input", { type: "checkbox" });
    input.checked = checked;
    input.setAttribute("aria-label", label);
    input.addEventListener("change", () => {
      change(input.checked);
      this.render();
    });
    return row.createDiv({ cls: "research-vault-choice-body" });
  }
  /** Rendered text that becomes an editor when clicked. */
  editable(parent, key, value, change) {
    if (this.editing.has(key)) {
      const input = parent.createEl("textarea", { cls: "research-vault-edit" });
      input.value = value;
      input.addEventListener("input", () => change(input.value));
      const done = parent.createEl("button", { text: "Done" });
      done.addEventListener("click", () => {
        this.editing.delete(key);
        this.render();
      });
      return;
    }
    const shown = parent.createDiv({ cls: "research-vault-editable" });
    shown.setAttribute("title", "Click to edit");
    markdown(this.app, value, shown, "", this);
    shown.addEventListener("click", () => {
      this.editing.add(key);
      this.render();
    });
  }
  link(parent, link, checked, change, from = "") {
    const target = isRecord(link.target) ? link.target : {};
    const body = this.tick(parent, checked, `Link to ${text3(target.label)}`, change);
    const line2 = body.createEl("p");
    line2.createEl("span", { text: `${from}\u2192 ` });
    line2.createEl("em", { text: text3(link.relation) });
    line2.createEl("strong", { text: ` ${text3(target.label)}` });
    if (link.yours === true) line2.createEl("small", { text: " (your link, kept in the new reading)" });
    if (target.waiting === true) line2.createEl("small", { text: " (added once that draft is approved)" });
    if (text3(target.text)) markdown(this.app, text3(target.text), body.createDiv({ cls: "research-vault-quote" }), "", this);
    markdown(this.app, text3(link.explanation), body.createDiv({ cls: "setting-item-description" }), "", this);
  }
  paper(card, review) {
    const id = text3(review.id), draft = this.draft(review), whole = review.kind === "paper";
    const note = text3(review.note);
    if (whole && review.replaces === true) card.createEl("p", { text: "A new reading. Approving replaces the gist and core ideas in the note; \u201CYour additions\u201D stay.", cls: "research-vault-warning" });
    if ((!whole || review.replaces === true) && note) {
      const open = card.createEl("button", { text: "Open note" });
      open.addEventListener("click", () => this.host.openNote(note));
    }
    if (whole && review.document_kind !== "personal") {
      card.createEl("h4", { text: "Gist" });
      this.editable(card, `${id} gist`, draft.gist, (value) => {
        draft.gist = value;
      });
    }
    if (text3(review.coverage)) card.createEl("p", { text: text3(review.coverage), cls: "research-vault-warning" });
    card.createEl("h4", { text: whole ? "Core ideas" : "Ideas and their new links" });
    const links = records2(review.links);
    for (const idea of records2(review.ideas)) {
      const key = text3(idea.id), own = links.filter((link) => link.idea === idea.id), kept = draft.items.has(key);
      if (!whole && !own.length) continue;
      const body = whole ? this.tick(card, kept, "Keep this idea", (value) => {
        if (value) draft.items.add(key);
        else draft.items.delete(key);
      }) : card.createDiv({ cls: "research-vault-choice-body" });
      const shown = draft.texts.get(key) ?? text3(idea.text);
      if (whole) this.editable(body, `${id} ${key}`, shown, (value) => {
        draft.texts.set(key, value);
      });
      else markdown(this.app, shown, body.createDiv(), "", this);
      const sources = body.createEl("small");
      for (const reference of records2(idea.references)) {
        const url = text3(reference.url);
        if (/^zotero:\/\//.test(url)) sources.createEl("a", { text: text3(reference.label), href: url });
        else sources.createEl("span", { text: text3(reference.label) });
        sources.createEl("span", { text: " " });
      }
      if (idea.unverified === true) {
        body.createEl("p", { text: "The quoted passage was not found on the cited page. Check it before keeping this idea:", cls: "research-vault-warning" });
        for (const quote of strings2(idea.quotes)) body.createDiv({ text: quote, cls: "research-vault-quote" });
      }
      if (kept || !whole) {
        for (const link of own) {
          const linkId = text3(link.id);
          this.link(body, link, draft.links.has(linkId), (value) => {
            if (value) draft.links.add(linkId);
            else draft.links.delete(linkId);
          });
        }
      }
    }
    if (!whole) return;
    const more = Number(review.kept_ideas) || 0;
    if (more) card.createEl("p", { text: `${plural2(more, "further idea")} of this document ${more === 1 ? "is" : "are"} remembered for later links but not shown in the note.`, cls: "setting-item-description" });
    if (review.document_kind === "personal") return;
    const questions = strings2(review.questions);
    if (questions.length) card.createEl("h4", { text: "Open questions" });
    for (const question of questions) {
      const body = this.tick(card, draft.questions.has(question), "Keep this question", (value) => {
        if (value) draft.questions.add(question);
        else draft.questions.delete(question);
      });
      markdown(this.app, question, body, "", this);
    }
    card.createEl("h4", { text: "Field and topics" });
    this.place(card, review, draft.place);
  }
  /** The field and topics of one entry; `place` is changed by what the user chooses. */
  place(card, review, place2) {
    const choices = isRecord(review.choices) ? review.choices : {}, fields = records2(choices.fields), topics = records2(choices.topics);
    const title = (row) => `${row.new === true ? "New: " : ""}${text3(row.title)}`;
    const pick = (name, description, none, rows, value, change) => {
      new import_obsidian12.Setting(card).setName(name).setDesc(description).addDropdown((input) => {
        input.addOption("", none);
        for (const row of rows) input.addOption(text3(row.value), title(row));
        input.setValue(value).onChange((next) => {
          change(next);
          this.render();
        });
      });
    };
    pick("Field", "The one discipline it belongs to. The catalogue lists it there.", "None", fields, place2.field, (value) => {
      place2.field = value;
    });
    pick("Main topic", "Gives this entry its color in the Research Log.", "None", topics, place2.topics[0] ?? "", (value) => {
      const rest = place2.topics.slice(1).filter((topic) => topic !== value);
      place2.topics = value ? [value, ...rest] : [];
    });
    if (place2.topics.length) {
      for (const row of topics.filter((row2) => place2.topics.indexOf(text3(row2.value)) > 0)) {
        this.tick(card, true, `Also: ${title(row)}`, () => {
          place2.topics = place2.topics.filter((topic) => topic !== row.value);
        }).setText(`Also: ${title(row)}`);
      }
      const others = topics.filter((row) => !place2.topics.includes(text3(row.value)));
      if (others.length) pick("Another topic", "", "Add\u2026", others, "", (value) => {
        if (value) place2.topics = [...place2.topics, value];
      });
    }
    for (const [kind, rows, chosen] of [["field", fields, [place2.field]], ["topic", topics, place2.topics]]) {
      for (const row of rows.filter((row2) => row2.new === true && chosen.includes(text3(row2.value)))) {
        card.createEl("p", { text: `New ${kind} \u201C${text3(row.title)}\u201D: ${text3(row.about)} Approving adds its note.`, cls: "setting-item-description" });
      }
    }
  }
  organize(card, review) {
    const id = text3(review.id), draft = this.draft(review), choices = isRecord(review.choices) ? review.choices : {};
    const names2 = new Map([...records2(choices.fields), ...records2(choices.topics)].map((row) => [text3(row.value), `${text3(row.title)}${row.new === true ? " (new)" : ""}`]));
    const say2 = (place2) => `${names2.get(place2.field) ?? "no field"} \xB7 ${place2.topics.map((topic) => names2.get(topic) ?? topic).join(", ") || "no topic"}`;
    for (const entry of records2(review.entries)) {
      const key = text3(entry.id), place2 = draft.places.get(key), editing = `${id} ${key}`, kept = draft.items.has(key);
      const body = this.tick(card, kept, `Change ${text3(entry.label)}`, (value) => {
        if (value) draft.items.add(key);
        else draft.items.delete(key);
      });
      body.createEl("strong", { text: text3(entry.label) });
      if (entry.title !== entry.label) body.createEl("small", { text: ` ${text3(entry.title)}` });
      body.createEl("p", { text: `Now: ${say2(placeOf(isRecord(entry.now) ? entry.now : {}))}`, cls: "setting-item-description" });
      body.createEl("p", { text: `\u2192 ${say2(place2)}` });
      if (!kept) continue;
      if (this.editing.has(editing)) this.place(body, review, place2);
      const button2 = body.createEl("button", { text: this.editing.has(editing) ? "Done" : "Change" });
      button2.addEventListener("click", () => {
        if (!this.editing.delete(editing)) this.editing.add(editing);
        this.render();
      });
    }
  }
  concept(card, review) {
    const id = text3(review.id), draft = this.draft(review);
    if (review.mode === "new") {
      new import_obsidian12.Setting(card).setName("Name").addText((input) => input.setValue(draft.title).onChange((value) => {
        draft.title = value;
      }));
    }
    for (const section2 of records2(review.sections)) {
      const rows = records2(section2.statements);
      if (!rows.length) continue;
      card.createEl("h4", { text: text3(section2.title) });
      for (const statement2 of rows) {
        const key = text3(statement2.id);
        const body = this.tick(card, draft.items.has(key), "Keep this statement", (value) => {
          if (value) draft.items.add(key);
          else draft.items.delete(key);
        });
        this.editable(body, `${id} ${key}`, draft.texts.get(key) ?? text3(statement2.text), (value) => {
          draft.texts.set(key, value);
        });
        body.createEl("small", { text: `From ${records2(statement2.sources).map((source) => text3(source.label)).join("; ")}` });
      }
    }
    const change = (set, key) => (value) => {
      if (value) set.add(key);
      else set.delete(key);
    };
    const uses = records2(review.uses);
    if (uses.length) card.createEl("h4", { text: "Links from the works that use it" });
    for (const use of uses) {
      const key = text3(use.id);
      this.link(card, use, draft.links.has(key), change(draft.links, key), `${text3(use.from)}: \u201C${text3(use.text)}\u201D `);
    }
    const related = records2(review.related);
    if (related.length) card.createEl("h4", { text: "Related concepts" });
    for (const link of related) {
      const key = text3(link.id);
      this.link(card, link, draft.related.has(key), change(draft.related, key));
    }
    if (review.mode !== "update") {
      card.createEl("h4", { text: "Field and topics" });
      this.place(card, review, draft.place);
    }
  }
};

// src/main.ts
var VIEW_TYPE = "research-vault-sidebar";
var COMMANDS = {
  sidebar: "Open sidebar",
  "project-settings": "Project Setup",
  "agent-settings": "Agent Settings",
  update: "Update",
  "update-background": "Update in background",
  retry: "Retry failed work",
  preview: "Preview next update",
  reread: "Read a document again",
  interrupt: "Stop update",
  reviews: "Open Reviews",
  log: "Open Research Log",
  "show-in-log": "Show this note in the Research Log",
  "new-lead": "New rumor",
  "new-field": "New field",
  "new-topic": "New topic",
  organize: "Suggest fields and topics",
  status: "Refresh status",
  doctor: "Check setup",
  dashboard: "Open Home",
  "start-over": "Start over"
};
var HEADLINES = {
  needs_setup: "Not set up yet",
  not_started: "Ready for the first update",
  up_to_date: "Up to date",
  completed_reviews_pending: "Reviews are waiting",
  incomplete_resumable: "The last update did not finish",
  failed: "The last update failed"
};
var plural3 = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
function nextStep(state) {
  if (!state.vaultStatus) return void 0;
  if (state.vaultStatus === "needs_setup") return "setup";
  if (state.counts?.reviews) return "reviews";
  return state.vaultStatus === "up_to_date" ? "log" : "update";
}
var ResearchView = class extends import_obsidian13.ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.expanded = /* @__PURE__ */ new Set();
  }
  getViewType() {
    return VIEW_TYPE;
  }
  getDisplayText() {
    return "Research";
  }
  getIcon() {
    return "microscope";
  }
  async onOpen() {
    this.render();
  }
  /** Redrawn on every throttled progress update: the panel keeps its place. */
  render() {
    keepScroll(this.contentEl, () => this.build());
  }
  build() {
    const el = this.contentEl, { plugin } = this, state = plugin.runner.snapshot, busy = plugin.runner.busy;
    el.empty();
    el.addClass("research-vault-view");
    el.createEl("h2", { text: "Research" });
    const headline = busy ? redact(state.stage) : state.status === "failed" ? "Something went wrong" : HEADLINES[state.vaultStatus ?? ""] ?? "Status not loaded yet";
    el.createEl("p", { text: headline, cls: `research-vault-status status-${busy ? "running" : state.status}` });
    if (busy) {
      if (state.processed !== void 0 && state.remaining) {
        const bar = el.createEl("progress");
        bar.max = state.processed + state.remaining;
        bar.value = state.processed;
        el.createEl("p", { text: `${state.processed} of ${plural3(state.processed + state.remaining, "document")} read` });
      }
      if (plugin.runner.canInterrupt) this.button(el, "Stop", () => plugin.command("interrupt"), false);
    } else if (state.status === "failed") {
      for (const line2 of state.diagnostics.slice(-3)) el.createEl("pre", { text: line2, cls: "research-vault-diagnostic" });
    } else if (state.nextStep) el.createEl("p", { text: state.nextStep });
    if (!busy && state.resumeInstructions && state.vaultStatus !== "up_to_date") el.createEl("p", { text: state.resumeInstructions });
    if (state.backgroundStatus === "running") el.createEl("p", { text: "An update is running in the background. Press Refresh status to follow it." });
    const next = nextStep(state), setUp = !!state.vaultStatus && state.vaultStatus !== "needs_setup";
    const reviews = state.counts?.reviews ?? 0;
    const steps = el.createEl("ol", { cls: "research-vault-steps" });
    const step = (name, text4, label, id, primary, disabled = busy) => {
      const row = steps.createEl("li");
      row.createEl("strong", { text: name });
      row.createEl("p", { text: text4, cls: "setting-item-description" });
      this.button(row, label, () => plugin.command(id), disabled, primary);
    };
    step(`Project Setup${setUp ? " \u2713" : ""}`, "Choose the Zotero collection and the papers to read; add your own works.", "Project Setup", "project-settings", next === "setup");
    step("Agent Settings (optional)", "Choose which models read and connect. The recommended ones work as they are.", "Agent Settings", "agent-settings", false);
    step("Update", "Reads what is new, looks for connections and prepares drafts. No note changes.", "Update", "update", next === "update", busy || !setUp);
    step(`Reviews${reviews ? ` (${reviews})` : ""}`, "Keep, edit or drop each idea and link. Only this writes into notes.", "Open Reviews", "reviews", next === "reviews", busy || !setUp);
    step("Research Log", "Explore papers, concepts and rumors as a catalogue or a network.", "Open Research Log", "log", next === "log", false);
    if (state.counts) {
      const { papers = 0, works = 0, concepts = 0, leads = 0, links = 0, waiting_links: waiting = 0 } = state.counts;
      el.createEl("p", { cls: "setting-item-description", text: [
        plural3(papers, "paper"),
        plural3(works, "own work"),
        plural3(concepts, "concept"),
        plural3(leads, "rumor"),
        `${plural3(links, "link")}${waiting ? ` (${waiting} waiting for the other note)` : ""}`
      ].join(" \xB7 ") });
    }
    if (state.problems.length) {
      el.createEl("h3", { text: "Could not be read" });
      const list2 = el.createEl("ul");
      for (const row of state.problems) list2.createEl("li", { text: `${row.label}: ${redact(row.error ?? "unknown problem")}` });
      this.button(el, "Retry failed work", () => plugin.command("retry"));
    }
    if (state.sourceChanged.length) {
      el.createEl("h3", { text: "Source changed since it was read" });
      el.createEl("p", { text: "The notes stay as they are. Reading again prepares a new draft for review.", cls: "setting-item-description" });
      for (const row of state.sourceChanged) new import_obsidian13.Setting(el).setName(row.label).setDesc(row.title).addButton((button2) => button2.setButtonText("Read again").setDisabled(busy).onClick(() => plugin.readAgain(row.id, row.label)));
    }
    const more = section(el, "More", this.expanded).createDiv({ cls: "research-vault-controls" });
    for (const id of ["preview", "update-background", "reread", "new-lead", "new-field", "new-topic", "organize", "status", "doctor", "dashboard", "start-over"]) {
      this.button(more, COMMANDS[id], () => plugin.command(id), busy && !["new-lead", "new-field", "new-topic", "dashboard"].includes(id));
    }
    const details = section(el, "Details", this.expanded);
    if (state.lastSuccess) details.createEl("p", { text: `Last complete update: ${new Date(state.lastSuccess).toLocaleString()}` });
    for (const [agent, usage] of Object.entries(state.usage ?? {})) {
      if (isRecord(usage)) details.createEl("p", { text: `${agent}: ${Number(usage.requests) || 0} requests, ${Number(usage.cache_hits) || 0} reused, ${Number(usage.failures) || 0} failed` });
    }
    for (const line2 of state.diagnostics) details.createEl("pre", { text: line2, cls: "research-vault-diagnostic" });
    details.createEl("pre", { text: state.logs.join("\n"), cls: "research-vault-logs" });
  }
  button(parent, label, click, disabled = this.plugin.runner.busy, primary = false) {
    const control = parent.createEl("button", { text: label, cls: primary ? "mod-cta" : "" });
    control.disabled = disabled;
    control.addEventListener("click", click);
  }
};
var ResearchVaultPlugin = class extends import_obsidian13.Plugin {
  constructor() {
    super(...arguments);
    this.runner = new Runner(() => this.scheduleRender());
    this.layoutHandled = false;
  }
  async onload() {
    this.settings = loadSettings(await this.loadData(), process.platform);
    const { vault, workspace } = this.app;
    this.log = new LogStore(this.app, `${this.manifest.dir ?? `${vault.configDir}/plugins/${this.manifest.id}`}/log-state.json`);
    this.log.restyle(this.settings.look);
    this.registerView(VIEW_TYPE, (leaf) => new ResearchView(leaf, this));
    this.registerView(REVIEW_VIEW, (leaf) => new ReviewsView(leaf, this.reviewHost()));
    this.registerView(LOG_VIEW, (leaf) => new LogView(leaf, this.log, {
      openNote: (note) => this.openNote(note),
      setStatus: (note, status) => {
        void this.setStatus(note, status);
      },
      newLead: () => this.newLead(),
      newField: () => this.newOnMap("field"),
      newTopic: () => this.newOnMap("topic"),
      addLink: (from, to) => new LinkModal(this.app, this.log.log, from, to, (request) => this.changeLink("addLink", { ...request })).open(),
      removeLink: (connection) => this.removeLink(connection)
    }));
    this.addSettingTab(new ResearchSettingTab(this.app, this));
    for (const id of Object.keys(COMMANDS)) this.addCommand({ id, name: COMMANDS[id], callback: () => this.command(id) });
    if (this.settings.ribbon) {
      this.addRibbonIcon("microscope", "Open Research sidebar", () => this.command("sidebar"));
      this.addRibbonIcon("waypoints", "Open Research Log", () => this.command("log"));
    }
    this.registerEvent(vault.on("create", (file) => this.log.touched(file)));
    this.registerEvent(vault.on("modify", (file) => this.log.touched(file)));
    this.registerEvent(vault.on("delete", (file) => this.log.touched(file)));
    this.registerEvent(vault.on("rename", (file, old) => this.log.renamed(file, old)));
    workspace.onLayoutReady(() => {
      void this.ready().catch((error) => {
        new import_obsidian13.Notice(`Research Vault startup: ${redact(String(error)).slice(0, 500)}`);
      });
    });
  }
  async ready() {
    if (this.runner.disposed || this.layoutHandled) return;
    this.layoutHandled = true;
    if (this.settings.openSidebar) await this.openSidebar();
    if (!this.runner.disposed && !this.runner.busy) await this.execute("status", true);
  }
  onunload() {
    this.runner.disposed = true;
    if (this.renderTimer) clearTimeout(this.renderTimer);
    void this.log.flush();
  }
  scheduleRender() {
    if (this.runner.disposed || this.renderTimer) return;
    this.renderTimer = setTimeout(() => {
      this.renderTimer = void 0;
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
        if (leaf.view instanceof ResearchView) leaf.view.render();
      }
    }, 100);
  }
  /** Every button and command goes through here. */
  command(id) {
    const free = {
      sidebar: () => {
        void this.openSidebar();
      },
      log: () => {
        void this.openLog();
      },
      "show-in-log": () => this.showInLog(),
      "new-lead": () => this.newLead(),
      "new-field": () => this.newOnMap("field"),
      "new-topic": () => this.newOnMap("topic"),
      dashboard: () => this.openNote("Home.md"),
      interrupt: () => {
        void this.runner.interrupt().catch((error) => new import_obsidian13.Notice(`Cannot stop the update: ${redact(String(error))}`));
      }
    };
    const single = {
      "project-settings": () => this.openProjectSettings(),
      "agent-settings": () => this.openAgentSettings(),
      update: () => this.update(),
      "update-background": () => this.update({ background: true }),
      retry: () => this.update({ retry: true }),
      preview: () => this.preview(),
      reread: () => this.chooseDocument(),
      organize: () => this.organize(),
      reviews: () => this.openReviews(),
      status: () => this.execute("status"),
      doctor: () => this.checkSetup(),
      "start-over": () => this.openStartOver()
    };
    if (free[id]) {
      free[id]();
      return;
    }
    if (this.runner.busy) {
      new import_obsidian13.Notice("Wait for the running command to finish.");
      return;
    }
    void single[id]?.();
  }
  // --- update ---------------------------------------------------------------------
  async update(options = {}) {
    const report = await this.execute("update", true, { update: options });
    if (this.runner.disposed || !report) return;
    if (options.background) {
      new import_obsidian13.Notice("The update runs in the background.");
      return;
    }
    const read = Array.isArray(report.read) ? report.read.length : 0, pending = Number(report.pending_reviews) || 0;
    if (this.settings.notifications || this.runner.snapshot.status !== "completed") {
      new import_obsidian13.Notice([
        this.runner.snapshot.status === "completed" ? "Update finished." : this.runner.snapshot.status === "incomplete" ? "The update stopped early; finished work is kept." : "The update failed. See the Research sidebar.",
        read ? `${plural3(read, "document")} read.` : "",
        pending ? `${plural3(pending, "review")} waiting.` : ""
      ].filter(Boolean).join(" "));
    }
    const pane = this.reviewsPane();
    if (pane) await pane.reload();
  }
  async preview() {
    const report = await this.execute("preview", true);
    if (report && !this.runner.disposed && this.runner.snapshot.status === "completed") new PreviewModal(this.app, report, () => this.command("update")).open();
  }
  /** Looks again at where existing notes belong; the user decides in a review. */
  async organize() {
    const report = await this.execute("organize", true);
    if (!report || this.runner.disposed || this.runner.snapshot.status !== "completed") return;
    const changes = Number(report.changes) || 0;
    new import_obsidian13.Notice(changes ? `A new field or topics suggested for ${plural3(changes, "note")}. Decide in Reviews.` : "Every note already has a fitting field and topics.");
    if (changes) await this.openReviews();
    else await this.reviewsPane()?.reload();
  }
  async checkSetup() {
    const report = await this.execute("doctor", true);
    if (!report || this.runner.disposed) return;
    const problems = [report.blocking_errors, report.warnings].flatMap((list2) => Array.isArray(list2) ? list2.map(String) : []);
    new import_obsidian13.Notice(problems.length ? `Setup check: ${redact(problems.join("\n")).slice(0, 800)}` : "Everything needed is available.", problems.length ? 15e3 : void 0);
  }
  chooseDocument() {
    const { documents, sourceChanged } = this.runner.snapshot;
    if (!documents.length) {
      new import_obsidian13.Notice("No paper or work has been read yet.");
      return;
    }
    new DocumentPicker(this.app, documents, new Set(sourceChanged.map((row) => row.id)), (row) => this.readAgain(row.id, row.label)).open();
  }
  readAgain(id, label) {
    new ConfirmModal(
      this.app,
      `Read ${label} again?`,
      "An agent reads the current source and prepares a new draft. The note changes only if you approve that draft; its links are then looked for again.",
      "Read again",
      () => {
        void this.update({ reread: [id] });
      }
    ).open();
  }
  // --- reviews --------------------------------------------------------------------
  reviewHost() {
    const completed = (result) => result && this.runner.snapshot.status === "completed" && !this.runner.disposed ? result : void 0;
    return {
      busy: () => this.runner.busy,
      load: async () => completed(await this.execute("reviews", true)),
      decide: async (decisions) => completed(await this.withRequest(
        "review-request",
        { decisions },
        (id) => this.execute("decide", true, { reviewRequestId: id })
      )),
      openNote: (note) => this.openNote(note),
      confirm: (title, message, label, proceed) => new ConfirmModal(this.app, title, message, label, proceed).open()
    };
  }
  reviewsPane() {
    const view = this.app.workspace.getLeavesOfType(REVIEW_VIEW)[0]?.view;
    return view instanceof ReviewsView ? view : void 0;
  }
  async openReviews() {
    await this.openPane(REVIEW_VIEW);
    await this.reviewsPane()?.reload();
  }
  // --- research log ---------------------------------------------------------------
  async openLog() {
    const leaf = await this.openPane(LOG_VIEW);
    return leaf.view instanceof LogView ? leaf.view : void 0;
  }
  showInLog() {
    const file = this.app.workspace.getActiveFile();
    if (!file || !kindOf(file.path)) {
      new import_obsidian13.Notice("Open a paper, concept, field, topic or note of yours first.");
      return;
    }
    void this.openLog().then(async (view) => {
      await view?.ready;
      view?.select(file.path);
    });
  }
  newLead() {
    const file = this.app.workspace.getActiveFile();
    const found = file && kindOf(file.path) ? `[[${file.path.replace(/\.md$/, "")}|${file.basename.replace(/[|\]]/g, " ")}]]` : "";
    const notes = (kind) => this.app.vault.getMarkdownFiles().filter((item) => kindOf(item.path) === kind).map((item) => ({ path: item.path, title: this.log.log.entries.get(item.path)?.title ?? item.basename }));
    new LeadModal(this.app, { field: notes("field"), topic: notes("topic") }, found, (lead) => {
      void this.createNote("Concepts", lead.name, leadNote(lead));
    }).open();
  }
  removeLink({ source, target, relation, idea }) {
    const name = (path3) => this.log.log.entries.get(path3)?.label ?? path3;
    new ConfirmModal(
      this.app,
      "Remove this link?",
      `\u201C${name(source)} ${relation} ${name(target)}\u201D is taken out of the note ${source}. The agents will not propose it again.`,
      "Remove link",
      () => {
        void this.changeLink("removeLink", { source, target, relation, ...idea ? { idea } : {} });
      }
    ).open();
  }
  /** Python writes links, also those of the user: all of them stand in the same lines and records. */
  async changeLink(action, request) {
    try {
      const result = await this.withRequest("link-request", request, (id) => this.execute(action, true, { linkRequestId: id }));
      if (!result || this.runner.snapshot.status !== "completed") return false;
      new import_obsidian13.Notice(action === "addLink" ? "Link added." : "Link removed.");
      await this.log.rebuild();
      return true;
    } catch (error) {
      new import_obsidian13.Notice(`Research Vault: ${redact(String(error)).slice(0, 300)}`);
      return false;
    }
  }
  newOnMap(kind) {
    new MapModal(this.app, kind, (name, about) => {
      void this.createNote(kind === "field" ? "Fields" : "Topics", name, `---
kind: ${kind}
---
# ${name.replace(/\s+/g, " ").trim()}
${about.trim() ? `
${about.trim()}
` : ""}`);
    }).open();
  }
  /** Adds a note of the user's; an existing one is opened, never replaced. */
  async createNote(folder, title, text4) {
    const { vault } = this.app, note = `${folder}/${noteName(title)}.md`;
    try {
      if (!vault.getAbstractFileByPath(folder)) await vault.createFolder(folder);
      const existing = vault.getMarkdownFiles().find((file) => file.path.toLowerCase() === note.toLowerCase());
      if (existing) {
        new import_obsidian13.Notice(`${existing.path} already exists.`);
        this.openNote(existing.path);
        return;
      }
      await vault.create(note, text4);
      new import_obsidian13.Notice(`Added ${note}.`);
      const view = this.app.workspace.getLeavesOfType(LOG_VIEW)[0]?.view;
      if (view instanceof LogView) {
        await this.log.rebuild();
        view.select(note);
      } else this.openNote(note);
    } catch (error) {
      new import_obsidian13.Notice(`Could not add the note: ${redact(String(error)).slice(0, 300)}`);
    }
  }
  async setStatus(note, status) {
    const file = this.app.vault.getAbstractFileByPath(note);
    if (!(file instanceof import_obsidian13.TFile)) return;
    try {
      await this.app.fileManager.processFrontMatter(file, (properties) => {
        properties.status = status;
      });
    } catch (error) {
      new import_obsidian13.Notice(`Could not change the status: ${redact(String(error)).slice(0, 300)}`);
    }
  }
  // --- python ---------------------------------------------------------------------
  async execute(action, quiet = false, selection) {
    try {
      if (!(this.app.vault.adapter instanceof import_obsidian13.FileSystemAdapter)) throw new Error("Research Vault requires a local desktop filesystem vault.");
      const vault = this.app.vault.adapter.getBasePath(), { runner } = this;
      const settings = { ...this.settings };
      const result = await runner.run(vault, settings, process.platform, action, selection);
      if (action === "status") {
        if (result && runner.snapshot.status !== "failed") statusDetails(runner.snapshot, result);
      } else if (action === "decide") {
        if (runner.snapshot.counts && Array.isArray(result?.reviews)) runner.snapshot.counts.reviews = result.reviews.length;
        if (result) runner.snapshot.nextStep = void 0;
      } else if (["update", "organize", "reset", "saveProjectSettings"].includes(action) && !runner.disposed) {
        const finished = { ...runner.snapshot };
        const status = await runner.run(vault, settings, process.platform, "status").catch(() => void 0);
        if (status && runner.snapshot.status !== "failed") statusDetails(finished, status);
        runner.snapshot = { ...finished, logs: runner.snapshot.logs };
      }
      this.scheduleRender();
      if (!runner.disposed && (runner.snapshot.status === "failed" || !quiet && this.settings.notifications)) {
        new import_obsidian13.Notice(runner.snapshot.status === "failed" ? `Research Vault: ${(runner.snapshot.diagnostics.at(-1) ?? "the command failed").slice(0, 400)}` : "Research Vault: done.");
      }
      return result;
    } catch (error) {
      if (!this.runner.disposed) {
        this.scheduleRender();
        new import_obsidian13.Notice(`Research Vault: ${redact(String(error)).slice(0, 500)}`);
      }
      return void 0;
    }
  }
  /** Pass a JSON request to Python through a one-time file in .pipeline, never on the command line. */
  async withRequest(prefix, request, run) {
    if (this.runner.busy) throw new Error("Wait for the running command to finish.");
    if (!(this.app.vault.adapter instanceof import_obsidian13.FileSystemAdapter)) throw new Error("A local filesystem vault is required.");
    const directory = import_node_path2.default.join(this.app.vault.adapter.getBasePath(), ".pipeline");
    await import_node_fs2.promises.mkdir(directory).catch((error) => {
      if (error.code !== "EEXIST") throw error;
    });
    const info = await import_node_fs2.promises.lstat(directory);
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error("Requests require a local pipeline directory.");
    const id = (0, import_node_crypto2.randomBytes)(16).toString("hex");
    const file = import_node_path2.default.join(directory, `${prefix}-${id}.json`);
    await import_node_fs2.promises.writeFile(file, JSON.stringify(request), { flag: "wx" });
    try {
      return await run(id);
    } finally {
      await import_node_fs2.promises.unlink(file).catch(() => void 0);
    }
  }
  async saveConfiguration(action, request) {
    return this.withRequest("settings-request", request, async (id) => {
      const result = await this.execute(action, true, { settingsRequestId: id });
      return result && this.runner.snapshot.status === "completed" ? result : void 0;
    });
  }
  // --- windows --------------------------------------------------------------------
  async openAgentSettings() {
    const report = await this.execute("agentSettings", true);
    if (report && !this.runner.disposed) new AgentSettingsModal(this.app, report, (request) => this.saveConfiguration("saveAgentSettings", request), () => this.execute("agentSettings", true)).open();
  }
  async openProjectSettings() {
    const report = await this.execute("projectSettings", true, { localSetup: true });
    if (!report || this.runner.snapshot.status !== "completed" || this.runner.disposed) return;
    new ProjectSettingsModal(
      this.app,
      report,
      (library) => this.execute("projectSettings", true, { library }),
      (collection) => this.execute("projectSettings", true, { literature: collection }),
      (request) => this.saveConfiguration("saveProjectSettings", request)
    ).open();
  }
  openStartOver() {
    new StartOverModal(this.app, (keepCache) => this.planStartOver(keepCache), (plan, keepCache) => {
      new import_obsidian13.Notice("Backing up, then deleting. This can take several minutes.");
      void this.execute("reset", true, { planToken: String(plan.plan_token), keepCache }).then(async (result) => {
        if (result && typeof result.backup === "string") new import_obsidian13.Notice(`Ready to start over. Backup: ${redact(result.backup)}`);
        await this.reviewsPane()?.reload();
      });
    }).open();
  }
  /** Exactly what starting over would remove; nothing is deleted. */
  async planStartOver(keepCache) {
    const plan = await this.execute("resetPlan", true, { keepCache });
    return plan && this.runner.snapshot.status === "completed" && !this.runner.disposed && typeof plan.plan_token === "string" ? plan : void 0;
  }
  openNote(note) {
    const file = this.app.vault.getAbstractFileByPath(note);
    if (!(file instanceof import_obsidian13.TFile)) {
      new import_obsidian13.Notice(`${note} is not in this vault.`);
      return;
    }
    const { workspace } = this.app, leaf = workspace.getMostRecentLeaf(workspace.rootSplit);
    const own = leaf && [REVIEW_VIEW, LOG_VIEW].includes(leaf.view.getViewType());
    void workspace.getLeaf(own ? "tab" : false).openFile(file);
  }
  async openPane(type) {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(type)[0];
    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({ type, active: true });
    }
    await workspace.revealLeaf(leaf);
    return leaf;
  }
  async openSidebar() {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0] ?? null;
    if (!leaf) {
      leaf = workspace.getRightLeaf(false);
      if (!leaf) {
        new import_obsidian13.Notice("Cannot open the Research sidebar.");
        return;
      }
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    await workspace.revealLeaf(leaf);
  }
  async saveSettings() {
    await this.saveData(this.settings);
  }
};
var ResearchSettingTab = class extends import_obsidian13.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
    this.unfolded = /* @__PURE__ */ new Set();
  }
  display() {
    const el = this.containerEl, { plugin } = this, { settings } = plugin;
    el.empty();
    for (const [name, description, id] of [
      ["Project Setup", "The main question, the Zotero collection, the papers to read, your own works and OCR.", "project-settings"],
      ["Agent Settings", "Sign-in status, models and limits of each agent.", "agent-settings"],
      ["Research sidebar", "Setup, updates and reviews, step by step.", "sidebar"]
    ]) {
      new import_obsidian13.Setting(el).setName(name).setDesc(description).addButton((button2) => button2.setButtonText("Open").onClick(() => plugin.command(id)));
    }
    el.createEl("h3", { text: "Research Log appearance" });
    const look = el.createDiv();
    void plugin.log.load().then(() => {
      look.empty();
      appearance(look, {
        app: this.app,
        store: plugin.log,
        look: settings.look,
        open: this.unfolded,
        confirm: (title, message, label, proceed) => new ConfirmModal(this.app, title, message, label, proceed).open(),
        changed: () => {
          plugin.log.restyle(settings.look);
          void plugin.saveSettings();
        }
      });
    });
    el.createEl("h3", { text: "How Python runs" });
    new import_obsidian13.Setting(el).setName("Execution environment").setDesc("On Windows the tool normally runs inside WSL. The virtual environment must belong to the environment chosen here.").addDropdown((dropdown) => dropdown.addOption("native", "Native").addOption("wsl", "WSL").setValue(settings.mode).onChange(async (value) => {
      settings.mode = value === "wsl" ? "wsl" : "native";
      await plugin.saveSettings();
      this.display();
    }));
    for (const [key, name, description, placeholder] of [
      ["distribution", "WSL distribution", "Blank uses your default distribution. Used only in WSL mode.", "Default distribution"],
      ["python", "Python executable", "Blank uses the virtual environment of this vault. A path only, without arguments; in WSL a Linux path.", defaultPython(settings, process.platform)],
      ["script", "Command script", "Blank uses scripts/research.py.", "scripts/research.py"]
    ]) {
      new import_obsidian13.Setting(el).setName(name).setDesc(description).addText((text4) => text4.setPlaceholder(placeholder).setValue(settings[key]).onChange(async (value) => {
        settings[key] = value;
        await plugin.saveSettings();
      }));
    }
    el.createEl("h3", { text: "Interface" });
    for (const [key, name, description] of [
      ["openSidebar", "Open the sidebar at startup", ""],
      ["notifications", "Show completion notifications", "Errors are always reported."],
      ["ribbon", "Show ribbon icons", "Reload this plugin to apply."]
    ]) {
      new import_obsidian13.Setting(el).setName(name).setDesc(description).addToggle((toggle) => toggle.setValue(settings[key]).onChange(async (value) => {
        settings[key] = value;
        await plugin.saveSettings();
      }));
    }
    new import_obsidian13.Setting(el).setName("Lines of output kept in the sidebar").setDesc("20 to 2000. Complete reports stay in .pipeline/logs.").addText((text4) => text4.setValue(String(settings.maxLogLines)).onChange(async (value) => {
      const max = Number(value);
      if (Number.isInteger(max) && max >= 20 && max <= 2e3) {
        settings.maxLogLines = max;
        await plugin.saveSettings();
      }
    }));
    new import_obsidian13.Setting(el).setName("Start over").setDesc("Deletes generated notes, reviews and stored state after a verified backup. Shows exactly what goes first.").addButton((button2) => button2.setButtonText("Start over").setWarning().onClick(() => plugin.command("start-over")));
  }
};
