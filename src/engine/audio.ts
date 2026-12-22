/**
 * Procedural Web Audio ambient engine synthesizer.
 * Zero external files; starts strictly after explicit user gesture.
 */

export class SpaceAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private lowOsc: OscillatorNode | null = null;
  private subOsc: OscillatorNode | null = null;
  private noiseFilter: BiquadFilterNode | null = null;
  private noiseGain: GainNode | null = null;
  private enabled = false;

  public isEnabled(): boolean {
    return this.enabled;
  }

  public toggle(): boolean {
    if (!this.ctx) {
      this.init();
    }
    this.enabled = !this.enabled;
    if (this.ctx && this.masterGain) {
      if (this.enabled && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.enabled ? 0.14 : 0.0, now, 0.25);
    }
    return this.enabled;
  }

  private init(): void {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = 0;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Deep hull resonance oscillators
      const subOsc = ctx.createOscillator();
      subOsc.type = 'sine';
      subOsc.frequency.value = 38;
      const subGain = ctx.createGain();
      subGain.gain.value = 0.22;
      subOsc.connect(subGain);
      subGain.connect(master);
      subOsc.start();
      this.subOsc = subOsc;

      const lowOsc = ctx.createOscillator();
      lowOsc.type = 'triangle';
      lowOsc.frequency.value = 62;
      const lowFilter = ctx.createBiquadFilter();
      lowFilter.type = 'lowpass';
      lowFilter.frequency.value = 140;
      const lowGain = ctx.createGain();
      lowGain.gain.value = 0.11;
      lowOsc.connect(lowFilter);
      lowFilter.connect(lowGain);
      lowGain.connect(master);
      lowOsc.start();
      this.lowOsc = lowOsc;

      // Filtered white noise for thruster airflow / ion hiss
      const bufferSize = ctx.sampleRate * 2;
      const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const output = noiseBuffer.getChannelData(0);
      // Deterministic linear congruential generator for repeatable buffer
      let seed = 0x5f3759df;
      for (let i = 0; i < bufferSize; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        output[i] = (seed / 2147483648) - 1;
      }

      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuffer;
      noise.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 190;
      filter.Q.value = 0.9;

      const noiseGain = ctx.createGain();
      noiseGain.gain.value = 0.08;

      noise.connect(filter);
      filter.connect(noiseGain);
      noiseGain.connect(master);
      noise.start();

      this.noiseFilter = filter;
      this.noiseGain = noiseGain;
    } catch {
      this.ctx = null;
    }
  }

  public update(speedRatio: number, throttle: number, isCruise: boolean, hyperspaceFactor = 0): void {
    if (!this.enabled || !this.ctx || !this.subOsc || !this.lowOsc || !this.noiseFilter || !this.noiseGain) {
      return;
    }
    const now = this.ctx.currentTime;
    const clampedSpeed = Math.min(1, Math.max(0, speedRatio));
    const energy = Math.min(1, Math.max(0, throttle * 0.7 + clampedSpeed * 0.5));
    const cruiseLift = isCruise ? 1.0 : 0.0;
    const hyper = Math.min(1, Math.max(0, hyperspaceFactor));

    this.subOsc.frequency.setTargetAtTime(36 + energy * 18 + cruiseLift * 14 + hyper * 48, now, 0.12);
    this.lowOsc.frequency.setTargetAtTime(58 + energy * 42 + cruiseLift * 36 + hyper * 140, now, 0.12);
    this.noiseFilter.frequency.setTargetAtTime(160 + energy * 420 + cruiseLift * 480 + hyper * 1100, now, 0.14);
    this.noiseGain.gain.setTargetAtTime(0.05 + energy * 0.24 + cruiseLift * 0.12 + hyper * 0.3, now, 0.12);
  }

  public dispose(): void {
    try {
      this.lowOsc?.stop();
      this.subOsc?.stop();
      if (this.ctx) {
        void this.ctx.close();
      }
    } catch {
      // Ignore cleanup errors
    }
    this.ctx = null;
    this.masterGain = null;
    this.lowOsc = null;
    this.subOsc = null;
    this.noiseFilter = null;
    this.noiseGain = null;
  }
}
