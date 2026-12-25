import { levelOf, pointsLeft } from '../hero/hero';
import { progressAt } from '../hero/levels';
import type { Place } from '../math';
import { type Ping, placeOf } from '../online/pings';
import type { Session, SessionEvent } from '../online/session';
import type { Figure } from '../online/teammate';
import type { Stone } from '../sim/arena';
import type { Boss } from '../sim/bosses';
import { WARDEN } from '../sim/combat';
import { middleOf } from '../sim/fight';
import { untilDash } from '../sim/player';
import { roleIn } from '../sim/roles';
import type { StrikeKind } from '../sim/warden';
import { STEP, steps, tuning } from '../tuning';
import { device } from '../input/device';
import { callFor } from './calls';
import { Floats, sizeOf } from './floats';
import { inShards } from './bag';
import { nameOfItem } from './gear-words';
import type { LootSign } from './loot';
import { fillList, find, part, setBar, setIcon, setMeter, setText } from './dom';
import { comingAt } from './effects';
import { Hints } from './hints';
import { SmallMap } from './map';
import { Pad } from './pad';
import type { Move } from './moves';
import { LEAST_LAG, phaseOf } from './results';
import type { Spot } from './scene';
import { SPECIALS } from '../sim/specials';
import { apart } from '../sim/arena';
import { BOSSES } from '../sim/bosses';
import { monsterIn } from '../sim/hunt';
import { isAtForge, LAKE, LANDMARKS, POSTS, SITES, toArena } from '../sim/world';
import {
  BOSS_TEXTS,
  mention,
  nameOf,
  namesOf,
  ROLE_NAMES,
  SKILL_KEYS,
  SKILL_NAMES,
  SPECIAL_KEYS,
  SPELL_NAMES,
} from './words';

/** Gives the place on screen that is `height` metres above somewhere, or where the name of a player goes who stands there. */
type TagSpot = (at: Place, height?: number) => Spot;

/** The signs for someone who is down and out of view stay this far from the edge of the window, in pixels. */
const margin = () => (innerHeight < 500 ? 44 : 64);
/** The health of the Warden, of a pillar and of the hand shows this high above the ground, in metres. */
const CHEST = 4;
const ABOVE = { pillar: 4.9, hand: 2.95 };
/** The callout ends this far from the top of the window, in pixels. */
const calloutEnds = () => (innerHeight < 500 ? 104 : 136);
/** The sign of a boss floats this high above its ground, in metres. */
const OVER_BOSS = 13;
/** The health of a small monster shows this far above its head, and from this far away, in metres. */
const ABOVE_HEAD = 0.45;
/** A hit that does this many times the damage of an ordinary one stands out. */
const STRONG = 2.5;
const BEASTS_WITHIN = 24;
/** The names of items on the ground can be read from this far away, in metres, and those of rare ones from anywhere. */
const NAMES_WITHIN = 22;
/** About half the width of a letter in them, and the height of one with some space, in pixels. */
const [LETTER, LINE] = [4.2, 26];
/** What the player has found stays on the side for this long, in ms, and only the last few of them. */
const FINDS = { last: 5200, most: 5 };
/** Places with a name that shows when somebody comes there. */
const REGIONS = [
  { ...LANDMARKS.village, name: 'The Village' },
  { ...LANDMARKS.mill, radius: 14, name: 'The Old Mill' },
  { ...LANDMARKS.castle, name: 'The Silent Keep' },
  { ...LANDMARKS.temple, name: 'The Broken Temple' },
  { ...LAKE, radius: LAKE.radius + 6, name: 'Mirror Lake' },
];

/** What is on screen during a fight, on top of the 3D scene. */
export class Hud {
  private readonly hud = find('hud');
  private readonly note = find('note');
  private readonly map = new SmallMap(find<HTMLCanvasElement>('map'));
  private readonly hints = new Hints();
  private readonly pad = new Pad();
  private readonly floats = new Floats();
  /** The buttons on a touchscreen that this player should notice now. */
  private glows: string[] = [];
  /** Whose name and phases the health bar shows. */
  private boss: Boss | undefined;
  /** The place that the player has been told they are in. */
  private region: string | undefined;
  /** What has been gained since the sign for it came up, and when that was. */
  private gain = { sum: 0, at: -Infinity };

