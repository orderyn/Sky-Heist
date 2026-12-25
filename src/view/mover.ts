import { Quaternion, Vector3 } from 'three';
import { clamp01, mix, mixAngle, slowDown, smooth } from '../math';
import type { Figure } from '../online/teammate';
import { STEP } from '../tuning';
import { type ClipName, type Clips, type People, Pose } from './clips';

/** A strike: which seconds of its clip bring the weapon through, and the clip that follows. */
interface Strike {
  clip: ClipName;
  from: number;
  to: number;
  back?: ClipName;
}

/** The attacks in the order in which they follow each other. */
const COMBO: Strike[] = [
  { clip: 'slashLeft', from: 0.14, to: 0.29, back: 'slashLeftBack' },
  { clip: 'slashRight', from: 0.08, to: 0.29, back: 'slashRightBack' },
  { clip: 'slashDown', from: 0.28, to: 0.64 },
];
const SMASH: Strike = { clip: 'smash', from: 0.34, to: 0.52 };
/** The weapon is through after this time, in seconds, whatever its clip says. */
const STRIKE_TIME = 0.13;
/** A strike shows this long on someone who stands, and on someone who runs. */
const STANDS = 0.8;
const RUNS = 0.42;
/** An attack later than this begins the combo again, and keeps the weapon up for a while. */
const COMBO_ENDS = 1;
const ALERT = 6;
/** How long a new movement takes to take over from the last one. */
const FAST = 0.07;
const CALM = 0.16;
/** Slower than this is standing, in metres a second. */
const STANDING = 0.8;

/** How far the weapon hangs in the hand of someone who does not fight, in radians. */
const LOWERED: Record<string, number> = { rest: 1.9, run: 2.2, land: 1.9, rise: 1.9 };

const UP = new Vector3(0, 1, 0);
const NOTHING = new Quaternion();

/**
 * Decides how someone stands, runs and fights, out of recorded clips. The legs
 * follow the ground and the arms the fight, and every change is a smooth one.
 */
export class Mover {
  /** What to show. */
  readonly pose: Pose;
  /** The number of the attack in the combo. */
  step = 0;
  /** How far the weapon hangs down, in radians. */
  lowered = 0;

  private readonly parents: number[];
  /** The bones from the waist up. */
  private readonly above: Set<number>;
  private readonly hips: number;
  private readonly spine: number[];

  private readonly goal: Pose;
  private readonly upper: Pose;
  /** What was shown last, without a flinch, and how far that was from where the present movement wants to go. */
  private readonly last: Pose;
  private readonly offset: Pose;
  private readonly flinching: Pose;
  private readonly calm: Pose;

  private showing = '';
  private fade = 0;
  private fadeTime = CALM;
  private stride = 0;
  private legs = 0;
  private lastHit = Infinity;
  private sinceAttack = Infinity;
  /** Seconds in the state that each is about. */
  private down = 0;
  private up = Infinity;
  private inAir = 0;
  private onGround = Infinity;
  private stuck = 0;
  private parrying = 0;
  private dashing = 0;
  private casting = 0;

  constructor(
    private readonly clips: Clips,
    skeleton: People['SKELETON'],
  ) {
    const pose = () => new Pose(skeleton.length);
    [this.pose, this.goal, this.upper, this.last, this.offset, this.flinching, this.calm] = [pose(), pose(), pose(), pose(), pose(), pose(), pose()];
    this.parents = skeleton.map(({ parent }) => parent);
    const numberOf = (name: string) => skeleton.findIndex((bone) => bone.name === name);
    this.hips = numberOf('pelvis');
    this.spine = ['spine_01', 'spine_02', 'spine_03'].map(numberOf);
    this.above = new Set([this.spine[0]!]);
    this.parents.forEach((parent, bone) => this.above.has(parent) && this.above.add(bone));
    clips.read('flinch', Infinity, this.calm);
  }

  /** Call when an attack begins. */
  attack(): void {
    this.step = this.sinceAttack < COMBO_ENDS ? (this.step + 1) % COMBO.length : 0;
    this.sinceAttack = 0;
  }

  /** Call when a hit lands on them. */
  flinch(): void {
    this.lastHit = 0;
  }

