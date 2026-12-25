import { tuning } from '../tuning';
import type { Synth } from './synth';

/** A chord or a run of notes, each a moment after the one before. */
function notes(synth: Synth, pitches: number[], gap: number, time: number, gain: number, type: OscillatorType = 'sine'): void {
  pitches.forEach((from, index) => synth.tone({ from, time, gain, type, delay: index * gap, attack: 0.008 }));
}

/** Something heavy hits the ground. It is as deep as `low`. */
function boom(synth: Synth, low: number, time: number, gain: number): void {
  synth.tone({ from: low * 3, to: low, time, gain });
  synth.tone({ from: low * 1.5, to: low * 0.7, time: time * 1.3, gain: gain * 0.6, type: 'triangle' });
  synth.noise({ from: 900, to: 90, filter: 'lowpass', time: time * 0.9, gain: gain * 0.9 });
}

/** Stones that roll and tumble. */
function rubble(synth: Synth, count: number, over: number, gain: number): void {
  for (let i = 0; i < count; i++) {
    const delay = over * Math.random() ** 1.4;
    const from = 160 + Math.random() * 500;
    synth.noise({ from, to: from * 0.6, narrow: 3, time: 0.07 + 0.1 * Math.random(), gain: gain * (0.4 + 0.6 * Math.random()), delay });
  }
}

/** Metal that rings, with the crooked overtones that metal has. */
function ring(synth: Synth, pitch: number, time: number, gain: number): void {
  for (const [ratio, share] of [[1, 1], [2.76, 0.6], [5.4, 0.35], [8.9, 0.16]] as const) {
    synth.tone({ from: pitch * ratio, time: time / Math.sqrt(ratio), gain: gain * share });
  }
}

/** Something huge goes off after `delay` seconds: a crack, a deep blow, and a long rumble. */
function catastrophe(synth: Synth, delay: number, gain: number, low = 34): void {
  const then = synth.moved({ later: delay });
  boom(then, low, 1.5, gain);
  then.noise({ from: 5200, to: 300, filter: 'lowpass', time: 0.7, gain: gain * 0.7 });
  then.noise({ from: 260, to: 50, filter: 'lowpass', time: 2.8, attack: 0.1, gain: gain * 0.9 });
  then.tone({ from: low * 1.9, to: low * 0.8, time: 2.4, gain: gain * 0.5, type: 'triangle' });
}

/** Power that builds up over `time` seconds, from `low` to `high` hertz. */
function rise(synth: Synth, low: number, high: number, time: number, gain: number, delay = 0): void {
  synth.tone({ from: low, to: high, time: 0.25, attack: time, gain, type: 'sawtooth', delay });
  synth.tone({ from: low * 1.5, to: high * 1.5, time: 0.25, attack: time, gain: gain * 0.5, delay });
  synth.noise({ from: low * 4, to: high * 6, time: 0.25, attack: time, gain: gain * 0.9, narrow: 1.6, delay });
}

/** A choir of plain waves. */
function choir(synth: Synth, pitches: number[], time: number, gain: number, delay = 0): void {
  for (const from of pitches) {
    synth.tone({ from, time: time * 0.6, attack: time * 0.3, gain, type: 'triangle', delay });
    synth.tone({ from: from * 1.006, time: time * 0.6, attack: time * 0.3, gain: gain * 0.7, delay });
  }
}

const { crimsonDomain, explosion, lifewind, singularity, skycleave, stoppedClock, worldbreaker, zenith } = tuning.specials;

type Effect = (synth: Synth, strength: number) => void;

