// Minimal official-API surface for command, startup, confirmation and view tests.
export class Element {
  children: Element[] = [];
  text = '';
  cls = '';
  disabled = false;
  checked = false;
  value = '';
  options: Record<string,string> = {};
  optionDisabled: Record<string,boolean> = {};
  scrollTop = 0;
  parentElement: Element | null = null;
  open = false;
  scrollHeight = 0;
  clientHeight = 0;
  events = new Map<string, () => void>();
  createEl(_tag: string, options: { text?: string; cls?: string } = {}): Element {
    const child = new Element(); Object.assign(child, options); child.parentElement = this; this.children.push(child); return child;
  }
  createDiv(options?: { cls?: string }): Element { return this.createEl('div', options); }
  addClass(cls: string): void { this.cls = cls; }
  setText(text: string): void { this.text = text; }
  // Emptied content collapses, and every element that scrolled it jumps to the top.
  empty(): void {
    this.children = [];
    for (let node: Element | null = this; node; node = node.parentElement) node.scrollTop = 0;
  }
  addEventListener(name: string, callback: () => void): void { this.events.set(name, callback); }
  querySelector(cls: string): Element | undefined { return this.children.find(child => child.cls === cls.slice(1)); }
}
export class FileSystemAdapter {
  constructor(private root: string) {}
  getBasePath(): string { return this.root; }
}
export class TFile { constructor(public path: string) {} }
export class App {
  ready: (() => void)[] = [];
  files: TFile[] = [];
  opened: string[] = [];
  // Where each open asked the editor to go, and the selection it then made.
  located: { line?: number; selection?: [number, number] }[] = [];
  editorView?: MarkdownView;
  leaves: WorkspaceLeaf[] = [];
  viewFactories = new Map<string, (leaf: WorkspaceLeaf) => ItemView>();
  // The note pane a new split starts from, and each split made from it.
  noteLeaf: WorkspaceLeaf | null = null;
  splits: { from: WorkspaceLeaf; direction?: string }[] = [];
  metadataCache = { getFileCache: (_file: TFile) => ({ frontmatter: { status: 'pending' } }) };
  vault = {
    adapter: new FileSystemAdapter('/synthetic-vault'),
    getMarkdownFiles: () => this.files,
    getAbstractFileByPath: (name: string) => this.files.find(file => file.path === name),
  };
  workspace = {
    onLayoutReady: (callback: () => void) => this.ready.push(callback),
    active: null as TFile | null,
    getActiveFile: (): TFile | null => this.workspace.active,
    rootSplit: {},
    getLeavesOfType: (type: string) => this.leaves.filter(leaf => leaf.type === type),
    getRightLeaf: (_split: boolean) => new WorkspaceLeaf(this),
    getMostRecentLeaf: (_root?: unknown) => this.noteLeaf,
    createLeafBySplit: (from: WorkspaceLeaf, direction?: string) => { this.splits.push({ from, direction }); return new WorkspaceLeaf(this); },
    revealLeaf: async (_leaf: WorkspaceLeaf) => {},
    getLeaf: (newLeaf?: boolean) => {
      if (newLeaf === true) return new WorkspaceLeaf(this);
      const app = this;
      return {
        get view() { return app.editorView; },
        openFile: async (file: TFile, state?: { eState?: { line?: number } }) => {
          this.opened.push(file.path);
          if (state) this.located.push({ line: state.eState?.line });
        },
      };
    },
  };
}
export class Plugin {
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
type Position = { line: number; ch: number };
export class MarkdownView {
  constructor(private app: App, private lines: string[]) {}
  getMode(): string { return 'source'; }
  editor = {
    lineCount: () => this.lines.length,
    getLine: (line: number) => this.lines[line],
    setSelection: (from: Position, to: Position) => {
      const last = this.app.located[this.app.located.length - 1];
      if (last) last.selection = [from.line, to.line];
    },
    scrollIntoView: (_range: { from: Position; to: Position }, _center?: boolean) => {},
  };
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
export class ItemView {
  contentEl = new Element();
  app: App;
  constructor(public leaf: WorkspaceLeaf) { this.app = leaf.app; }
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
export class Setting {
  constructor(private el: Element) {}
  setName(value: string): this { this.el.createEl('label',{text:value}); return this; }
  setDesc(value: string): this { this.el.createEl('p',{text:value}); return this; }
  addText(callback:(control:TextControl)=>void):this { callback(new TextControl(this.el.createEl('input'))); return this; }
  addTextArea(callback:(control:TextControl)=>void):this { callback(new TextControl(this.el.createEl('textarea'))); return this; }
  addDropdown(callback:(control:DropdownControl)=>void):this { callback(new DropdownControl(this.el.createEl('select'))); return this; }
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