  constructor() {
    setText(find('weak'), `+${tuning.weakSpot.bonus * 100}% damage`);
    find('aim').style.top = `${tuning.camera.aimHeight * 100}%`;
  }

  private meet(boss: Boss): void {
    if (boss === this.boss) return;
    this.boss = boss;
    setText(find('warden-name'), `The ${BOSS_TEXTS[boss].name}`);
    // Marks on its health show where the next phases begin.
    const bar = find('warden-health');
    for (const mark of bar.querySelectorAll('.mark')) mark.remove();
    for (const { until } of tuning.bosses[boss].phases.filter((phase) => phase.until > 0)) {
      const mark = document.createElement('i');
      mark.className = 'mark';
      mark.style.left = `${until * 100}%`;
      bar.append(mark);
    }
  }

  show(shown: boolean): void {
    this.hud.hidden = !shown;
  }

  /** `turn` is the angle that the player looks along, and `loot` is what lies on the ground. */
  draw(session: Session, turn: number, tagSpot: TagSpot, loot: LootSign[], elapsed: number): void {
    const { player, seat, team, room, lag, cracks, phase, isShielded, eyesOn, weakSpot, boss } = session;
    this.meet(boss);
    this.hud.classList.toggle('roams', session.roams);
    this.hud.classList.toggle('hunts', session.hunting);
    this.drawJourney(session, tagSpot);
    const { health, fullHealth: full } = room?.warden ?? { health: 1, fullHealth: 1 };
    setBar(find('warden-health'), health, full);
    find('warden').classList.toggle('shielded', isShielded);
    find('warden').classList.toggle('weak', weakSpot === WARDEN);
    drawCracks(find('cracks'), cracks, session.mostCracks);
    setText(find('phase'), `Phase ${phaseOf(phase, boss)}`);

    const { role, stats } = player;
    const most = stats.health;
    find('player').dataset.seat = String(seat);
    setIcon(find('player-icon'), role);
    setText(find('player-name'), ROLE_NAMES[role]);
    setText(find('player-level'), session.isPractice ? 'Practice' : `Level ${levelOf(session.hero)}`);
    const { done, needed } = progressAt(session.hero.experience);
    setMeter(find('learning'), needed === 0 ? 1 : done / needed);
    const guard = Math.ceil(player.guard);
    setText(find('player-number'), `${Math.ceil(player.health)}${guard > 0 ? ` + ${guard}` : ''} / ${most}`);
    setBar(find('player-health'), player.health, most, player.guard);
    const [skill, second] = SKILL_NAMES[role];
    setText(find('skill-name'), skill);
    setText(find('second-name'), second);
    const isDown = player.health === 0;
    drawSlot(find('skill'), player.skillCooldown, SKILL_KEYS[0], isDown);
    drawSlot(find('second'), player.secondCooldown, SKILL_KEYS[1], isDown);
    find('second').classList.toggle('on', player.frenzyLeft > 0);
    drawSlot(find('dash'), untilDash(player), 'Shift', isDown);
    const { charge } = player;
    setMeter(find('charge'), charge);
    find('specials').classList.toggle('full', charge >= 1 && !isDown);
    fillList(find('special-slots'), [...SPECIALS[role]], (item, kind) => {
      setText(item.firstElementChild!, SPECIAL_KEYS[SPECIALS[role].indexOf(kind)]!);
      setText(item.lastElementChild!, SPELL_NAMES[kind]);
    });

    find('watched').toggleAttribute('hidden', eyesOn !== seat);
    this.map.draw(session, turn, elapsed);
    find('hud-lag').hidden = lag < LEAST_LAG;
    setText(find('hud-lag'), `Lag ${Math.round(lag)} ms`);

    fillList(find('team'), team, (row, figure) => {
      const { seat: place, away, standIn, state, stats } = figure;
      row.dataset.seat = String(place);
      row.classList.toggle('away', away);
      row.classList.toggle('down', needsHelp(figure));
      setIcon(part(row, 'icon'), roleIn(place));
      setText(part(row, 'name'), nameOf(figure));
      setText(part(row, 'level'), standIn ? '' : String(stats.level));
      const trouble = figure.health === 0 ? 'Down' : state.heldLeft > 0 ? 'Caught' : '';
      setText(part(row, 'status'), trouble || (away ? 'Away' : standIn ? 'Stand-in' : ''));
      part(row, 'eye').toggleAttribute('hidden', eyesOn !== place);
      setBar(part(row, 'bar'), figure.health, stats.health, figure.guard);
      const meter = part(row, 'meter');
      meter.style.setProperty('--left', String(state.charge));
      meter.classList.toggle('full', state.charge >= 1);
      const waits = [state.skillCooldown, state.secondCooldown];
      row.querySelectorAll<HTMLElement>('.slot').forEach((slot, index) => {
        drawSlot(slot, waits[index]!, SKILL_KEYS[index]!, figure.health === 0);
      });
    });

    this.glows = [];
    this.drawStones(session, tagSpot);
    this.drawBeasts(session, tagSpot);
    this.floats.draw(tagSpot);
    this.drawLoot(session, loot, tagSpot);
    const about = team.filter(({ state }) => state.respawnLeft === 0);
    fillList(find('tags'), about, (tag, figure) => {
      tag.dataset.seat = String(figure.seat);
      setText(tag, figure.health === 0 ? `${nameOf(figure)} is down` : nameOf(figure));
      // The hand has a sign of its own, which says whom it holds.
      if (figure.state.heldLeft > 0) tag.hidden = true;
      else putAbove(tag, tagSpot(figure.at));
    });
    // Out in the world, whoever goes down gets up by themselves.
    this.pointToHelp(session.roams ? [] : about, tagSpot);
    this.drawPings(session, tagSpot);
    this.teachParry(session, tagSpot);
    const steady = steadyNote(session);
    this.keepNote(steady);

    const call = callFor(session);
    this.drawHint(session, !steady && call?.mood !== 'urgent', elapsed);
    if (device.byTouch) this.pad.draw(session, this.glows);
    const panel = find('call');
    panel.hidden = !call;
    if (!call) return;
    panel.className = call.mood;
    setText(find('call-title'), call.title);
    setText(find('call-job'), call.job);
  }