  /** `ahead` and `aside` are how fast they move that way, in metres a second. */
  move(figure: Figure, ahead: number, aside: number, elapsed: number): Pose {
    this.keepTime(figure, elapsed);
    const { clips, goal, upper } = this;
    const { state, health, time } = figure;
    const speed = Math.hypot(ahead, aside);
    const moves = speed > STANDING && state.grounded;
    const seconds = time * STEP + figure.seat;

    // Whoever runs backward runs forward the other way round.
    const heading = Math.atan2(aside, ahead);
    const backward = moves && Math.abs(heading) > 1.8;
    const dashes = state.dashLeft > 0;
    const turned = !moves && !dashes ? 0 : backward && !dashes ? heading - Math.sign(heading) * Math.PI : heading;
    this.legs = mixAngle(this.legs, turned, 1 - Math.exp(-(dashes ? 40 : 14) * elapsed));
    if (moves) this.stride += ((backward ? -1 : 1) * speed * elapsed) / (2.2 + speed * 0.26);

    const strike = this.strikeOf(figure, moves || !state.grounded);
    let fight: string | undefined;
    if (strike) {
      this.readStrike(strike.strike, strike.since, upper);
      fight = `${strike.strike.clip}${strike.strike === SMASH ? '' : this.step}`;
    } else if (state.parryLeft > 0) {
      clips.read('block', 0.14 + this.parrying * 0.5, upper);
      fight = 'block';
    }

    let base: string;
    let legsOnly = true;
    if (health === 0) {
      base = 'fall';
      clips.read('fall', this.down * 1.5, goal);
    } else if (state.heldLeft > 0) {
      base = 'struggle';
      clips.loop('struggle', seconds * 3.4, goal);
    } else if (state.thrown) {
      base = 'air';
      clips.loop('air', seconds, goal);
    } else if (state.castLeft > 0) {
      base = 'cast';
      clips.read('smash', mix(0.05, 0.33, slowDown(clamp01(this.casting / 0.5))), goal);
    } else if (state.stuckLeft > 0) {
      base = 'stagger';
      clips.read('stagger', this.stuck * 0.9, goal);
    } else if (dashes) {
      base = 'dash';
      clips.read('dash', 0.12 + this.dashing, goal);
    } else if (!state.grounded) {
      base = this.inAir < clips.lengthOf('jump') ? 'jump' : 'air';
      if (base === 'jump') clips.read('jump', this.inAir, goal);
      else clips.loop('air', this.inAir, goal);
    } else if (moves) {
      base = 'run';
      clips.loop('run', this.stride * clips.lengthOf('run'), goal);
    } else if (fight) {
      base = '';
      legsOnly = false;
      goal.copy(upper);
    } else if (this.up < clips.lengthOf('rise') / 1.6) {
      base = 'rise';
      clips.read('rise', this.up * 1.6, goal);
    } else if (this.onGround < 0.45) {
      base = 'land';
      clips.read('land', this.onGround * 1.5, goal);
    } else {
      const alert = this.sinceAttack < ALERT || figure.sinceSkill < ALERT;
      base = alert ? 'ready' : 'rest';
      clips.loop(base as ClipName, seconds, goal);
    }
    const free = ['run', 'jump', 'air', 'dash'].includes(base) && !state.thrown;
    if (!free) fight = legsOnly ? undefined : fight;
    this.turnLegs(goal, base === 'dash' ? 0.35 : 0.85);
    if (fight && legsOnly) this.putOnTop(upper, goal);

    this.lowered = fight ? 0 : (LOWERED[base] ?? 0);
    this.settle(`${base} ${fight ?? ''}`, fight || base === 'dash' ? FAST : CALM, elapsed);
    this.pose.copy(this.last);
    this.addFlinch();
    return this.pose;
  }

  private keepTime({ state, health }: Figure, elapsed: number): void {
    if (health > 0 && this.down > 0) this.up = 0;
    const count = (seconds: number, on: boolean) => (on ? seconds + elapsed : 0);
    this.down = count(this.down, health === 0);
    this.up += elapsed;
    this.onGround = count(this.onGround, state.grounded);
    // Whoever stood there from the start has not just landed.
    if (this.showing === '') this.onGround = Infinity;
    this.inAir = count(this.inAir, !state.grounded);
    this.stuck = count(this.stuck, state.stuckLeft > 0);
    this.parrying = count(this.parrying, state.parryLeft > 0);
    this.dashing = count(this.dashing, state.dashLeft > 0);
    this.casting = count(this.casting, state.castLeft > 0);
    this.lastHit += elapsed;
    this.sinceAttack += elapsed;
  }

