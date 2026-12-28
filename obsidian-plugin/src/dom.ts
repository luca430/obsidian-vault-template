import { App, Component, MarkdownRenderer } from 'obsidian';

/** Rebuild part of a window without moving it.
 *
 * Emptying an element briefly collapses it, and the element that scrolls then jumps to
 * the top. Which element scrolls depends on where the content sits and on the theme: a
 * modal's frame or content, a settings pane or a sidebar. Every scrolled one from the
 * element up is put back after the rebuild.
 */
export function keepScroll(el: HTMLElement, rebuild: () => void): void {
  const scrolled: [HTMLElement, number][] = [];
  for (let node: HTMLElement | null = el; node; node = node.parentElement) {
    if (node.scrollTop) scrolled.push([node, node.scrollTop]);
  }
  rebuild();
  for (const [node, top] of scrolled) node.scrollTop = top;
}

/** A collapsible section that stays open across rebuilds while the user keeps it open. */
export function section(parent: HTMLElement, label: string, open: Set<string>, key = label): HTMLDetailsElement {
  const details = parent.createEl('details');
  details.open = open.has(key);
  details.createEl('summary', { text: label });
  details.addEventListener('toggle', () => { if (details.open) open.add(key); else open.delete(key); });
  return details;
}

/** Markdown with formulas, as Obsidian shows it. Links to notes go to `open`, not to a tab. */
export function markdown(app: App, text: string, el: HTMLElement, source: string, component: Component, open?: (link: string) => void): void {
  if (open) {
    el.addEventListener('click', event => {
      const link = (event.target as HTMLElement | null)?.closest?.('a.internal-link');
      const target = link?.getAttribute('data-href') ?? link?.getAttribute('href');
      if (!target) return;
      event.preventDefault(); event.stopPropagation(); open(target);
    });
  }
  void MarkdownRenderer.render(app, text, el, source, component);
}

let names = 0;
/** A name for screen readers only: Obsidian shows an aria-label as a popup under the pointer. */
export function named(el: HTMLElement | SVGElement, name: string): void {
  const text = document.createElementNS('http://www.w3.org/1999/xhtml', 'span');
  text.textContent = name; text.setAttribute('id', `research-vault-name-${++names}`); text.setAttribute('hidden', '');
  el.appendChild(text); el.setAttribute('aria-labelledby', `research-vault-name-${names}`);
}

/** A keyboard-reachable control that is not a plain button, such as a card or a row. */
export function activate(el: HTMLElement | SVGElement, label: string, action: () => void): void {
  el.setAttribute('role', 'button'); el.setAttribute('tabindex', '0'); named(el, label);
  el.addEventListener('click', action as EventListener);
  el.addEventListener('keydown', event => {
    const key = (event as KeyboardEvent).key;
    if (key === 'Enter' || key === ' ') { event.preventDefault(); action(); }
  });
}