  /** Out in the world: the signs of the bosses, the name of the place, and what F does here. */
  private drawJourney(session: Session, tagSpot: TagSpot): void {
    const { roams, place, boss: home, room } = session;
    // There is no Enter key on a touchscreen, so waiting shows a button there.
    const waits = device.byTouch && session.waitingFor.length > 0;
    // While monsters are around, F is a special skill.
    const offer = (roams && !session.hunting) || waits ? offerFor(session) : undefined;
    find('journey').hidden = !offer;
    if (offer) {
      setText(find('journey-title'), offer.title);
      setText(find('journey-job'), offer.job);
    }
    const far = roams ? BOSSES.filter((boss) => apart(place, SITES[boss]) > 45) : [];
    fillList(find('landmarks'), far, (sign, boss) => {
      const { name } = BOSS_TEXTS[boss];
      const isOn = room?.outcome === 'fighting' && boss === home;
      setText(sign.firstElementChild!, `${BOSSES.indexOf(boss) + 1}. ${name}`);
      setText(sign.lastElementChild!, isOn ? 'Fight in progress' : `${Math.round(apart(place, SITES[boss]))} m`);
      putAbove(sign, tagSpot({ ...toArena(home, SITES[boss]), y: 0 }, OVER_BOSS), 24);
    });

    if (!roams) this.region = undefined;
    const region = roams ? REGIONS.find((one) => apart(place, one) < one.radius)?.name : undefined;
    if (region && region !== this.region) this.say(region, 'place', 2600);
    if (region) this.region = region;
  }

  /** Call for everything that this player's feet did. */
  move(move: Move): void {
    this.hints.move(move);
  }

