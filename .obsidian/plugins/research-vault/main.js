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
  OPERATION_LABELS: () => OPERATION_LABELS,
  ResearchSettingTab: () => ResearchSettingTab,
  ResearchView: () => ResearchView,
  VIEW_TYPE: () => VIEW_TYPE,
  default: () => ResearchVaultPlugin
});
module.exports = __toCommonJS(main_exports);
var import_obsidian4 = require("obsidian");
var import_node_crypto2 = require("node:crypto");
var import_node_fs2 = require("node:fs");
var import_node_path2 = __toESM(require("node:path"));

// src/dom.ts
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

// src/agent-settings.ts
var import_obsidian = require("obsidian");

// src/protocol.ts
var isRecord = (v) => !!v && typeof v === "object" && !Array.isArray(v);
function redact(text3) {
  return text3.replace(/\b(Bearer\s+)[^\s"',}]+/gi, "$1[REDACTED]").replace(/\bsk-[a-zA-Z0-9_-]+/g, "[REDACTED]").replace(/\b([\w-]*(?:api[_-]?key|token|password|secret|authorization)["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,}]+)/gi, "$1[REDACTED]").replace(/(https?:\/\/)[^/\s:@]+:[^/\s@]+@/gi, "$1[REDACTED]@").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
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
  feed(text3) {
    for (const char of text3) {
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
  if ((code === 0 || code === 2) && result?.technical_complete === true && result?.status === "completed_with_limitations") return "completed";
  if (code === 2) return "incomplete";
  if (code !== 0) return "failed";
  if (Array.isArray(result?.blocking_errors) && result.blocking_errors.length) return "failed";
  if (result?.complete === false) return "incomplete";
  return "completed";
}
function progress(snapshot, value) {
  if (typeof value.stage !== "string") return;
  snapshot.stage = value.stage + (typeof value.reason === "string" ? `: ${value.reason}` : "");
  for (const key of ["processed", "remaining", "skipped", "failed"]) {
    if (typeof value[key] === "number") snapshot[key] = value[key];
  }
  if (typeof value.cache_hits === "number") snapshot.cacheHits = value.cache_hits;
  if (value.stage === "cache" && typeof value.reused === "number") snapshot.cacheHits = value.reused;
}
function statusDetails(snapshot, value) {
  if (Array.isArray(value.source_changed)) {
    snapshot.sourceChanged = value.source_changed.filter(isRecord).map((item) => ({ key: String(item.key ?? ""), title: String(item.title ?? item.key ?? "") })).filter((item) => item.key);
  }
  if (isRecord(value.usage_by_agent)) snapshot.agentUsage = value.usage_by_agent;
  if (isRecord(value.task_status)) snapshot.taskCounts = value.task_status;
  snapshot.resumeInstructions = typeof value.resume_instructions === "string" ? value.resume_instructions : void 0;
  if (isRecord(value.last_report)) updateTimeoutAgents(snapshot, value.last_report);
  else updateTimeoutAgents(snapshot, value);
  if (typeof value.status === "string") snapshot.syncStatus = value.status;
  if (isRecord(value.pending)) snapshot.pending = value.pending;
  if ("last_success" in value) snapshot.lastSuccess = typeof value.last_success === "string" ? value.last_success : void 0;
  if (isRecord(value.progress)) progress(snapshot, value.progress);
  const background = Array.isArray(value.background_runs) ? value.background_runs[0] : void 0;
  snapshot.backgroundStatus = isRecord(background) && typeof background.status === "string" ? background.status : void 0;
  if (isRecord(value.last_report) && typeof value.last_report.cache_hits === "number") {
    snapshot.cacheHits = value.last_report.cache_hits;
  }
}
function updateTimeoutAgents(snapshot, report) {
  if (!Array.isArray(report.inference_metadata)) return;
  snapshot.timeoutAgents = [...new Set(report.inference_metadata.filter(isRecord).filter((row) => row.error_type === "inference_timeout" && !row.evaluation_only && !row.cached).map((row) => row.role).filter((role) => typeof role === "string"))];
}

// src/agent-settings.ts
var roles = ["literature", "overview", "manuscript", "concepts", "linking", "synthesis", "maintenance", "consolidation", "editing"];
var inherits = { consolidation: "linking", overview: "literature" };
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
    el.createEl("h3", { text: "Agent-specific models and reasoning" });
    for (const [provider, label] of Object.entries(labels)) {
      const status = this.providers()[provider];
      el.createEl("p", { text: `${label}: ${isRecord(status) ? String(status.message) : "Login has not been checked."}${this.authenticated(provider) ? "" : ` Sign in with ${provider === "codex" ? "codex login" : "claude auth login"}, then refresh.`}` });
    }
    if (this.refresh) new import_obsidian.Setting(el).setName("Provider login status and model lists").setDesc("Refresh preserves staged choices and sends no inference requests.").addButton((button) => button.setButtonText("Refresh login and models").onClick(async () => {
      button.setDisabled(true);
      try {
        const report = await this.refresh();
        if (report) {
          this.report = { ...this.report, providers: report.providers };
          if (report.plan_token !== this.request.plan_token) new import_obsidian.Notice("Configuration changed externally. Reopen settings before saving; staged choices are retained here.");
          this.render();
        }
      } finally {
        button.setDisabled(false);
      }
    }));
    new import_obsidian.Setting(el).setName("Default provider").setDesc("Changing provider clears model and intensity choices of agents that follow it, so they use the new provider's recommended settings (or its CLI defaults when recommendations are off). Agents with their own provider keep their choices.").addDropdown((control) => {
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
    new import_obsidian.Setting(el).setName("Recommended models per agent").setDesc("On: each agent without its own choice uses a suggested model and intensity for its provider (stronger models for rare, high-stakes agents; lighter ones for frequent or advisory agents). Off: agents use the CLI defaults. Explicit choices always win. Changing this never reprocesses completed notes.").addToggle((control) => control.setValue(this.request.recommended_defaults !== false).onChange((value) => {
      this.request.recommended_defaults = value;
      this.render();
    }));
    const defaultsSection = section(el, "Global model and advanced defaults", this.expanded);
    this.modelFields(defaultsSection, this.request.defaults, this.resolved(), () => this.render(), false);
    this.advanced(defaultsSection, this.request.defaults, this.resolved());
    for (const role of roles) {
      const agent = el.createDiv({ cls: "research-vault-agent-settings" });
      agent.createEl("h4", { text: role });
      const profile = this.profile(role);
      const resolved = this.resolved(role);
      new import_obsidian.Setting(agent).setName("Provider").setDesc(`${role in inherits ? `Inherits ${inherits[role]} unless this agent has overrides.` : "Inherits the default provider unless overridden."} Changing provider resets its model and intensity to provider defaults.`).addDropdown((control) => {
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
    new import_obsidian.Setting(el).addButton((button) => button.setButtonText("Save agent settings").setCta().onClick(async () => {
      button.setDisabled(true);
      try {
        const result = await this.save(this.request);
        if (result) {
          if (isRecord(result)) {
            this.load(result);
            this.render();
          }
          new import_obsidian.Notice("Agent settings saved.");
          this.saved?.();
        }
      } catch (error) {
        new import_obsidian.Notice(String(error));
      } finally {
        button.setDisabled(false);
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
    new import_obsidian.Setting(el).setName("Model").setDesc(`Models for ${labels[provider] ?? provider}. Inherited: ${resolved.model ?? "CLI default"}.${note}`).addDropdown((control) => {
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
    new import_obsidian.Setting(el).setName("Reasoning intensity").setDesc(model ? `Options for this model from ${model.source}.` : "Select a model to choose its supported intensity. Inherit/provider default leave the choice to configuration or the CLI.").addDropdown((control) => {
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
      new import_obsidian.Setting(el).setName(label).setDesc("Blank inherits.").addText((control) => control.setValue(String(profile[key] ?? "")).setPlaceholder(String(inherited[key] ?? "Inherit")).onChange((value) => {
        if (value.trim()) profile[key] = Number(value);
        else delete profile[key];
        changed();
      }));
    }
    const policy = isRecord(profile.retry_policy) ? profile.retry_policy : {};
    for (const [key, label] of [["max_attempts", "Maximum attempts"], ["retry_after_seconds", "Rate-limit retry delay (seconds)"]]) {
      new import_obsidian.Setting(el).setName(label).setDesc("Retries occur on the next eligible run.").addText((control) => control.setValue(String(policy[key] ?? "")).onChange((value) => {
        if (value.trim()) policy[key] = Number(value);
        else delete policy[key];
        if (Object.keys(policy).length) profile.retry_policy = policy;
        else delete profile.retry_policy;
        changed();
      }));
    }
  }
};
var AgentSettingsModal = class extends import_obsidian.Modal {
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
function configuredTimeout(report, role) {
  const profile = isRecord(report.resolved_agents) ? report.resolved_agents[role] : void 0;
  return isRecord(profile) ? Number(profile.timeout_seconds ?? 600) : void 0;
}
var AgentTimeoutModal = class extends import_obsidian.Modal {
  constructor(app, role, report, save) {
    super(app);
    this.role = role;
    this.report = report;
    this.save = save;
  }
  onOpen() {
    const el = this.contentEl;
    const current = configuredTimeout(this.report, this.role);
    if (current === void 0 || !roles.includes(this.role)) {
      el.createEl("p", { text: "Could not read the saved timeout for this agent." });
      return;
    }
    let input = String(current);
    el.createEl("h2", { text: `Adjust ${this.role} timeout` });
    new import_obsidian.Setting(el).setName("Timeout in seconds").setDesc(`Current saved timeout is ${current} seconds.`).addText((control) => control.setValue(input).onChange((value) => {
      input = value;
    }));
    new import_obsidian.Setting(el).addButton((button) => button.setButtonText("Save timeout").setCta().onClick(async () => {
      const value = Number(input);
      if (!/^\d+$/.test(input.trim()) || !Number.isSafeInteger(value) || value < 1) {
        new import_obsidian.Notice("Enter a positive whole number of seconds.");
        return;
      }
      button.setDisabled(true);
      try {
        const agents = isRecord(this.report.agents) ? this.report.agents : {};
        const original = agents[this.role] ?? (this.role in inherits ? agents[inherits[this.role]] : void 0);
        const profile = isRecord(original) ? original : typeof original === "string" ? { provider: original } : {};
        const saved = await this.save({
          plan_token: this.report.plan_token,
          agents: { ...agents, [this.role]: { ...profile, timeout_seconds: value } }
        });
        if (!isRecord(saved) || configuredTimeout(saved, this.role) !== value) {
          throw new Error("The saved timeout could not be verified. Reopen this dialog to check it.");
        }
        new import_obsidian.Notice(`${this.role} timeout saved as ${value} seconds. Use Retry Failed Work when ready.`);
        this.close();
      } catch (error) {
        new import_obsidian.Notice(redact(String(error)).slice(0, 500));
      } finally {
        button.setDisabled(false);
      }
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

// src/settings.ts
function defaults(platform) {
  return {
    mode: platform === "win32" ? "wsl" : "native",
    distribution: "",
    python: "",
    script: "",
    startupSync: false,
    openSidebar: false,
    notifications: true,
    ribbon: true,
    maxLogLines: 200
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
  for (const key of ["startupSync", "openSidebar", "notifications", "ribbon"]) {
    if (typeof value[key] === "boolean") result[key] = value[key];
  }
  if (typeof value.maxLogLines === "number" && Number.isFinite(value.maxLogLines)) {
    result.maxLogLines = Math.max(20, Math.min(2e3, Math.floor(value.maxLogLines)));
  }
  return result;
}
function defaultPython(settings, platform) {
  return settings.mode === "native" && platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python";
}

// src/execution.ts
var ACTION_ARGS = {
  summarize: ["sync", "--stage", "summaries"],
  links: ["sync", "--stage", "links"],
  tidy: ["sync", "--stage", "tidy"],
  run: ["sync"],
  startup: ["sync", "--stage", "summaries", "--startup"],
  apply: ["apply"],
  preview: ["apply", "--dry-run"],
  status: ["status"],
  doctor: ["doctor"],
  readiness: ["review", "status"],
  refresh: ["review", "refresh"],
  consolidate: ["concepts", "suggest"],
  batch: ["review", "batch"],
  resetPlan: ["reset"],
  reset: ["reset", "--execute"],
  history: ["review", "history"],
  agentSettings: ["settings", "show"],
  saveAgentSettings: ["settings", "save"],
  projectSettings: ["settings", "project"],
  saveProjectSettings: ["settings", "save-project"]
};
var OPERATIONS = ["summarize", "links", "tidy"];
var STAGES = { summarize: "summaries", links: "links", tidy: "tidy" };
var RUNS = [...OPERATIONS, "run", "startup"];
var nodeSpawn = (command, args, options) => (0, import_node_child_process.spawn)(command, args, options);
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
  const args = ["-u", script, "--vault", root, ...ACTION_ARGS[action]];
  if (action === "saveAgentSettings" || action === "saveProjectSettings") {
    if (!selection?.settingsRequestId || !/^[a-f0-9]{32}$/.test(selection.settingsRequestId)) throw new Error("Invalid agent settings or project settings request.");
    args.push("--request-id", selection.settingsRequestId);
  }
  if (selection?.library !== void 0) {
    if (action !== "projectSettings" || !/^(users|groups)\/\d+$/.test(selection.library)) throw new Error("Enter a Zotero library such as users/0 or groups/123.");
    args.push("--library", selection.library);
  }
  if (action === "projectSettings" && selection?.localSetup) args.push("--no-collections");
  if (selection?.literature !== void 0) {
    if (action !== "projectSettings" || selection.literature !== true) throw new Error("Invalid literature request.");
    args.push("--literature");
  }
  if (action === "batch" || selection?.reviewRequestId !== void 0) {
    if (action !== "batch" || !selection?.reviewRequestId || !/^[a-f0-9]{32}$/.test(selection.reviewRequestId)) throw new Error("Invalid review request.");
    args.push("--request-id", selection.reviewRequestId);
  }
  const sync = selection?.syncOptions;
  if (sync) {
    if (action !== "run" || !OPERATIONS.includes(sync.operation) || !["", "codex", "claude"].includes(sync.provider)) throw new Error("Invalid run options.");
    if (sync.background && (sync.dryRun || selection?.controlId)) throw new Error("Background runs cannot be dry runs or interrupted from Obsidian.");
    args.push("--stage", STAGES[sync.operation]);
    if (sync.full) args.push("--full");
    if (sync.dryRun) args.push("--dry-run");
    if (sync.retry) args.push("--retry");
    if (sync.background) args.push("--background");
    if (sync.provider) args.push("--provider", sync.provider);
  }
  if (action === "run" && !sync) throw new Error("Choose an operation to run.");
  if (selection?.resummarize !== void 0) {
    if (action !== "summarize" || !selection.resummarize.length || selection.resummarize.some((id) => !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(id))) throw new Error("Choose documents to re-summarize.");
    for (const id of selection.resummarize) args.push("--resummarize", id);
  }
  if (selection?.controlId) {
    if (!RUNS.includes(action) || !/^[a-f0-9]{32}$/.test(selection.controlId)) throw new Error("Invalid sync control identifier.");
    args.push("--control-id", selection.controlId);
  }
  if (action === "consolidate" && selection?.memberPaths) {
    if (selection.id || selection.memberPaths.length < 2 || selection.memberPaths.some((p) => !/^Concepts\/[^\\\u0000-\u001f]+\.md$/.test(p) || p.split("/").includes(".."))) throw new Error("Select distinct concept paths.");
    for (const member of selection.memberPaths) args.push("--member", member);
  } else if (["refresh", "consolidate"].includes(action) || action === "history" && selection?.id) {
    if (!selection?.id || !/^[a-f0-9]{24}$/.test(selection.id)) throw new Error("Select a valid review or candidate ID.");
    args.push(selection.id);
  }
  if (selection?.merge) {
    if (action !== "consolidate") throw new Error("Only a concept consolidation can request a merge.");
    args.push("--merge");
  }
  if (selection?.proposalIds) {
    if (!["apply", "preview"].includes(action) || !selection.proposalIds.length || selection.proposalIds.some((id) => !/^[a-f0-9]{24}$/.test(id))) throw new Error("Select valid approved proposal IDs.");
    for (const id of selection.proposalIds) args.push("--proposal", id);
  }
  if (selection?.planToken || action === "reset") {
    if (!["apply", "reset"].includes(action) || !/^[a-f0-9]{64}$/.test(selection?.planToken ?? "")) throw new Error("Invalid preview token.");
    args.push("--plan-token", selection.planToken);
  }
  if (selection?.keepCache) {
    if (action !== "reset" && action !== "resetPlan") throw new Error("Only a reset can keep the cache.");
    args.push("--keep-cache");
  }
  const required = [[python, true], [script, false]];
  if (!["status", "projectSettings", "saveProjectSettings", "agentSettings", "saveAgentSettings"].includes(action)) {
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
    linuxPath = environment.split("\0").find((line) => line.startsWith("PATH="))?.slice(5);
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
    this.snapshot = { status: "idle", stage: "Ready", logs: [], diagnostics: [] };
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
        this.snapshot.stage = "Stopping synchronization at a safe boundary";
        this.changed();
      })();
      await this.interrupting;
    } catch (error) {
      control.interrupted = false;
      throw error;
    }
  }
  log(line, max) {
    this.snapshot.logs.push(redact(line).slice(0, 4e3));
    if (this.snapshot.logs.length > max) this.snapshot.logs.splice(0, this.snapshot.logs.length - max);
  }
  async run(vault, settings, platform, action, selection) {
    settings = { ...settings };
    const key = platform === "win32" ? import_node_path.default.win32.normalize(vault).toLowerCase() : import_node_path.default.posix.normalize(vault);
    if (this.disposed) throw new Error("Research Vault is unloaded.");
    if (this.busy || activeVaults.has(key)) throw new Error("A Research Vault command is already running in this vault.");
    activeVaults.add(key);
    this.busy = true;
    if (RUNS.includes(action) && !selection?.syncOptions?.background) {
      this.control = { vault, id: (0, import_node_crypto.randomBytes)(16).toString("hex"), interrupted: false };
      selection = { ...selection, controlId: this.control.id };
    }
    this.snapshot = {
      ...this.snapshot,
      status: "running",
      stage: `Starting ${action}`,
      processed: void 0,
      remaining: void 0,
      skipped: void 0,
      failed: void 0,
      cacheHits: void 0,
      diagnostics: [],
      syncStatus: void 0
    };
    this.log(`Starting ${action}`, settings.maxLogLines);
    this.changed();
    let result;
    try {
      const command = await prepare(vault, settings, platform, action, this.launch, void 0, selection, this.preflight);
      if (this.disposed) throw new Error("Plugin unloaded before the command started.");
      if (this.control?.interrupted) throw new Error("Synchronization interrupted before launch.");
      const code = await new Promise((resolve, reject) => {
        const child = this.launch(command.executable, command.args, command.options);
        const consume = (value, stdout) => {
          if (typeof value.stage === "string") progress(this.snapshot, value);
          else if (stdout) result = value;
          else this.log(JSON.stringify(value), settings.maxLogLines);
          this.changed();
        };
        const log = (line) => {
          this.log(line, settings.maxLogLines);
          this.changed();
        };
        const out = new OutputParser((v) => consume(v, true), log);
        const err = new OutputParser((v) => consume(v, false), (line) => {
          log(line);
          this.snapshot.diagnostics.push(redact(line).slice(0, 4e3));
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
      if (typeof result?.status === "string") this.snapshot.syncStatus = result.status;
      if (result) {
        if (isRecord(result.usage_by_agent)) this.snapshot.agentUsage = result.usage_by_agent;
        if (isRecord(result.task_status)) this.snapshot.taskCounts = result.task_status;
        if ("resume_instructions" in result) {
          this.snapshot.resumeInstructions = typeof result.resume_instructions === "string" ? result.resume_instructions : void 0;
        }
        updateTimeoutAgents(this.snapshot, result);
      }
      this.snapshot.stage = selection?.syncOptions?.background && code === 0 ? "Background sync launched" : `${action}: ${this.snapshot.status}`;
      if (selection?.syncOptions?.background && typeof result?.status === "string") this.snapshot.backgroundStatus = result.status;
      if (!result) this.log("No final JSON report was available; inspect logs and run Research: Status.", settings.maxLogLines);
      if (result) {
        for (const field of ["warnings", "blocking_errors", "document_errors", "graph_error", "reasoning_error", "provider_interruptions", "resume_instructions", "usage_by_agent", "task_status", "failed", "skipped", "partial"]) {
          const detail = result[field];
          if (detail && (!Array.isArray(detail) || detail.length) && (!isRecord(detail) || Object.keys(detail).length)) {
            this.snapshot.diagnostics.push(redact(`${field}: ${JSON.stringify(detail)}`).slice(0, 16e3));
          }
        }
        const report = redact(JSON.stringify(result, null, 2));
        for (const line of report.slice(0, 16e3).split("\n")) this.log(line, settings.maxLogLines);
        if (report.length > 16e3) this.log("Final report display truncated; use the CLI for the full report.", settings.maxLogLines);
      }
      return result;
    } catch (error) {
      this.preflight.clear();
      this.snapshot.status = "failed";
      this.snapshot.stage = "Launch or execution failed";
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

// src/project-settings.ts
var import_obsidian2 = require("obsidian");
var text = (value) => typeof value === "string" ? value : "";
var zoteroKey = /^[A-Z0-9]{8}$/;
var workFields = [
  ["id", "Work ID", "A stable identifier such as draft-2026. Changing an ID registers a different work."],
  ["title", "Title", "Name shown in the personal works registry."],
  ["document_type", "Document type", "For example, manuscript, thesis, or report."],
  ["status", "Status", "For example, draft or submitted."],
  ["source_path", "Source file", "Path to the main LaTeX or PDF file, absolute or relative to the vault."],
  ["bibliography_path", "Bibliography file", "Optional path to a bibliography, under an authorized source folder."],
  ["macros_path", "LaTeX macros file", "Optional preamble or macro file defining the commands of a LaTeX chapter registered on its own, so summaries use standard notation."]
];
var shownLiterature = 50;
var keyList = (value) => {
  const keys = value.split(/[\s,]+/).map((key) => key.trim()).filter(Boolean);
  const invalid = keys.find((key) => !zoteroKey.test(key));
  if (invalid) throw new Error(`${invalid} is not a Zotero item key. Enter 8-character keys such as ABCD1234, one per line.`);
  return keys;
};
var ProjectSettingsModal = class extends import_obsidian2.Modal {
  constructor(app, report, browse, save, loadLiterature) {
    super(app);
    this.report = report;
    this.browse = browse;
    this.save = save;
    this.loadLiterature = loadLiterature;
    this.busy = false;
    this.closed = false;
    // Works whose section the user collapsed; the others open, as new works should.
    this.collapsed = /* @__PURE__ */ new WeakSet();
    this.selected = /* @__PURE__ */ new Set();
    this.otherKeys = "";
    this.skipped = /* @__PURE__ */ new Set();
    this.otherSkip = "";
    this.filter = "";
    this.literatureStatus = "";
    this.zotero = isRecord(report.zotero) ? { ...report.zotero } : {};
    this.library = text(this.zotero.library);
    this.catalog = report;
    this.works = Array.isArray(report.works) ? report.works.filter(isRecord).map((work) => ({ ...work })) : [];
    this.savedWorks = new Set(this.works);
    this.roots = Array.isArray(report.source_roots) ? report.source_roots.map(text).join("\n") : "";
    this.literature = Array.isArray(report.literature) ? report.literature.filter(isRecord) : [];
    if (typeof report.review_summaries === "boolean") this.reviewSummaries = report.review_summaries;
    if (isRecord(report.ocr)) this.ocr = { ...report.ocr, dpi: String(report.ocr.dpi ?? ""), timeout_seconds: String(report.ocr.timeout_seconds ?? "") };
    if (Array.isArray(report.summary_only)) {
      this.originalSummary = report.summary_only.map(text).filter(Boolean);
      const known = new Set(this.literature.map((row) => text(row.key)));
      this.selected = new Set(this.originalSummary.filter((key) => known.has(key)));
      this.otherKeys = this.originalSummary.filter((key) => !known.has(key)).join("\n");
      if (Array.isArray(report.skip)) {
        this.originalSkip = report.skip.map(text).filter(Boolean);
        this.skipped = new Set(this.originalSkip.filter((key) => known.has(key)));
        this.otherSkip = this.originalSkip.filter((key) => !known.has(key)).join("\n");
      }
    }
  }
  onOpen() {
    this.render();
    if (this.loadLiterature && this.originalSummary && zoteroKey.test(text(this.zotero.collection_key))) {
      const load = this.loadLiterature;
      this.literatureStatus = "Reading the items of the Zotero collection\u2026";
      void this.run(async () => {
        const report = await load();
        this.literatureStatus = "";
        if (report) this.useLiterature(report);
      });
    }
  }
  /** Shows a newly read list; choices for items outside it move to the key list, so none is lost. */
  useLiterature(report) {
    if (!Array.isArray(report.literature)) return;
    this.literature = report.literature.filter(isRecord);
    const known = new Set(this.literature.map((row) => text(row.key)));
    const regroup = (chosen, otherText) => {
      const other = otherText.split(/[\s,]+/).filter(Boolean);
      for (const key of [...chosen]) if (!known.has(key)) {
        chosen.delete(key);
        other.push(key);
      }
      for (const key of other) if (known.has(key)) chosen.add(key);
      return [...new Set(other.filter((key) => !known.has(key)))].join("\n");
    };
    this.otherKeys = regroup(this.selected, this.otherKeys);
    this.otherSkip = regroup(this.skipped, this.otherSkip);
    for (const key of this.skipped) this.selected.delete(key);
    this.literatureStatus = report.literature_source === "sync" && typeof report.literature_error === "string" ? `Could not read the Zotero collection (${redact(report.literature_error)}). Showing the literature of the last sync.` : "";
  }
  onClose() {
    this.closed = true;
    this.contentEl.empty();
  }
  render() {
    keepScroll(this.contentEl, () => this.build());
  }
  build() {
    const el = this.contentEl;
    el.empty();
    const locked = this.report.collection_locked === true;
    el.createEl("h2", { text: "Research Vault project setup" });
    el.createEl("h3", { text: "Zotero collection" });
    if (this.report.collection_needs_repair === true) {
      el.createEl("p", { text: "The current configuration differs from this vault\u2019s saved collection. Select its original library, collection, and subcollection setting to restore access." });
    }
    new import_obsidian2.Setting(el).setName("Library").setDesc(locked ? "This initialized vault is tied to its Zotero library and collection. Use a separate vault for a different collection." : "Open Zotero with its local API enabled. Use users/0 for My Library, or groups/<id> for a group library.").addText((input) => input.setValue(this.library).setDisabled(locked || this.busy).onChange((value) => {
      this.library = value.trim();
    })).addButton((button) => button.setButtonText("Load collections").setDisabled(this.busy).onClick(async () => {
      await this.run(async () => {
        const report = await this.browse(this.library);
        if (report) this.catalog = report;
      });
    }));
    const choices = Array.isArray(this.catalog.collections) ? this.catalog.collections.filter(isRecord) : [];
    const key = text(this.zotero.collection_key);
    const selected = zoteroKey.test(key) ? key : "";
    const sameLibrary = this.catalog.collection_library === this.zotero.library;
    new import_obsidian2.Setting(el).setName("Collection").setDesc("Collections are shown with their parent folders and Zotero keys.").addDropdown((input) => {
      input.addOption("", "Choose a collection");
      if (sameLibrary && selected && !choices.some((row) => row.key === selected)) input.addOption(selected, selected);
      for (const row of choices) input.addOption(text(row.key), `${text(row.name)} (${text(row.key)})`);
      input.setValue(sameLibrary ? selected : "").setDisabled(locked || this.busy || !choices.length).onChange((value) => {
        this.zotero.collection_key = value;
        this.zotero.library = this.catalog.collection_library;
        this.library = text(this.zotero.library);
      });
    });
    if (typeof this.catalog.collection_error === "string") el.createEl("p", { text: redact(this.catalog.collection_error) });
    new import_obsidian2.Setting(el).setName("Include subcollections").addToggle((input) => input.setValue(this.zotero.include_subcollections === true).setDisabled(locked || this.busy).onChange((value) => {
      this.zotero.include_subcollections = value;
    }));
    if (this.reviewSummaries !== void 0) {
      el.createEl("h3", { text: "Summaries" });
      new import_obsidian2.Setting(el).setName("Review every summary").setDesc("Each new summary waits in Reviews \u2192 Summaries and enters its note, and from there concepts and links, only when you approve and apply it. When off, only summaries with quotes that could not be found on their cited pages wait. A summary already in a note is never replaced without your approval.").addToggle((input) => input.setValue(this.reviewSummaries === true).setDisabled(this.busy).onChange((value) => {
        this.reviewSummaries = value;
      }));
    }
    if (this.originalSummary) this.buildProcessing(el);
    if (this.ocr) this.buildOcr(el, this.ocr);
    el.createEl("h3", { text: "Personal works" });
    new import_obsidian2.Setting(el).setName("Authorized source folders").setDesc("One folder per line. Add the folders that contain originals, LaTeX includes, and bibliographies.").addTextArea((input) => input.setValue(this.roots).setDisabled(this.busy).onChange((value) => {
      this.roots = value;
    }));
    for (const [index, work] of this.works.entries()) {
      const group = el.createEl("details");
      group.open = !this.collapsed.has(work);
      group.addEventListener("toggle", () => {
        if (group.open) this.collapsed.delete(work);
        else this.collapsed.add(work);
      });
      group.createEl("summary", { text: text(work.title) || `Work ${index + 1}` });
      for (const [field, label, description] of workFields) {
        new import_obsidian2.Setting(group).setName(label).setDesc(description).addText((input) => input.setValue(text(work[field])).setDisabled(this.busy || field === "id" && this.savedWorks.has(work)).onChange((value) => {
          work[field] = value.trim();
        }));
      }
      new import_obsidian2.Setting(group).setName("Source format").addDropdown((input) => input.addOption("latex", "LaTeX").addOption("pdf", "PDF").setValue(text(work.source_type)).setDisabled(this.busy).onChange((value) => {
        work.source_type = value;
      }));
      new import_obsidian2.Setting(group).setName("Remove registration").setDesc("Stops future sync of this work and keeps existing notes and files.").addButton((button) => button.setButtonText("Remove work").setDisabled(this.busy).onClick(() => {
        this.works.splice(index, 1);
        this.render();
      }));
    }
    new import_obsidian2.Setting(el).addButton((button) => button.setButtonText("Add work").setDisabled(this.busy).onClick(() => {
      this.works.push({ id: "", title: "", document_type: "manuscript", status: "draft", source_type: "latex", source_path: "" });
      this.render();
    }));
    new import_obsidian2.Setting(el.createDiv({ cls: "research-vault-modal-footer" })).addButton((button) => button.setButtonText("Save without collection").setDisabled(this.busy).onClick(() => this.persist(false))).addButton((button) => button.setButtonText("Save project settings").setCta().setDisabled(this.busy).onClick(() => this.persist(true)));
  }
  buildProcessing(el) {
    el.createEl("h3", { text: "Literature processing" });
    el.createEl("p", { text: "Summary only is for books and long reviews: the item gets one quick overview of its opening pages, and no concept extraction or proposed links. Link it by hand from your own notes. The save buttons at the bottom save these choices. They apply at the next Summarize, which drafts a new summary only for the items you switched; each draft replaces the old summary only when you approve it." });
    if (this.originalSkip) el.createEl("p", { text: "Skip leaves an item out, as if it were not in the collection: it is not read and gets no note. An item that already has a note gets a removal review at the next Summarize; nothing is deleted unless you approve that." });
    const tag = text(this.report.summary_only_tag);
    if (tag) el.createEl("p", { text: `Items tagged ${tag} in Zotero are always summary-only${this.originalSkip ? " unless skipped" : ""}. Remove the tag in Zotero to analyze one in full.` });
    if (this.literatureStatus) el.createEl("p", { text: this.literatureStatus });
    if (this.literature.length) {
      new import_obsidian2.Setting(el).setName("Filter").setDesc("Search by title, author, year or key.").addText((input) => input.setPlaceholder("Filter literature").setValue(this.filter).onChange((value) => {
        this.filter = value;
        this.buildLiterature(list);
      }));
      const list = el.createDiv();
      this.buildLiterature(list);
    } else {
      el.createEl("p", { text: "No literature to choose from yet. Choose a Zotero collection and reopen this window, or enter parent item keys below." });
    }
    new import_obsidian2.Setting(el).setName("Other summary-only keys").setDesc("One Zotero parent item key per line, for items not listed above, such as ones not synchronized yet.").addTextArea((input) => input.setValue(this.otherKeys).setDisabled(this.busy).onChange((value) => {
      this.otherKeys = value;
    }));
    if (this.originalSkip) {
      new import_obsidian2.Setting(el).setName("Other skipped keys").setDesc("One Zotero parent item key per line, for items to skip that are not listed above.").addTextArea((input) => input.setValue(this.otherSkip).setDisabled(this.busy).onChange((value) => {
        this.otherSkip = value;
      }));
    }
  }
  buildOcr(el, ocr) {
    el.createEl("h3", { text: "OCR for scanned pages" });
    el.createEl("p", { text: "Reads pages without extractable text, such as scanned books, with Tesseract on this computer. Nothing is uploaded. Recognized text is marked unverified in the notes, and figures are not interpreted. Summaries already in notes are not redone automatically: use Re-summarize\u2026 on the items listed below to read them again with OCR." });
    const check = isRecord(this.report.ocr_check) ? this.report.ocr_check : {};
    const languages = Array.isArray(check.languages) ? check.languages.map(text) : [];
    el.createEl("p", { text: typeof check.error === "string" ? `Tesseract cannot be used: ${redact(check.error)}. Install it, or enter its path below.` : `Tesseract found at ${text(check.executable)}. Installed languages: ${languages.join(", ") || "none"}.` });
    const documents = Array.isArray(this.report.ocr_documents) ? this.report.ocr_documents.filter(isRecord) : [];
    if (documents.length) {
      el.createEl("p", { text: "Items whose last processing had pages without text, or OCR-read pages:" });
      const list = el.createEl("ul");
      for (const row of documents) {
        const missing = Number(row.missing_pages) || 0, recognized = Number(row.ocr_pages) || 0;
        const counts = [missing ? `${missing} ${missing === 1 ? "page" : "pages"} without text` : "", recognized ? `${recognized} read by OCR` : ""].filter(Boolean).join(", ");
        list.createEl("li", { text: `${text(row.title)} (${text(row.key)}): ${counts}` });
      }
    } else {
      el.createEl("p", { text: "No processed item has pages without text." });
    }
    new import_obsidian2.Setting(el).setName("Use OCR").setDesc("OCR runs only on pages without enough native text. A long scanned book can take many minutes on its first sync; the result is cached.").addToggle((input) => input.setValue(ocr.enabled === true).setDisabled(this.busy).onChange((value) => {
      ocr.enabled = value;
    }));
    new import_obsidian2.Setting(el).setName("Languages").setDesc(`Tesseract language codes; join several with +, such as eng+ita.${languages.length ? ` Installed: ${languages.join(", ")}.` : ""}`).addText((input) => input.setValue(text(ocr.language)).setDisabled(this.busy).onChange((value) => {
      ocr.language = value.trim();
    }));
    new import_obsidian2.Setting(el).setName("Tesseract executable").setDesc("A command on PATH or a path to the executable, without arguments.").addText((input) => input.setValue(text(ocr.executable)).setDisabled(this.busy).onChange((value) => {
      ocr.executable = value.trim();
    }));
    new import_obsidian2.Setting(el).setName("Resolution (DPI)").setDesc("Up to 600. Higher can read small print better and takes longer.").addText((input) => input.setValue(text(ocr.dpi)).setDisabled(this.busy).onChange((value) => {
      ocr.dpi = value.trim();
    }));
    new import_obsidian2.Setting(el).setName("Time limit per page (seconds)").addText((input) => input.setValue(text(ocr.timeout_seconds)).setDisabled(this.busy).onChange((value) => {
      ocr.timeout_seconds = value.trim();
    }));
  }
  ocrRequest() {
    if (!this.ocr) return void 0;
    const number = (value, label, max) => {
      const parsed = Number(value);
      if (!Number.isInteger(parsed) || parsed <= 0 || max !== void 0 && parsed > max) {
        throw new Error(`${label} must be a whole number above 0${max !== void 0 ? ` and at most ${max}` : ""}.`);
      }
      return parsed;
    };
    return {
      enabled: this.ocr.enabled === true,
      executable: text(this.ocr.executable),
      language: text(this.ocr.language),
      dpi: number(this.ocr.dpi, "Resolution", 600),
      timeout_seconds: number(this.ocr.timeout_seconds, "Time limit per page")
    };
  }
  /** Rebuilds only the list, so typing in the filter keeps its focus. */
  buildLiterature(list) {
    list.empty();
    const query = this.filter.trim().toLocaleLowerCase();
    const choice = (row) => this.skipped.has(text(row.key)) ? "skip" : row.tagged === true || this.selected.has(text(row.key)) ? "summary" : "full";
    const matches = this.literature.filter((row) => !query || [row.title, row.byline, row.key].map(text).join(" ").toLocaleLowerCase().includes(query));
    const shown = [...matches.filter((row) => choice(row) !== "full"), ...matches.filter((row) => choice(row) === "full")].slice(0, shownLiterature);
    for (const row of shown) {
      const key = text(row.key), tagged = row.tagged === true;
      const current = row.processed_as === "summary_only" ? "currently summary-only" : row.processed_as === "full" ? "currently analyzed in full" : "not processed yet";
      const description = [text(row.byline), key, tagged ? "tagged in Zotero" : "", current].filter(Boolean).join(" \xB7 ");
      new import_obsidian2.Setting(list).setName(text(row.title) || key).setDesc(description).addDropdown((input) => {
        if (!tagged) input.addOption("full", "Analyze in full");
        input.addOption("summary", tagged ? "Summary only (tagged)" : "Summary only");
        if (this.originalSkip) input.addOption("skip", "Skip");
        input.setValue(choice(row)).setDisabled(this.busy || tagged && !this.originalSkip).onChange((value) => {
          this.selected.delete(key);
          this.skipped.delete(key);
          if (value === "summary" && !tagged) this.selected.add(key);
          if (value === "skip") this.skipped.add(key);
        });
      });
    }
    if (!matches.length) list.createEl("p", { text: "No literature matches the filter." });
    else if (matches.length > shown.length) list.createEl("p", { text: `Showing ${shown.length} of ${matches.length} items. Type in the filter to find others.` });
  }
  /** Keeps the saved order, so an unchanged selection does not rewrite config.yaml. */
  summaryOnly() {
    if (!this.originalSummary) return void 0;
    const wanted = /* @__PURE__ */ new Set([...this.selected, ...keyList(this.otherKeys)]);
    return [.../* @__PURE__ */ new Set([...this.originalSummary.filter((key) => wanted.has(key)), ...wanted])];
  }
  skipList() {
    if (!this.originalSkip) return void 0;
    const wanted = /* @__PURE__ */ new Set([...this.skipped, ...keyList(this.otherSkip)]);
    return [.../* @__PURE__ */ new Set([...this.originalSkip.filter((key) => wanted.has(key)), ...wanted])];
  }
  async persist(includeCollection) {
    if (includeCollection) {
      if (this.library !== this.zotero.library || !zoteroKey.test(text(this.zotero.collection_key))) {
        new import_obsidian2.Notice("Choose a Zotero collection, or use Save without collection to save the other settings.");
        return;
      }
    }
    await this.run(async () => {
      const summaryOnly = this.summaryOnly();
      const skip = this.skipList();
      const ocr = this.ocrRequest();
      const processed = (skip ?? []).filter((key) => !this.originalSkip?.includes(key)).map((key) => this.literature.find((row) => text(row.key) === key)).filter((row) => row !== void 0 && (row.processed_as === "full" || row.processed_as === "summary_only"));
      if (processed.length && !await new SkipConfirmModal(this.app, processed).ask()) {
        new import_obsidian2.Notice("Nothing was saved.");
        return;
      }
      const request = {
        plan_token: this.report.plan_token,
        ...includeCollection ? { zotero: this.zotero } : {},
        source_roots: this.roots.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
        works: this.works,
        ...summaryOnly ? { summary_only: summaryOnly } : {},
        ...skip ? { skip } : {},
        ...ocr ? { ocr } : {},
        ...this.reviewSummaries !== void 0 ? { review_summaries: this.reviewSummaries } : {}
      };
      let result = await this.save(request);
      if (result && Array.isArray(result.confirm_summary_only)) {
        const papers = result.confirm_summary_only.filter(isRecord);
        if (!await new SummaryOnlyConfirmModal(this.app, papers).ask()) {
          new import_obsidian2.Notice("Nothing was saved.");
          return;
        }
        result = await this.save({ ...request, confirm_summary_only: papers.map((paper) => text(paper.key)) });
      }
      if (!result || result.saved === false) return;
      this.report = { ...this.report, ...result };
      this.savedWorks = new Set(this.works);
      if (summaryOnly) this.originalSummary = summaryOnly;
      if (skip) this.originalSkip = skip;
      new import_obsidian2.Notice(includeCollection ? "Research Vault project settings saved." : "Saved. The Zotero collection was not changed.");
      if (includeCollection) this.close();
    });
  }
  async run(operation) {
    if (this.busy) return;
    this.busy = true;
    this.render();
    try {
      await operation();
    } catch (error) {
      new import_obsidian2.Notice(redact(String(error)).slice(0, 500));
    } finally {
      this.busy = false;
      if (!this.closed) this.render();
    }
  }
};
var plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
var SummaryOnlyConfirmModal = class extends import_obsidian2.Modal {
  constructor(app, papers) {
    super(app);
    this.papers = papers;
  }
  ask() {
    return new Promise((resolve) => {
      this.answer = resolve;
      this.open();
    });
  }
  onOpen() {
    const el = this.contentEl;
    el.createEl("h2", { text: `Switch ${plural(this.papers.length, "analyzed paper", "analyzed papers")} to summary-only?` });
    el.createEl("p", { text: "These papers were already analyzed in full. At the next Summarize, each one gets a short overview of its opening pages as a draft for your review. Once you approve and apply it, the paper:" });
    const effects = el.createEl("ul");
    for (const effect of [
      "has the overview in place of its detailed summary, including any edits you made to it;",
      "leaves the concept graph: it gets no new link proposals, and its existing links are no longer re-checked;",
      "stops contributing concepts to the index used to match new literature. Concept notes already in the vault stay."
    ]) effects.createEl("li", { text: effect });
    el.createEl("p", { text: "No link is deleted. Links from your notes, approved relationships in its note and reviews awaiting your decision stay as they are. Switching back later analyzes the paper in full again." });
    for (const paper of this.papers) {
      el.createEl("h3", { text: `${text(paper.title)} (${text(paper.key)})` });
      const incoming = Array.isArray(paper.incoming) ? paper.incoming.map(text) : [];
      const concepts = Array.isArray(paper.concepts) ? paper.concepts.map(text).filter(Boolean) : [];
      const names = (items) => items.slice(0, 5).join(", ") + (items.length > 5 ? `, and ${items.length - 5} more` : "");
      const facts = el.createEl("ul");
      facts.createEl("li", { text: incoming.length ? `${plural(incoming.length, "note links", "notes link")} to it: ${names(incoming)}` : "No other note links to it." });
      facts.createEl("li", { text: `${plural(Number(paper.approved_links) || 0, "approved relationship", "approved relationships")} in its note.` });
      facts.createEl("li", { text: `${plural(Number(paper.pending_links) || 0, "link review", "link reviews")} awaiting your decision.` });
      facts.createEl("li", { text: concepts.length ? `Concepts found only in this paper: ${names(concepts)}.` : "No concept was found only in this paper." });
    }
    new import_obsidian2.Setting(el.createDiv({ cls: "research-vault-modal-footer" })).addButton((button) => button.setButtonText("Cancel").onClick(() => this.close())).addButton((button) => button.setButtonText("Switch to summary-only").setWarning().onClick(() => {
      this.finish(true);
      this.close();
    }));
  }
  onClose() {
    this.contentEl.empty();
    this.finish(false);
  }
  finish(confirmed) {
    this.answer?.(confirmed);
    this.answer = void 0;
  }
};
var SkipConfirmModal = class extends import_obsidian2.Modal {
  constructor(app, papers) {
    super(app);
    this.papers = papers;
  }
  ask() {
    return new Promise((resolve) => {
      this.answer = resolve;
      this.open();
    });
  }
  onOpen() {
    const el = this.contentEl;
    el.createEl("h2", { text: `Skip ${plural(this.papers.length, "paper that has a note", "papers that have notes")}?` });
    el.createEl("p", { text: "At the next Summarize each one is treated as removed from the collection: its note is no longer updated, and a removal review asks you whether to keep, flag or delete it. Nothing is deleted unless you approve that. If you stop skipping a paper before deciding, its removal no longer applies." });
    const list = el.createEl("ul");
    for (const paper of this.papers) list.createEl("li", { text: `${text(paper.title)} (${text(paper.key)})` });
    new import_obsidian2.Setting(el.createDiv({ cls: "research-vault-modal-footer" })).addButton((button) => button.setButtonText("Cancel").onClick(() => this.close())).addButton((button) => button.setButtonText("Skip").setWarning().onClick(() => {
      this.finish(true);
      this.close();
    }));
  }
  onClose() {
    this.contentEl.empty();
    this.finish(false);
  }
  finish(confirmed) {
    this.answer?.(confirmed);
    this.answer = void 0;
  }
};

// src/review-center.ts
var import_obsidian3 = require("obsidian");
var REVIEW_VIEW = "research-vault-reviews";
var TABS = [
  {
    id: "summaries",
    kinds: ["claim"],
    label: "Summaries",
    hint: "Summary drafts rewrite literature and manuscript notes. Settle them first, so links that quote those notes stay valid."
  },
  {
    id: "concepts",
    kinds: ["consolidation"],
    label: "Concepts",
    hint: "Merge or separate similar concepts before approving the links that would create them. A merge done now needs no redirect notes."
  },
  {
    id: "links",
    kinds: ["link"],
    label: "Links",
    hint: "Links are grouped by concept. Approve or reject each relationship once its concept is settled."
  },
  {
    id: "revisions",
    kinds: ["revision"],
    label: "Revisions",
    hint: "Edit notes last: an edit makes pending reviews that quote the note stale. Mark a revision done once handled, apply its rewrite, or dismiss it."
  },
  {
    id: "removals",
    kinds: ["removal"],
    label: "Removals",
    hint: "Papers that left the collection. Decide each one in its review note."
  }
];
var AGENT_CHOICES = ["draft", "redraft"];
var text2 = (value) => typeof value === "string" ? value : "";
var records = (value) => Array.isArray(value) ? value.filter(isRecord) : [];
var STATES = {
  "ready": "Ready to apply",
  "needs-review": "Awaiting your decision",
  "needs-revalidation": "Needs refresh",
  "blocked": "Blocked",
  "possible-duplicate": "Possible duplicate concept"
};
function tabCounts(report) {
  const items = records(report.items);
  const counts = {};
  for (const tab of TABS) counts[tab.id] = items.filter((item) => tab.kinds.includes(text2(item.kind))).length;
  counts.concepts += records(report.concept_candidates).length;
  return counts;
}
function suggestedTab(report) {
  const counts = tabCounts(report);
  return TABS.find((tab) => counts[tab.id] > 0)?.id ?? "summaries";
}
function choiceOptions(item) {
  const kind = text2(item.kind), summary = isRecord(item.summary) ? item.summary : {};
  if (kind === "removal") return [];
  const options = [["", "Decide later"]];
  if (kind === "revision") {
    options.push(["done", "Done: I handled it"], ["dismiss", "Dismiss"]);
    if (summary.editable === true) {
      if (isRecord(summary.draft)) options.push(["rewrite", "Apply the rewrite"], ["redraft", "Draft a new rewrite (agent)"]);
      else options.push(["draft", "Draft a rewrite (agent)"]);
    }
  } else {
    options.push(["approve", item.decision === "approved" ? "Approve and apply" : "Approve"], ["reject", "Reject"]);
    if (item.decision === "approved") options.push(["pending", "Back to pending"]);
  }
  if (item.state === "needs-revalidation" && item.refreshable === true) options.push(["refresh", "Refresh this review"]);
  return options;
}
function defaultChoices(report) {
  const choices = /* @__PURE__ */ new Map();
  for (const item of records(report.items)) {
    if (item.decision === "approved" && choiceOptions(item).some(([option]) => option === "approve")) choices.set(text2(item.id), { action: "approve" });
  }
  return choices;
}
function keptChoices(previous, report) {
  const choices = defaultChoices(report);
  const items = new Map(records(report.items).map((item) => [text2(item.id), item]));
  for (const [id, choice] of previous) {
    const item = items.get(id);
    if (!item || !choiceOptions(item).some(([option]) => option === choice.action)) continue;
    const draft = isRecord(item.summary) && isRecord(item.summary.draft) ? item.summary.draft : {};
    if (choice.action === "rewrite" && choice.token !== text2(draft.token)) continue;
    choices.set(id, choice);
  }
  return choices;
}
function buildRequest(choices, groups) {
  return {
    choices: [...choices].map(([id, choice]) => choice.action === "rewrite" ? { id, action: "rewrite", token: choice.token ?? "", replacements: choice.replacements ?? [] } : { id, action: choice.action }),
    consolidations: [...groups].map(([id, group]) => group === "separate" ? { id, separate: true } : { id, merge: group === "merge" })
  };
}
function agentCalls(choices, groups) {
  return [...choices.values()].filter((choice) => AGENT_CHOICES.includes(choice.action)).length + [...groups.values()].filter((group) => group !== "separate").length;
}
function conceptName(path3) {
  return path3.replace(/^Concepts\//, "").replace(/\.md$/, "");
}
var ReviewCenterView = class extends import_obsidian3.ItemView {
  constructor(leaf, host) {
    super(leaf);
    this.host = host;
    this.tab = "summaries";
    this.choices = /* @__PURE__ */ new Map();
    this.groups = /* @__PURE__ */ new Map();
    // The user's version of each rewrite's new passages by review and draft, kept across re-renders.
    this.replacements = /* @__PURE__ */ new Map();
    this.dropdowns = /* @__PURE__ */ new Map();
    this.tabButtons = /* @__PURE__ */ new Map();
    this.messages = [];
    this.working = false;
  }
  getViewType() {
    return REVIEW_VIEW;
  }
  getDisplayText() {
    return "Reviews";
  }
  getIcon() {
    return "list-checks";
  }
  async onOpen() {
    this.contentEl.addClass("research-vault-view");
    this.render(false);
  }
  async onClose() {
    this.contentEl.empty();
    this.host.closed();
  }
  /** Show a newly loaded report, on the given tab or the first with work. Choices
   * still offered stay chosen: reloading never discards decisions in progress. */
  show(report, tab) {
    const first = !this.report;
    this.choices = this.report ? keptChoices(this.choices, report) : defaultChoices(report);
    const candidates = new Set(records(report.concept_candidates).map((group) => text2(group.id)));
    for (const id of [...this.groups.keys()]) if (!candidates.has(id)) this.groups.delete(id);
    this.report = report;
    const changed = first || tab !== void 0 && tab !== this.tab;
    if (first || tab) this.tab = tab ?? suggestedTab(report);
    this.render(!changed);
  }
  /** Open a note; with lines, scroll to them and select them when the note is in the editor. */
  openFile(file, lines) {
    const target = this.app.vault.getAbstractFileByPath(file);
    if (!(target instanceof import_obsidian3.TFile)) {
      new import_obsidian3.Notice(`${file} is not in this vault.`);
      return;
    }
    const leaf = this.app.workspace.getLeaf(false);
    if (!lines) {
      void leaf.openFile(target);
      return;
    }
    const [first, last] = [lines[0] - 1, (lines[1] ?? lines[0]) - 1];
    void leaf.openFile(target, { eState: { line: first } }).then(() => {
      const view = leaf.view;
      if (!(view instanceof import_obsidian3.MarkdownView) || view.getMode() !== "source") return;
      const editor = view.editor;
      if (last >= editor.lineCount()) return;
      const from = { line: first, ch: 0 }, to = { line: last, ch: editor.getLine(last).length };
      editor.setSelection(from, to);
      editor.scrollIntoView({ from, to }, true);
    });
  }
  /** After a batch ran: its choices are done, so every choice starts afresh. */
  reset(report) {
    this.report = report;
    this.choices = defaultChoices(report);
    this.groups.clear();
    this.replacements.clear();
  }
  /** Load the reviews again, for example after editing a note they quote. */
  async reload() {
    if (this.host.busy()) {
      new import_obsidian3.Notice("A Research Vault command is already running.");
      return;
    }
    const report = await this.host.load();
    if (report) this.show(report);
  }
  /** Rebuild the pane; keep the scroll position unless the list itself changes (tab switch).
   * Choosing never rebuilds: it only updates the tab counts and the Apply bar. */
  render(keep = true) {
    if (keep) {
      keepScroll(this.contentEl, () => this.build(this.contentEl));
      return;
    }
    this.build(this.contentEl);
    this.contentEl.scrollTop = 0;
  }
  tabLabel(index) {
    const report = this.report ?? {};
    const tab = TABS[index], counts = tabCounts(report), chosen = this.chosenIn(tab.id);
    const next = suggestedTab(report);
    return `${index + 1}. ${tab.label} (${counts[tab.id]})${chosen ? ` \xB7 ${chosen} chosen` : ""}${tab.id === next && counts[tab.id] ? " \xB7 next" : ""}`;
  }
  /** Reflect a changed choice without touching the list, so the scroll position stays. */
  updateChrome() {
    TABS.forEach((tab, index) => this.tabButtons.get(tab.id)?.setText(this.tabLabel(index)));
    this.renderFooter();
  }
  build(el) {
    el.empty();
    this.dropdowns.clear();
    el.createEl("h2", { text: "Reviews" });
    const report = this.report;
    if (!report) {
      el.createEl("p", { text: "Reviews are not loaded yet.", cls: "setting-item-description" });
      new import_obsidian3.Setting(el).addButton((button) => button.setButtonText("Load reviews").setCta().onClick(() => {
        void this.reload();
      }));
      return;
    }
    el.createEl("p", { text: "Choose what to do with each review, in any tab, then press Apply choices: everything runs together. Suggested order: Summaries, Concepts, Links, Revisions. Notes open in the pane beside this one.", cls: "setting-item-description" });
    for (const message of this.messages) el.createEl("p", { text: message, cls: "research-vault-review-message" });
    const bar = el.createDiv({ cls: "research-vault-tabs" });
    this.tabButtons.clear();
    TABS.forEach((tab, index) => {
      const button = bar.createEl("button", { text: this.tabLabel(index), cls: tab.id === this.tab ? "mod-cta" : "" });
      button.addEventListener("click", () => {
        this.tab = tab.id;
        this.render(false);
      });
      this.tabButtons.set(tab.id, button);
    });
    const current = TABS.find((tab) => tab.id === this.tab) ?? TABS[0];
    el.createEl("p", { text: current.hint });
    const body = el.createDiv({ cls: "research-vault-review-list" });
    if (current.id === "concepts") this.renderConcepts(body, report);
    const items = records(report.items).filter((item) => current.kinds.includes(text2(item.kind)));
    if (current.id === "links") this.renderLinks(body, items);
    else for (const item of items) this.renderItem(body, item);
    if (!items.length && !(current.id === "concepts" && records(report.concept_candidates).length)) {
      body.createEl("p", { text: "Nothing to review here." });
    }
    this.footer = el.createDiv({ cls: "research-vault-review-footer" });
    this.renderFooter();
  }
  chosenIn(tab) {
    const kinds = TABS.find((t) => t.id === tab)?.kinds ?? [];
    const ids = new Set(records(this.report?.items).filter((item) => kinds.includes(text2(item.kind))).map((item) => text2(item.id)));
    return [...this.choices.keys()].filter((id) => ids.has(id)).length + (tab === "concepts" ? this.groups.size : 0);
  }
  renderFooter() {
    const footer = this.footer;
    if (footer) keepScroll(footer, () => this.buildFooter(footer));
  }
  buildFooter(footer) {
    footer.empty();
    const total = this.choices.size + this.groups.size;
    const calls = agentCalls(this.choices, this.groups);
    footer.createEl("p", { text: total ? `${total} ${total === 1 ? "choice" : "choices"}${calls ? `, ${calls} of them ${calls === 1 ? "runs" : "run"} an agent` : ""}.` : "No choices yet." });
    new import_obsidian3.Setting(footer).addButton((button) => button.setButtonText("Close").onClick(() => this.leaf.detach())).addButton((button) => button.setButtonText("Reload").setDisabled(this.working).onClick(() => {
      void this.reload();
    })).addButton((button) => button.setButtonText(this.working ? "Working\u2026" : "Apply choices").setCta().setDisabled(this.working || !total).onClick(() => {
      if (calls) {
        this.host.confirm(
          "Apply choices",
          `${calls} of your choices run an agent (one LLM call each). Drafts and merges appear in this pane for you to review; nothing they produce is written until you apply it.`,
          () => {
            void this.submit();
          },
          "Apply choices"
        );
      } else void this.submit();
    }));
  }
  async submit() {
    if (this.working) return;
    if (this.host.busy()) {
      new import_obsidian3.Notice("A Research Vault command is already running.");
      return;
    }
    this.working = true;
    this.messages = [];
    this.renderFooter();
    try {
      const result = await this.host.submit(buildRequest(this.choices, this.groups));
      if (!result) return;
      const results = records(result.results);
      const failed = results.filter((r) => r.ok !== true);
      this.messages = failed.map((r) => `Not done (${text2(r.action)}): ${text2(r.error)}`);
      for (const r of results) {
        if (isRecord(r.result) && typeof r.result.message === "string") this.messages.push(r.result.message);
      }
      new import_obsidian3.Notice(`${results.length - failed.length} of ${results.length} choices done.`);
      if (isRecord(result.readiness)) this.reset(result.readiness);
      const preview = isRecord(result.preview) ? result.preview : void 0;
      if (preview && Array.isArray(preview.selected_ids) && preview.selected_ids.length) {
        this.host.applyPreview(preview, () => {
          void this.reload();
        });
      }
    } finally {
      this.working = false;
      this.render();
    }
  }
  choose(id, action, item) {
    if (!action) {
      this.choices.delete(id);
      return;
    }
    if (action === "rewrite" && item) {
      const draft = isRecord(item.summary) && isRecord(item.summary.draft) ? item.summary.draft : {};
      this.choices.set(id, { action, token: text2(draft.token), replacements: this.replacementsFor(id, draft) });
    } else this.choices.set(id, { action });
  }
  replacementsFor(id, draft) {
    const key = `${id}:${text2(draft.token)}`;
    if (!this.replacements.has(key)) this.replacements.set(key, records(draft.edits).map((edit) => text2(edit.replacement)));
    return this.replacements.get(key);
  }
  choiceControl(setting, item) {
    const id = text2(item.id);
    const options = choiceOptions(item);
    if (!options.length) return;
    setting.addDropdown((dropdown) => {
      for (const [value, label] of options) dropdown.addOption(value, label);
      dropdown.setValue(this.choices.get(id)?.action ?? "");
      dropdown.onChange((value) => {
        this.choose(id, value, item);
        this.updateChrome();
      });
      this.dropdowns.set(id, dropdown);
    });
  }
  renderConcepts(el, report) {
    for (const group of records(report.concept_candidates)) {
      const id = text2(group.id);
      const row = el.createDiv({ cls: "research-vault-review" });
      row.createEl("h4", { text: "Similar concepts" });
      row.createEl("p", { text: text2(group.reason) });
      for (const member of records(group.members)) row.createEl("p", { text: `\u2022 ${text2(member.path)}` });
      new import_obsidian3.Setting(row).setName("Choice").addDropdown((dropdown) => {
        dropdown.addOption("", "Decide later");
        if (records(group.members).length > 1) dropdown.addOption("separate", "Keep separate: they are different (no agent)");
        dropdown.addOption("merge", "Merge: the agent drafts the merged concept");
        dropdown.addOption("compare", "Let the agent compare them");
        dropdown.setValue(this.groups.get(id) ?? "");
        dropdown.onChange((value) => {
          if (value === "separate" || value === "merge" || value === "compare") this.groups.set(id, value);
          else this.groups.delete(id);
          this.updateChrome();
        });
      });
    }
    const catalog = records(report.concept_catalog);
    if (catalog.length) {
      new import_obsidian3.Setting(el).setName("Concepts with different names").setDesc("Select concepts the name-based search did not group.").addButton((button) => button.setButtonText("Choose concepts").onClick(() => this.host.compare(catalog, "concepts")));
    }
  }
  /** One card per concept, with each proposed relationship to it. */
  renderLinks(el, items) {
    const groups = /* @__PURE__ */ new Map();
    for (const item of items) {
      const target = isRecord(item.summary) ? text2(item.summary.target) : "";
      groups.set(target, [...groups.get(target) ?? [], item]);
    }
    for (const [target, members] of groups) {
      const card = el.createDiv({ cls: "research-vault-review" });
      card.createEl("h4", { text: conceptName(target) || "Link" });
      const concept = members.map((m) => isRecord(m.summary) ? m.summary.new_concept : void 0).find(isRecord);
      if (concept) card.createEl("p", { text: `New concept "${text2(concept.title)}": ${text2(concept.body)}` });
      if (members.length > 1) {
        new import_obsidian3.Setting(card).setName(`All ${members.length} relationships`).addDropdown((dropdown) => {
          dropdown.addOption("", "Choose for each").addOption("approve", "Approve all").addOption("reject", "Reject all");
          dropdown.onChange((value) => {
            for (const member of members) {
              if (value && choiceOptions(member).some(([option]) => option === value)) {
                this.choose(text2(member.id), value);
                this.dropdowns.get(text2(member.id))?.setValue(value);
              }
            }
            this.updateChrome();
          });
        });
      }
      for (const member of members) {
        const summary = isRecord(member.summary) ? member.summary : {};
        const row = card.createDiv({ cls: "research-vault-review-row" });
        const setting = new import_obsidian3.Setting(row).setName(`${text2(summary.source)} \u2192 ${text2(summary.relationship)}`).setDesc(`${STATES[text2(member.state)] ?? text2(member.state)}${member.decision === "approved" ? " \xB7 approved" : ""}. ${text2(summary.justification)}`);
        this.differences(row, member);
        setting.addButton((button) => button.setButtonText("Open note").onClick(() => this.openFile(text2(member.path))));
        this.choiceControl(setting, member);
      }
    }
  }
  differences(row, item) {
    const differences = records(item.differences);
    if (!differences.length) return;
    const details = row.createEl("details");
    details.createEl("summary", { text: `${STATES[text2(item.state)] ?? ""}: ${text2(item.reason)}` });
    for (const difference of differences) {
      const diff = text2(difference.diff) || text2(difference.reason);
      details.createEl("pre", { text: `${text2(difference.note)}
${diff.slice(0, 16e3)}`, cls: "research-vault-diagnostic" });
    }
  }
  renderItem(el, item) {
    const kind = text2(item.kind), summary = isRecord(item.summary) ? item.summary : {};
    const row = el.createDiv({ cls: "research-vault-review" });
    row.createEl("h4", { text: heading(kind, summary, text2(item.path)) });
    row.createEl("p", { text: `${STATES[text2(item.state)] ?? text2(item.state)}${item.decision === "approved" ? " \xB7 approved" : ""}. ${text2(item.reason)}`, cls: "setting-item-description" });
    describe(row, kind, summary);
    this.differences(row, item);
    if (kind === "revision") {
      this.renderLocations(row, summary);
      this.renderRewrite(row, item, summary);
    }
    const controls = new import_obsidian3.Setting(row);
    controls.addButton((button) => button.setButtonText("Open review").onClick(() => this.openFile(text2(item.path))));
    if (kind === "revision") {
      controls.addButton((button) => button.setButtonText("Open note").onClick(() => this.openFile(text2(summary.note))));
      if (summary.editable !== true) {
        controls.addButton((button) => button.setButtonText("Copy suggestion").onClick(() => {
          void navigator.clipboard.writeText(text2(summary.suggestion)).then(() => new import_obsidian3.Notice("Suggestion copied."));
        }));
      }
    }
    this.choiceControl(controls, item);
  }
  /** Where the revision applies: the lines of each quoted passage, with a button to go there. */
  renderLocations(row, summary) {
    const locations = records(summary.locations);
    if (!locations.length) return;
    const box = row.createDiv({ cls: "research-vault-locations" });
    for (const location of locations) {
      const note = text2(location.note), ranges = lineRanges(location.lines);
      const other = note === text2(summary.note) ? "" : ` in ${note}`;
      const setting = new import_obsidian3.Setting(box).setName(ranges.length ? `${ranges.map(describeLines).join(", ")}${other}` : `Not found in the current note${other}`).setDesc(ranges.length ? text2(location.quote) : `The passage may have changed since this review was proposed: ${text2(location.quote)}`);
      for (const range of ranges) {
        setting.addButton((button) => button.setButtonText(`Go to line ${range[0]}`).onClick(() => this.openFile(note, range)));
      }
    }
  }
  /** The drafted rewrite: each new passage can be changed before it is applied. */
  renderRewrite(row, item, summary) {
    if (summary.draft_stale === true) row.createEl("p", { text: "The note changed after the rewrite was drafted. Draft a new rewrite to apply one.", cls: "setting-item-description" });
    if (!isRecord(summary.draft)) return;
    const id = text2(item.id), draft = summary.draft;
    const box = row.createDiv({ cls: "research-vault-rewrite" });
    box.createEl("p", { text: `Drafted rewrite: ${text2(draft.explanation)}` });
    box.createEl("p", { text: text2(draft.persistence), cls: "setting-item-description" });
    const replacements = this.replacementsFor(id, draft);
    records(draft.edits).forEach((edit, index) => {
      const current = box.createEl("details");
      const ranges = lineRanges(edit.lines);
      current.createEl("summary", { text: `Passage ${index + 1}: current text${ranges.length ? ` (${ranges.map(describeLines).join(", ")})` : ""}` });
      current.createEl("pre", { text: text2(edit.original), cls: "research-vault-diagnostic" });
      box.createEl("p", { text: `Passage ${index + 1}: new text (you can change it)`, cls: "setting-item-description" });
      const area = box.createEl("textarea", { cls: "research-vault-rewrite-text" });
      area.value = replacements[index] ?? "";
      area.addEventListener("input", () => {
        replacements[index] = area.value;
        if (this.choices.get(id)?.action !== "rewrite") {
          this.choose(id, "rewrite", item);
          this.dropdowns.get(id)?.setValue("rewrite");
          this.renderFooter();
        }
      });
    });
  }
};
function lineRanges(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((range) => Array.isArray(range) && range.length === 2 && range.every((line) => Number.isInteger(line) && line > 0) && range[0] <= range[1]);
}
function describeLines(range) {
  return range[0] === range[1] ? `Line ${range[0]}` : `Lines ${range[0]}\u2013${range[1]}`;
}
function heading(kind, summary, path3) {
  if (kind === "revision" || kind === "claim" || kind === "removal") return text2(summary.note) || path3;
  if (kind === "consolidation") return `Proposed ${text2(summary.operation)}: ${Array.isArray(summary.members) ? summary.members.join(", ") : path3}`;
  return path3;
}
function claimWarnings(row, summary) {
  const count = typeof summary.warnings === "number" ? summary.warnings : 0;
  if (!count) return;
  const details = row.createEl("details");
  details.open = true;
  details.createEl("summary", { text: `Verification warnings (${count}): compare each quote with the PDF before approving` });
  const shown = records(summary.warning_details);
  for (const warning of shown) {
    const box = details.createDiv({ cls: "research-vault-claim-warning" });
    box.createEl("p", { text: `${text2(warning.source)}, ${text2(warning.locator)}: ${text2(warning.message)}` });
    if (warning.found_now === true) {
      box.createEl("p", { text: "The current check finds this quote on the cited page, so this warning is outdated.", cls: "setting-item-description" });
    }
    box.createEl("p", { text: "Quoted in the draft:", cls: "setting-item-description" });
    box.createEl("pre", { text: text2(warning.quote), cls: "research-vault-diagnostic" });
    if (text2(warning.closest)) {
      box.createEl("p", { text: "Closest extracted text on that page (found by similarity; check the PDF):", cls: "setting-item-description" });
      box.createEl("pre", { text: text2(warning.closest), cls: "research-vault-diagnostic" });
    } else if (warning.found_now !== true) {
      box.createEl("p", { text: "No similar passage was found on that page.", cls: "setting-item-description" });
    }
  }
  if (count > shown.length) {
    const more = count - shown.length;
    details.createEl("p", { text: `${more} more ${more === 1 ? "warning is" : "warnings are"} listed in the review file.`, cls: "setting-item-description" });
  }
}
function describe(row, kind, summary) {
  const line = (label, value) => {
    if (text2(value)) row.createEl("p", { text: `${label}: ${text2(value)}` });
  };
  if (kind === "revision") {
    line("Reason", summary.reason);
    line("Suggestion", summary.suggestion);
    if (summary.editable !== true) row.createEl("p", { text: "This is your own note: edit it yourself, then mark the revision done.", cls: "setting-item-description" });
  } else if (kind === "claim") {
    line("Draft title", summary.title);
    if (summary.edited === true) row.createEl("p", { text: "You edited this draft in its review file: the note gets your edited text.", cls: "setting-item-description" });
    claimWarnings(row, summary);
  } else if (kind === "consolidation") {
    if (isRecord(summary.canonical)) {
      line(`Merged concept "${text2(summary.canonical.title)}" at ${text2(summary.canonical.path)}`, summary.canonical.body);
      if (Array.isArray(summary.canonical.aliases) && summary.canonical.aliases.length) line("Aliases", summary.canonical.aliases.join(", "));
    }
    line("Explanation", summary.explanation);
    line("Distinctions", summary.distinctions);
  }
}

// src/main.ts
var VIEW_TYPE = "research-vault-sidebar";
var COMMANDS = [
  ["summarize", "Research: Summarize"],
  ["links", "Research: Find Concepts and Links"],
  ["tidy", "Research: Tidy Vault"],
  ["resummarize", "Research: Re-summarize a Document"],
  ["run-options", "Research: Run Options"],
  ["apply", "Research: Apply Reviews"],
  ["interrupt", "Research: Interrupt"],
  ["status", "Research: Status"],
  ["doctor", "Research: Doctor"],
  ["dashboard", "Research: Open Dashboard"],
  ["review-center", "Research: Open Reviews"],
  ["reviews", "Research: Find Review Note"],
  ["review-history", "Research: Open Review History"],
  ["review-readiness", "Research: Review Readiness"],
  ["agent-settings", "Research: Agent Settings"],
  ["project-settings", "Research: Project Setup"],
  ["start-over", "Research: Start Over"]
];
var OPERATION_LABELS = {
  summarize: "Summarize",
  links: "Find concepts and links",
  tidy: "Tidy vault"
};
var FULL_RUN = {
  summarize: "Every document is summarized again under the current settings. Each new summary is a draft for your review; your notes change only when you approve one.",
  links: "Concept extraction and linking run again over every note, not only changed ones.",
  tidy: "Revision suggestions are requested again for every note, even where they were already made."
};
var RunOptionsModal = class extends import_obsidian4.Modal {
  constructor(app, start) {
    super(app);
    this.start = start;
  }
  onOpen() {
    const el = this.contentEl;
    const options = { operation: "summarize", full: false, dryRun: false, retry: false, background: false, provider: "" };
    el.createEl("h2", { text: "Run options" });
    new import_obsidian4.Setting(el).setName("Operation").addDropdown((input) => {
      for (const operation of OPERATIONS) input.addOption(operation, OPERATION_LABELS[operation]);
      input.setValue(options.operation).onChange((value) => {
        options.operation = value;
      });
    });
    new import_obsidian4.Setting(el).setName("Redo everything").setDesc("Not only new or changed work. Can involve substantial LLM usage.").addToggle((input) => input.onChange((value) => {
      options.full = value;
    }));
    new import_obsidian4.Setting(el).setName("Provider for this run").addDropdown((input) => input.addOption("", "Use each agent\u2019s settings").addOption("codex", "Codex").addOption("claude", "Claude").setValue(options.provider).onChange((value) => {
      options.provider = value;
    }));
    new import_obsidian4.Setting(el).setName("Retry unchanged failures").setDesc("Try tasks that reached their retry limit or have a persistent extraction limitation.").addToggle((input) => input.onChange((value) => {
      options.retry = value;
    }));
    new import_obsidian4.Setting(el).setName("Dry run").setDesc("Show what would run, without inference or research writes.").addToggle((input) => input.onChange((value) => {
      options.dryRun = value;
    }));
    new import_obsidian4.Setting(el).setName("Run in background").setDesc("Launch a detached run. Use Refresh Status or the dashboard to check its progress.").addToggle((input) => input.onChange((value) => {
      options.background = value;
    }));
    new import_obsidian4.Setting(el.createDiv({ cls: "research-vault-modal-footer" })).addButton((button) => button.setButtonText("Run").setCta().onClick(() => {
      if (options.background && options.dryRun) {
        new import_obsidian4.Notice("Choose either Dry run or Run in background.");
        return;
      }
      this.close();
      this.start(options);
    }));
  }
  onClose() {
    this.contentEl.empty();
  }
};
var ResummarizePicker = class extends import_obsidian4.SuggestModal {
  constructor(app, changed, choose) {
    super(app);
    this.changed = changed;
    this.choose = choose;
    this.setPlaceholder("Choose a literature or manuscript note to summarize again");
  }
  getSuggestions(query) {
    const active = this.app.workspace.getActiveFile()?.path;
    return this.app.vault.getMarkdownFiles().filter((file) => /^(Literature|My Work)\//.test(file.path) && file.path.toLowerCase().includes(query.toLowerCase())).flatMap((file) => {
      const identity = this.app.metadataCache.getFileCache(file)?.frontmatter?.id;
      const match = typeof identity === "string" ? /^(?:zotero|work):([a-zA-Z0-9][a-zA-Z0-9_-]{0,79})$/.exec(identity) : null;
      return match ? [{ id: match[1], path: file.path, changed: this.changed.has(match[1]) }] : [];
    }).sort((a, b) => Number(b.path === active) - Number(a.path === active) || Number(b.changed) - Number(a.changed) || a.path.localeCompare(b.path));
  }
  renderSuggestion(value, el) {
    el.createEl("div", { text: value.path });
    if (value.changed) el.createEl("small", { text: "Source changed since its summary" });
  }
  onChooseSuggestion(value) {
    this.choose(value.id, value.path);
  }
};
var ConfirmModal = class extends import_obsidian4.Modal {
  constructor(app, title, message, proceed, details, confirmLabel = "Continue") {
    super(app);
    this.title = title;
    this.message = message;
    this.proceed = proceed;
    this.details = details;
    this.confirmLabel = confirmLabel;
  }
  onOpen() {
    this.contentEl.createEl("h2", { text: this.title });
    this.contentEl.createEl("p", { text: this.message });
    this.details?.(this.contentEl);
    new import_obsidian4.Setting(this.contentEl.createDiv({ cls: "research-vault-modal-footer" })).addButton((button) => button.setButtonText("Cancel").onClick(() => this.close())).addButton((button) => button.setButtonText(this.confirmLabel).setWarning().onClick(() => {
      this.close();
      this.proceed();
    }));
  }
  onClose() {
    this.contentEl.empty();
  }
};
var StartOverModal = class _StartOverModal extends import_obsidian4.Modal {
  constructor(app, plan, proceed) {
    super(app);
    this.plan = plan;
    this.proceed = proceed;
    this.keepCache = false;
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
    el.createEl("p", { text: "Removes everything synchronization produced: generated notes, reviews, review history and pipeline state, after a verified backup. The next Sync rebuilds everything from your sources." });
    new import_obsidian4.Setting(el).setName("Keep cached agent outputs").setDesc("Unchanged work is reused instead of paid for again. Leave off after a fix that should change every result.").addToggle((toggle) => toggle.setValue(keepCache).setDisabled(plan === void 0).onChange((value) => {
      this.keepCache = value;
      void this.load();
    }));
    if (plan === void 0) el.createEl("p", { text: "Checking what would be removed\u2026 On a large vault this can take a minute." });
    else if (plan === null) el.createEl("p", { text: "Could not list what would be removed. See the Research Vault panel for details." });
    else _StartOverModal.details(el, plan, keepCache);
    new import_obsidian4.Setting(el.createDiv({ cls: "research-vault-modal-footer" })).addButton((button) => button.setButtonText("Cancel").onClick(() => this.close())).addButton((button) => button.setButtonText("Confirm").setWarning().setDisabled(!plan).onClick(() => {
      if (!plan) return;
      this.close();
      this.proceed(plan, keepCache);
    }));
  }
  static details(el, plan, keepCache) {
    const list = (value) => Array.isArray(value) ? value.filter((v) => typeof v === "string") : [];
    const notes = list(plan.generated_notes), additions = list(plan.notes_with_your_additions), linked = list(plan.personal_notes_with_links);
    el.createEl("p", { text: `${String(plan.files)} files will be deleted: ${notes.length} generated notes, ${String(plan.review_files)} review files and ${String(plan.pipeline_files)} pipeline files (state, history${keepCache ? "" : ", cache"}). The next runs ${keepCache ? "reuse cached agent outputs where the input is unchanged" : "run every agent again"}.` });
    el.createEl("p", { text: "Kept: your own notes, config.yaml, works.yaml, agent instructions, manuscript sources and Zotero. The status section of Home.md is cleared; your own sections of Home.md stay." });
    el.createEl("p", { text: "Every file is copied into a backup and checked before anything is deleted. With many files, or a vault on a Windows drive used from WSL, this can take several minutes; the Research Vault panel shows its progress." });
    if (additions.length) {
      el.createEl("h3", { text: "Generated notes you edited" });
      el.createEl("p", { text: "Your additions in these notes are deleted with them; they stay in the backup." });
      el.createEl("pre", { text: redact(additions.join("\n")), cls: "research-vault-diagnostic" });
    }
    if (linked.length) {
      el.createEl("h3", { text: "Your notes with approved links" });
      el.createEl("p", { text: "Links that Python added to these notes are left in place and may point to notes that no longer exist." });
      el.createEl("pre", { text: redact(linked.join("\n")), cls: "research-vault-diagnostic" });
    }
    const details = el.createEl("details");
    details.createEl("summary", { text: "Generated notes to delete" });
    details.createEl("pre", { text: redact(notes.join("\n")), cls: "research-vault-diagnostic" });
  }
};
var ConceptComparisonModal = class extends import_obsidian4.Modal {
  constructor(app, plugin, catalog) {
    super(app);
    this.plugin = plugin;
    this.catalog = catalog;
  }
  onOpen() {
    const selected = /* @__PURE__ */ new Set();
    this.contentEl.createEl("h2", { text: "Compare existing or proposed concepts" });
    this.contentEl.createEl("p", { text: "Choose at least two concepts. This also supports differently named concepts that the name-based candidate search did not find." });
    const list = this.contentEl.createDiv();
    const footer = this.contentEl.createDiv({ cls: "research-vault-modal-footer" });
    const count = footer.createEl("p", { text: "No concepts selected." });
    const counted = () => count.setText(selected.size ? `${selected.size} ${selected.size === 1 ? "concept" : "concepts"} selected.` : "No concepts selected.");
    for (const member of this.catalog) {
      const row = list.createDiv();
      row.createEl("p", { text: String(member.path) });
      new import_obsidian4.Setting(row).addToggle((toggle) => toggle.setValue(false).onChange((value) => {
        if (value) selected.add(String(member.path));
        else selected.delete(String(member.path));
        counted();
      }));
    }
    const enough = () => {
      if (selected.size >= 2) return true;
      new import_obsidian4.Notice("Select at least two concepts.");
      return false;
    };
    new import_obsidian4.Setting(footer).addButton((button) => button.setButtonText("Merge").setCta().onClick(() => {
      if (!enough()) return;
      new ConfirmModal(
        this.app,
        "Merge these concepts",
        "You decide that the selected concepts are one. The consolidation agent drafts the merged definition (one LLM call); the draft is a pending merge for you to inspect and apply.",
        () => {
          this.close();
          void this.plugin.suggestConsolidation(void 0, [...selected], true);
        },
        void 0,
        "Draft merge"
      ).open();
    })).addButton((button) => button.setButtonText("Let the agent compare").onClick(() => {
      if (!enough()) return;
      new ConfirmModal(
        this.app,
        "Prepare a consolidation suggestion",
        "The configured consolidation agent will compare the selected definitions and source notes. This uses inference and creates a pending review; it does not change the graph.",
        () => {
          this.close();
          void this.plugin.suggestConsolidation(void 0, [...selected]);
        }
      ).open();
    }));
  }
  onClose() {
    this.contentEl.empty();
  }
};
var ReviewPicker = class extends import_obsidian4.SuggestModal {
  constructor(app, history = false) {
    super(app);
    this.history = history;
    this.setPlaceholder(history ? "Find decided, superseded or resolved reviews" : "Find pending links, claim drafts, removals or revisions");
  }
  getSuggestions(query) {
    return this.app.vault.getMarkdownFiles().filter((file) => /^Reviews\/(Links|Removals|Revisions|Concepts)\//.test(file.path) && file.path.toLowerCase().includes(query.toLowerCase())).filter((file) => {
      const status = this.app.metadataCache.getFileCache(file)?.frontmatter?.status;
      const superseded = this.app.metadataCache.getFileCache(file)?.frontmatter?.superseded_by;
      const resolved = this.app.metadataCache.getFileCache(file)?.frontmatter?.resolved === "already_represented";
      return this.history ? status === "approved" || status === "rejected" || typeof superseded === "string" || resolved : (status === "pending" || status === "approved") && !superseded && !resolved;
    }).sort((a, b) => a.path.localeCompare(b.path));
  }
  getSuggestionText(file) {
    const status = this.app.metadataCache.getFileCache(file)?.frontmatter?.status;
    if (this.app.metadataCache.getFileCache(file)?.frontmatter?.resolved === "already_represented") return `${file.path} (already represented)`;
    if (this.app.metadataCache.getFileCache(file)?.frontmatter?.superseded_by) return `${file.path} (superseded)`;
    return `${file.path}${typeof status === "string" ? ` (${status})` : ""}`;
  }
  renderSuggestion(file, el) {
    el.setText(this.getSuggestionText(file));
  }
  onChooseSuggestion(file) {
    void this.app.workspace.getLeaf(false).openFile(file);
  }
};
var HistoryPicker = class extends import_obsidian4.SuggestModal {
  constructor(app, plugin, records2) {
    super(app);
    this.plugin = plugin;
    this.records = records2;
    this.setPlaceholder("Search archived review decisions");
  }
  getSuggestions(query) {
    return this.records.filter((record) => `${record.path} ${record.decision} ${record.kind}`.toLowerCase().includes(query.toLowerCase()));
  }
  getSuggestionText(record) {
    return `${record.path} (${record.decision}; ${record.outcome})`;
  }
  renderSuggestion(record, el) {
    el.setText(this.getSuggestionText(record));
  }
  onChooseSuggestion(record) {
    void this.plugin.openArchivedReview(String(record.id));
  }
};
var ResearchView = class extends import_obsidian4.ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
  }
  getViewType() {
    return VIEW_TYPE;
  }
  getDisplayText() {
    return "Research Vault";
  }
  getIcon() {
    return "microscope";
  }
  async onOpen() {
    this.render();
  }
  /** Redrawn on every throttled progress update: the panel and its log keep their place. */
  render() {
    keepScroll(this.contentEl, () => this.build());
  }
  build() {
    const el = this.contentEl;
    const previous = el.querySelector(".research-vault-logs");
    const scroll = previous?.scrollTop ?? 0;
    const follow = !previous || previous.scrollHeight - previous.scrollTop - previous.clientHeight < 30;
    el.empty();
    el.addClass("research-vault-view");
    el.createEl("h2", { text: "Research Vault" });
    const state = this.plugin.runner.snapshot;
    const labels2 = { up_to_date: "Up to date", completed_reviews_pending: "Completed, reviews pending", completed_with_limitations: "Completed with limitations", links_pending: "Summaries done; concepts and links pending", incomplete_resumable: "Incomplete, resumable", failed: "Failed" };
    el.createEl("p", { text: `Status: ${state.status === "failed" ? "Failed" : labels2[state.syncStatus ?? ""] ?? state.status}`, cls: `research-vault-status status-${state.status}` });
    el.createEl("p", { text: `Stage: ${redact(state.stage)}` });
    const stats = el.createEl("dl", { cls: "research-vault-stats" });
    for (const [label, value] of [
      ["Documents processed", state.processed],
      ["Documents remaining", state.remaining],
      ["Failed documents", state.failed],
      ["Skipped documents", state.skipped],
      ["Cache hits", state.cacheHits],
      ["Pending conceptual links", state.pending?.link],
      ["Pending claim drafts", state.pending?.claim],
      ["Pending removals", state.pending?.removal],
      ["Pending revisions", state.pending?.revision],
      ["Last successful run", state.lastSuccess],
      ["Latest background run", state.backgroundStatus],
      ["Pending concept decisions", state.pending?.consolidation]
    ]) {
      stats.createEl("dt", { text: String(label) });
      stats.createEl("dd", { text: typeof value === "number" || typeof value === "string" ? redact(String(value)) : "Not reported" });
    }
    if (state.resumeInstructions) el.createEl("p", { text: state.resumeInstructions });
    if (state.taskCounts) el.createEl("p", { text: `Tasks in the last run: ${Object.entries(state.taskCounts).map(([name, count]) => `${name}: ${count}`).join(" \xB7 ")}` });
    if (state.agentUsage && Object.keys(state.agentUsage).length) {
      el.createEl("h3", { text: "Inference usage by agent" });
      for (const [agent, usage] of Object.entries(state.agentUsage)) {
        if (isRecord(usage)) el.createEl("p", { text: `${agent}: ${usage.requests ?? 0} requests, ${usage.cache_hits ?? 0} cache hits, ${usage.failures ?? 0} failures, ${usage.deferred ?? 0} deferred. Tokens: ${JSON.stringify(usage.tokens ?? {})}` });
      }
    }
    const group = (label) => {
      el.createEl("h3", { text: label });
      return el.createDiv({ cls: "research-vault-controls" });
    };
    const button = (parent, label, click, disabled = this.plugin.runner.busy) => {
      const control = parent.createEl("button", { text: label });
      control.disabled = disabled;
      control.addEventListener("click", click);
    };
    const controls = group("Work");
    for (const operation of OPERATIONS) button(controls, OPERATION_LABELS[operation], () => this.plugin.request(operation));
    button(controls, "Re-summarize\u2026", () => this.plugin.openResummarize());
    for (const role of state.timeoutAgents ?? []) {
      if (roles.includes(role)) button(controls, `Adjust ${role} timeout`, () => {
        void this.plugin.openAgentTimeout(role);
      });
    }
    button(controls, "Run Options", () => this.plugin.openRunOptions());
    const stop = controls.createEl("button", { text: "Interrupt" });
    stop.disabled = !this.plugin.runner.canInterrupt;
    stop.addEventListener("click", () => {
      void this.interrupt();
    });
    const steps = el.createEl("ul", { cls: "setting-item-description" });
    for (const step of [
      "Summarize: summarizes documents that have no summary yet. Each one waits in Reviews if review is on in Project Setup. Existing summaries are yours to edit; they are never overwritten.",
      "Find concepts and links: extracts concepts and proposes links between the notes in the vault, only for notes that changed.",
      "Tidy vault: suggests revisions of existing notes and compares overlapping concepts."
    ]) steps.createEl("li", { text: step });
    if (state.sourceChanged?.length) {
      el.createEl("p", { text: `Sources changed since their summary: ${state.sourceChanged.map((item) => item.title).join("; ")}. Use Re-summarize\u2026 to draft a new summary.` });
    }
    const reviews = group("Reviews");
    button(reviews, "Open Reviews", () => {
      void this.plugin.openReviewCenter();
    });
    button(reviews, "Find Review Note", () => {
      void this.plugin.openReviews();
    }, false);
    button(reviews, "Review History", () => {
      void this.plugin.openReviews(true);
    });
    const setup = group("Setup and diagnostics");
    button(setup, "Project Setup", () => {
      void this.plugin.openProjectSettings();
    });
    button(setup, "Agent Settings", () => {
      void this.plugin.openAgentSettings();
    });
    button(setup, "Doctor", () => this.plugin.request("doctor"));
    button(setup, "Refresh Status", () => this.plugin.request("status"));
    button(setup, "Open Dashboard", () => {
      void this.plugin.openDashboard();
    }, false);
    el.createEl("h3", { text: "Warnings and errors" });
    if (!state.diagnostics.length) el.createEl("p", { text: "No diagnostics reported for this command." });
    for (const diagnostic of state.diagnostics) el.createEl("pre", { text: diagnostic, cls: "research-vault-diagnostic" });
    el.createEl("h3", { text: "Recent output" });
    const logs = el.createEl("pre", { text: state.logs.join("\n"), cls: "research-vault-logs" });
    logs.scrollTop = follow ? logs.scrollHeight : scroll;
    el.createEl("p", { text: "Full reports: .pipeline/logs. Review decisions are edited in review notes and validated by Python.", cls: "setting-item-description" });
  }
  async interrupt() {
    try {
      await this.plugin.runner.interrupt();
    } catch (error) {
      new import_obsidian4.Notice(`Cannot interrupt synchronization: ${redact(String(error))}`);
    }
  }
};
var ResearchVaultPlugin = class extends import_obsidian4.Plugin {
  constructor() {
    super(...arguments);
    this.runner = new Runner(() => this.scheduleRender());
    this.layoutHandled = false;
  }
  async onload() {
    this.settings = loadSettings(await this.loadData(), process.platform);
    this.registerView(VIEW_TYPE, (leaf) => new ResearchView(leaf, this));
    this.registerView(REVIEW_VIEW, (leaf) => new ReviewCenterView(leaf, this.reviewHost()));
    this.addSettingTab(new ResearchSettingTab(this.app, this));
    for (const [id, name] of COMMANDS) {
      this.addCommand({ id, name, callback: () => {
        if (id === "dashboard") void this.openDashboard();
        else if (id === "reviews") this.openReviews();
        else if (id === "review-center") void this.openReviewCenter();
        else if (id === "review-history") this.openReviews(true);
        else if (id === "agent-settings") void this.openAgentSettings();
        else if (id === "project-settings") void this.openProjectSettings();
        else if (id === "run-options") this.openRunOptions();
        else if (id === "resummarize") this.openResummarize();
        else if (id === "start-over") this.openStartOver();
        else if (id === "review-readiness") void this.previewReviews();
        else if (id === "interrupt") void this.runner.interrupt().catch((error) => new import_obsidian4.Notice(`Cannot interrupt synchronization: ${redact(String(error))}`));
        else this.request(id);
      } });
    }
    if (this.settings.ribbon) this.addRibbonIcon("microscope", "Open Research Vault", () => {
      void this.openSidebar();
    });
    this.app.workspace.onLayoutReady(() => {
      void this.ready().catch((error) => {
        new import_obsidian4.Notice(`Research Vault startup: ${redact(String(error)).slice(0, 500)}`);
      });
    });
  }
  async ready() {
    if (this.runner.disposed || this.layoutHandled) return;
    this.layoutHandled = true;
    if (this.settings.openSidebar) await this.openSidebar();
    if (this.runner.disposed || this.runner.busy) return;
    await this.execute(this.settings.startupSync ? "startup" : "status", true);
  }
  onunload() {
    this.runner.disposed = true;
    if (this.renderTimer) clearTimeout(this.renderTimer);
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
  request(action) {
    if (this.runner.busy) {
      new import_obsidian4.Notice("A Research Vault command is already running.");
      return;
    }
    if (action === "apply") {
      void this.previewReviews();
      return;
    }
    void this.execute(action);
  }
  openRunOptions() {
    new RunOptionsModal(this.app, (options) => this.runSync(options)).open();
  }
  runSync(options) {
    if (this.runner.busy) {
      new import_obsidian4.Notice("A Research Vault command is already running.");
      return;
    }
    const start = () => {
      void this.execute("run", false, { syncOptions: options });
    };
    if (options.full && !options.dryRun) {
      new ConfirmModal(
        this.app,
        `${OPERATION_LABELS[options.operation]}: redo everything`,
        `${FULL_RUN[options.operation]} This can involve substantial LLM usage. Continue?`,
        start
      ).open();
    } else start();
  }
  /** Draft a new summary of one document, for review; its note changes only on approval. */
  openResummarize() {
    if (this.runner.busy) {
      new import_obsidian4.Notice("A Research Vault command is already running.");
      return;
    }
    const changed = new Set((this.runner.snapshot.sourceChanged ?? []).map((item) => item.key));
    new ResummarizePicker(this.app, changed, (id, notePath) => {
      new ConfirmModal(
        this.app,
        "Summarize again",
        `${notePath} gets a new summary from its current source (one LLM request or more). The new summary is a draft in Reviews; your note, including your edits, changes only if you approve it.`,
        () => {
          void this.execute("summarize", false, { resummarize: [id] });
        },
        void 0,
        "Summarize again"
      ).open();
    }).open();
  }
  async openReviewCenter(tab) {
    if (this.runner.busy) {
      new import_obsidian4.Notice("A Research Vault command is already running.");
      return;
    }
    const report = await this.execute("readiness", true);
    if (!report || this.runner.snapshot.status !== "completed" || this.runner.disposed) return;
    (await this.reviewPane())?.show(report, tab);
  }
  /** The reviews pane: an existing one, or a new one split off to the right of the
   * most recent note, next to the right sidebar, so the note stays open beside it. */
  async reviewPane() {
    const workspace = this.app.workspace;
    let leaf = workspace.getLeavesOfType(REVIEW_VIEW)[0];
    if (!leaf) {
      const note = workspace.getMostRecentLeaf(workspace.rootSplit);
      leaf = note ? workspace.createLeafBySplit(note, "vertical") : workspace.getLeaf(true);
      await leaf.setViewState({ type: REVIEW_VIEW, active: true });
    }
    await workspace.revealLeaf(leaf);
    if (leaf.view instanceof ReviewCenterView) return leaf.view;
    new import_obsidian4.Notice("Cannot open the Research Vault reviews pane.");
    return void 0;
  }
  reviewHost() {
    const completed = (result) => result && this.runner.snapshot.status === "completed" && !this.runner.disposed ? result : void 0;
    return {
      busy: () => this.runner.busy,
      load: async () => completed(await this.execute("readiness", true)),
      submit: async (request) => completed(await this.withRequest(
        "review-request",
        request,
        (id) => this.execute("batch", true, { reviewRequestId: id })
      )),
      applyPreview: (preview, done) => this.confirmApply(preview, done),
      compare: (catalog) => new ConceptComparisonModal(this.app, this, catalog).open(),
      confirm: (title, message, proceed, label) => new ConfirmModal(this.app, title, message, proceed, void 0, label).open(),
      // Pending counts in the sidebar follow decisions made in the pane.
      closed: () => {
        if (!this.runner.busy && !this.runner.disposed) void this.execute("status", true);
      }
    };
  }
  async previewReviews(proposalIds, after) {
    if (!proposalIds) {
      await this.openReviewCenter();
      return;
    }
    const preview = await this.execute("preview", true, { proposalIds });
    if (!preview || this.runner.snapshot.status !== "completed" || this.runner.disposed) return;
    this.confirmApply(preview, after, proposalIds);
  }
  /** Show every file an approval changes; apply exactly that preview on confirmation. */
  confirmApply(preview, after, expected) {
    const proposalIds = Array.isArray(preview.selected_ids) ? preview.selected_ids.filter((id) => typeof id === "string") : [];
    if (preview.can_apply !== true || typeof preview.plan_token !== "string" || !proposalIds.length || expected && (proposalIds.length !== expected.length || proposalIds.some((id) => !expected.includes(id)))) {
      new import_obsidian4.Notice("Selected reviews are no longer ready. Reopen Reviews.");
      return;
    }
    const readinessItems = isRecord(preview.readiness) && Array.isArray(preview.readiness.items) ? preview.readiness.items.filter(isRecord) : [];
    const { changes, diffs, impact_previews: impacts } = preview;
    if (!Array.isArray(changes) || !isRecord(diffs) || changes.some((file) => typeof file !== "string" || typeof diffs[file] !== "string") || preview.destructive === true && (!Array.isArray(impacts) || !impacts.length)) {
      new import_obsidian4.Notice("The approval preview is incomplete. Reopen Reviews before applying.");
      return;
    }
    const reviewPaths = readinessItems.filter((item) => proposalIds.includes(String(item.id))).map((item) => String(item.path));
    new ConfirmModal(
      this.app,
      "Apply approved reviews",
      "Expand any file below to inspect its full diff. Only these approvals are applied. If the preview changes, review it again.",
      () => {
        void this.execute("apply", false, { proposalIds, planToken: String(preview.plan_token) }).then(() => after?.());
      },
      (el) => {
        el.createEl("p", { text: `${proposalIds.length} approved reviews. ${changes.length} files affected.` });
        if (Array.isArray(preview.skipped) && preview.skipped.length) {
          el.createEl("p", { text: `${preview.skipped.length} other approvals remain unapplied.` });
        }
        const panel = el.createDiv({ cls: "research-vault-review-preview" });
        if (reviewPaths.length) {
          const reviews = panel.createEl("details");
          reviews.createEl("summary", { text: "Selected review notes" });
          reviews.createEl("pre", { text: redact(reviewPaths.join("\n")), cls: "research-vault-diagnostic" });
        }
        if (preview.destructive === true) {
          panel.createEl("h3", { text: "Includes deletion" });
          panel.createEl("p", { text: "Deletion requires current impact checks, a clean Git tree and a recoverable backup." });
          panel.createEl("pre", { text: redact(JSON.stringify(impacts, null, 2)), cls: "research-vault-diagnostic" });
        }
        for (const file of changes) {
          const section2 = panel.createEl("details");
          section2.createEl("summary", { text: redact(file) });
          section2.createEl("pre", { text: redact(String(diffs[file])), cls: "research-vault-diagnostic" });
        }
      },
      "Apply selected reviews"
    ).open();
  }
  openStartOver() {
    if (this.runner.busy) {
      new import_obsidian4.Notice("A Research Vault command is already running.");
      return;
    }
    new StartOverModal(this.app, (keepCache) => this.planStartOver(keepCache), (plan, keepCache) => {
      new import_obsidian4.Notice("Starting over: backing up, then deleting. This can take several minutes.");
      void this.execute("reset", false, { planToken: String(plan.plan_token), ...keepCache ? { keepCache } : {} }).then((result) => {
        if (result && typeof result.backup === "string") new import_obsidian4.Notice(`Research Vault reset. Backup: ${redact(result.backup)}`);
      });
    }).open();
  }
  /** Exactly what a reset would remove; nothing is deleted. */
  async planStartOver(keepCache) {
    const plan = await this.execute("resetPlan", true, keepCache ? { keepCache } : void 0);
    if (!plan || this.runner.snapshot.status !== "completed" || this.runner.disposed || typeof plan.plan_token !== "string") return void 0;
    return plan;
  }
  async refreshReview(id) {
    const result = await this.execute("refresh", false, { id });
    if (result?.outcome === "concept_comparison_needed") {
      if (typeof result.message === "string") new import_obsidian4.Notice(result.message);
      await this.openReviewCenter("concepts");
      return;
    }
    if (result && (result.outcome === "already_represented" || result.outcome === "already_closed") && typeof result.message === "string") new import_obsidian4.Notice(result.message);
    const file = result && typeof result.path === "string" ? this.app.vault.getAbstractFileByPath(result.path) : void 0;
    if (file instanceof import_obsidian4.TFile) await this.app.workspace.getLeaf(false).openFile(file);
  }
  async suggestConsolidation(id, memberPaths, merge = false) {
    const selection = memberPaths ? { memberPaths } : { id };
    const result = await this.execute("consolidate", false, merge ? { ...selection, merge } : selection);
    if (result && this.runner.snapshot.status === "completed") await this.openReviewCenter("concepts");
  }
  async execute(action, quiet = false, selection) {
    try {
      if (!(this.app.vault.adapter instanceof import_obsidian4.FileSystemAdapter)) throw new Error("Research Vault requires a local desktop filesystem vault.");
      const vault = this.app.vault.adapter.getBasePath();
      const settings = { ...this.settings };
      const result = await this.runner.run(vault, settings, process.platform, action, selection);
      if (action === "status" && result && this.runner.snapshot.status !== "failed") {
        statusDetails(this.runner.snapshot, result);
        if (isRecord(result.last_report)) this.runner.snapshot.status = outcome(0, result.last_report);
        else this.runner.snapshot.status = "idle";
        if (result.status === "needs_setup") this.runner.snapshot.stage = "Project setup required";
      } else if ([...RUNS, "apply", "refresh", "consolidate", "reset"].includes(action) && !selection?.syncOptions?.dryRun && !selection?.syncOptions?.background && !this.runner.disposed) {
        const finished = { ...this.runner.snapshot };
        try {
          const status = await this.runner.run(vault, settings, process.platform, "status");
          if (status && this.runner.snapshot.status !== "failed") {
            const stage = finished.stage;
            statusDetails(finished, status);
            if (finished.status === "failed") finished.stage = stage;
          } else this.runner.log("Status refresh failed; see recent output.", settings.maxLogLines);
          this.runner.snapshot = { ...finished, logs: this.runner.snapshot.logs };
        } catch (error) {
          this.runner.snapshot = { ...finished, logs: this.runner.snapshot.logs };
          this.runner.log(`Could not refresh status: ${String(error)}`, this.settings.maxLogLines);
        }
      }
      this.scheduleRender();
      if (!this.runner.disposed && (this.runner.snapshot.status === "failed" || this.settings.notifications && (!quiet || action === "startup"))) {
        new import_obsidian4.Notice(selection?.syncOptions?.background && this.runner.snapshot.status === "completed" ? "Research Vault background run launched. Use Refresh Status to check it." : `Research Vault ${OPERATION_LABELS[selection?.syncOptions?.operation ?? action] ?? action}: ${this.runner.snapshot.status}. See the sidebar for details.`);
      }
      return result;
    } catch (error) {
      if (!this.runner.disposed) {
        if (!this.runner.busy) this.runner.snapshot.diagnostics = [redact(String(error))];
        this.scheduleRender();
        new import_obsidian4.Notice(`Research Vault: ${redact(String(error)).slice(0, 500)}`);
      }
      return void 0;
    }
  }
  async openSidebar() {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      const right = this.app.workspace.getRightLeaf(false);
      if (!right) {
        new import_obsidian4.Notice("Cannot open Research Vault sidebar.");
        return;
      }
      leaf = right;
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
  }
  async openDashboard() {
    const file = this.app.vault.getAbstractFileByPath("Home.md");
    if (file instanceof import_obsidian4.TFile) await this.app.workspace.getLeaf(false).openFile(file);
    else new import_obsidian4.Notice("Home.md is missing from this vault.");
  }
  async openReviews(history = false) {
    if (!history) {
      new ReviewPicker(this.app).open();
      return;
    }
    const result = await this.execute("history", true);
    if (result && Array.isArray(result.history) && !this.runner.disposed) new HistoryPicker(this.app, this, result.history.filter(isRecord)).open();
  }
  async openArchivedReview(id) {
    const result = await this.execute("history", true, { id });
    if (!result || typeof result.markdown !== "string" || this.runner.disposed) return;
    const modal = new import_obsidian4.Modal(this.app);
    modal.contentEl.createEl("h2", { text: "Archived review" });
    modal.contentEl.createEl("pre", { text: result.markdown, cls: "research-vault-diagnostic" });
    modal.contentEl.createEl("pre", { text: JSON.stringify(result.record, null, 2), cls: "research-vault-diagnostic" });
    modal.open();
  }
  async openAgentSettings() {
    const report = await this.execute("agentSettings", true);
    if (report && !this.runner.disposed) new AgentSettingsModal(this.app, report, (request) => this.saveAgentConfiguration(request), () => this.execute("agentSettings", true)).open();
  }
  async openAgentTimeout(role) {
    const report = await this.execute("agentSettings", true);
    if (report && this.runner.snapshot.status === "completed" && !this.runner.disposed) {
      new AgentTimeoutModal(this.app, role, report, (request) => this.saveAgentConfiguration(request)).open();
    }
  }
  async saveAgentConfiguration(request) {
    return this.saveConfiguration("saveAgentSettings", request);
  }
  async openProjectSettings() {
    const report = await this.execute("projectSettings", true, { localSetup: true });
    if (!report || this.runner.snapshot.status !== "completed" || this.runner.disposed) return;
    new ProjectSettingsModal(
      this.app,
      report,
      (library) => this.execute("projectSettings", true, { library }),
      (request) => this.saveConfiguration("saveProjectSettings", request),
      () => this.execute("projectSettings", true, { literature: true })
    ).open();
  }
  /** Pass a JSON request to Python through a one-time file in .pipeline, never on the command line. */
  async withRequest(prefix, request, run) {
    if (this.runner.busy) throw new Error("Wait for the current command to finish.");
    if (!(this.app.vault.adapter instanceof import_obsidian4.FileSystemAdapter)) throw new Error("A local filesystem vault is required.");
    const root = this.app.vault.adapter.getBasePath();
    const directory = import_node_path2.default.join(root, ".pipeline");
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
      const result = await this.execute(action, false, { settingsRequestId: id });
      if (!result && this.runner.snapshot.status === "failed") {
        throw new Error(this.runner.snapshot.diagnostics.at(-1) || "Could not save settings. See the sidebar.");
      }
      return result && this.runner.snapshot.status === "completed" ? result : void 0;
    });
  }
  async saveSettings() {
    await this.saveData(this.settings);
  }
};
var ResearchSettingTab = class extends import_obsidian4.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const el = this.containerEl;
    el.empty();
    el.createEl("h2", { text: "Research Vault" });
    new import_obsidian4.Setting(el).setName("Zotero collection and personal works").setDesc("Choose a verified collection, register manuscripts, PDFs and their source folders, and pick literature that gets only a quick summary.").addButton((button) => button.setButtonText("Project setup").onClick(() => this.plugin.openProjectSettings()));
    const agents = el.createDiv();
    new import_obsidian4.Setting(agents).setName("Agent-specific models and reasoning").setDesc("Check CLI login status, then select provider, model and intensity for each agent here.").addButton((button) => button.setButtonText("Load agent settings").onClick(async () => {
      button.setDisabled(true);
      try {
        const report = await this.plugin.execute("agentSettings", true);
        if (report && !this.plugin.runner.disposed) new AgentSettingsEditor(agents, report, (request) => this.plugin.saveAgentConfiguration(request), () => this.plugin.execute("agentSettings", true));
      } finally {
        button.setDisabled(false);
      }
    }));
    new import_obsidian4.Setting(el).setName("Start over").setDesc("Delete generated notes, reviews and pipeline state after a verified backup, then rebuild with Summarize. Shows exactly what goes first.").addButton((button) => button.setButtonText("Start over").setWarning().onClick(() => this.plugin.openStartOver()));
    el.createEl("h3", { text: "Execution and interface" });
    const settings = this.plugin.settings;
    new import_obsidian4.Setting(el).setName("Execution environment").setDesc("Windows defaults to WSL; Linux defaults to Native. The virtual environment must match the selected environment.").addDropdown((dropdown) => dropdown.addOption("native", "Native").addOption("wsl", "WSL").setValue(settings.mode).onChange(async (value) => {
      settings.mode = value === "wsl" ? "wsl" : "native";
      await this.plugin.saveSettings();
      this.display();
    }));
    for (const [key, name, description, placeholder] of [
      ["distribution", "WSL distribution", "Blank uses your default distribution. Used only in WSL mode.", "Default distribution"],
      ["python", "Python executable path", "Blank uses the project virtual environment. A path only, without arguments; in WSL use a Linux path.", defaultPython(settings, process.platform)],
      ["script", "Custom CLI script path", "Blank uses scripts/research.py. Custom scripts must support the same CLI, including --vault.", "scripts/research.py"]
    ]) {
      new import_obsidian4.Setting(el).setName(name).setDesc(description).addText((text3) => text3.setPlaceholder(placeholder).setValue(settings[key]).onChange(async (value) => {
        settings[key] = value;
        await this.plugin.saveSettings();
      }));
    }
    for (const [key, name, description] of [
      ["startupSync", "Summarize at startup", "Opt in to a bounded Summarize of new documents once the workspace is ready. Never finds concepts or links, and never redoes summaries."],
      ["openSidebar", "Open sidebar automatically", "Open the Research Vault sidebar after the workspace is ready."],
      ["notifications", "Show completion notifications", "Errors are always reported."],
      ["ribbon", "Show ribbon icon", "Reload this plugin to apply this setting."]
    ]) {
      new import_obsidian4.Setting(el).setName(name).setDesc(description).addToggle((toggle) => toggle.setValue(settings[key]).onChange(async (value) => {
        settings[key] = value;
        await this.plugin.saveSettings();
      }));
    }
    new import_obsidian4.Setting(el).setName("Maximum displayed log lines").setDesc("20\u20132000 lines. Long lines and final reports are also bounded; full pipeline reports remain on disk.").addText((text3) => text3.setValue(String(settings.maxLogLines)).onChange(async (value) => {
      const max = Number(value);
      if (Number.isInteger(max) && max >= 20 && max <= 2e3) {
        settings.maxLogLines = max;
        await this.plugin.saveSettings();
      }
    }));
    new import_obsidian4.Setting(el).setName("Research Vault sidebar").addButton((button) => button.setButtonText("Open sidebar").onClick(() => {
      void this.plugin.openSidebar();
    }));
  }
};
