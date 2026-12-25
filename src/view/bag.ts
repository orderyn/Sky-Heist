import { type Gear, type GearChange, isPlain, type Item, packGear, SLOTS, unpackGear, wornBy, wornLike, worthOf } from '../hero/gear';
import { type Hero, levelOf } from '../hero/hero';
import { device } from '../input/device';
import type { EffectName } from '../sound/effects';
import { type Role, ROLES } from '../sim/roles';
import { tuning } from '../tuning';
import { fillList, find, part, setIcon, setText } from './dom';
import { aboutItem, extraText, mainText, nameOfItem, rulesOf, SLOT_NAMES, sumOfWorn } from './gear-words';
import { ROLE_NAMES } from './words';

const { bag: SPACE, forge, rarities } = tuning.gear;

interface Options {
  hero: Hero;
  /** Asks for a change, and says whether it was made. */
  change(change: GearChange): Promise<boolean>;
  /** Why nothing can be changed right now, if so. */
  blocked(): string | undefined;
  play(sound: EffectName): void;
  /** `resumes` is false for a player who wants to go to the menu. */
  close(resumes: boolean): void;
}

const SOUNDS: Record<GearChange['act'], EffectName | undefined> = {
  ...{ wear: 'pickedUp', takeOff: 'pickedUp', automatic: undefined },
  ...{ break: 'shattered', clear: 'shattered', swap: 'forged', add: 'forged', raise: 'forged' },
};

export const inShards = (count: number) => (count === 1 ? '1 shard' : `${count} shards`);

/** Whether an item is better than what the hero wears there now. */
const isBetter = (gear: Gear, item: Item) => {
  const worn = wornLike(gear, item);
  return !worn || worthOf(item) > worthOf(worn);
};
/** How many things in the bag are better for a role than what it wears. */
export const betterFor = (gear: Gear, role: Role): number =>
  gear.bag.filter((item) => (item.role === undefined || item.role === role) && isBetter(gear, item)).length;

/** What the hero wears and carries, which takes up the whole window. At the forge, items can also be made better here. */
export class BagScreen {
  private readonly screen = find('bag');
  private readonly automatic = find<HTMLInputElement>('bag-automatic');
  private role: Role = 'dps';
  /** The number of the item that the player is looking at. */
  private picked: number | undefined;
  private atForge = false;
  /** Set while the server thinks about a change. */
  private busy = false;
  /** What went wrong with the last change. */
  private trouble = '';

  constructor(private readonly options: Options) {
    fillList(find('bag-roles'), [...ROLES], (tab, role) => {
      tab.dataset.seat = String(ROLES.indexOf(role));
      setIcon(part(tab, 'icon'), role);
      setText(part(tab, 'role'), ROLE_NAMES[role]);
      tab.onclick = () => this.turnTo(role);
    });
    find('bag-close').addEventListener('click', () => this.close(true));
    find('bag-clear').addEventListener('click', () => void this.ask({ act: 'clear' }));
    this.automatic.addEventListener('change', () => void this.ask({ act: 'automatic', on: this.automatic.checked }));
    find('bag-wear').addEventListener('click', () => this.wear());
    find('bag-break').addEventListener('click', () => this.breakPicked());
    find('bag-add').addEventListener('click', () => this.work('add'));
    find('bag-raise').addEventListener('click', () => this.work('raise'));
    addEventListener('keydown', (event) => {
      if (event.code !== 'Escape' || !this.isOpen) return;
      event.preventDefault();
      this.close(false);
    });
  }

  get isOpen(): boolean {
    return !this.screen.hidden;
  }

  open(role: Role, atForge: boolean): void {
    this.atForge = atForge;
    this.trouble = '';
    this.screen.hidden = false;
    this.turnTo(role);
    find('bag-close').focus({ preventScroll: true });
  }

  close(resumes: boolean): void {
    if (!this.isOpen) return;
    this.screen.hidden = true;
    this.options.close(resumes);
  }

