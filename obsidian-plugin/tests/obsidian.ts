// Minimal official-API surface for command, startup, confirmation and view tests.
type Handler = (event?: unknown) => unknown;
interface Options { text?: string; cls?: string; type?: string; value?: string; href?: string; title?: string; placeholder?: string }
export class Element {
  children: Element[] = [];
  text = '';
  cls = '';
  type = '';
  href = '';
  title = '';
  disabled = false;
  checked = false;
  value = '';
  options: Record<string,string> = {};
  optionDisabled: Record<string,boolean> = {};
  attributes: Record<string,string> = {};
  scrollTop = 0;
  parentElement: Element | null = null;
  open = false;
  scrollHeight = 0;
  clientHeight = 0;
  clientWidth = 0;
  events = new Map<string, Handler>();
  style: Record<string, unknown> & { setProperty(name: string, value: string): void } = { setProperty: (name, value) => { this.style[name] = value; } };
  classList = {
    add: (...names: string[]) => { for (const name of names) if (!this.classList.contains(name)) this.cls = `${this.cls} ${name}`.trim(); },
    contains: (name: string) => this.cls.split(' ').includes(name),
    toggle: (name: string, on: boolean) => { this.cls = this.cls.split(' ').filter(item => item && item !== name).join(' '); if (on) this.classList.add(name); },
  };
  constructor(public tag = 'div') {}
  createEl(tag: string, options: Options = {}): Element {
    const child = new Element(tag); Object.assign(child, options); child.parentElement = this; this.children.push(child); return child;
  }
  createDiv(options?: Options): Element { return this.createEl('div', options); }
  appendChild(child: Element): Element { child.remove(); child.parentElement = this; this.children.push(child); return child; }
  remove(): void { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this); }
  addClass(cls: string): void { this.classList.add(cls); }
  setAttribute(name: string, value: string): void { this.attributes[name] = value; }
  getAttribute(name: string): string | null { return this.attributes[name] ?? null; }
  get textContent(): string { return this.text; }
  set textContent(text: string) { this.text = text; }
  setText(text: string): void { this.text = text; }
  focus(): void {}
  setPointerCapture(): void {}
  getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
  // Emptied content collapses, and every element that scrolled it jumps to the top.
  empty(): void {
    this.children = [];
    for (let node: Element | null = this; node; node = node.parentElement) node.scrollTop = 0;
  }
  addEventListener(name: string, callback: Handler): void { this.events.set(name, callback); }
  removeEventListener(name: string, callback: Handler): void { if (this.events.get(name) === callback) this.events.delete(name); }
  all(): Element[] { return [this, ...this.children.flatMap(child => child.all())]; }
  contains(other: unknown): boolean { return this.all().includes(other as Element); }
  private matches(selector: string): boolean { return selector.startsWith('.') ? this.classList.contains(selector.slice(1)) : this.tag === selector; }
  closest(selector: string): Element | null { for (let node: Element | null = this; node; node = node.parentElement) if (node.matches(selector)) return node; return null; }
  querySelectorAll(selector: string): Element[] { return this.all().slice(1).filter(child => child.matches(selector)); }
  querySelector(selector: string): Element | null { return this.querySelectorAll(selector)[0] ?? null; }
}
Object.assign(globalThis, {
  document: { createElementNS: (_space: string, tag: string) => new Element(tag), activeElement: null },
  HTMLInputElement: class {},
});
export const setIcon = (el: Element, icon: string): void => { el.attributes.icon = icon; };
/** Enough YAML for the properties that Python and the plugin write. */
export function parseYaml(text: string): unknown {
  const result: Record<string, unknown> = {}; let list: unknown[] | undefined;
  const scalar = (value: string): unknown => { try { return JSON.parse(value); } catch { return value.replace(/^'(.*)'$/, '$1'); } };
  for (const line of text.split('\n').filter(Boolean)) {
    const item = /^\s*- (.*)$/.exec(line), field = /^(\w+):\s*(.*)$/.exec(line);
    if (item && list) list.push(scalar(item[1]));
    else if (field) { if (field[2]) { result[field[1]] = scalar(field[2]); list = undefined; } else result[field[1]] = list = []; }
    else throw new Error('Invalid YAML');
  }
  return result;
}
export class Component {
  addChild<T>(child: T): T { return child; }
  removeChild<T>(child: T): T { return child; }
}
export class MarkdownRenderer {
  static async render(_app: unknown, text: string, el: Element): Promise<void> { el.createEl('p', { text }); }
}
export class FileSystemAdapter {
  files = new Map<string, string>();
  constructor(private root: string) {}
  getBasePath(): string { return this.root; }
  async read(name: string): Promise<string> { const text = this.files.get(name); if (text === undefined) throw new Error('ENOENT'); return text; }
  async write(name: string, text: string): Promise<void> { this.files.set(name, text); }
}
export class TAbstractFile { constructor(public path: string) {} }
export class TFile extends TAbstractFile {
  stat = { mtime: 0, size: 0 };
  constructor(path: string, public text = '') { super(path); this.change(text); }
  get basename(): string { return this.path.split('/').pop()!.replace(/\.md$/, ''); }
  change(text: string): void { this.text = text; this.stat = { mtime: this.stat.mtime + 1, size: text.length }; }
}
export class App {
  ready: (() => void)[] = [];
  // Whether the workspace is ready, so that callbacks run at once.
  started = false;
  files: TFile[] = [];
  opened: string[] = [];
  leaves: WorkspaceLeaf[] = [];
  viewFactories = new Map<string, (leaf: WorkspaceLeaf) => ItemView>();
  // The pane last used in the main area.
  noteLeaf: WorkspaceLeaf | null = null;
  metadataCache = {
    getFirstLinkpathDest: (link: string, _source: string) => this.files.find(file => file.path === `${link}.md`)
      ?? this.files.find(file => file.basename === link.split('/').pop()) ?? null,
  };
  fileManager = {
    processFrontMatter: async (file: TFile, change: (properties: Record<string, unknown>) => void) => { const properties = {}; change(properties); this.properties.push([file.path, properties]); },
  };
  properties: [string, object][] = [];
  vaultEvents = new Map<string, (file: TAbstractFile, old: string) => void>();
  vault = {
    configDir: '.obsidian',
    adapter: new FileSystemAdapter('/synthetic-vault'),
    getMarkdownFiles: () => this.files,
    getAbstractFileByPath: (name: string) => this.files.find(file => file.path === name) ?? null,
    cachedRead: async (file: TFile) => file.text,
    createFolder: async (_name: string) => {},
    create: async (name: string, text: string) => { const file = new TFile(name, text); this.files.push(file); return file; },
    on: (name: string, callback: (file: TAbstractFile, old: string) => void) => { this.vaultEvents.set(name, callback); return {}; },
  };
  workspace = {
    onLayoutReady: (callback: () => void) => { if (this.started) callback(); else this.ready.push(callback); },
    active: null as TFile | null,
    getActiveFile: (): TFile | null => this.workspace.active,
    rootSplit: {},
    getLeavesOfType: (type: string) => this.leaves.filter(leaf => leaf.type === type),
    getRightLeaf: (_split: boolean) => new WorkspaceLeaf(this),
    getMostRecentLeaf: (_root?: unknown) => this.noteLeaf,
    revealLeaf: async (_leaf: WorkspaceLeaf) => {},
    getLeaf: (newLeaf?: boolean | string) => {
      if (newLeaf === 'tab') return new WorkspaceLeaf(this);
      return { openFile: async (file: TFile) => { this.opened.push(file.path); } };
    },
  };
}
export class Plugin {
  manifest = { id: 'research-vault', dir: '.obsidian/plugins/research-vault' };
  registerEvent(_event: unknown): void {}
  app = new App();
  commands: { id: string; name: string; callback: () => void }[] = [];
  stored: unknown;
  tabs: PluginSettingTab[] = [];
  async loadData(): Promise<unknown> { return this.stored; }
  async saveData(data: unknown): Promise<void> { this.stored = data; }
  registerView(type: string, factory: (leaf: WorkspaceLeaf) => ItemView): void { this.app.viewFactories.set(type, factory); }
  addSettingTab(tab: PluginSettingTab): void { this.tabs.push(tab); }
  addCommand(command: { id: string; name: string; callback: () => void }): void { this.commands.push(command); }
  addRibbonIcon(_icon: string, _label: string, _callback: () => void): void {}
}
export class WorkspaceLeaf {
  type?: string;
  view?: ItemView;
  detached = false;
  constructor(public app: App = new App()) {}
  async setViewState(state: { type: string }): Promise<void> {
    const factory = this.app.viewFactories.get(state.type);
    if (!factory) return;
    this.type = state.type; this.view = factory(this);
    this.app.leaves.push(this);
    await this.view.onOpen();
  }
  detach(): void {
    this.detached = true;
    this.app.leaves = this.app.leaves.filter(leaf => leaf !== this);
    void this.view?.onClose();
  }
}
export class ItemView extends Component {
  contentEl = new Element();
  app: App;
  constructor(public leaf: WorkspaceLeaf) { super(); this.app = leaf.app; }
  async onOpen(): Promise<void> {}
  async onClose(): Promise<void> {}
}
export class Modal {
  static opened: Modal[] = [];
  contentEl = new Element();
  constructor(public app: App) {}
  open(): void { Modal.opened.push(this); this.onOpen(); }
  close(): void { this.onClose(); }
  onOpen(): void {}
  onClose(): void {}
}
export const getIconIds = (): string[] => ['lucide-book', 'lucide-book-open', 'lucide-flame', 'Odd Icon'];
export class SuggestModal<T> extends Modal {
  setPlaceholder(_text: string): void {}
  onChooseSuggestion(_value: T): void {}
}
class Button {
  constructor(private el: Element) {}
  setButtonText(text: string): this { this.el.text = text; return this; }
  setWarning(): this { return this; }
  setCta(): this { return this; }
  setDisabled(value: boolean): this { this.el.disabled=value; return this; }
  onClick(callback: () => void): this { this.el.events.set('click', callback); return this; }
}
class Toggle {
  constructor(private el: Element) {}
  setValue(value: boolean): this { this.el.checked = value; return this; }
  setDisabled(value: boolean): this { this.el.disabled = value; return this; }
  onChange(callback: (value: boolean) => void): this {
    this.el.events.set('change', () => callback(this.el.checked)); return this;
  }
}
class TextControl {
  constructor(private el: Element) {}
  get inputEl(): Element { return this.el; }
  setValue(value: string): this { this.el.value=value; return this; }
  setPlaceholder(_value: string): this { return this; }
  setDisabled(value: boolean): this { this.el.disabled=value; return this; }
  onChange(callback: (value: string)=>void): this { this.el.events.set('change',()=>callback(this.el.value)); return this; }
}
class DropdownControl extends TextControl {
  constructor(private element: Element) { super(element); }
  addOption(value: string,label: string): this { this.element.options[value]=label; return this; }
  get selectEl() { const element = this.element; return { options: Object.entries(element.options).map(([value,text]) => ({value,text,get disabled() { return element.optionDisabled[value] ?? false; },set disabled(disabled: boolean) { element.optionDisabled[value] = disabled; }})) }; }
}
class Slider extends TextControl {
  constructor(private slider: Element) { super(slider); }
  setLimits(min: number, max: number, step: number): this { Object.assign(this.slider.attributes, { min, max, step }); return this; }
  setDynamicTooltip(): this { return this; }
}
export class Setting {
  get controlEl(): Element { return this.el; }
  constructor(private el: Element) {}
  setName(value: string): this { this.el.createEl('label',{text:value}); return this; }
  setDesc(value: string): this { this.el.createEl('p',{text:value}); return this; }
  addText(callback:(control:TextControl)=>void):this { callback(new TextControl(this.el.createEl('input'))); return this; }
  addTextArea(callback:(control:TextControl)=>void):this { callback(new TextControl(this.el.createEl('textarea'))); return this; }
  addDropdown(callback:(control:DropdownControl)=>void):this { callback(new DropdownControl(this.el.createEl('select'))); return this; }
  addSlider(callback:(control:Slider)=>void):this { callback(new Slider(this.el.createEl('input'))); return this; }
  addColorPicker(callback:(control:TextControl)=>void):this { callback(new TextControl(this.el.createEl('input'))); return this; }
  addButton(callback: (button: Button) => void): this { callback(new Button(this.el.createEl('button'))); return this; }
  addToggle(callback: (toggle: Toggle) => void): this { callback(new Toggle(this.el.createEl('input'))); return this; }
}
export class PluginSettingTab {
  containerEl = new Element();
  constructor(_app: App, _plugin: Plugin) {}
}
export class Notice {
  static messages: string[] = [];
  constructor(text: string) { Notice.messages.push(text); }
}
