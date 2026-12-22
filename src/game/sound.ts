import { gameplay } from '../sim/params';
import type { SoundLevels, Voice } from './feel';

/**
 * The hands' sounds, made with Web Audio from filtered noise: no audio files. Each voice of each
 * hand is a loop of noise through a filter and a gain; `play` sets them every frame from
 * `soundLevels`, `splash` is a one-shot for a ball landing. Browsers only start audio after a
 * click, so nothing plays until `start` runs on the first press.
 */
export function createSound(hands: number) {
  let context: AudioContext | null = null;
  let master: GainNode | null = null;
  let muted = false;
  let noise: AudioBuffer | null = null;
  type Loop = { filter: BiquadFilterNode; gain: GainNode };
  let loops: Record<Voice, Loop>[] = [];

  // Each voice: its filter and the centre frequency (Hz) it plays at pitch 1, for sand and for water.
  const voices: Record<Voice, { type: BiquadFilterType; sand: number; water: number; q: number }> = {
    grab: { type: 'lowpass', sand: 380, water: 650, q: 1 },
    carve: { type: 'bandpass', sand: 1400, water: 900, q: 2.5 },
    pour: { type: 'bandpass', sand: 4200, water: 1800, q: 0.9 },
  };

  const start = () => {
    if (context) {
      if (context.state === 'suspended') void context.resume();
      return;
    }
    context = new AudioContext();
    master = context.createGain();
    master.connect(context.destination);
    // Two seconds of white noise, looped by every voice from a different offset.
    noise = context.createBuffer(1, 2 * context.sampleRate, context.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    loops = Array.from({ length: hands }, () => {
      const make = (voice: Voice): Loop => {
        const source = context!.createBufferSource();
        source.buffer = noise;
        source.loop = true;
        const filter = context!.createBiquadFilter();
        filter.type = voices[voice].type;
        filter.Q.value = voices[voice].q;
        const gain = context!.createGain();
        gain.gain.value = 0;
        source.connect(filter).connect(gain).connect(master!);
        source.start(0, Math.random() * 2);
        return { filter, gain };
      };
      return { grab: make('grab'), carve: make('carve'), pour: make('pour') };
    });
  };

  /** Sets hand `hand`'s voices; they glide there over a few hundredths of a second. */
  const play = (hand: number, levels: SoundLevels) => {
    if (!context || !master || !loops[hand]) return;
    const now = context.currentTime;
    master.gain.setTargetAtTime(muted ? 0 : gameplay.soundVolume, now, 0.05);
    for (const voice of ['grab', 'carve', 'pour'] as const) {
      const { gain, pitch } = levels[voice];
      const loop = loops[hand][voice];
      const base = levels.water ? voices[voice].water : voices[voice].sand;
      loop.gain.gain.setTargetAtTime(gain * 0.4, now, 0.04);
      loop.filter.frequency.setTargetAtTime(base * pitch, now, 0.04);
    }
  };

  /** A ball landing: a burst of noise whose size (0 to 1) sets how loud and how low it is. */
  const splash = (size: number, water: boolean) => {
    if (!context || !master || !noise) return;
    const now = context.currentTime;
    const source = context.createBufferSource();
    source.buffer = noise;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    const top = (water ? 2600 : 1200) * (1.4 - 0.6 * size);
    filter.frequency.setValueAtTime(top, now);
    filter.frequency.exponentialRampToValueAtTime(top * 0.15, now + 0.5);
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.25 + 0.6 * size, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + (water ? 0.6 : 0.35));
    source.connect(filter).connect(gain).connect(master);
    source.start(now, Math.random() * 1.2, 0.7);
  };

  /** A short low note through the noise's own path: `from` gliding to `to` hertz over `time` seconds. */
  const note = (type: OscillatorType, from: number, to: number, time: number, loud: number) => {
    if (!context || !master) return;
    const now = context.currentTime;
    const source = context.createOscillator();
    source.type = type;
    source.frequency.setValueAtTime(from, now);
    source.frequency.exponentialRampToValueAtTime(to, now + time);
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(loud, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + time);
    source.connect(gain).connect(master);
    source.start(now);
    source.stop(now + time);
  };

  let nextCreak = 0;
  /** A shovel straining (0 to 1, of what tips it): creaks from 0.6 on, faster and higher the closer it gets. Call it every frame. */
  const creak = (strain: number) => {
    if (!context || strain < 0.6 || context.currentTime < nextCreak) return;
    const near = (strain - 0.6) / 0.4;
    nextCreak = context.currentTime + (0.7 - 0.5 * near) * (0.7 + 0.6 * Math.random());
    const pitch = (110 + 90 * near) * (0.9 + 0.2 * Math.random());
    note('sawtooth', pitch, 1.5 * pitch, 0.12 + 0.08 * Math.random(), 0.06 + 0.12 * near);
  };

  /** A shovel falling over: a dull ring and a thump. */
  const fall = () => {
    note('triangle', 420, 180, 0.5, 0.35);
    splash(0.5, false);
  };

  /** The sluice opening: a clang, then a deep roar that swells and dies away over three seconds. */
  const gate = () => {
    if (!context || !master || !noise) return;
    note('square', 160, 55, 0.5, 0.35);
    note('sine', 70, 32, 2.5, 0.9);
    const now = context.currentTime;
    const source = context.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(180, now);
    filter.frequency.exponentialRampToValueAtTime(1100, now + 0.7);
    filter.frequency.exponentialRampToValueAtTime(200, now + 3);
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(1.1, now + 0.5);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 3);
    source.connect(filter).connect(gain).connect(master);
    source.start(now);
    source.stop(now + 3);
  };

  /** M mutes and unmutes. */
  const toggleMute = () => {
    muted = !muted;
    return muted;
  };

  return { start, play, splash, creak, fall, gate, toggleMute };
}