  /** Shows what the hero has now. */
  refresh(): void {
    if (!this.isOpen) return;
    const { hero, blocked } = this.options;
    const { role } = this;
    const { gear } = hero;
    const reason = blocked();
    const isStill = this.busy || reason !== undefined;
    this.screen.dataset.seat = String(ROLES.indexOf(role));
    setText(find('bag-title'), this.atForge ? 'The Forge' : 'Equipment');
    setText(find('bag-shards'), inShards(gear.shards));
    for (const tab of find('bag-roles').querySelectorAll('button')) {
      tab.setAttribute('aria-pressed', String(tab.dataset.seat === this.screen.dataset.seat));
    }

    const worn = wornBy(gear, role);
    fillList(find('bag-worn'), [...SLOTS], (row, slot) => {
      setText(part(row, 'slot-name'), SLOT_NAMES[slot]);
      const item = worn.find((one) => one.slot === slot);
      this.fillPlace(row.querySelector('button')!, item);
      setText(part(row, 'name'), item ? nameOfItem(item) : 'Nothing');
      part(row, 'name').dataset.rarity = item?.rarity ?? '';
    });
    // What came last is what the player wants to see first.
    const carried = [...gear.bag].reverse();
    const places = Array.from({ length: Math.max(SPACE, carried.length) }, (_, i) => carried[i]);
    fillList(find('bag-items'), places, (row, item) => {
      const button = row.querySelector('button')!;
      this.fillPlace(button, item);
      const fits = item && (item.role === undefined || item.role === role);
      button.classList.toggle('better', Boolean(fits && isBetter(gear, item)));
      button.classList.toggle('other', Boolean(item && !fits));
    });
    setText(find('bag-count'), `${gear.bag.length} of ${SPACE}`);
    find('bag-count').classList.toggle('full', gear.bag.length >= SPACE);
    this.automatic.checked = gear.breaks;
    this.automatic.disabled = isStill;

    const plain = gear.bag.filter(isPlain);
    const clear = find<HTMLButtonElement>('bag-clear');
    clear.hidden = plain.length === 0;
    clear.disabled = isStill;
    setText(clear, `Break ${plain.length} normal and magic for ${inShards(plain.reduce((sum, one) => sum + rarities[one.rarity].shards, 0))}`);

    const item = this.itemOf(this.picked);
    find('bag-item').hidden = !item;
    find('bag-intro').hidden = item !== undefined;
    const sum = sumOfWorn(unpackGear(packGear(gear, role)), role, device.byTouch);
    find('bag-sum').hidden = item !== undefined || sum.length === 0;
    fillList(find('bag-list'), sum, setText);
    if (item) this.describe(item, isStill);
    setText(find('bag-why'), reason ?? this.trouble);
  }

  /** One place, with an item in it or without. */
  private fillPlace(button: HTMLButtonElement, item: Item | undefined): void {
    button.disabled = !item;
    button.dataset.rarity = item?.rarity ?? '';
    button.setAttribute('aria-pressed', String(item !== undefined && item.id === this.picked));
    button.setAttribute('aria-label', item ? `${nameOfItem(item)}, ${aboutItem(item)}` : 'Empty');
    const sign = button.querySelector('use')!;
    const href = item ? `#${item.role ?? item.slot}` : '';
    if (sign.getAttribute('href') !== href) sign.setAttribute('href', href);
    setText(part(button, 'level'), item ? String(item.level) : '');
    button.onclick = () => this.pick(item?.id);
    button.ondblclick = () => this.wear();
  }