  /** The names over the items on the ground. */
  private drawLoot({ me }: Session, loot: LootSign[], tagSpot: TagSpot): void {
    const near = loot.filter(({ item, at }) => item.rarity === 'rare' || item.rarity === 'unique' || apart(at, me.at) < NAMES_WITHIN);
    const signs = near.map(({ item, at }) => ({ item, name: nameOfItem(item), ...tagSpot(at, 0.55) }));
    // From the lowest one up, so that each can go above those that are in its way.
    signs.sort((one, other) => other.y - one.y);
    const placed: { x: number; y: number; half: number }[] = [];
    fillList(find('loot'), signs, (sign, { item, name, x, y, inView }) => {
      const half = name.length * LETTER + 10;
      const isInWay = (one: (typeof placed)[number]) => Math.abs(one.x - x) < one.half + half && Math.abs(one.y - y) < LINE;
      for (let other = placed.find(isInWay); other && inView; other = placed.find(isInWay)) y = other.y - LINE;
      if (inView) placed.push({ x, y, half });
      sign.dataset.rarity = item.rarity;
      setText(sign, name);
      putAbove(sign, { x, y, inView });
    });
  }

  /** Lists what the player has got, next to the map. */
  private listFind({ item, kept }: Extract<SessionEvent, { type: 'found' }>): void {
    const list = find('finds');
    const row = document.createElement('li');
    const name = document.createElement('span');
    name.dataset.rarity = item.rarity;
    name.textContent = nameOfItem(item);
    const { shards } = tuning.gear.rarities[item.rarity];
    row.append(name, kept === 'worn' ? ' (put on)' : kept === 'broken' ? ` (${inShards(shards)})` : '');
    list.append(row);
    while (list.children.length > FINDS.most) list.firstElementChild!.remove();
    setTimeout(() => row.remove(), FINDS.last);
  }

  /** The player has looked into the bag. */
  openedBag(): void {
    this.hints.openedBag();
  }

  /** Tells the player something for a moment. */
  tell(text: string): void {
    this.say(text, '');
  }

  /** Call for everything that happened. `mine` is for what this player did, or what happened to them. */
  react(event: SessionEvent, mine: boolean, session: Session, tagSpot: TagSpot): void {
    const { arena, seat, player } = session;
    // Players see the damage of each of their own hits, and of the team only what matters to everyone.
    if (event.type === 'dealt') this.showDamage(event, session);
    if (event.type === 'broke' && !mine) {
      const stone = arena.stones.find(({ id }) => id === event.target);
      const at = stone ? middleOf(stone) : { x: 0, z: 0 };
      this.showBlow(event.damage, tagSpot({ ...at, y: 0 }, stone ? 0.6 * ABOVE[stone.kind] : CHEST));
    }
    if (event.type === 'spell') this.showSpell(SPELL_NAMES[event.kind], event.seat);
    if (event.type === 'struck' && !mine) {
      const spell = session.spells.find((one) => one.seat === event.seat && one.kind === event.kind);
      const at = spell && 'x' in spell ? { x: spell.x, y: session.me.at.y, z: spell.z } : { x: 0, y: 0, z: 0 };
      this.showBlow(event.dealt, tagSpot(at, CHEST + 1));
    }
    if (event.type === 'slain' && event.experience > 0) {
      const { height } = tuning.hunt[event.kind];
      // Where nobody can see it, it shows next to the experience bar.
      if (tagSpot(event.at, height).inView) this.floats.add('learned', `+${event.experience} XP`, event.at, height + ABOVE_HEAD, 17);
      else this.showGain(event.experience);
    }
    if (event.type === 'shared' && (event.seats.includes(seat) || event.seats.length === 0)) {
      this.say(aboutShare(event.kind, event.seats.length, Math.round(event.share)), '', 2600);
      if (event.seats.length === 0 && player.health > 0) this.flashRed();
    }
    if (mine || event.type === 'began') this.hints.react(event);
    if (event.type === 'leveled' && !mine) {
      const one = session.team.find((figure) => figure.seat === event.seat);
      if (one) this.say(`${nameOf(one)} is level ${event.level} now`, 'good', 1800);
    }
    if (!mine) return;
    if (event.type === 'learned') {
      const brighter = [{ filter: 'brightness(2.4)' }, { filter: 'brightness(1)' }];
      find('learning').animate(brighter, { duration: 700, easing: 'ease-out' });
      // Out in the world, it shows where each monster was.
      if (!session.roams) this.showGain(event.experience);
    }
    if (event.type === 'leveled' || event.type === 'mastered') {
      const left = pointsLeft(session.hero, player.role);
      const title = event.type === 'leveled' ? `Level ${event.level}` : `Your first win over the ${BOSS_TEXTS[event.boss].name}`;
      this.say(`${title}\n${left === 1 ? '1 point' : `${left} points`} for your skill tree in the menu`, 'level', 4200);
    }
    if (event.type === 'found' && event.kept !== 'full') this.listFind(event);
    if (event.type === 'found' && event.kept === 'full') {
      this.say(`Your bag is full\n${device.byTouch ? 'Open it' : 'Press I'} to make space`, '', 2400);
    }
    if (event.type === 'parried') this.say('Parried', 'good');
    if (event.type === 'blocked') this.say('Blocked', 'good');
    if (event.type === 'missed') this.say('Missed', '');
    if (event.type === 'late') this.say('Too late', '');
    if (event.type === 'shielded') this.say('Nothing can hurt the boss right now', '', 1600);
    if (event.type === 'outOfReach') this.say('Out of reach', '');
    if (event.type === 'revived') this.say('Back up', 'good');
    if (event.type === 'thrown') this.say('Nobody broke the hand', '', 1800);
    if (event.type === 'hurt') {
      if (event.early) this.say('Too early', '');
      this.flashRed();
    }
  }

