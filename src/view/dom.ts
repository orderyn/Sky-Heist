export const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Leaves the page alone when nothing changed, since this runs every frame. */
export function setText(element: Element, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

export function setBar(bar: HTMLElement, value: number, full: number): void {
  const portion = full > 0 ? value / full : 0;
  bar.style.setProperty('--left', String(portion));
  bar.setAttribute('aria-valuenow', String(Math.ceil(portion * 100)));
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

export const part = (row: HTMLElement, name: string) => row.querySelector<HTMLElement>(`.${name}`)!;

/** Keeps what a player puts in a field for their next visit. */
export function remember(field: HTMLInputElement): void {
  // Some browsers let a page store nothing, which is no reason to stop the game.
  try {
    field.value = localStorage.getItem(field.id) ?? field.value;
  } catch {}
  field.addEventListener('input', () => {
    try {
      localStorage.setItem(field.id, field.value);
    } catch {}
  });
}
