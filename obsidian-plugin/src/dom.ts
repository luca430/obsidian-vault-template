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