  /** What one hit of this player did, over whatever it hit. */
  private showDamage({ target, damage, at }: Extract<SessionEvent, { type: 'dealt' }>, { arena, player: { role, stats } }: Session): void {
    const post = POSTS[monsterIn(target) ?? -1];
    const stone = arena.stones.find(({ id }) => id === target);
    const height = post ? tuning.hunt[post.kind].height * 0.8 : stone ? 0.6 * ABOVE[stone.kind] : CHEST;
    const ordinary = tuning.roles[role].damage * stats.damage * (post ? tuning.hunt.might[role] : 1);
    const isStrong = damage >= STRONG * ordinary;
    const place = at ?? { ...(stone ? middleOf(stone) : { x: 0, z: 0 }), y: 0 };
    const text = Math.max(1, Math.round(damage)).toLocaleString('en-US');
    this.floats.add(isStrong ? 'strong' : 'hit', text, place, height, sizeOf(damage));
  }

  /** Several at once make one sign. */
  private showGain(experience: number): void {
    const { gain } = this;
    const now = performance.now();
    if (now - gain.at > 900) gain.sum = 0;
    gain.sum += experience;
    gain.at = now;
    const sign = find('gain');
    sign.textContent = `+${gain.sum} XP`;
    sign.animate(
      [{ opacity: 0, translate: '0 8px' }, { opacity: 1, translate: '0 0', offset: 0.1 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }],
      { duration: 2000, easing: 'ease-out' },
    );
  }

  /** The health and the cracks of the pillars and the hand, above each of them. */
  private drawStones({ arena, me, team, mostCracks }: Session, tagSpot: TagSpot): void {
    const { hasPillar, stones } = arena;
    const shown = stones.filter(({ kind, risesAt, goneAt }) => {
      return risesAt <= me.time && (goneAt === undefined || (kind === 'pillar' && hasPillar));
    });
    fillList(find('stones'), shown, (sign, stone) => {
      const { kind, health, cracks, goneAt, holds } = stone;
      const caught = team.find(({ seat }) => seat === holds);
      const growsAt = goneAt !== undefined && goneAt + steps(tuning.warden.pillars.growsBackAfter);
      sign.classList.toggle('broken', growsAt !== false);
      const left = growsAt && Math.max(1, Math.ceil((growsAt - me.time) * STEP));
      setText(part(sign, 'label'), left ? `Back in ${left}` : caught ? `${nameOf(caught)} is caught` : '');
      setBar(part(sign, 'bar'), health, tuning.warden[kind === 'pillar' ? 'pillars' : 'grasp'].health);
      drawCracks(part(sign, 'cracks'), cracks, mostCracks);
      const spot = tagSpot({ ...middleOf(stone), y: 0 }, growsAt ? 1.6 : ABOVE[kind]);
      putAbove(sign, spot, calloutEnds());
    });
  }

