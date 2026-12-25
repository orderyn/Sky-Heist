import { clamp } from '../math';
import { type Hero, levelOf, pointsLeft, priceOfBack } from '../hero/hero';
import { canGiveBack, isWhole, LINKS, NODES, START_AT, startOf, STARTS, type Trait, TRAITS, wayTo } from '../hero/tree';
import { device } from '../input/device';
import { type Role, ROLES } from '../sim/roles';
import { inShards } from './bag';
import { fillList, find, part, setIcon, setText } from './dom';
import { KIND, PART_TEXTS, sumOf, textOf } from './tree-words';
import { ROLE_NAMES } from './words';

const SVG = 'http://www.w3.org/2000/svg';
/** How big the nodes are, in units of the tree. */
const SIZES = { small: 6.5, large: 10.5, keystone: 13 };
/** From the middle of the tree to its edge, with the names. */
const EDGE = 352;
/** A press that slides less than this is meant for a node, in pixels. */
const SLIP = 8;
/** A finger hits the node that is this close, and a mouse one that is a bit closer, in pixels. */
const NEAR = { touch: 26, mouse: 14 };
const MOST_ZOOM = 4;
/** On a small screen, a finger has to be able to hit the nodes. */
const LEAST_FOR_TOUCH = 1.25;
/** From here on, there is room for all names. */
const CLOSE = 1.6;

interface Options {
  hero: Hero;
  /** Takes over a changed tree. */
  change(role: Role, nodes: number[]): void;
  /** Why nothing can be changed right now, if so. */
  blocked(): string | undefined;
  close(): void;
}

function draw(name: string, attributes: Record<string, string | number>, parent: Element): SVGElement {
  const element = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  parent.append(element);
  return element;
}

/** Rounded corners for a square that stands on its tip. */
const diamond = (size: number) => `M0 ${-size}L${size} 0L0 ${size}L${-size} 0Z`;

/** The skill tree, which takes up the whole window. */
export class TreeScreen {
  private readonly screen = find('tree');
  private readonly view = this.screen.querySelector<SVGSVGElement>('svg.web')!;
  private readonly web = draw('g', {}, this.view);
  private readonly nodes: SVGElement[];
  private readonly links: SVGElement[];
  private readonly starts: SVGElement[];
  private readonly action = find<HTMLButtonElement>('tree-action');
  private readonly clear = find<HTMLButtonElement>('tree-clear');
  private role: Role = 'dps';
  /** The node that the player is looking at. */
  private picked: number | undefined;
  /** What part of the tree is in view: the point in the middle, and pixels for each unit. */
  private at = { x: 0, y: 0, zoom: 1 };
  private readonly fingers = new Map<number, { x: number; y: number }>();
  private pressed: { x: number; y: number; slid: boolean } | undefined;
  private hasFocusFrom: Element | null = null;

  constructor(private readonly options: Options) {
    const { web } = this;
    const lines = draw('g', { class: 'links' }, web);
    this.starts = ROLES.flatMap((role) => {
      const from = startOf(role);
      return STARTS[role].map((id) => {
        const { x, y } = NODES[id]!;
        const line = draw('line', { x1: from.x, y1: from.y, x2: x, y2: y }, lines);
        line.dataset.seat = String(ROLES.indexOf(role));
        return line;
      });
    });
    this.links = LINKS.map(([a, b]) => {
      const [one, other] = [NODES[a]!, NODES[b]!];
      return draw('line', { x1: one.x, y1: one.y, x2: other.x, y2: other.y }, lines);
    });
    for (const role of ROLES) this.drawPart(role);
    const names = draw('g', { class: 'names' }, this.view);
    this.nodes = NODES.map((node) => {
      const { size, gives, x, y } = node;
      const kind = gives in TRAITS ? KIND[gives as Trait] : size;
      const group = draw('g', { class: `node ${size} ${kind}`, transform: `translate(${x} ${y})` }, web);
      const shape = size === 'keystone' ? 'path' : 'circle';
      draw(shape, size === 'keystone' ? { d: diamond(SIZES.keystone) } : { r: SIZES[size] }, group);
      if (size !== 'small') {
        const { name } = textOf(node, 'tank', []);
        // In the middle, the names only have room from up close.
        const isInMiddle = Math.hypot(x, y) < 60;
        const label = draw('text', { x, y: y + SIZES[size] + 9, ...(isInMiddle && { class: 'near' }) }, names);
        label.textContent = name;
      }
      return group;
    });

    // They go on top of all nodes.
    web.append(names);

    fillList(find('tree-roles'), [...ROLES], (tab, role) => {
      tab.dataset.seat = String(ROLES.indexOf(role));
      setIcon(part(tab, 'icon'), role);
      setText(part(tab, 'role'), ROLE_NAMES[role]);
      tab.onclick = () => this.turnTo(role);
    });
    this.action.addEventListener('click', () => this.act());
    this.clear.addEventListener('click', () => this.save([]));
    find('tree-close').addEventListener('click', () => this.close());
    this.listen();
  }

