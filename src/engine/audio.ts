/**
 * Procedural Web Audio engine + combat/mining sound synthesizer.
 * Zero external files; starts strictly after explicit user gesture.
 */

export class SpaceAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private lowOsc: OscillatorNode | null = null;
  private subOsc: OscillatorNode | null = null;
  private noiseFilter: BiquadFilterNode | null = null;
  private noiseGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private miningOsc: OscillatorNode | null = null;
  private miningGain: GainNode | null = null;
  private enabled = false;
  private lastLaserMs = 0;
  private lastHitMs = 0;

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
      if (this.sfxGain) {
        this.sfxGain.gain.cancelScheduledValues(now);
        this.sfxGain.gain.setTargetAtTime(this.enabled ? 0.24 : 0.0, now, 0.08);
      }
    }
    return this.enabled;
  }

  private init(): void {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = 0;
      master.connect(ctx.destination);
      this.masterGain = master;

      const sfx = ctx.createGain();
      sfx.gain.value = 0;
      sfx.connect(ctx.destination);
      this.sfxGain = sfx;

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

      // Deterministic filtered white noise buffer (shared by thruster hiss & explosions)
      const bufferSize = ctx.sampleRate * 2;
      const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const output = noiseBuffer.getChannelData(0);
      let seed = 0x5f3759df;
      for (let i = 0; i < bufferSize; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        output[i] = seed / 2147483648 - 1;
      }
      this.noiseBuffer = noiseBuffer;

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

      // Continuous modulated plasma mining beam hum
      const mineOsc = ctx.createOscillator();
      mineOsc.type = 'sawtooth';
      mineOsc.frequency.value = 126;
      const mineFilter = ctx.createBiquadFilter();
      mineFilter.type = 'bandpass';
      mineFilter.frequency.value = 420;
      mineFilter.Q.value = 2.4;
      const mineGain = ctx.createGain();
      mineGain.gain.value = 0;
      mineOsc.connect(mineFilter);
      mineFilter.connect(mineGain);
      mineGain.connect(sfx);
      mineOsc.start();
      this.miningOsc = mineOsc;
      this.miningGain = mineGain;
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

  public setMiningBeam(active: boolean, hitting: boolean): void {
    if (!this.ctx || !this.miningGain || !this.miningOsc) return;
    const now = this.ctx.currentTime;
    if (!this.enabled || !active) {
      this.miningGain.gain.setTargetAtTime(0, now, 0.06);
      return;
    }
    this.miningOsc.frequency.setTargetAtTime(hitting ? 172 : 118, now, 0.05);
    this.miningGain.gain.setTargetAtTime(hitting ? 0.22 : 0.11, now, 0.05);
  }

  public playLaser(isEnemy = false, weaponKind: 'laser' | 'burst' | 'heavy' = 'laser'): void {
    if (!this.enabled || !this.ctx || !this.sfxGain) return;
    const nowMs = performance.now();
    const minGap = isEnemy ? 110 : weaponKind === 'burst' ? 42 : weaponKind === 'heavy' ? 140 : 52;
    if (nowMs - this.lastLaserMs < minGap) return;
    this.lastLaserMs = nowMs;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    if (isEnemy) {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(560, now);
      osc.frequency.exponentialRampToValueAtTime(165, now + 0.11);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.13);
      return;
    }

    if (weaponKind === 'burst') {
      // Punchy staccato autocannon dart
      osc.type = 'square';
      osc.frequency.setValueAtTime(680, now);
      osc.frequency.exponentialRampToValueAtTime(190, now + 0.065);
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.085);
      return;
    }

    if (weaponKind === 'heavy') {
      // Deep resonant heavy plasma thump
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.exponentialRampToValueAtTime(64, now + 0.24);
      gain.gain.setValueAtTime(0.32, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.28);
      return;
    }

    // Crisp high-velocity light laser needle
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1320, now);
    osc.frequency.exponentialRampToValueAtTime(380, now + 0.09);
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.10);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  public playMissileLaunch(): void {
    if (!this.enabled || !this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(320, now);
    filter.frequency.exponentialRampToValueAtTime(1450, now + 0.35);
    filter.Q.value = 1.4;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    src.start(now);
    src.stop(now + 0.44);
  }

  public playLockBeep(locked: boolean): void {
    if (!this.enabled || !this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(locked ? 1320 : 880, now);
    gain.gain.setValueAtTime(locked ? 0.18 : 0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (locked ? 0.12 : 0.06));
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  public playHit(onShield: boolean, isPlayer = false): void {
    if (!this.enabled || !this.ctx || !this.sfxGain) return;
    const nowMs = performance.now();
    if (nowMs - this.lastHitMs < 65) return;
    this.lastHitMs = nowMs;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = onShield ? 'sine' : 'square';
    osc.frequency.setValueAtTime(onShield ? (isPlayer ? 480 : 660) : isPlayer ? 150 : 220, now);
    osc.frequency.exponentialRampToValueAtTime(onShield ? 190 : 58, now + 0.14);

    gain.gain.setValueAtTime(isPlayer ? 0.32 : 0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  public playExplosion(large = false): void {
    if (!this.enabled || !this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const dur = large ? 0.95 : 0.55;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(large ? 520 : 720, now);
    filter.frequency.exponentialRampToValueAtTime(75, now + dur);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(large ? 0.55 : 0.38, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    src.start(now);
    src.stop(now + dur + 0.02);

    // Sub punch
    const sub = this.ctx.createOscillator();
    const subG = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(large ? 92 : 118, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + dur * 0.7);
    subG.gain.setValueAtTime(large ? 0.42 : 0.28, now);
    subG.gain.exponentialRampToValueAtTime(0.001, now + dur * 0.72);
    sub.connect(subG);
    subG.connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + dur * 0.75);
  }

  public playLootPickup(rare = false): void {
    if (!this.enabled || !this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const notes = rare ? [660, 880, 1320] : [587, 880];
    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.sfxGain) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      const t = now + idx * 0.055;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.16, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.15);
    });
  }

  public playRepair(): void {
    if (!this.enabled || !this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(260, now);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.28);
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.34);
  }

  public dispose(): void {
    try {
      this.lowOsc?.stop();
      this.subOsc?.stop();
      this.miningOsc?.stop();
      if (this.ctx) {
        void this.ctx.close();
      }
    } catch {
      // Ignore cleanup errors
    }
    this.ctx = null;
    this.masterGain = null;
    this.sfxGain = null;
    this.lowOsc = null;
    this.subOsc = null;
    this.noiseFilter = null;
    this.noiseGain = null;
    this.noiseBuffer = null;
    this.miningOsc = null;
    this.miningGain = null;
  }
}