  /** The health of the small monsters that are after somebody, or hurt. */
  private drawBeasts({ beasts, roams, place, boss, hero, mostCracks }: Session, tagSpot: TagSpot): void {
    const shown = beasts.filter((one) => {
      return roams && (one.isAwake || one.health < one.fullHealth) && apart(one, place) < BEASTS_WITHIN;
    });
    fillList(find('beasts'), shown, (sign, beast) => {
      const { kind, level, y, health, fullHealth: most, cracks } = beast;
      const label = part(sign, 'label');
      setText(label, `Level ${level}`);
      label.classList.toggle('dull', levelOf(hero) - level >= tuning.levels.far.half);
      setBar(part(sign, 'bar'), health, most);
      drawCracks(part(sign, 'cracks'), cracks, mostCracks);
      part(sign, 'cracks').toggleAttribute('hidden', cracks === 0);
      putAbove(sign, tagSpot({ ...toArena(boss, beast), y }, tuning.hunt[kind].height + ABOVE_HEAD));
    });
  }

  private flashRed(): void {
    find('hurt').animate([{ opacity: 1 }, { opacity: 0 }], { duration: 420, easing: 'ease-out' });
  }

  /** Puts a sign at the edge of the window for everyone who needs help and is out of view. */
  private pointToHelp(team: Figure[], tagSpot: TagSpot): void {
    const away = team
      .filter(needsHelp)
      .map((figure) => ({ figure, spot: tagSpot(figure.at) }))
      .filter(({ spot }) => !spot.inView);
    fillList(find('help-needed'), away, (sign, { figure, spot }) => {
      sign.dataset.seat = String(figure.seat);
      setIcon(part(sign, 'icon'), roleIn(figure.seat));
      putAtEdge(sign, spot);
    });
  }

  /** What everyone points out. A sign for something out of view goes to the edge of the window. */
  private drawPings({ pings, me, team, arena }: Session, tagSpot: TagSpot): void {
    const figures = [me, ...team];
    fillList(find('pings'), pings, (sign, { seat, ping }) => {
      const isWarden = ping.target === WARDEN;
      const at = { ...placeOf(ping, figures, arena), y: 0 };
      const spot = tagSpot(at, isWarden ? CHEST : ping.target ? 3.4 : ping.about === undefined ? 1.5 : 2.9);
      sign.dataset.seat = String(seat);
      const who = seat === me.seat ? 'You' : nameOf(figures.find((one) => one.seat === seat) ?? { name: '', seat });
      setText(sign, `${who}: ${meaningOf(ping, figures, arena.stones.find(({ id }) => id === ping.target))}`);
      sign.classList.toggle('away', !spot.inView);
      if (spot.inView) sign.style.translate = `calc(${spot.x}px - 50%) max(${calloutEnds()}px, ${spot.y}px - 100%)`;
      else putAtEdge(sign, spot);
    });
  }

  /** Shows a new player which button to press when the gold rings meet. */
  private teachParry(session: Session, tagSpot: TagSpot): void {
    const { me, fighting, hunting } = session;
    const sign = find('parry-sign');
    const { cue } = tuning.parry;
    // Everyone but the tank should leave a Slam's tiles instead.
    const isForTank = roleIn(me.seat) === 'tank';
    const lefts = comingAt(session)
      .filter(({ attack: { kind }, reaches }) => reaches && (kind !== 'slam' || isForTank))
      .map(({ attack: { landsAt } }) => (landsAt - me.time) * STEP - cue);
    const left = Math.min(...lefts.filter((one) => one > -0.12));
    const isShown = (fighting || hunting) && this.hints.teachesParry && me.health > 0 && left < tuning.warden.warning - cue;
    const spot = isShown ? tagSpot(me.at, 2.6) : undefined;
    sign.hidden = !spot?.inView;
    if (!spot?.inView) return;
    // People take a moment to press after they have read it.
    const isNow = left < 0.16;
    sign.classList.toggle('now', isNow);
    setText(sign.querySelector('span')!, isNow ? 'Now!' : `${device.byTouch ? 'Parry' : 'Press'} when the rings meet`);
    this.glows.push('parry');
    sign.style.translate = `calc(${spot.x}px - 50%) ${spot.y - 60}px`;
  }

