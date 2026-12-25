import type { Role } from '../sim/roles';

export const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Leaves the page alone when nothing changed, since this runs every frame. */
export function setText(element: Element, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

/** `guard` is what a Barrier takes before the bar gets any shorter. */
export function setBar(bar: HTMLElement, value: number, full: number, guard = 0): void {
  const portion = full > 0 ? value / full : 0;
  bar.style.setProperty('--guard', String(full > 0 ? guard / full : 0));
  bar.style.setProperty('--left', String(portion));
  bar.setAttribute('aria-valuenow', String(Math.ceil(portion * 100)));
}

/** Shows how full a meter is, from 0 to 1. */
export function setMeter(meter: HTMLElement, share: number): void {
  meter.style.setProperty('--left', String(share));
  meter.setAttribute('aria-valuenow', String(Math.floor(share * 100)));
}

/** Shows one copy of a list's template for each item, and fills it in. */
export function fillList<T>(
  list: HTMLElement,
  items: T[],
  fill: (row: HTMLElement, item: T) => void,
): void {
  const template = list.querySelector('template')!;
  const rows = [...list.children].filter((child) => child !== template) as HTMLElement[];
  while (rows.length < items.length) {
    const row = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    list.append(row);
    rows.push(row);
  }
  for (const extra of rows.splice(items.length)) extra.remove();
  items.forEach((item, index) => fill(rows[index]!, item));
}

/** Shows the sign of a role in an `svg`. */
export function setIcon(svg: Element, role: Role): void {
  const use = svg.querySelector('use')!;
  if (use.getAttribute('href') !== `#${role}`) use.setAttribute('href', `#${role}`);
}

export const part = (row: HTMLElement, name: string) => row.querySelector<HTMLElement>(`.${name}`)!;

/** What was stored on an earlier visit. */
export function recall(key: string): string | undefined {
  // Some browsers let a page store nothing, which is no reason to stop the game.
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

export function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

/** Keeps what a player puts in a field for their next visit. */
export function remember(field: HTMLInputElement): void {
  field.value = recall(field.id) ?? field.value;
  field.addEventListener('input', () => store(field.id, field.value));
}
