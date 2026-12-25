import { Quaternion } from 'three';
import { describe, expect, it } from 'vitest';
import * as people from '../assets/people';
import type { Figure } from '../online/teammate';
import type { PlayerState } from '../sim/player';
import { type ClipName, Clips, Pose, unpack } from './clips';
import { Mover } from './mover';
import { figure, HERE } from './test-figures';

const FRAME = 1 / 60;
const data = unpack(people);
const clips = new Clips(people, data);
const boneNumber = (name: string) => people.SKELETON.findIndex((bone) => bone.name === name);

/** How a bone is turned in a pose, as seen from the ground. */
function turnOf(pose: Pose, name: string): Quaternion {
  const turn = new Quaternion();
  for (let bone = boneNumber(name); bone >= 0; bone = people.SKELETON[bone]!.parent) turn.premultiply(pose.turns[bone]!);
  return turn;
}

interface Moment {
  state?: Partial<PlayerState>;
  health?: number;
  speed?: [ahead: number, aside: number];
}

/** Shows someone for some seconds, and measures the biggest turn of a bone between two frames, in radians. */
function show(mover: Mover, seconds: number, { state, health = 100, speed = [0, 0] }: Moment = {}, since = Infinity): number {
  let most = 0;
  const last = new Pose(people.SKELETON.length);
  for (let i = 0; i < seconds / FRAME; i++) {
    const one: Figure = { ...figure(1, HERE, { grounded: true, ...state }), health, time: i, sinceAttack: since + i * FRAME };
    last.copy(mover.pose);
    const pose = mover.move(one, ...speed, FRAME);
    if (i > 0) most = Math.max(most, ...pose.turns.map((turn, bone) => turn.angleTo(last.turns[bone]!)));
  }
  return most;
}

const start = () => {
  const mover = new Mover(clips, people.SKELETON);
  show(mover, 0.5);
  return mover;
};

describe('clips', () => {
  it('have a sound pose at every moment, also before their start and after their end', () => {
    const pose = new Pose(people.SKELETON.length);
    for (const name of Object.keys(people.CLIPS) as ClipName[]) {
      for (const time of [-1, 0, 0.21, clips.lengthOf(name), 99]) {
        clips.read(name, time, pose);
        for (const turn of pose.turns) expect(turn.length()).toBeCloseTo(1, 5);
        expect(pose.hips.y).toBeGreaterThan(0);
        expect(pose.hips.y).toBeLessThan(1.6);
      }
    }
  });
});

describe('a person', () => {
  it('goes through the three attacks of a combo, and begins again after a break', () => {
    const mover = start();
    const steps = [0, 0, 0, 0].map(() => {
      mover.attack();
      show(mover, 0.4, {}, 0);
      return mover.step;
    });
    expect(steps).toEqual([0, 1, 2, 0]);
    show(mover, 2);
    mover.attack();
    expect(mover.step).toBe(0);
  });

  it('turns the hips into a run to the side, and keeps the chest toward the front', () => {
    const [ahead, aside] = [start(), start()];
    show(ahead, 1, { speed: [7, 0] });
    show(aside, 1, { speed: [0, 7] });
    const apart = (bone: string) => turnOf(ahead.pose, bone).angleTo(turnOf(aside.pose, bone));
    expect(apart('pelvis')).toBeGreaterThan(1.3);
    expect(apart('spine_03')).toBeLessThan(0.6);
  });

  it('swings the same way whether they stand or run', () => {
    const [stands, runs] = [start(), start()];
    show(runs, 0.5, { speed: [7, 0] });
    for (const [mover, speed] of [[stands, [0, 0]], [runs, [7, 0]]] as const) {
      mover.attack();
      show(mover, 0.2, { speed: [...speed] }, 0);
    }
    expect(turnOf(stands.pose, 'hand_r').angleTo(turnOf(runs.pose, 'hand_r'))).toBeLessThan(0.05);
  });

  it('lies on the ground when they are down, and stands up again', () => {
    const mover = start();
    const stood = mover.pose.hips.y;
    show(mover, 1.5, { health: 0 });
    expect(mover.pose.hips.y).toBeLessThan(0.35);
    show(mover, 1.5);
    expect(mover.pose.hips.y).toBeCloseTo(stood, 1);
  });

  it('never jumps from one pose to another', () => {
    const mover = start();
    const moments: Moment[] = [
      { speed: [7, 0] },
      { state: { grounded: false }, speed: [7, 0] },
      { speed: [-7, 0] },
      {},
      { state: { heldLeft: 9 } },
      { health: 0 },
      {},
      { state: { castLeft: 9 } },
      { state: { stuckLeft: 9 } },
      { speed: [0, -7] },
    ];
    for (const moment of moments) {
      const before = new Pose(people.SKELETON.length).copy(mover.pose);
      show(mover, FRAME, moment);
      const jump = Math.max(...mover.pose.turns.map((turn, bone) => turn.angleTo(before.turns[bone]!)));
      expect(jump).toBeLessThan(0.7);
      expect(show(mover, 0.6, moment)).toBeLessThan(1);
    }
  });
});