  /** The strike that someone is in the middle of. */
  private strikeOf({ state, sinceAttack, sinceSkill }: Figure, moves: boolean): { strike: Strike; since: number } | undefined {
    if (state.parryLeft > 0) return undefined;
    const lasts = moves ? RUNS : STANDS;
    if (sinceSkill < lasts && sinceSkill <= sinceAttack) return { strike: SMASH, since: sinceSkill };
    return sinceAttack < lasts ? { strike: COMBO[this.step]!, since: sinceAttack } : undefined;
  }

  private readStrike({ clip, from, to, back }: Strike, since: number, into: Pose): void {
    const { clips } = this;
    const time = since < STRIKE_TIME ? mix(from, to, smooth(since / STRIKE_TIME)) : to + (since - STRIKE_TIME);
    const over = time - clips.lengthOf(clip);
    if (over > 0 && back) clips.read(back, over, into);
    else clips.read(clip, time, into);
  }

  /** How a bone is turned as seen from the ground the person stands on. */
  private turnOf(pose: Pose, bone: number): Quaternion {
    const turn = new Quaternion();
    for (let one = bone; one >= 0; one = this.parents[one]!) turn.premultiply(pose.turns[one]!);
    return turn;
  }

  /** Turns the hips into the run, and the chest back by a `share` of it. */
  private turnLegs(pose: Pose, share: number): void {
    if (Math.abs(this.legs) < 0.01) return;
    // Seen from above, the right is clockwise.
    const turn = new Quaternion().setFromAxisAngle(UP, -this.legs);
    pose.turns[this.hips]!.premultiply(turn);
    pose.hips.applyQuaternion(turn);
    const back = new Quaternion().setFromAxisAngle(UP, (this.legs * share) / this.spine.length);
    for (const bone of this.spine) {
      const under = this.turnOf(pose, this.parents[bone]!);
      pose.turns[bone]!.premultiply(under.clone().invert().multiply(back).multiply(under));
    }
  }

  /** Puts everything from the waist up of one pose onto the legs of another, facing the way it did. */
  private putOnTop(from: Pose, onto: Pose): void {
    const [waist] = this.spine as [number];
    const facing = this.turnOf(from, waist);
    for (const bone of this.above) onto.turns[bone]!.copy(from.turns[bone]!);
    onto.turns[waist]!.copy(this.turnOf(onto, this.parents[waist]!).invert().multiply(facing));
  }

  /** Moves on from what was shown last to the goal. A new movement starts from there, and what is left of the last one fades. */
  private settle(showing: string, fadeTime: number, elapsed: number): void {
    const { goal, last, offset } = this;
    if (this.showing === '') this.fade = 0;
    else if (showing !== this.showing) {
      goal.turns.forEach((turn, bone) => {
        const off = offset.turns[bone]!.copy(last.turns[bone]!).multiply(turn.clone().invert());
        if (off.w < 0) off.set(-off.x, -off.y, -off.z, -off.w);
      });
      offset.hips.subVectors(last.hips, goal.hips);
      this.fade = 1;
      this.fadeTime = fadeTime;
    }
    this.showing = showing;
    this.fade = Math.max(0, this.fade - elapsed / this.fadeTime);
    const left = smooth(this.fade);
    goal.turns.forEach((turn, bone) => {
      last.turns[bone]!.copy(NOTHING).slerp(offset.turns[bone]!, left).multiply(turn);
    });
    last.hips.copy(goal.hips).addScaledVector(offset.hips, left);
  }

  private addFlinch(): void {
    if (this.lastHit > this.clips.lengthOf('flinch')) return;
    this.clips.read('flinch', this.lastHit, this.flinching);
    for (const bone of this.above) {
      const jerk = this.calm.turns[bone]!.clone().invert().multiply(this.flinching.turns[bone]!);
      this.pose.turns[bone]!.multiply(jerk);
    }
  }
}
