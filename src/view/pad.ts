import type { Session } from '../online/session';
import { untilDash } from '../sim/player';
import { SPECIALS } from '../sim/specials';
import { STEP } from '../tuning';
import { find, setIcon, setText } from './dom';
import { SKILL_NAMES, SPELL_NAMES } from './words';

/** The buttons on a touchscreen. */
export class Pad {
  private readonly pad = find('touch');
  private readonly buttons = [...this.pad.querySelectorAll<HTMLElement>('[data-button]')];

  /** `glows` are the buttons that the player should learn about, or press right now. */
  draw({ player }: Session, glows: string[]): void {
    const { role, charge, health } = player;
    const isDown = health === 0;
    const names: Record<string, string> = {
      skill: SKILL_NAMES[role][0],
      second: SKILL_NAMES[role][1],
      firstSpecial: SPELL_NAMES[SPECIALS[role][0]],
      secondSpecial: SPELL_NAMES[SPECIALS[role][1]],
    };
    const waits: Record<string, number> = {
      skill: player.skillCooldown,
      second: player.secondCooldown,
      dash: untilDash(player),
    };
    setIcon(find('pad-attack'), role);
    this.pad.dataset.seat = find('player').dataset.seat!;
    this.pad.style.setProperty('--left', String(charge));
    this.pad.classList.toggle('full', charge >= 1 && !isDown);
    for (const button of this.buttons) {
      const name = button.dataset.button!;
      const wait = waits[name] ?? 0;
      if (names[name]) setText(button.firstElementChild!, names[name]);
      button.classList.toggle('waits', wait > 0 || isDown);
      if (name in waits) setText(button.lastElementChild!, wait > 0 ? String(Math.ceil(wait * STEP)) : '');
      button.classList.toggle('glows', glows.includes(name));
    }
    find('stick').classList.toggle('glows', glows.includes('stick'));
    for (const name of ['ping', 'open-bag-touch']) find(name).classList.toggle('glows', glows.includes(name));
  }
}
