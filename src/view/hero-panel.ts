import { levelOf, pointsLeft } from '../hero/hero';
import { progressAt } from '../hero/levels';
import type { Keeper } from '../online/keeper';
import { type Role, ROLES } from '../sim/roles';
import { betterFor } from './bag';
import { find, setMeter, setText } from './dom';

const number = new Intl.NumberFormat('en');

/** The level of the hero in the menu, the way to the skill tree, and the code for other devices. */
export class HeroPanel {
  private readonly code = find('hero-code');
  private readonly typed = find<HTMLInputElement>('hero-words');
  private readonly opening = find<HTMLButtonElement>('hero-open');
  /** What the player hears about a code that they typed in. */
  private answer = '';

  /** `onTree` opens the skill tree, `onBag` opens the equipment, and `onOther` is for when this browser goes on with another hero. */
  constructor(
    private readonly keeper: Keeper,
    onTree: () => void,
    onBag: () => void,
    private readonly onOther: () => void,
  ) {
    find('open-tree').addEventListener('click', onTree);
    find('open-bag').addEventListener('click', onBag);
    find('hero-code-button').addEventListener('click', () => {
      this.code.hidden = !this.code.hidden;
      this.answer = '';
    });
    find('hero-copy').addEventListener('click', () => void this.copy());
    find('hero-new-code').addEventListener('click', () => void this.renew());
    find<HTMLFormElement>('hero-other').addEventListener('submit', (event) => {
      event.preventDefault();
      void this.open();
    });
  }

  draw(seat: number): void {
    const { keeper } = this;
    const { hero, words, hasServer, isLost } = keeper;
    const role: Role = ROLES[seat]!;
    const { level, done, needed } = progressAt(hero.experience);
    setText(find('hero-level'), `Level ${level}`);
    const text = needed === 0 ? 'The last level' : `${number.format(done)} of ${number.format(needed)} experience`;
    setText(find('hero-progress'), text);
    setMeter(find('hero-bar'), needed === 0 ? 1 : done / needed);
    const left = pointsLeft(hero, role);
    find('open-tree').classList.toggle('some', left > 0);
    setText(find('open-tree-points'), left > 0 ? String(left) : '');
    find('open-tree').title = left > 0 ? `${left} ${left === 1 ? 'point' : 'points'} to spend` : '';
    const better = betterFor(hero.gear, role);
    setText(find('open-bag-better'), better > 0 ? String(better) : '');
    find('open-bag').title = better > 0 ? `${better} better ${better === 1 ? 'item' : 'items'} in your bag` : '';

    // Without a server, there is nothing that another device could open.
    find('hero-code-button').hidden = !hasServer;
    if (!hasServer) this.code.hidden = true;
    setText(find('hero-code-words'), words ?? '');
    const lost = 'The server does not answer, so what you learn now is not saved.';
    const local = levelOf(hero) > 1 || hero.experience > 0 ? 'This hero lives only in this browser.' : '';
    setText(find('hero-note'), isLost ? lost : hasServer ? '' : local);
    setText(find('hero-answer'), this.answer);
  }

  private async open(): Promise<void> {
    if (this.typed.value.trim() === '') return;
    this.opening.disabled = true;
    const result = await this.keeper.open(this.typed.value);
    this.opening.disabled = false;
    this.answer = {
      opened: 'This browser now has that hero.',
      wrong: 'No hero has this code. Check the four words.',
      wait: 'Too many tries. Wait an hour and try again.',
      unreachable: 'The server does not answer. Try again in a moment.',
    }[result];
    if (result !== 'opened') return;
    this.typed.value = '';
    this.onOther();
  }

  private async renew(): Promise<void> {
    const isDone = await this.keeper.changeWords();
    this.answer = isDone ? 'The old code is gone, and other devices have to use the new one.' : 'The server does not answer. Try again in a moment.';
  }

  private async copy(): Promise<void> {
    const words = this.keeper.words ?? '';
    try {
      await navigator.clipboard.writeText(words);
    } catch {
      // Without https, browsers only offer the old way.
      getSelection()?.selectAllChildren(find('hero-code-words'));
      document.execCommand('copy');
    }
    this.answer = 'Copied.';
  }
}
