import type { Boss } from '../sim/bosses';
import { type Piece, type PieceName, PIECES, pitchOf, readBar } from './score';
import { Synth } from './synth';

/** Notes are handed to the browser this long before they sound, in seconds, so that a slow frame leaves no gap. */
const AHEAD = 0.35;
const SIXTEENTHS = 16;

/** Each boss has the same music in a way of its own: so many half tones higher, so much faster, and with bells on top. */
const MANNERS: Record<Boss, { shift: number; haste: number; bells: boolean }> = {
  warden: { shift: 0, haste: 1, bells: false },
  ember: { shift: -3, haste: 1.07, bells: false },
  storm: { shift: 2, haste: 1.02, bells: true },
};

/** Plays the music of the moment, bar after bar. */
export class Music {
  private piece: PieceName | undefined;
  private wanted: PieceName | undefined;
  private boss: Boss = 'warden';
  private bar = 0;
  /** When the next bar starts, on the clock of the sound card. */
  private nextBar = 0;

  constructor(
    private readonly context: BaseAudioContext,
    private readonly out: AudioNode,
  ) {}

  /** Moves on to another piece with the next bar. */
  play(piece: PieceName, boss: Boss): void {
    this.wanted = piece;
    this.boss = boss;
  }

  /** Call often. It plays everything that is about to be due. */
  update(): void {
    const { currentTime } = this.context;
    if (!this.wanted) return;
    // After a break, it does not catch up on what nobody heard.
    if (this.nextBar < currentTime) this.nextBar = currentTime + 0.06;
    while (this.nextBar < currentTime + AHEAD) {
      const isNew = this.piece !== this.wanted;
      if (isNew) {
        this.piece = this.wanted;
        this.bar = 0;
      }
      const piece = PIECES[this.piece!];
      this.playBar(piece, this.bar, this.nextBar - currentTime, isNew);
      this.bar += 1;
      this.nextBar += (60 / (piece.tempo * MANNERS[this.boss].haste)) * 4;
    }
  }

  private playBar(piece: Piece, bar: number, later: number, isNew: boolean): void {
    const { chords, tempo, tune, tuneOn, harp, strings, drum, snare, hat, bass, pad, bright } = piece;
    const synth = new Synth(this.context, this.out, later);
    const { shift, haste, bells } = MANNERS[this.boss];
    const higher = 2 ** (shift / 12);
    const beat = 60 / (tempo * haste);
    const index = bar % chords.length;
    const round = Math.floor(bar / chords.length);
    const chord = chords[index]!.map((note) => pitchOf(note) * higher);

    this.playPad(chord, later, beat * 4, pad, bright);
    const isFight = Boolean(drum && bass);
    // The tune comes in with the second round, and rests every third.
    const hasTune = tune && (!isFight || round % 3 !== 0);
    if (hasTune) {
      for (const { pitch, at, length } of readBar(tune[index]!)) {
        const [delay, time] = [(at * beat) / 2, (length * beat) / 2];
        if (tuneOn === 'horn') this.playHorn(pitch * higher, later + delay, time);
        if (tuneOn !== 'horn' || (bells && isFight)) playBell(synth, pitch * higher, delay);
      }
    }
    harp?.forEach((step, i) => {
      const from = chord[step]! * (step === 0 ? 2 : 1);
      synth.tone({ from: from * 2, time: 0.5, gain: 0.05, type: 'triangle', delay: (i * beat) / 2 });
      synth.tone({ from: from * 4, time: 0.2, gain: 0.014, delay: (i * beat) / 2 });
    });
    strings?.forEach((step, i) => {
      this.playString(chord[step]!, later + (i * beat) / 4, i % 4 === 0 ? 0.075 : 0.05, bright);
    });

    const each = (line: string | undefined, hit: (delay: number, strength: number) => void) => {
      for (let i = 0; i < SIXTEENTHS; i++) {
        const strength = Number(line?.[i]) / 9;
        if (strength > 0) hit((i * beat) / 4, strength);
      }
    };
    each(drum, (delay, strength) => {
      synth.tone({ from: 150, to: 46, time: 0.26, gain: 0.34 * strength, delay });
      synth.noise({ from: 420, to: 120, filter: 'lowpass', time: 0.1, gain: 0.2 * strength, delay });
    });
    each(snare, (delay, strength) => {
      synth.noise({ from: 1900, to: 1300, time: 0.13, gain: 0.15 * strength, narrow: 0.6, delay });
      synth.tone({ from: 210, to: 150, time: 0.08, gain: 0.1 * strength, type: 'triangle', delay });
    });
    each(hat, (delay, strength) => {
      synth.noise({ from: 8200, filter: 'highpass', time: 0.035, gain: 0.07 * strength, delay });
    });
    each(bass, (delay, strength) => {
      synth.tone({ from: chord[0]!, time: 0.2, hold: 0.05, gain: 0.2 * strength, type: 'triangle', delay });
      synth.tone({ from: chord[0]! * 2, time: 0.12, gain: 0.05 * strength, type: 'sawtooth', delay });
    });
    // A cymbal opens each piece and each round.
    if (isFight && (isNew || index === 0)) {
      synth.noise({ from: 5200, to: 3400, filter: 'highpass', time: 1.8, gain: isNew ? 0.12 : 0.06 });
    }
  }