  private drawHint(session: Session, isCalm: boolean, elapsed: number): void {
    const hint = this.hints.update(session, isCalm && session.me.health > 0, elapsed);
    const panel = find('hint');
    panel.hidden = !hint;
    if (!hint) return;
    const { byTouch } = device;
    if (byTouch) this.glows.push(...hint.buttons);
    const isButton = !byTouch && hint.keys[0] === 'left';
    panel.querySelector('.mouse')!.toggleAttribute('hidden', !isButton);
    fillList(find('hint-keys'), isButton || (byTouch && hint.buttons.length > 0) ? [] : hint.keys, setText);
    setText(find('hint-text'), (byTouch && hint.touchText) || hint.text);
  }

  /** The damage of a Breaker, which everyone on the team should see. */
  private showBlow(damage: number, { x, y, inView }: Spot): void {
    if (!inView) return;
    const blow = find('blow');
    blow.textContent = String(Math.round(damage));
    blow.style.left = `${x}px`;
    blow.style.top = `${y}px`;
    blow.style.fontSize = `${Math.round(30 + Math.min(damage, 900) / 18 + Math.min(damage, 4000) / 80)}px`;
    blow.animate(
      [
        { opacity: 1, transform: 'translate(-50%, -50%) scale(1.5)' },
        { opacity: 1, transform: 'translate(-50%, -60%) scale(1)', offset: 0.14 },
        { opacity: 1, transform: 'translate(-50%, -90%)', offset: 0.7 },
        { opacity: 0, transform: 'translate(-50%, -130%)' },
      ],
      { duration: 1300, easing: 'ease-out', fill: 'forwards' },
    );
  }

  /** The name of a special skill runs across the screen, in the color of whoever casts it. */
  private showSpell(name: string, seat: number): void {
    const sign = find('spell');
    sign.dataset.seat = String(seat);
    sign.textContent = name;
    sign.animate(
      [
        { opacity: 0, transform: 'translateX(-60px) skewX(-12deg)' },
        { opacity: 1, transform: 'translateX(0) skewX(-12deg)', offset: 0.14 },
        { opacity: 1, transform: 'translateX(8px) skewX(-12deg)', offset: 0.8 },
        { opacity: 0, transform: 'translateX(50px) skewX(-12deg)' },
      ],
      { duration: 1900, easing: 'ease-out' },
    );
  }

  private keepNote(text: string): void {
    if (text) {
      setText(this.note, text);
      this.note.className = 'steady';
    } else if (this.note.className === 'steady') {
      this.note.className = '';
      this.note.textContent = '';
    }
  }

  private say(text: string, className: string, duration = 900): void {
    this.note.textContent = text;
    this.note.className = className;
    this.note.animate(
      [
        { opacity: 1, transform: 'scale(1.15)' },
        { opacity: 1, transform: 'scale(1)', offset: 0.12 },
        { opacity: 1, offset: 0.6 },
        { opacity: 0 },
      ],
      { duration, fill: 'forwards' },
    );
  }
}

/** Puts a sign at the edge of the window, with an arrow that points to a place out of view. */
function putAtEdge(sign: HTMLElement, spot: Spot): void {
  const [middleX, middleY] = [innerWidth / 2, innerHeight / 2];
  const [across, down] = [spot.x - middleX, spot.y - middleY];
  const fit = Math.min(
    (middleX - margin()) / Math.max(1, Math.abs(across)),
    (middleY - 2.4 * margin()) / Math.max(1, Math.abs(down)),
  );
  const [x, y] = [middleX + across * fit, middleY + down * fit];
  sign.style.translate = `calc(${x}px - 50%) calc(${y}px - 50%)`;
  sign.style.setProperty('--turn', `${Math.atan2(down, across)}rad`);
}

/** What somebody means who points at something. */
function meaningOf({ target, about }: Ping, figures: Figure[], stone: Stone | undefined): string {
  if (target === WARDEN) return 'attack the boss';
  if (stone) return stone.kind === 'hand' ? 'break the hand' : 'this pillar';
  const mate = figures.find(({ seat }) => seat === about);
  if (!mate) return 'here';
  return `${needsHelp(mate) ? 'help' : 'watch'} ${mention(mate)}`;
}