  get isOpen(): boolean {
    return !this.screen.hidden;
  }

  open(role: Role): void {
    this.hasFocusFrom = document.activeElement;
    this.screen.hidden = false;
    this.turnTo(role);
    find('tree-close').focus({ preventScroll: true });
  }

  close(): void {
    if (!this.isOpen) return;
    this.screen.hidden = true;
    this.fingers.clear();
    this.options.close();
    if (this.hasFocusFrom instanceof HTMLElement) this.hasFocusFrom.focus({ preventScroll: true });
  }

  /** Shows what the hero has now. */
  refresh(): void {
    if (!this.isOpen) return;
    const { hero, blocked } = this.options;
    const { role, picked } = this;
    const taken = hero.trees[role];
    const left = pointsLeft(hero, role);
    const reason = blocked();
    const seat = ROLES.indexOf(role);
    this.screen.dataset.seat = String(seat);

    const way = picked === undefined ? [] : wayTo(role, taken, picked);
    const canPay = way.length <= left;
    NODES.forEach(({ id }) => {
      const { classList } = this.nodes[id]!;
      classList.toggle('taken', taken.includes(id));
      classList.toggle('next', !taken.includes(id) && wayTo(role, taken, id).length === 1);
      classList.toggle('way', way.includes(id));
      classList.toggle('picked', id === picked);
    });
    LINKS.forEach(([a, b], index) => {
      const has = (id: number) => taken.includes(id) || way.includes(id);
      const { classList } = this.links[index]!;
      classList.toggle('taken', taken.includes(a) && taken.includes(b));
      classList.toggle('way', way.length > 0 && has(a) && has(b) && (way.includes(a) || way.includes(b)));
    });
    let index = 0;
    for (const one of ROLES) {
      for (const id of STARTS[one]) {
        const { classList } = this.starts[index++]!;
        classList.toggle('own', one === role);
        classList.toggle('taken', one === role && taken.includes(id));
      }
    }
    this.screen.classList.toggle('short', !canPay);

    setText(find('tree-points'), left === 1 ? '1 point left' : `${left} points left`);
    find('tree-points').classList.toggle('some', left > 0);
    const all = priceOfBack(hero, taken.length);
    // Shards only matter here once taking something back costs any.
    setText(find('tree-level'), `Level ${levelOf(hero)}${priceOfBack(hero, 1) > 0 ? ` · ${inShards(hero.gear.shards)}` : ''}`);
    for (const tab of find('tree-roles').querySelectorAll('button')) {
      tab.setAttribute('aria-pressed', String(tab.dataset.seat === String(seat)));
    }

    find('tree-node').hidden = picked === undefined;
    find('tree-intro').hidden = picked !== undefined;
    if (picked !== undefined) this.describe(picked, way, left, reason);
    this.action.hidden = picked === undefined;
    const sum = sumOf(taken, device.byTouch);
    find('tree-sum').hidden = sum.length === 0;
    fillList(find('tree-list'), sum, setText);
    this.clear.hidden = taken.length === 0;
    setText(this.clear, all > 0 ? `Take all back for ${inShards(all)}` : 'Take all back');
    this.clear.disabled = reason !== undefined || all > hero.gear.shards;
  }

  private describe(id: number, way: number[], left: number, reason: string | undefined): void {
    const { role } = this;
    const { hero } = this.options;
    const taken = hero.trees[role];
    const cost = priceOfBack(hero, 1);
    const { name, gain, price, warning } = textOf(NODES[id]!, role, taken, device.byTouch);
    setText(find('tree-name'), name);
    setText(find('tree-gain'), gain);
    setText(find('tree-price'), price ?? '');
    setText(find('tree-warning'), warning ?? '');
    const has = taken.includes(id);
    const canGive = has && canGiveBack(role, taken, id);
    const count = way.length;
    this.action.disabled = reason !== undefined || (has ? !canGive || cost > hero.gear.shards : count > left);
    setText(this.action, has ? (cost > 0 ? `Take back for ${inShards(cost)}` : 'Take back') : count === 1 ? 'Take for 1 point' : `Take for ${count} points`);
    const missing = count - left;
    const why = has
      ? canGive
        ? cost > hero.gear.shards
          ? 'You do not have enough shards. Break items to get some.'
          : ''
        : 'Other nodes hang on this one. Take them back first.'
      : missing > 0
        ? `You need ${missing} more ${missing === 1 ? 'point' : 'points'}.`
        : count > 1
          ? 'This also takes the nodes on the way there.'
          : '';
    setText(find('tree-why'), reason ?? why);
  }