  /** The long chord under everything, two slightly crooked waves for each note. */
  private playPad(chord: number[], later: number, time: number, loud: number, bright: number): void {
    const { context } = this;
    const start = context.currentTime + later;
    const gate = new BiquadFilterNode(context, { type: 'lowpass', frequency: bright * 0.6, Q: 0.4 });
    gate.frequency.linearRampToValueAtTime(bright * 0.6, start);
    gate.frequency.linearRampToValueAtTime(bright, start + time / 2);
    const volume = new GainNode(context, { gain: 0 });
    volume.gain.setValueAtTime(0, start);
    volume.gain.linearRampToValueAtTime(0.05 * loud, start + Math.min(0.5, time * 0.3));
    volume.gain.setValueAtTime(0.05 * loud, start + time * 0.85);
    volume.gain.linearRampToValueAtTime(0, start + time * 1.2);
    gate.connect(volume).connect(this.out);
    for (const pitch of [chord[0]! * 2, ...chord.slice(1)]) {
      for (const detune of [-6, 7]) {
        const wave = new OscillatorNode(context, { type: 'sawtooth', frequency: pitch, detune });
        wave.connect(gate);
        wave.start(start);
        wave.stop(start + time * 1.2);
      }
    }
  }

  private playHorn(pitch: number, later: number, time: number): void {
    const { context } = this;
    const start = context.currentTime + later;
    const gate = new BiquadFilterNode(context, { type: 'lowpass', frequency: 500, Q: 0.7 });
    gate.frequency.setValueAtTime(500, start);
    gate.frequency.linearRampToValueAtTime(pitch * 2.6, start + 0.09);
    gate.frequency.linearRampToValueAtTime(pitch * 1.5, start + time);
    const volume = new GainNode(context, { gain: 0 });
    volume.gain.setValueAtTime(0, start);
    volume.gain.linearRampToValueAtTime(0.07, start + 0.05);
    volume.gain.linearRampToValueAtTime(0.045, start + Math.max(0.06, time * 0.8));
    volume.gain.linearRampToValueAtTime(0, start + time + 0.12);
    gate.connect(volume).connect(this.out);
    for (const detune of [-5, 5]) {
      const wave = new OscillatorNode(context, { type: 'sawtooth', frequency: pitch, detune });
      wave.connect(gate);
      wave.start(start);
      wave.stop(start + time + 0.14);
    }
  }

  private playString(pitch: number, later: number, gain: number, bright: number): void {
    const { context } = this;
    const start = context.currentTime + later;
    const gate = new BiquadFilterNode(context, { type: 'lowpass', frequency: bright * 1.5 });
    const volume = new GainNode(context, { gain: 0 });
    volume.gain.setValueAtTime(0, start);
    volume.gain.linearRampToValueAtTime(gain, start + 0.012);
    volume.gain.exponentialRampToValueAtTime(0.0005, start + 0.15);
    const wave = new OscillatorNode(context, { type: 'sawtooth', frequency: pitch });
    wave.connect(gate).connect(volume).connect(this.out);
    wave.start(start);
    wave.stop(start + 0.16);
  }
}

function playBell(synth: Synth, pitch: number, delay: number): void {
  synth.tone({ from: pitch, time: 1.8, gain: 0.07, delay });
  synth.tone({ from: pitch * 2.76, time: 0.7, gain: 0.018, delay });
}
