import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { Element } from 'obsidian';

/** A process that does only what a test tells it to. */
export class Child extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  killed = false;
  kill(): boolean { this.killed = true; return true; }
}
export const tree = (node: unknown): Element[] => (node as Element).all();
export const texts = (node: unknown): string[] => tree(node).map(el => String(el.text ?? '')).filter(Boolean);
export const button = (node: unknown, label: string, index = 0): Element => tree(node).filter(el => el.text === label && el.events.has('click'))[index]!;
export const click = (node: unknown, label: string, index = 0): unknown => button(node, label, index).events.get('click')!({ target: null });
export const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };
/** The first control after a label. */
export const field = (node: unknown, label: string): Element => {
  const all = tree(node), index = all.findIndex(el => el.text === label);
  if (index < 0) throw new Error(`No field ${label}`);
  return all.slice(index + 1).find(el => el.events.has('change'))!;
};
export const choose = (node: unknown, label: string, value: string | boolean): void => {
  const input = field(node, label);
  if (typeof value === 'boolean') input.checked = value; else input.value = value;
  input.events.get('change')!();
};