/** Down, or in the grip of the hand. */
const needsHelp = ({ health, state }: Figure) => health === 0 || state.heldLeft > 0;

function drawCracks(row: HTMLElement, cracks: number, most: number): void {
  while (row.children.length < most) row.append(document.createElement('i'));
  while (row.children.length > most) row.lastElementChild!.remove();
  row.setAttribute('aria-valuemax', String(most));
  [...row.children].forEach((pip, index) => pip.classList.toggle('open', index < cracks));
  row.setAttribute('aria-valuenow', String(cracks));
}

/** Puts a sign right above a place on screen, or as high as `top` lets it go, and hides it while that is out of view. */
function putAbove(sign: HTMLElement, { x, y, inView }: Spot, top = 0): void {
  sign.hidden = !inView;
  if (inView) sign.style.translate = `calc(${x}px - 50%) max(${top}px, ${y}px - 100%)`;
}

function aboutShare(kind: StrikeKind, count: number, share: number): string {
  const missed = kind === 'meteor' ? 'Nobody caught a rock' : 'Nobody was there';
  if (count === 0) return `${missed}\n${share} damage for everyone`;
  if (count === 1) return `You took it alone\n${share} damage`;
  return `Shared by ${count}\n${share} damage each`;
}

/** Shows how many seconds are left until something can be used again, or `ready`. */
function drawSlot(slot: HTMLElement, wait: number, ready: string, isDown: boolean): void {
  slot.classList.toggle('ready', wait === 0 && !isDown);
  setText(slot, wait === 0 ? ready : String(Math.ceil(wait * STEP)));
}

const isBeside = (one: Place, other: Place) =>
  Math.hypot(one.x - other.x, one.z - other.z) <= tuning.revive.reach;

/** What F does out in the world right now, if anything. */
function offerFor({ practice, room, boss, callers, waitingFor, near, nextBoss, place }: Session): { title: string; job: string } | undefined {
  if (room?.outcome === 'fighting') return { title: `Your team is fighting the ${BOSS_TEXTS[boss].name}`, job: 'Join the fight' };
  if (waitingFor.length > 0) return { title: `Waiting for ${namesOf(waitingFor)}`, job: 'Start without them' };
  if (callers.length > 0) {
    const verb = callers.length === 1 ? 'calls' : 'call';
    return { title: `${namesOf(callers)} ${verb} you to the ${BOSS_TEXTS[nextBoss].name}`, job: 'Go with them' };
  }
  if (isAtForge(place)) return { title: 'The Forge', job: 'Work on your equipment' };
  if (!near) return undefined;
  const { name, level } = BOSS_TEXTS[near];
  return { title: `The ${name}, the ${level.toLowerCase()}`, job: practice ? 'Practice against it' : 'Challenge it' };
}

/** Something that the player has to know for as long as it lasts. */
function steadyNote({ standing, room, player, me, team, fighting, waitingFor, roams, downLeft }: Session): string {
  if (standing === 'lost') return 'Connection lost. Trying again…';
  // After the last island has fallen, there is nowhere to come back to.
  const comesBack = player.respawnLeft > 0 && room?.outcome !== 'lost';
  if (comesBack) return `You fell. Back in ${Math.ceil(player.respawnLeft * STEP)} s`;
  if (fighting && player.health === 0) {
    return me.revival > 0
      ? `Getting back up: ${Math.round(me.revival * 100)}%`
      : 'You are down\nA teammate can get you back up';
  }
  if (downLeft > 0) return `You are down\nBack in the village in ${Math.ceil(downLeft)} s`;
  const helped = fighting && team.find(({ health, at }) => health === 0 && isBeside(at, me.at));
  if (helped) return `Getting ${mention(helped)} back up`;
  // Out in the world, the sign at the top says so.
  if (waitingFor.length === 0 || roams) return '';
  return device.byTouch ? '' : `Waiting for ${namesOf(waitingFor)}\nPress Enter to start without them`;
}