/** Every sound there is. `strength` runs from 0 to 1 where it matters. */
export const EFFECTS = {
  /** The meter is full. */
  charged(synth) {
    notes(synth, [659, 988, 1319], 0.07, 0.6, 0.13);
    ring(synth, 1760, 0.7, 0.05);
  },
  /** The special skills play from their first moment to their last. */
  worldbreaker(synth) {
    rise(synth, 40, 130, 3.2, 0.2, 0.4);
    rubble(synth.moved({ later: 1 }), 26, 2.4, 0.4);
    choir(synth, [98, 147, 196], 3.4, 0.07, 0.8);
    synth.noise({ from: 2400, to: 200, time: 0.2, attack: 0.45, gain: 0.4, narrow: 1, delay: worldbreaker.at - 0.6 });
    catastrophe(synth, worldbreaker.at, 0.95, 30);
    rubble(synth.moved({ later: worldbreaker.at + 0.2 }), 34, 2.2, 0.5);
  },
  stoppedClock(synth) {
    // The ticks come faster and faster, and then there is only an echo.
    for (let i = 0; i < 9; i++) {
      const delay = stoppedClock.from * (1 - (1 - i / 9) ** 1.7);
      synth.tone({ from: i % 2 ? 1500 : 1900, time: 0.05, gain: 0.24, type: 'square', delay });
      synth.noise({ from: 4000, time: 0.03, gain: 0.2, delay });
    }
    const still = synth.moved({ later: stoppedClock.from });
    boom(still, 44, 1.2, 0.7);
    ring(still, 262, 3.4, 0.3);
    ring(still, 392, 3, 0.16);
    choir(synth, [131, 196, 311], stoppedClock.to - stoppedClock.from, 0.035, stoppedClock.from);
    for (let i = 1; i < 6; i++) synth.tone({ from: 90, to: 60, time: 0.3, gain: 0.32, delay: stoppedClock.from + i * 1.05 });
    const on = synth.moved({ later: stoppedClock.to });
    ring(on, 523, 1.6, 0.26);
    on.noise({ from: 6000, to: 900, time: 0.5, gain: 0.35, narrow: 0.8 });
  },
  crimsonDomain(synth) {
    const { from, to, every } = crimsonDomain;
    rise(synth, 55, 82, 1.5, 0.16, 0.3);
    choir(synth, [73, 78, 110], to - 0.6, 0.075, 0.6);
    boom(synth.moved({ later: from }), 40, 0.9, 0.7);
    for (let at = from; at < to; at += every) {
      const cut = synth.moved({ later: at, side: Math.random() - 0.5, gain: 0.75 });
      cut.noise({ from: 1800 + 2200 * Math.random(), to: 6500, time: 0.13, attack: 0.02, gain: 0.3, narrow: 1.5 });
      ring(cut, 1500 + 900 * Math.random(), 0.2, 0.09);
    }
    synth.noise({ from: 900, to: 9000, time: 0.35, attack: 0.06, gain: 0.6, narrow: 1, delay: to - 0.05 });
    catastrophe(synth, to, 0.85, 38);
    for (let i = 0; i < 12; i++) synth.tone({ from: 2200 + 2600 * Math.random(), time: 0.25, gain: 0.05, delay: to + 0.1 + 0.9 * Math.random() });
  },
  skycleave(synth) {
    rise(synth, 110, 440, 1.3, 0.14, 0.2);
    // A breath of silence, one clear note, and the cut.
    ring(synth.moved({ later: 1.85 }), 2093, 0.8, 0.16);
    const cut = synth.moved({ later: skycleave.at });
    cut.noise({ from: 9000, to: 700, time: 0.7, attack: 0.005, gain: 0.85, narrow: 0.7 });
    ring(cut, 880, 2.6, 0.3);
    ring(cut, 1318, 2, 0.16);
    catastrophe(synth, skycleave.at + 0.12, 0.8, 36);
    for (const later of [0.3, 0.42, 0.54, 0.7]) synth.noise({ from: 5000, to: 1200, time: 0.2, gain: 0.35, narrow: 1.2, delay: skycleave.at + later });
  },
  singularity(synth) {
    const { from, to } = singularity;
    rise(synth, 220, 55, 1.4, 0.14, 0.3);
    boom(synth.moved({ later: from }), 30, 1.4, 0.7);
    const time = to - from;
    synth.tone({ from: 41, to: 62, time: 0.3, attack: 1, hold: time - 1.2, gain: 0.34, type: 'sawtooth', delay: from });
    synth.noise({ from: 200, to: 1500, time: 0.2, attack: time - 0.3, gain: 0.4, narrow: 1.2, delay: from });
    rubble(synth.moved({ later: from + 0.3 }), 30, time - 0.8, 0.3);
    synth.tone({ from: 200, to: 2600, time: 0.04, attack: 0.3, gain: 0.2, delay: to - 0.35 });
    catastrophe(synth, to, 0.95, 28);
  },
  explosion(synth) {
    const { at } = explosion;
    // One bell for each circle.
    [196, 233, 294, 349, 392, 466].forEach((pitch, i) => ring(synth.moved({ later: 0.4 + i * 0.4 }), pitch, 1.6, 0.13));
    choir(synth, [98, 117, 147, 196], at - 0.6, 0.06, 0.4);
    rise(synth, 60, 520, at - 1.3, 0.2, 1);
    catastrophe(synth, at + 0.05, 1.1, 27);
    boom(synth.moved({ later: at + 0.3 }), 24, 2.4, 0.8);
    rubble(synth.moved({ later: at + 0.5 }), 30, 2.4, 0.4);
    synth.noise({ from: 700, to: 300, time: 2, attack: 0.6, gain: 0.25, narrow: 0.7, delay: at + 0.6 });
  },
  zenith(synth) {
    const { at } = zenith;
    choir(synth, [131, 165, 196, 262], at - 0.4, 0.06, 0.3);
    notes(synth.moved({ later: 0.6 }), [523, 659, 784, 1047, 1319, 1568], 0.32, 1.2, 0.08);
    rise(synth, 70, 280, at - 1.4, 0.16, 1.1);
    catastrophe(synth, at, 0.95, 33);
    notes(synth.moved({ later: at + 0.4 }), [1047, 1319, 1568, 2093], 0.09, 1.2, 0.09);
  },
  lifewind(synth) {
    const { at } = lifewind;
    synth.noise({ from: 300, to: 1400, time: 2.6, attack: 1.4, hold: 1, gain: 0.4, narrow: 0.9, delay: 0.3 });
    choir(synth, [196, 247, 294, 392], 4.6, 0.055, 0.6);
    boom(synth.moved({ later: at }), 58, 0.8, 0.4);
    [392, 494, 587, 784, 988, 1175, 1568].forEach((from, i) => synth.tone({ from, time: 1.3, attack: 0.01, gain: 0.1, delay: at + i * 0.09 }));
    ring(synth.moved({ later: at }), 1175, 2, 0.1);
  },
  swingHammer(synth) {
    synth.noise({ from: 380, to: 160, time: 0.16, attack: 0.03, gain: 0.401, narrow: 1.4 });
  },
  swingSword(synth) {
    synth.noise({ from: 700, to: 2300, time: 0.13, attack: 0.05, gain: 0.295, narrow: 1.8 });
  },
  shootArrow(synth) {
    synth.tone({ from: 330, to: 120, time: 0.13, gain: 0.543, type: 'triangle' });
    synth.noise({ from: 3200, to: 1200, time: 0.12, gain: 0.272, narrow: 1.5 });
  },
  shootOrb(synth) {
    synth.tone({ from: 520, to: 880, time: 0.2, attack: 0.02, gain: 0.195 });
    synth.tone({ from: 1040, to: 1760, time: 0.16, attack: 0.02, gain: 0.0748 });
  },
  hitStone(synth, strength) {
    synth.tone({ from: 190, to: 70, time: 0.1 + 0.08 * strength, gain: 0.569 + 0.2 * strength });
    synth.noise({ from: 1500, to: 500, time: 0.07 + 0.05 * strength, gain: 0.462, narrow: 0.8 });
  },
  /** Something soft that is full of twigs. */
  hitBeast(synth, strength) {
    synth.tone({ from: 250, to: 90, time: 0.09 + 0.07 * strength, gain: 0.5 + 0.2 * strength, type: 'triangle' });
    synth.noise({ from: 2600, to: 700, time: 0.06 + 0.04 * strength, gain: 0.4, narrow: 0.9 });
  },
  /** A small monster is gone. */
  beastDown(synth) {
    synth.tone({ from: 620, to: 130, time: 0.24, gain: 0.26, type: 'triangle' });
    synth.noise({ from: 1800, to: 300, time: 0.3, gain: 0.4, narrow: 0.7 });
    notes(synth.moved({ later: 0.05 }), [784, 1175], 0.05, 0.3, 0.09);
  },
  /** A monster has noticed the player. */
  beastWake(synth) {
    for (const [i, from] of [330, 415].entries()) {
      synth.tone({ from, to: from * 0.62, time: 0.13, attack: 0.02, gain: 0.13, type: 'sawtooth', delay: 0.13 * i });
      synth.noise({ from: 900, to: 500, time: 0.12, gain: 0.2, narrow: 2, delay: 0.13 * i });
    }
  },
  /** A rock leaves the hand of a Slinger. */
  sling(synth) {
    synth.noise({ from: 700, to: 2400, time: 0.2, attack: 0.05, gain: 0.36, narrow: 1.4 });
  },
  /** The next level: a chord that climbs, with a bright ring at the end. */
  leveled(synth) {
    notes(synth, [392, 523, 659, 784, 1047, 1319], 0.075, 0.9, 0.16, 'triangle');
    notes(synth.moved({ later: 0.45 }), [523, 784, 1047], 0.01, 1.6, 0.09, 'sine');
    ring(synth.moved({ later: 0.45 }), 1568, 1.4, 0.08);
  },
  /** Something falls to the ground. The better it is, the longer it rings. */
  dropped(synth, strength) {
    synth.tone({ from: 300, to: 140, time: 0.08, gain: 0.3, type: 'triangle' });
    ring(synth, 1400 + 500 * strength, 0.3 + 1.1 * strength, 0.1 + 0.1 * strength);
    const chime = [1047, 1319, 1568, 2093].slice(0, Math.round(4 * strength));
    notes(synth.moved({ later: 0.06 }), chime, 0.08, 0.9, 0.12, 'triangle');
  },
  pickedUp(synth) {
    synth.noise({ from: 1600, to: 600, time: 0.09, gain: 0.3, narrow: 0.8 });
    notes(synth.moved({ later: 0.03 }), [659, 988], 0.06, 0.25, 0.13, 'triangle');
  },
  /** An item turns into shards. */
  shattered(synth) {
    synth.noise({ from: 5200, to: 1800, time: 0.16, gain: 0.32, narrow: 0.7 });
    notes(synth, [2093, 1760, 2349, 1568], 0.035, 0.22, 0.07);
  },
  /** Two blows on an anvil. */
  forged(synth) {
    for (const later of [0, 0.19]) {
      ring(synth.moved({ later }), 930, 0.6, 0.24);
      synth.moved({ later }).noise({ from: 4200, to: 1200, time: 0.06, gain: 0.4 });
    }
    notes(synth.moved({ later: 0.3 }), [784, 1175], 0.07, 0.5, 0.1, 'triangle');
  },
  hitShield(synth) {
    ring(synth, 1250 + 200 * Math.random(), 0.22, 0.24);
    synth.noise({ from: 5200, time: 0.05, gain: 0.206 });
  },
  breaker(synth, strength) {
    boom(synth, 46, 0.55 + 0.3 * strength, 0.828);
    synth.noise({ from: 4200, to: 700, time: 0.28 + 0.2 * strength, gain: 0.58, narrow: 0.6 });
    rubble(synth, Math.round(6 + 12 * strength), 0.7, 0.387);
    ring(synth, 420, 0.5 + 0.5 * strength, 0.138 + 0.138 * strength);
  },
  volley(synth) {
    for (let i = 0; i < 6; i++) {
      const later = synth.moved({ gain: 0.5 - 0.045 * i, side: (i - 2.5) * 0.12, later: i * 0.024 });
      EFFECTS.shootArrow(later);
    }
  },
  bulwark(synth) {
    synth.tone({ from: 130, to: 260, time: 0.6, attack: 0.05, gain: 0.26, type: 'triangle' });
    synth.tone({ from: 390, to: 785, time: 0.7, attack: 0.09, gain: 0.11 });
    synth.noise({ from: 1200, to: 3600, time: 0.5, attack: 0.1, gain: 0.08, narrow: 3 });
  },
  mend(synth) {
    notes(synth, [523, 659, 784, 1047, 1319], 0.055, 0.7, 0.1);
    synth.noise({ from: 2400, to: 6000, time: 0.8, attack: 0.2, gain: 0.03, narrow: 2 });
  },
  /** The shield flies off, hits, and is caught again after 0.56 s. */
  shieldThrow(synth) {
    synth.noise({ from: 500, to: 2100, time: 0.24, attack: 0.05, gain: 0.42, narrow: 1.6 });
    synth.noise({ from: 2100, to: 500, time: 0.22, attack: 0.05, gain: 0.26, narrow: 1.6, delay: 0.32 });
    ring(synth.moved({ later: 0.28 }), 620, 0.5, 0.3);
    synth.tone({ from: 170, to: 60, time: 0.16, gain: 0.7, delay: 0.28 });
    ring(synth.moved({ later: 0.55 }), 940, 0.16, 0.12);
  },
  frenzy(synth) {
    synth.tone({ from: 110, to: 330, time: 0.4, attack: 0.05, gain: 0.24, type: 'sawtooth' });
    synth.tone({ from: 165, to: 495, time: 0.45, attack: 0.08, gain: 0.14, type: 'sawtooth' });
    synth.noise({ from: 500, to: 3200, time: 0.45, attack: 0.08, gain: 0.45, narrow: 0.8 });
  },
  weakSpot(synth) {
    synth.tone({ from: 1760, to: 620, time: 0.16, gain: 0.2, type: 'triangle' });
    notes(synth.moved({ later: 0.14 }), [988, 1480, 1976], 0.05, 0.5, 0.17);
  },
  barrier(synth) {
    notes(synth, [392, 587, 784, 1175], 0.045, 0.9, 0.12, 'triangle');
    synth.noise({ from: 1400, to: 5200, time: 0.7, attack: 0.14, gain: 0.07, narrow: 2.4 });
  },
  parry(synth) {
    ring(synth, 1180, 0.75, 0.423);
    synth.tone({ from: 260, to: 90, time: 0.14, gain: 1.06 });
    synth.noise({ from: 6000, to: 2600, time: 0.09, gain: 0.634, narrow: 0.7 });
  },
  block(synth) {
    ring(synth, 330, 0.5, 0.313);
    synth.tone({ from: 150, to: 60, time: 0.18, gain: 0.782 });
  },
  dodge(synth) {
    synth.noise({ from: 900, to: 3000, time: 0.16, attack: 0.04, gain: 0.53, narrow: 2 });
  },
  hurt(synth) {
    synth.tone({ from: 210, to: 60, time: 0.24, gain: 1.3, type: 'triangle' });
    synth.noise({ from: 700, to: 180, filter: 'lowpass', time: 0.2, gain: 1.19 });
  },
  returned(synth) {
    boom(synth, 62, 0.3, 0.656);
    rubble(synth, 6, 0.25, 0.41);
  },
  slam(synth) {
    boom(synth, 34, 1.1, 0.85);
    rubble(synth, 16, 1, 0.3);
  },
  mark(synth) {
    boom(synth, 52, 0.45, 0.587);
    synth.tone({ from: 1400, to: 180, time: 0.32, gain: 0.153, type: 'sawtooth' });
  },
  blast(synth) {
    boom(synth, 40, 1.3, 0.7);
    synth.noise({ from: 300, to: 5200, time: 1.1, attack: 0.05, gain: 0.5, narrow: 0.5 });
  },
  gather(synth) {
    // It ends with the blast, 2 seconds later.
    synth.tone({ from: 60, to: 420, time: 0.12, attack: 1.9, gain: 0.0991, type: 'sawtooth' });
    synth.noise({ from: 200, to: 4200, time: 0.1, attack: 1.9, gain: 0.0991, narrow: 1.4 });
  },
  skyfall(synth) {
    boom(synth, 27, 1.9, 1);
    synth.noise({ from: 2600, to: 120, filter: 'lowpass', time: 1.6, gain: 0.55 });
    rubble(synth, 26, 1.7, 0.36);
  },
  /** The rock from the sky, which can be heard for 1.6 s before it lands. */
  falling(synth) {
    synth.tone({ from: 1500, to: 190, time: 0.25, attack: 1.35, gain: 0.109 });
    synth.noise({ from: 2800, to: 260, time: 0.2, attack: 1.4, gain: 0.294, narrow: 0.8 });
  },
  /** The Ember King takes a breath, 1.4 seconds before the fire comes. */
  inhale(synth) {
    synth.noise({ from: 300, to: 1900, time: 0.12, attack: 1.25, gain: 0.22, narrow: 1.2 });
    synth.tone({ from: 70, to: 150, time: 0.1, attack: 1.25, gain: 0.09, type: 'sawtooth' });
  },
  breath(synth) {
    synth.noise({ from: 900, to: 260, filter: 'lowpass', time: 1.1, attack: 0.04, gain: 1.2 });
    synth.noise({ from: 2600, to: 700, time: 0.9, attack: 0.05, gain: 0.5, narrow: 0.6 });
    synth.tone({ from: 95, to: 50, time: 0.9, attack: 0.05, gain: 0.26, type: 'sawtooth' });
  },
  meteor(synth) {
    boom(synth, 48, 0.6, 0.6);
    rubble(synth, 7, 0.5, 0.3);
  },
  /** Both fists strike the ground, and a wave sets off. */
  pound(synth) {
    boom(synth, 38, 0.8, 0.8);
    synth.noise({ from: 260, to: 1100, time: 1.2, attack: 0.25, gain: 0.32, narrow: 1.1 });
  },
  /** It blows for 3.5 seconds. */
  gale(synth) {
    synth.noise({ from: 420, to: 1250, time: 1.6, attack: 1.9, gain: 0.4, narrow: 2.2 });
    synth.noise({ from: 900, to: 480, time: 1.2, attack: 2.2, gain: 0.24, narrow: 3 });
    synth.noise({ from: 260, to: 420, filter: 'lowpass', time: 1.4, attack: 2, gain: 0.36 });
  },
  shared(synth) {
    notes(synth, [262, 330, 392], 0.03, 0.5, 0.182, 'triangle');
  },
  rise(synth) {
    synth.noise({ from: 90, to: 260, filter: 'lowpass', time: 0.5, attack: 0.18, gain: 1.24 });
    rubble(synth, 9, 0.6, 0.427);
  },
  crumble(synth) {
    boom(synth, 58, 0.5, 0.628);
    rubble(synth, 20, 0.9, 0.475);
  },
  split(synth) {
    boom(synth, 30, 2.1, 0.603);
    rubble(synth, 34, 2.2, 0.293);
  },
  /** The Warden, at the start of a phase. */
  roar(synth) {
    for (const [from, to, gain] of [[92, 48, 0.3], [97, 51, 0.26], [184, 80, 0.14]] as const) {
      synth.tone({ from, to, time: 1.4, attack: 0.14, hold: 0.25, gain, type: 'sawtooth' });
    }
    synth.noise({ from: 520, to: 160, time: 1.5, attack: 0.16, gain: 0.55, narrow: 1.6 });
  },
  reel(synth) {
    ring(synth, 196, 1.6, 0.276);
    synth.tone({ from: 620, to: 110, time: 0.9, gain: 0.161, type: 'triangle' });
    notes(synth, [784, 988, 1175, 1568], 0.07, 0.6, 0.0919);
  },
  grab(synth) {
    boom(synth, 66, 0.35, 0.698);
    synth.tone({ from: 140, to: 320, time: 0.35, gain: 0.223, type: 'sawtooth' });
  },
  down(synth) {
    notes(synth, [392, 311, 233, 175], 0.13, 0.5, 0.17, 'triangle');
  },
  revived(synth) {
    notes(synth, [392, 523, 659, 784, 1047], 0.07, 0.6, 0.166, 'triangle');
  },
  jump(synth) {
    synth.noise({ from: 420, to: 1200, time: 0.1, attack: 0.02, gain: 0.452, narrow: 1.5 });
  },
  land(synth) {
    synth.tone({ from: 120, to: 55, time: 0.09, gain: 0.51 });
    synth.noise({ from: 500, to: 220, time: 0.08, gain: 0.301 });
  },
  dash(synth) {
    synth.noise({ from: 500, to: 2600, time: 0.2, attack: 0.03, gain: 0.679, narrow: 1.1 });
    synth.tone({ from: 220, to: 480, time: 0.16, attack: 0.02, gain: 0.159 });
  },
  step(synth) {
    synth.noise({ from: 750 + 350 * Math.random(), to: 380, time: 0.045, gain: 0.334, narrow: 0.9 });
  },
  /** Everyone hears when the player should think about where they stand. */
  alarm(synth) {
    synth.tone({ from: 740, time: 0.09, gain: 0.226, type: 'square' });
    synth.tone({ from: 988, time: 0.12, gain: 0.226, type: 'square', delay: 0.1 });
  },
  notice(synth) {
    notes(synth, [440, 587], 0.11, 0.35, 0.173, 'triangle');
  },
  ping(synth) {
    notes(synth, [1175, 1568], 0.08, 0.35, 0.248);
  },
  click(synth) {
    synth.tone({ from: 640, to: 480, time: 0.05, gain: 0.595, type: 'triangle' });
  },
  begin(synth) {
    notes(synth, [147, 220, 294], 0.16, 1.1, 0.2, 'sawtooth');
    boom(synth, 44, 0.8, 0.4);
  },
} satisfies Record<string, Effect>;

export type EffectName = keyof typeof EFFECTS;

export function playEffect(name: EffectName, synth: Synth, strength: number): void {
  const effect: Effect = EFFECTS[name];
  effect(synth, strength);
}

/** Rises until the moment to parry, `left` seconds from now, and ends with a tick right then. */
export function cue(synth: Synth, left: number): void {
  if (left > 0.05) {
    synth.tone({ from: 300, to: 920, time: 0.03, attack: left - 0.03, gain: 0.2, type: 'triangle' });
  }
  synth.tone({ from: 1480, time: 0.12, gain: 0.34, delay: Math.max(0, left) });
}