  private turnTo(role: Role): void {
    this.role = role;
    this.picked = undefined;
    this.center();
    this.refresh();
  }

  /** Takes the picked node with all that lead to it, or gives it back. */
  private act(): void {
    const { role, picked } = this;
    const { hero, blocked } = this.options;
    if (picked === undefined || blocked()) return;
    const taken = hero.trees[role];
    if (canGiveBack(role, taken, picked)) this.save(taken.filter((id) => id !== picked));
    else if (!taken.includes(picked)) {
      const way = wayTo(role, taken, picked);
      if (way.length <= pointsLeft(hero, role)) this.save([...taken, ...way]);
    }
  }

  private save(nodes: number[]): void {
    if (this.options.blocked() || !isWhole(this.role, nodes)) return;
    this.options.change(this.role, nodes);
    this.refresh();
  }

  private pick(id: number | undefined): void {
    if (id === this.picked) return;
    this.picked = id;
    this.refresh();
  }

  /* What is in view */

  /** The part of the window that the tree is in, in pixels. */
  private get room(): DOMRect {
    return this.view.getBoundingClientRect();
  }

  private get leastZoom(): number {
    const { width, height } = this.room;
    return Math.min(width, height) / (2 * EDGE);
  }

  /** Shows the whole tree, or the part of the role where that would be too small. */
  private center(): void {
    const { leastZoom } = this;
    const isSmall = device.byTouch && leastZoom < LEAST_FOR_TOUCH * 0.75;
    const start = startOf(this.role);
    const closer = 1.45;
    this.at = isSmall ? { x: start.x * closer, y: start.y * closer, zoom: LEAST_FOR_TOUCH } : { x: 0, y: 0, zoom: leastZoom };
    this.place();
  }

  private place(): void {
    const { at, web } = this;
    const { width, height } = this.room;
    at.zoom = clamp(at.zoom, this.leastZoom, MOST_ZOOM);
    // The tree never gets out of sight.
    const free = (size: number) => Math.max(0, EDGE - size / 2 / at.zoom);
    at.x = clamp(at.x, -free(width), free(width));
    at.y = clamp(at.y, -free(height), free(height));
    this.view.classList.toggle('close', at.zoom >= CLOSE);
    web.setAttribute('transform', `translate(${width / 2 - at.x * at.zoom} ${height / 2 - at.y * at.zoom}) scale(${at.zoom})`);
  }

  /** Zooms so that what is at a point of the window stays there. */
  private zoomAt(clientX: number, clientY: number, times: number): void {
    const { at } = this;
    const { left, top, width, height } = this.room;
    const [right, down] = [clientX - left - width / 2, clientY - top - height / 2];
    const zoom = clamp(at.zoom * times, this.leastZoom, MOST_ZOOM);
    at.x += right / at.zoom - right / zoom;
    at.y += down / at.zoom - down / zoom;
    at.zoom = zoom;
    this.place();
  }

  private nodeAt({ clientX, clientY, pointerType }: PointerEvent): number | undefined {
    const { at } = this;
    const { left, top, width, height } = this.room;
    const x = (clientX - left - width / 2) / at.zoom + at.x;
    const y = (clientY - top - height / 2) / at.zoom + at.y;
    const far = (id: number) => Math.hypot(NODES[id]!.x - x, NODES[id]!.y - y);
    const { id } = NODES.reduce((best, node) => (far(node.id) < far(best.id) ? node : best));
    return far(id) * at.zoom <= NEAR[pointerType === 'mouse' ? 'mouse' : 'touch'] || far(id) <= SIZES[NODES[id]!.size] ? id : undefined;
  }