  private describe(item: Item, isStill: boolean): void {
    const { hero } = this.options;
    const { gear } = hero;
    const isWorn = gear.worn.includes(item);
    // At the forge, the extra values stand next to their buttons.
    this.write(find('bag-picked'), item, !this.atForge);
    const before = wornLike(gear, item);
    find('bag-before').hidden = isWorn || !before;
    if (before) this.write(find('bag-worn-now'), before);

    const wear = find<HTMLButtonElement>('bag-wear');
    setText(wear, isWorn ? 'Take off' : item.role && item.role !== this.role ? `Put on as ${ROLE_NAMES[item.role]}` : 'Put on');
    wear.disabled = isStill || (isWorn && gear.bag.length >= SPACE);
    const breaking = find<HTMLButtonElement>('bag-break');
    breaking.hidden = isWorn;
    breaking.disabled = isStill;
    setText(breaking, `Break for ${inShards(rarities[item.rarity].shards)}`);

    const { atForge } = this;
    find('bag-forge').hidden = !atForge;
    find('bag-far').hidden = atForge;
    if (!atForge) return;
    const can = (price: number) => !isStill && gear.shards >= price;
    fillList(find('bag-swaps'), item.extras, (row, extra) => {
      setText(part(row, 'text'), extraText(extra, item.level, device.byTouch));
      const button = row.querySelector('button')!;
      setText(button, `Swap for ${forge.swap}`);
      button.disabled = !can(forge.swap);
      button.onclick = () => void this.ask({ act: 'swap', item: item.id, extra: item.extras.indexOf(extra) });
    });
    const add = find<HTMLButtonElement>('bag-add');
    const { most } = rarities[item.rarity];
    add.hidden = item.extras.length >= most;
    add.disabled = !can(forge.add);
    setText(add, `Add a random value for ${inShards(forge.add)}`);
    const raise = find<HTMLButtonElement>('bag-raise');
    const level = levelOf(hero);
    raise.hidden = item.level >= level;
    raise.disabled = !can(forge.raise);
    setText(raise, `Raise to level ${level} for ${inShards(forge.raise)}`);
    setText(find('bag-swap-note'), item.extras.length > 0 ? 'A swap gives a new random value in place of the old one.' : add.hidden && raise.hidden ? 'There is nothing to do for this item.' : '');
  }

  /** Writes down everything about an item. */
  private write(card: HTMLElement, item: Item, withExtras = true): void {
    const name = part(card, 'name');
    setText(name, nameOfItem(item));
    name.dataset.rarity = item.rarity;
    setText(part(card, 'about'), aboutItem(item));
    setText(part(card, 'main'), mainText(item));
    const extras = !withExtras ? [] : item.extras.map((extra) => extraText(extra, item.level, device.byTouch));
    fillList(card.querySelector('ul')!, [...extras, ...rulesOf(item)], setText);
  }

  private itemOf(id: number | undefined): Item | undefined {
    const { worn, bag } = this.options.hero.gear;
    return [...worn, ...bag].find((one) => one.id === id);
  }

  private turnTo(role: Role): void {
    this.role = role;
    this.picked = undefined;
    this.refresh();
  }

  private pick(id: number | undefined): void {
    this.picked = id;
    this.trouble = '';
    this.refresh();
    find('bag').querySelector('.scroll')!.scrollTop = 0;
  }

  private wear(): void {
    const item = this.itemOf(this.picked);
    if (item) void this.ask({ act: this.options.hero.gear.worn.includes(item) ? 'takeOff' : 'wear', item: item.id });
  }

  private work(act: 'add' | 'raise'): void {
    if (this.picked !== undefined) void this.ask({ act, item: this.picked });
  }

  private breakPicked(): void {
    const { hero } = this.options;
    const { picked } = this;
    if (picked === undefined) return;
    const carried = [...hero.gear.bag].reverse();
    const place = carried.findIndex(({ id }) => id === picked);
    void this.ask({ act: 'break', item: picked }).then((isDone) => {
      // On to the next one, so that going through a full bag is quick.
      if (isDone && this.picked === picked) this.pick((carried[place + 1] ?? carried[place - 1])?.id);
    });
  }

  private async ask(change: GearChange): Promise<boolean> {
    if (this.busy || this.options.blocked()) return false;
    this.busy = true;
    this.trouble = '';
    this.refresh();
    const isDone = await this.options.change(change);
    this.busy = false;
    this.trouble = isDone ? '' : 'That did not work. Try again in a moment.';
    const sound = SOUNDS[change.act];
    if (isDone && sound) this.options.play(sound);
    this.refresh();
    return isDone;
  }
}
