/** A note that starts at one pitch and may slide to another. */
export interface Tone {
  /** In hertz. */
  from: number;
  to?: number;
  /** How long it takes to die away, in seconds, and to reach its full strength. */
  time: number;
  attack?: number;
  /** How strong it is. A clean wave of strength 1 is as loud as it can get. */
  gain: number;
  type?: OscillatorType;
  /** Seconds until it starts. */
  delay?: number;
  /** How long it stays at full strength before it dies away. */
  hold?: number;
}

/** A rush of air or a crunch: noise of which only some pitches are let through. */
export interface Noise extends Omit<Tone, 'type'> {
  filter?: BiquadFilterType;
  /** How narrow the pitches are that get through. */
  narrow?: number;
}

/** Nothing can fade to exactly 0 in equal steps. */
const SILENT = 0.0001;
const noises = new WeakMap<BaseAudioContext, AudioBuffer>();

/** Two seconds of noise, which every rush of air is cut from. */
function noiseOf(context: BaseAudioContext): AudioBuffer {
  const made = noises.get(context);
  if (made) return made;
  const buffer = context.createBuffer(1, 2 * context.sampleRate, context.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  noises.set(context, buffer);
  return buffer;
}

/** Makes sounds out of nothing but waves and noise. */
export class Synth {
  /** Everything starts `later` seconds after now. */
  constructor(
    readonly context: BaseAudioContext,
    readonly out: AudioNode,
    readonly later = 0,
  ) {}

  /** The same synth, but quieter, from one side, or a moment later. */
  moved({ gain = 1, side = 0, later = 0 }: { gain?: number; side?: number; later?: number }): Synth {
    const { context } = this;
    const volume = new GainNode(context, { gain });
    volume.connect(new StereoPannerNode(context, { pan: side })).connect(this.out);
    return new Synth(context, volume, this.later + later);
  }

  tone({ from, to = from, type = 'sine', ...shape }: Tone): void {
    const source = new OscillatorNode(this.context, { type, frequency: from });
    const { start, end } = this.shape(source, shape);
    if (to !== from) source.frequency.exponentialRampToValueAtTime(to, end);
    source.start(start);
    source.stop(end);
  }

  noise({ from, to = from, filter = 'bandpass', narrow = 1, gain, ...shape }: Noise): void {
    const source = new AudioBufferSourceNode(this.context, { buffer: noiseOf(this.context), loop: true });
    const gate = new BiquadFilterNode(this.context, { type: filter, frequency: from, Q: narrow });
    source.connect(gate);
    // The fewer pitches get through, the less is left of the noise.
    const lost = filter === 'bandpass' ? Math.sqrt((24000 * narrow) / Math.sqrt(from * to)) : 1;
    const { start, end } = this.shape(gate, { ...shape, gain: gain * Math.max(1, 0.7 * lost) });
    if (to !== from) gate.frequency.exponentialRampToValueAtTime(to, end);
    source.start(start, Math.random() * 1.5);
    source.stop(end);
  }

  /** Lets something swell and die away, and says from when to when. */
  private shape(
    source: AudioNode,
    { time, attack = 0.004, gain, delay = 0, hold = 0 }: Omit<Tone, 'from' | 'to' | 'type'>,
  ) {
    const start = this.context.currentTime + this.later + delay;
    const end = start + attack + hold + time;
    const volume = new GainNode(this.context, { gain: 0 });
    volume.gain.setValueAtTime(SILENT, start);
    volume.gain.exponentialRampToValueAtTime(Math.max(SILENT, gain), start + attack);
    if (hold > 0) volume.gain.setValueAtTime(Math.max(SILENT, gain), start + attack + hold);
    volume.gain.exponentialRampToValueAtTime(SILENT, end);
    source.connect(volume).connect(this.out);
    return { start, end };
  }
}