  private listen(): void {
    const { view, fingers } = this;
    // The outline of the focus is for the keyboard.
    view.addEventListener('mousedown', (event) => event.preventDefault());
    view.addEventListener('pointerdown', (event) => {
      view.setPointerCapture(event.pointerId);
      fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      this.pressed = { x: event.clientX, y: event.clientY, slid: fingers.size > 1 };
    });
    view.addEventListener('pointermove', (event) => {
      const finger = fingers.get(event.pointerId);
      if (!finger) {
        // A mouse shows what a node does without a click.
        if (event.pointerType === 'mouse') this.pick(this.nodeAt(event) ?? this.picked);
        return;
      }
      const { pressed } = this;
      if (pressed && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > SLIP) pressed.slid = true;
      if (!pressed?.slid) return;
      const others = [...fingers].filter(([id]) => id !== event.pointerId).map(([, one]) => one);
      // With two fingers, each one moves the tree by its half.
      const share = 1 / fingers.size;
      this.at.x -= ((event.clientX - finger.x) * share) / this.at.zoom;
      this.at.y -= ((event.clientY - finger.y) * share) / this.at.zoom;
      const [other] = others;
      if (other) {
        const gap = (one: { x: number; y: number }) => Math.max(20, Math.hypot(one.x - other.x, one.y - other.y));
        const now = { x: event.clientX, y: event.clientY };
        this.zoomAt((now.x + other.x) / 2, (now.y + other.y) / 2, gap(now) / gap(finger));
      }
      Object.assign(finger, { x: event.clientX, y: event.clientY });
      this.place();
    });
    view.addEventListener('pointerup', (event) => {
      const isPress = fingers.size === 1 && this.pressed?.slid === false;
      fingers.delete(event.pointerId);
      if (!isPress) return;
      const id = this.nodeAt(event);
      // A finger has to look at a node before it can take it.
      const acts = id !== undefined && (event.pointerType === 'mouse' || id === this.picked);
      this.pick(id);
      if (acts) this.act();
    });
    view.addEventListener('pointercancel', ({ pointerId }) => fingers.delete(pointerId));
    view.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        this.zoomAt(event.clientX, event.clientY, Math.exp(-0.0015 * event.deltaY * (event.deltaMode === 1 ? 20 : 1)));
      },
      { passive: false },
    );
    view.addEventListener('keydown', (event) => this.press(event));
    find('tree-in').addEventListener('click', () => this.zoomFromMiddle(1.4));
    find('tree-out').addEventListener('click', () => this.zoomFromMiddle(1 / 1.4));
    addEventListener('resize', () => this.isOpen && this.place());
    addEventListener('keydown', ({ code }) => {
      if (code === 'Escape') this.close();
    });
  }

  private zoomFromMiddle(times: number): void {
    const { left, top, width, height } = this.room;
    this.zoomAt(left + width / 2, top + height / 2, times);
  }

  /** The arrow keys go from node to node. */
  private press(event: KeyboardEvent): void {
    const ways: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const way = ways[event.key];
    if (event.key === 'Enter' || event.key === ' ') this.act();
    else if (!way) return;
    else {
      const from = this.picked === undefined ? startOf(this.role) : NODES[this.picked]!;
      const costs = NODES.filter(({ id }) => id !== this.picked).flatMap(({ id, x, y }) => {
        const ahead = (x - from.x) * way[0] + (y - from.y) * way[1];
        const aside = Math.abs((x - from.x) * way[1]) + Math.abs((y - from.y) * way[0]);
        return ahead > 1 ? [{ id, cost: ahead + 2 * aside }] : [];
      });
      const [next] = costs.sort((a, b) => a.cost - b.cost);
      if (next) {
        this.pick(next.id);
        const { x, y } = NODES[next.id]!;
        if (this.at.zoom > this.leastZoom * 1.05) Object.assign(this.at, { x, y });
        this.place();
      }
    }
    event.preventDefault();
  }

  /** The start of a role, and the name of its part around it. */
  private drawPart(role: Role): void {
    const { web } = this;
    const { x, y } = startOf(role);
    const start = draw('g', { class: 'start', transform: `translate(${x} ${y})` }, web);
    start.dataset.seat = String(ROLES.indexOf(role));
    draw('circle', { r: 14 }, start);
    draw('use', { href: `#${role}`, x: -13, y: -13, width: 26, height: 26 }, start);
    // In the corners, where there are no nodes.
    const out = (START_AT + 262) / Math.SQRT2;
    const [right, down] = [Math.sign(x), Math.sign(y)];
    const text = draw('g', { class: 'part', transform: `translate(${right * out} ${down * out})` }, web);
    text.dataset.seat = String(ROLES.indexOf(role));
    draw('text', { y: 0, 'text-anchor': right > 0 ? 'start' : 'end' }, text).textContent = ROLE_NAMES[role];
    draw('text', { y: 13, class: 'about', 'text-anchor': right > 0 ? 'start' : 'end' }, text).textContent = PART_TEXTS[role];
  }
}
