import { App, Setting, SuggestModal, getIconIds, setIcon } from 'obsidian';
import { keepScroll, section } from '../dom';
import { LogStore } from './index';
import { sample } from './lines';
import { HEADS, Look, PALETTE, SIZES, STROKES, Size, defaultLook } from './look';
import { KINDS, Kind } from './model';
import { LINES } from './relations';

/** Finds one of the icons that come with Obsidian by its name. */
export class IconPicker extends SuggestModal<string> {
  constructor(app: App, private choose: (icon: string) => void) { super(app); this.setPlaceholder('Search icons by their English name, such as book or flame'); }
  getSuggestions(query: string): string[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const names = getIconIds().map(id => id.replace(/^lucide-/, '')).filter(id => /^[a-z0-9-]{1,80}$/.test(id));
    return [...new Set(names)].filter(name => words.every(word => name.includes(word))).slice(0, 200);
  }
  renderSuggestion(icon: string, el: HTMLElement): void {
    el.addClass('research-log-icon-choice');
    setIcon(el.createEl('span'), icon); el.createEl('span', { text: icon });
  }
  onChooseSuggestion(icon: string): void { this.choose(icon); }
}

export interface AppearanceHost {
  app: App;
  store: LogStore;
  look: Look;
  // Which parts are unfolded.
  open: Set<string>;
  confirm(title: string, message: string, label: string, proceed: () => void): void;
  /** Saves the look and redraws an open Research Log. */
  changed(): void;
}

/** The settings of how the Research Log looks. Notes are never touched by them. */
export function appearance(parent: HTMLElement, host: AppearanceHost): void {
  const el = parent.createDiv();
  const build = () => keepScroll(el, () => { el.empty(); content(el, host, build); });
  build();
}

function content(el: HTMLElement, host: AppearanceHost, rebuild: () => void): void {
  const { look, store } = host;
  const change = (apply: () => void) => { apply(); host.changed(); rebuild(); };
  const color = (setting: Setting, value: string, set: (color: string) => void) => {
    const custom = value.startsWith('#');
    setting.addDropdown(input => {
      for (const name of Object.keys(PALETTE)) input.addOption(name, name[0].toUpperCase() + name.slice(1));
      input.addOption('custom', 'Custom color').setValue(custom ? 'custom' : value)
        .onChange(next => change(() => set(next === 'custom' ? PALETTE[value] ?? value : next)));
    });
    if (custom) setting.addColorPicker(input => input.setValue(value).onChange(next => { set(next); host.changed(); }));
  };
  const slider = (parent: HTMLElement, size: Size) => {
    const { name, min, max, step } = SIZES[size];
    new Setting(parent).setName(name).addSlider(input => input.setLimits(min, max, step).setValue(look.sizes[size]).setDynamicTooltip()
      .onChange(value => { look.sizes[size] = value; host.changed(); }));
  };

  const arrows = section(el, 'Arrows', host.open);
  for (const [relation, meaning] of LINES) {
    const line = look.lines[relation], setting = new Setting(arrows).setName(meaning[0].toUpperCase() + meaning.slice(1));
    setting.controlEl.appendChild(sample(relation, line));
    color(setting, line.color, value => { line.color = value; });
    setting.addDropdown(input => {
      for (const [key, name] of Object.entries(STROKES)) input.addOption(key, name);
      input.setValue(line.stroke).onChange(value => change(() => { line.stroke = value as typeof line.stroke; }));
    });
    setting.addDropdown(input => {
      for (const [key, name] of Object.entries(HEADS)) input.addOption(key, name);
      input.setValue(line.head).onChange(value => change(() => { line.head = value as typeof line.head; }));
    });
  }
  slider(arrows, 'thickness');

  const cards = section(el, 'Cards and spacing', host.open);
  cards.createEl('p', { text: 'Cards keep their arrangement: it grows or shrinks as a whole.', cls: 'setting-item-description' });
  for (const size of ['cardWidth', 'cardHeight', 'gapX', 'gapY'] as const) slider(cards, size);

  const icons = section(el, 'Icons', host.open);
  for (const kind of Object.keys(KINDS) as Kind[]) {
    const setting = new Setting(icons).setName(KINDS[kind].label).setDesc(look.icons[kind]);
    setIcon(setting.controlEl.createEl('span', { cls: 'research-log-icon' }), look.icons[kind]);
    setting.addButton(button => button.setButtonText('Choose').onClick(() => new IconPicker(host.app, icon => change(() => { look.icons[kind] = icon; })).open()));
  }

  const questions = section(el, 'Colors of your central questions', host.open);
  const list = questions.createDiv();
  const rows = [...store.log.entries.values()].filter(entry => entry.kind === 'question');
  if (!rows.length) list.createEl('p', { text: 'No central questions yet. Add one with New question in the Research Log.', cls: 'setting-item-description' });
  for (const entry of rows) {
    const setting = new Setting(list).setName(entry.title), dot = setting.controlEl.createEl('span', { cls: 'research-log-swatch' });
    const paint = () => dot.style.setProperty('--entry-color', store.color(entry.path));
    paint(); color(setting, store.colorName(entry.path), value => { store.paint(entry.path, value); paint(); });
  }

  new Setting(el).setName('Default appearance').setDesc('Arrows, cards, spacing and icons. The colors of your central questions stay.')
    .addButton(button => button.setButtonText('Restore defaults').onClick(() => host.confirm(
      'Restore the default appearance?', 'Your changes to arrows, cards, spacing and icons are lost. Notes and the arrangement of the cards stay.', 'Restore',
      () => change(() => { Object.assign(look, defaultLook()); }))));
}
