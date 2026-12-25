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

type Effect = (synth: Synth, strength: number) => void;

/** Every sound there is. `strength` runs from 0 to 1 where it matters. */
export const EFFECTS = {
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
