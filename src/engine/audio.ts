/**
 * Procedural Web Audio synthesizer for AiSpaceSlop.
 * 100% synthesized via Web Audio API (zero external audio files).
 * Features:
 * - Seamless gapless ambient space music with smooth combat tension crossfade
 * - Distinct weapon, shield/hull impact, explosion, engine thruster, hyperspace, lock & UI SFX
 * - Saved Music & Effects volume sliders + Mute toggle (localStorage)
 * - iOS/iPhone first-touch AudioContext unlock, polyphony cap & automatic background suspension
 */

export interface AudioSettings {
  muted: boolean;
  musicVolume: number; // 0..1
  sfxVolume: number; // 0..1
}

const STORAGE_KEY = 'aispaceslop_audio_v1';
const DEFAULT_SETTINGS: AudioSettings = {
  muted: false,
  musicVolume: 0.45,
  sfxVolume: 0.72,
};

// Seamless cosmic exploration chords (Dm9 -> BbMaj7#11 -> C6/9 -> Am9)
const EXPLORE_CHORDS: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [73.42, 110.0, 164.81, 174.61, 261.63],
  [58.27, 116.54, 146.83, 174.61, 220.0],
  [65.41, 130.81, 164.81, 196.0, 220.0],
  [55.0, 110.0, 164.81, 196.0, 246.94],
];

// Slightly darker, tense harmonic voicings in combat (Dm(b9) -> EbMaj7#5 -> Dm11 -> C#dim/D)
const COMBAT_CHORDS: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [73.42, 110.0, 155.56, 174.61, 233.08],
  [69.3, 110.0, 146.83, 164.81, 220.0],
  [73.42, 103.83, 146.83, 174.61, 233.08],
  [65.41, 98.0, 146.83, 155.56, 207.65],
];

const SHIMMER_NOTES = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];

const MAX_CONCURRENT_VOICES = 12;
const PRIORITY_VOICE_RESERVE = 3;

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function loadSavedSettings(): AudioSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AudioSettings>;
    return {
      muted: Boolean(parsed.muted),
      musicVolume: typeof parsed.musicVolume === 'number' ? clamp01(parsed.musicVolume) : DEFAULT_SETTINGS.musicVolume,
      sfxVolume: typeof parsed.sfxVolume === 'number' ? clamp01(parsed.sfxVolume) : DEFAULT_SETTINGS.sfxVolume,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings(settings: AudioSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

export class SpaceAudio {
  private ctx: AudioContext | null = null;
  private masterOutput: GainNode | null = null;

  // Separate user-adjustable buses
  private musicBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;

  // Engine thruster continuous bus (routed into sfxBus)
  private engineBus: GainNode | null = null;
  private subOsc: OscillatorNode | null = null;
  private lowOsc: OscillatorNode | null = null;
  private lowFilter: BiquadFilterNode | null = null;
  private noiseSource: AudioBufferSourceNode | null = null;
  private noiseFilter: BiquadFilterNode | null = null;
  private noiseGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Mining beam continuous oscillator
  private miningOsc: OscillatorNode | null = null;
  private miningGain: GainNode | null = null;

  // Seamless generative ambient space music rig
  private padOscs: OscillatorNode[] = [];
  private padFilter: BiquadFilterNode | null = null;
  private padLfo: OscillatorNode | null = null;
  private shimmerOsc: OscillatorNode | null = null;
  private shimmerGain: GainNode | null = null;
  private shimmerLfo: OscillatorNode | null = null;
  private combatPulseOsc: OscillatorNode | null = null;
  private combatPulseFilter: BiquadFilterNode | null = null;
  private combatPulseGain: GainNode | null = null;
  private combatPulseLfo: OscillatorNode | null = null;
  private musicAirSource: AudioBufferSourceNode | null = null;

  private musicTimer: number | null = null;
  private chordIndex = 0;
  private chordStepCount = 0;
  private combatBlend = 0;
  private inCombatNow = false;

  private settings: AudioSettings;
  private unlocked = false;
  private backgroundPaused = false;
  private disposed = false;

  // Polyphony limiter & per-category rate guards
  private activeVoices = 0;
  private lastLaserMs = 0;
  private lastEnemyLaserMs = 0;
  private lastHitMs = 0;
  private lastUiClickMs = 0;
  private lastLockBeepMs = 0;
  private lastExplosionMs = 0;

  // Interruptible 20 s cruiser call charge rig
  private cruiserChargeOsc: OscillatorNode | null = null;
  private cruiserChargeSub: OscillatorNode | null = null;
  private cruiserChargeGain: GainNode | null = null;
  private cruiserChargeFilter: BiquadFilterNode | null = null;
  private cruiserChargePingTimer: number | null = null;

  constructor() {
    this.settings = loadSavedSettings();
  }

  public getSettings(): AudioSettings {
    return { ...this.settings };
  }

  public isEnabled(): boolean {
    return !this.settings.muted;
  }

  public getMusicVolume(): number {
    return this.settings.musicVolume;
  }

  public getSfxVolume(): number {
    return this.settings.sfxVolume;
  }

  /**
   * Unlocks / creates the Web Audio context from a real user gesture (mandatory on iOS/iPhone).
   * Safe to call repeatedly; idempotent once unlocked and running.
   */
  public unlockFromGesture(): void {
    if (this.disposed) return;
    if (!this.ctx) {
      this.init();
    }
    const ctx = this.ctx;
    if (!ctx) return;

    if (!this.unlocked) {
      // Proven iOS Safari silent-buffer unlock tick
      try {
        const silent = ctx.createBuffer(1, 1, Math.min(22050, ctx.sampleRate));
        const src = ctx.createBufferSource();
        src.buffer = silent;
        src.connect(ctx.destination);
        src.start(0);
      } catch {
        // Ignore if context cannot start yet
      }
      this.unlocked = true;
    }

    if (!this.backgroundPaused && !this.settings.muted && ctx.state === 'suspended') {
      void ctx.resume();
    }
    this.applyBusVolumes(0.18);
    this.ensureMusicTimer();
  }

  public toggle(): boolean {
    return !this.setMuted(!this.settings.muted).muted;
  }

  public setMuted(muted: boolean): AudioSettings {
    this.settings.muted = muted;
    saveSettings(this.settings);
    if (!muted) {
      this.unlockFromGesture();
    } else if (this.ctx) {
      this.applyBusVolumes(0.04);
    }
    return this.getSettings();
  }

  public setMusicVolume(volume: number): AudioSettings {
    this.settings.musicVolume = clamp01(volume);
    if (this.settings.musicVolume > 0.001 && this.settings.muted) {
      this.settings.muted = false;
    }
    saveSettings(this.settings);
    this.unlockFromGesture();
    this.applyBusVolumes(0.06);
    return this.getSettings();
  }

  public setSfxVolume(volume: number): AudioSettings {
    this.settings.sfxVolume = clamp01(volume);
    if (this.settings.sfxVolume > 0.001 && this.settings.muted) {
      this.settings.muted = false;
    }
    saveSettings(this.settings);
    this.unlockFromGesture();
    this.applyBusVolumes(0.06);
    return this.getSettings();
  }

  /**
   * Immediately cuts all audio when the tab or app moves to background, and restores on return.
   */
  public setBackgroundPaused(paused: boolean): void {
    if (this.backgroundPaused === paused) return;
    this.backgroundPaused = paused;
    const ctx = this.ctx;
    if (!ctx || !this.masterOutput) return;

    const now = ctx.currentTime;
    if (paused) {
      this.stopMusicTimer();
      this.masterOutput.gain.cancelScheduledValues(now);
      this.masterOutput.gain.setTargetAtTime(0, now, 0.015);
      if (ctx.state === 'running') {
        void ctx.suspend();
      }
    } else if (!this.disposed && this.unlocked && !this.settings.muted) {
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }
      this.applyBusVolumes(0.16);
      this.ensureMusicTimer();
    }
  }

  private canPlaySfx(): boolean {
    if (
      this.disposed ||
      this.backgroundPaused ||
      this.settings.muted ||
      this.settings.sfxVolume <= 0.001 ||
      !this.ctx ||
      !this.sfxBus
    ) {
      return false;
    }
    if (this.ctx.state !== 'running') {
      if (this.unlocked) {
        void this.ctx.resume();
      }
      return false;
    }
    return true;
  }

  private acquireVoice(highPriority = false): boolean {
    const cap = highPriority ? MAX_CONCURRENT_VOICES : MAX_CONCURRENT_VOICES - PRIORITY_VOICE_RESERVE;
    if (this.activeVoices >= cap) return false;
    this.activeVoices += 1;
    return true;
  }

  private trackVoice(node: AudioScheduledSourceNode, fallbackDurationSec: number): void {
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      this.activeVoices = Math.max(0, this.activeVoices - 1);
    };
    node.onended = release;
    window.setTimeout(release, Math.ceil((fallbackDurationSec + 0.08) * 1000));
  }

  private applyBusVolumes(timeConstant = 0.08): void {
    const ctx = this.ctx;
    if (!ctx || !this.masterOutput || !this.musicBus || !this.sfxBus) return;
    const now = ctx.currentTime;
    const active = !this.backgroundPaused && !this.settings.muted;
    const masterTarget = active ? 1.0 : 0.0;
    // Perceptual curve (quadratic-ish) so low slider settings remain smooth and fine-grained
    const musicGainTarget = active ? Math.pow(this.settings.musicVolume, 1.35) * 0.24 : 0.0;
    const sfxGainTarget = active ? Math.pow(this.settings.sfxVolume, 1.2) * 0.42 : 0.0;

    this.masterOutput.gain.cancelScheduledValues(now);
    this.masterOutput.gain.setTargetAtTime(masterTarget, now, active ? timeConstant : 0.025);

    this.musicBus.gain.cancelScheduledValues(now);
    this.musicBus.gain.setTargetAtTime(musicGainTarget, now, timeConstant);

    this.sfxBus.gain.cancelScheduledValues(now);
    this.sfxBus.gain.setTargetAtTime(sfxGainTarget, now, Math.min(timeConstant, 0.05));
  }

  private init(): void {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      // Soft dynamics limiter prevents clipping when multiple explosions and weapons overlap
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 14;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.14;

      const masterOutput = ctx.createGain();
      masterOutput.gain.value = 0;
      compressor.connect(masterOutput);
      masterOutput.connect(ctx.destination);
      this.masterOutput = masterOutput;

      const musicBus = ctx.createGain();
      musicBus.gain.value = 0;
      musicBus.connect(compressor);
      this.musicBus = musicBus;

      const sfxBus = ctx.createGain();
      sfxBus.gain.value = 0;
      sfxBus.connect(compressor);
      this.sfxBus = sfxBus;

      // Deterministic white noise buffer (shared by thrusters, missiles, impacts, explosions & space wind)
      const bufferSize = Math.floor(ctx.sampleRate * 2.5);
      const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const output = noiseBuffer.getChannelData(0);
      let seed = 0x5f3759df;
      for (let i = 0; i < bufferSize; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        output[i] = seed / 2147483648 - 1;
      }
      this.noiseBuffer = noiseBuffer;

      this.initThrusterRig(ctx, sfxBus, noiseBuffer);
      this.initAmbientMusicRig(ctx, musicBus, noiseBuffer);
    } catch {
      this.ctx = null;
    }
  }

  private initThrusterRig(
    ctx: AudioContext,
    sfxBus: GainNode,
    noiseBuffer: AudioBuffer,
  ): void {
    const engineBus = ctx.createGain();
    engineBus.gain.value = 0.36;
    engineBus.connect(sfxBus);
    this.engineBus = engineBus;

    // Deep reactor sub-hum
    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.value = 36;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.24;
    subOsc.connect(subGain);
    subGain.connect(engineBus);
    subOsc.start();
    this.subOsc = subOsc;

    // Harmonic ion turbine
    const lowOsc = ctx.createOscillator();
    lowOsc.type = 'triangle';
    lowOsc.frequency.value = 64;
    const lowFilter = ctx.createBiquadFilter();
    lowFilter.type = 'lowpass';
    lowFilter.frequency.value = 150;
    const lowGain = ctx.createGain();
    lowGain.gain.value = 0.14;
    lowOsc.connect(lowFilter);
    lowFilter.connect(lowGain);
    lowGain.connect(engineBus);
    lowOsc.start();
    this.lowOsc = lowOsc;
    this.lowFilter = lowFilter;

    // Filtered thruster exhaust rush
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    noise.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 180;
    filter.Q.value = 0.85;

    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0.03;

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(engineBus);
    noise.start();

    this.noiseSource = noise;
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
    mineGain.connect(sfxBus);
    mineOsc.start();
    this.miningOsc = mineOsc;
    this.miningGain = mineGain;
  }

  private initAmbientMusicRig(
    ctx: AudioContext,
    musicBus: GainNode,
    noiseBuffer: AudioBuffer,
  ): void {
    // 1. Warm gapless harmonic pad (5 continuous voices gliding gently across chords -> zero loop seams!)
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.value = 460;
    padFilter.Q.value = 0.9;

    const padGain = ctx.createGain();
    padGain.gain.value = 0.56;
    padFilter.connect(padGain);
    padGain.connect(musicBus);
    this.padFilter = padFilter;

    // Slow breathing filter sweep (22-second cycle)
    const padLfo = ctx.createOscillator();
    padLfo.type = 'sine';
    padLfo.frequency.value = 0.045;
    const padLfoDepth = ctx.createGain();
    padLfoDepth.gain.value = 150;
    padLfo.connect(padLfoDepth);
    padLfoDepth.connect(padFilter.frequency);
    padLfo.start();
    this.padLfo = padLfo;

    const initialChord = EXPLORE_CHORDS[0];
    const voiceConfigs: Array<{ type: OscillatorType; detune: number; gain: number }> = [
      { type: 'sine', detune: -3, gain: 0.34 },
      { type: 'triangle', detune: 4, gain: 0.16 },
      { type: 'sine', detune: -5, gain: 0.2 },
      { type: 'triangle', detune: 6, gain: 0.14 },
      { type: 'sine', detune: 2, gain: 0.13 },
    ];

    this.padOscs = initialChord.map((freq, idx) => {
      const cfg = voiceConfigs[idx];
      const osc = ctx.createOscillator();
      osc.type = cfg.type;
      osc.frequency.value = freq;
      osc.detune.value = cfg.detune;
      const g = ctx.createGain();
      g.gain.value = cfg.gain;
      osc.connect(g);
      g.connect(padFilter);
      osc.start();
      return osc;
    });

    // 2. Soft celestial high harmonic drift (pure sine shimmer)
    const shimmerOsc = ctx.createOscillator();
    shimmerOsc.type = 'sine';
    shimmerOsc.frequency.value = 523.25;
    const shimmerGain = ctx.createGain();
    shimmerGain.gain.value = 0.045;
    const shimmerLfo = ctx.createOscillator();
    shimmerLfo.type = 'sine';
    shimmerLfo.frequency.value = 0.07;
    const shimmerLfoDepth = ctx.createGain();
    shimmerLfoDepth.gain.value = 0.025;
    shimmerLfo.connect(shimmerLfoDepth);
    shimmerLfoDepth.connect(shimmerGain.gain);
    shimmerOsc.connect(shimmerGain);
    shimmerGain.connect(musicBus);
    shimmerOsc.start();
    shimmerLfo.start();
    this.shimmerOsc = shimmerOsc;
    this.shimmerGain = shimmerGain;
    this.shimmerLfo = shimmerLfo;

    // 3. Whisper-soft deep-space air wash (bandpassed noise)
    const airSrc = ctx.createBufferSource();
    airSrc.buffer = noiseBuffer;
    airSrc.loop = true;
    const airFilter = ctx.createBiquadFilter();
    airFilter.type = 'bandpass';
    airFilter.frequency.value = 540;
    airFilter.Q.value = 2.8;
    const airGain = ctx.createGain();
    airGain.gain.value = 0.032;
    airSrc.connect(airFilter);
    airFilter.connect(airGain);
    airGain.connect(musicBus);
    airSrc.start();
    this.musicAirSource = airSrc;

    // 4. Subtle combat tension low pulse (silent at peace, fades in smoothly during combat)
    const combatOsc = ctx.createOscillator();
    combatOsc.type = 'sawtooth';
    combatOsc.frequency.value = 73.42;
    const combatFilter = ctx.createBiquadFilter();
    combatFilter.type = 'lowpass';
    combatFilter.frequency.value = 180;
    combatFilter.Q.value = 2.4;

    const combatPulseMod = ctx.createGain();
    combatPulseMod.gain.value = 0.55;
    const combatLfo = ctx.createOscillator();
    combatLfo.type = 'triangle';
    combatLfo.frequency.value = 1.85;
    const combatLfoDepth = ctx.createGain();
    combatLfoDepth.gain.value = 0.42;
    combatLfo.connect(combatLfoDepth);
    combatLfoDepth.connect(combatPulseMod.gain);

    const combatGain = ctx.createGain();
    combatGain.gain.value = 0;

    combatOsc.connect(combatFilter);
    combatFilter.connect(combatPulseMod);
    combatPulseMod.connect(combatGain);
    combatGain.connect(musicBus);

    combatOsc.start();
    combatLfo.start();
    this.combatPulseOsc = combatOsc;
    this.combatPulseFilter = combatFilter;
    this.combatPulseGain = combatGain;
    this.combatPulseLfo = combatLfo;
  }

  private ensureMusicTimer(): void {
    if (this.musicTimer !== null || this.disposed || this.backgroundPaused) return;
    this.musicTimer = window.setInterval(() => this.advanceMusicHarmony(), 5200);
  }

  private stopMusicTimer(): void {
    if (this.musicTimer !== null) {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }

  private advanceMusicHarmony(): void {
    const ctx = this.ctx;
    if (!ctx || this.backgroundPaused || this.settings.muted || ctx.state !== 'running') return;
    if (this.padOscs.length === 0) return;

    this.chordStepCount += 1;
    const bank = this.inCombatNow ? COMBAT_CHORDS : EXPLORE_CHORDS;
    this.chordIndex = (this.chordIndex + 1) % bank.length;
    const chord = bank[this.chordIndex];
    const now = ctx.currentTime;

    for (let i = 0; i < this.padOscs.length; i++) {
      this.padOscs[i].frequency.setTargetAtTime(chord[i] ?? chord[0], now, 1.9);
    }
    if (this.combatPulseOsc) {
      this.combatPulseOsc.frequency.setTargetAtTime(chord[0], now, 0.8);
    }
    if (this.shimmerOsc) {
      const shimmerFreq = SHIMMER_NOTES[(this.chordStepCount * 2 + this.chordIndex) % SHIMMER_NOTES.length];
      this.shimmerOsc.frequency.setTargetAtTime(shimmerFreq, now, 2.2);
    }

    // Occasional delicate cosmic glass-bell chime during peaceful flight (never intrusive)
    if (!this.inCombatNow && this.chordStepCount % 2 === 0 && this.musicBus && this.settings.musicVolume > 0.05) {
      this.playAmbientBell(SHIMMER_NOTES[this.chordIndex % SHIMMER_NOTES.length]);
    }
  }

  private playAmbientBell(freq: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicBus || !this.acquireVoice(false)) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.085, now + 0.35);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 3.4);
    osc.connect(gain);
    gain.connect(this.musicBus);
    this.trackVoice(osc, 3.5);
    osc.start(now);
    osc.stop(now + 3.5);
  }

  /**
   * Updates continuous thruster pitch/volume and smoothly blends ambient music tension in combat.
   */
  public update(
    speedRatio: number,
    throttle: number,
    isCruise: boolean,
    hyperspaceFactor = 0,
    inCombat = false,
  ): void {
    if (
      this.backgroundPaused ||
      this.settings.muted ||
      !this.ctx ||
      this.ctx.state !== 'running' ||
      !this.subOsc ||
      !this.lowOsc ||
      !this.lowFilter ||
      !this.noiseFilter ||
      !this.noiseGain
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    const clampedSpeed = clamp01(speedRatio);
    const clampedThrottle = clamp01(throttle);
    const energy = clamp01(clampedThrottle * 0.78 + clampedSpeed * 0.34);
    const cruiseLift = isCruise ? 1.0 : 0.0;
    const hyper = clamp01(hyperspaceFactor);

    // Thrusters react distinctly to throttle, speed, fast cruise, and hyperspace
    this.subOsc.frequency.setTargetAtTime(34 + energy * 24 + cruiseLift * 14 + hyper * 52, now, 0.1);
    this.lowOsc.frequency.setTargetAtTime(58 + energy * 58 + cruiseLift * 42 + hyper * 155, now, 0.1);
    this.lowFilter.frequency.setTargetAtTime(135 + energy * 240 + cruiseLift * 160 + hyper * 480, now, 0.12);
    this.noiseFilter.frequency.setTargetAtTime(150 + energy * 520 + cruiseLift * 440 + hyper * 1250, now, 0.12);
    this.noiseGain.gain.setTargetAtTime(0.025 + energy * 0.24 + cruiseLift * 0.1 + hyper * 0.34, now, 0.1);

    if (this.engineBus) {
      const idleFloor = 0.14;
      const engineLevel = idleFloor + energy * 0.42 + cruiseLift * 0.14 + hyper * 0.3;
      this.engineBus.gain.setTargetAtTime(engineLevel, now, 0.12);
    }

    // Smoothly transition ambient space music into slightly tenser combat mode
    if (inCombat !== this.inCombatNow) {
      this.inCombatNow = inCombat;
      const bank = inCombat ? COMBAT_CHORDS : EXPLORE_CHORDS;
      const chord = bank[this.chordIndex % bank.length];
      for (let i = 0; i < this.padOscs.length; i++) {
        this.padOscs[i].frequency.setTargetAtTime(chord[i] ?? chord[0], now, 1.1);
      }
      if (this.combatPulseOsc) {
        this.combatPulseOsc.frequency.setTargetAtTime(chord[0], now, 0.7);
      }
    }

    const targetCombat = inCombat ? 1 : 0;
    this.combatBlend += (targetCombat - this.combatBlend) * 0.04;
    if (this.padFilter) {
      this.padFilter.frequency.setTargetAtTime(440 + this.combatBlend * 340, now, 0.45);
    }
    if (this.combatPulseGain && this.combatPulseFilter) {
      this.combatPulseGain.gain.setTargetAtTime(this.combatBlend * 0.24, now, 0.45);
      this.combatPulseFilter.frequency.setTargetAtTime(160 + this.combatBlend * 130, now, 0.45);
    }
    if (this.shimmerGain) {
      this.shimmerGain.gain.setTargetAtTime(0.045 * (1 - this.combatBlend * 0.55), now, 0.45);
    }
  }

  public setMiningBeam(active: boolean, hitting: boolean): void {
    if (!this.ctx || !this.miningGain || !this.miningOsc) return;
    const now = this.ctx.currentTime;
    if (!this.canPlaySfx() || !active) {
      this.miningGain.gain.setTargetAtTime(0, now, 0.06);
      return;
    }
    this.miningOsc.frequency.setTargetAtTime(hitting ? 172 : 118, now, 0.05);
    this.miningGain.gain.setTargetAtTime(hitting ? 0.18 : 0.09, now, 0.05);
  }

  public playLaser(isEnemy = false, weaponKind: 'laser' | 'burst' | 'heavy' = 'laser'): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const nowMs = performance.now();
    if (isEnemy) {
      if (nowMs - this.lastEnemyLaserMs < 130) return;
      this.lastEnemyLaserMs = nowMs;
    } else {
      const minGap = weaponKind === 'burst' ? 48 : weaponKind === 'heavy' ? 145 : 62;
      if (nowMs - this.lastLaserMs < minGap) return;
      this.lastLaserMs = nowMs;
    }
    if (!this.acquireVoice(!isEnemy)) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const jitter = 0.96 + ((nowMs % 97) / 97) * 0.08;

    if (isEnemy) {
      // Distant raspy hostile blaster bolt
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(590 * jitter, now);
      osc.frequency.exponentialRampToValueAtTime(175 * jitter, now + 0.11);
      filter.type = 'bandpass';
      filter.frequency.value = 900;
      filter.Q.value = 1.4;
      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.sfxBus);
      this.trackVoice(osc, 0.13);
      osc.start(now);
      osc.stop(now + 0.13);
      return;
    }

    if (weaponKind === 'burst') {
      // Tight staccato autocannon / gatling dart + punchy snap
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(840 * jitter, now);
      osc.frequency.exponentialRampToValueAtTime(195 * jitter, now + 0.055);
      const bp = ctx.createBiquadFilter();
      bp.type = 'lowpass';
      bp.frequency.setValueAtTime(2400, now);
      bp.frequency.exponentialRampToValueAtTime(580, now + 0.06);
      gain.gain.setValueAtTime(0.24, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.068);
      osc.connect(bp);
      bp.connect(gain);
      gain.connect(this.sfxBus);
      this.trackVoice(osc, 0.075);
      osc.start(now);
      osc.stop(now + 0.075);

      if (this.noiseBuffer && this.acquireVoice(false)) {
        const snap = ctx.createBufferSource();
        snap.buffer = this.noiseBuffer;
        const nFilt = ctx.createBiquadFilter();
        nFilt.type = 'bandpass';
        nFilt.frequency.value = 1850;
        nFilt.Q.value = 1.6;
        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.14, now);
        nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.032);
        snap.connect(nFilt);
        nFilt.connect(nGain);
        nGain.connect(this.sfxBus);
        this.trackVoice(snap, 0.04);
        snap.start(now, (nowMs % 1000) * 0.001);
        snap.stop(now + 0.04);
      }
      return;
    }

    if (weaponKind === 'heavy') {
      // Deep resonant heavy plasma cannon (layered sawtooth + sub thump)
      const osc = ctx.createOscillator();
      const lp = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(295 * jitter, now);
      osc.frequency.exponentialRampToValueAtTime(52, now + 0.26);
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1450, now);
      lp.frequency.exponentialRampToValueAtTime(160, now + 0.25);
      lp.Q.value = 2.8;
      gain.gain.setValueAtTime(0.38, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      osc.connect(lp);
      lp.connect(gain);
      gain.connect(this.sfxBus);
      this.trackVoice(osc, 0.29);
      osc.start(now);
      osc.stop(now + 0.29);

      if (this.acquireVoice(true)) {
        const sub = ctx.createOscillator();
        const subG = ctx.createGain();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(135, now);
        sub.frequency.exponentialRampToValueAtTime(38, now + 0.22);
        subG.gain.setValueAtTime(0.32, now);
        subG.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
        sub.connect(subG);
        subG.connect(this.sfxBus);
        this.trackVoice(sub, 0.25);
        sub.start(now);
        sub.stop(now + 0.25);
      }
      return;
    }

    // Crisp high-velocity light laser needle
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1620 * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(390 * jitter, now + 0.088);
    gain.gain.setValueAtTime(0.26, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.098);
    osc.connect(gain);
    gain.connect(this.sfxBus);
    this.trackVoice(osc, 0.11);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  public playMissileLaunch(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus || !this.noiseBuffer) return;
    if (!this.acquireVoice(true)) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Sweeping rocket exhaust whoosh
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(280, now);
    filter.frequency.exponentialRampToValueAtTime(1850, now + 0.24);
    filter.frequency.exponentialRampToValueAtTime(860, now + 0.48);
    filter.Q.value = 1.5;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.02, now);
    gain.gain.linearRampToValueAtTime(0.42, now + 0.045);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxBus);
    this.trackVoice(src, 0.5);
    src.start(now);
    src.stop(now + 0.5);

    // Ignition tube pop
    if (this.acquireVoice(true)) {
      const pop = ctx.createOscillator();
      const popG = ctx.createGain();
      pop.type = 'sine';
      pop.frequency.setValueAtTime(210, now);
      pop.frequency.exponentialRampToValueAtTime(58, now + 0.09);
      popG.gain.setValueAtTime(0.28, now);
      popG.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      pop.connect(popG);
      popG.connect(this.sfxBus);
      this.trackVoice(pop, 0.11);
      pop.start(now);
      pop.stop(now + 0.11);
    }
  }

  public playLockBeep(locked: boolean): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const nowMs = performance.now();
    if (nowMs - this.lastLockBeepMs < (locked ? 120 : 160)) return;
    this.lastLockBeepMs = nowMs;
    if (!this.acquireVoice(locked)) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;

    if (locked) {
      // Crisp two-tone lock confirmation chime
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1046, now);
      osc.frequency.setValueAtTime(1568, now + 0.055);
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(gain);
      gain.connect(this.sfxBus);
      this.trackVoice(osc, 0.17);
      osc.start(now);
      osc.stop(now + 0.17);
      return;
    }

    // Subtle radar tracking pip
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, now);
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(gain);
    gain.connect(this.sfxBus);
    this.trackVoice(osc, 0.065);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  public playHit(onShield: boolean, isPlayer = false): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const nowMs = performance.now();
    if (nowMs - this.lastHitMs < (isPlayer ? 55 : 72)) return;
    this.lastHitMs = nowMs;
    if (!this.acquireVoice(isPlayer)) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;

    if (onShield) {
      // Shimmering crystalline energy absorption ripple
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(isPlayer ? 640 : 780, now);
      osc.frequency.exponentialRampToValueAtTime(isPlayer ? 240 : 320, now + 0.16);
      gain.gain.setValueAtTime(isPlayer ? 0.32 : 0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.connect(gain);
      gain.connect(this.sfxBus);
      this.trackVoice(osc, 0.19);
      osc.start(now);
      osc.stop(now + 0.19);

      if (this.acquireVoice(false)) {
        const ring = ctx.createOscillator();
        const ringG = ctx.createGain();
        ring.type = 'triangle';
        ring.frequency.setValueAtTime(isPlayer ? 1280 : 1520, now);
        ring.frequency.exponentialRampToValueAtTime(520, now + 0.13);
        ringG.gain.setValueAtTime(isPlayer ? 0.14 : 0.09, now);
        ringG.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
        ring.connect(ringG);
        ringG.connect(this.sfxBus);
        this.trackVoice(ring, 0.15);
        ring.start(now);
        ring.stop(now + 0.15);
      }
      return;
    }

    // Heavy metallic hull impact crunch + structural thud
    const thud = ctx.createOscillator();
    const thudG = ctx.createGain();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(isPlayer ? 148 : 190, now);
    thud.frequency.exponentialRampToValueAtTime(38, now + 0.15);
    thudG.gain.setValueAtTime(isPlayer ? 0.42 : 0.24, now);
    thudG.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    thud.connect(thudG);
    thudG.connect(this.sfxBus);
    this.trackVoice(thud, 0.18);
    thud.start(now);
    thud.stop(now + 0.18);

    if (this.noiseBuffer && this.acquireVoice(isPlayer)) {
      const crunch = ctx.createBufferSource();
      crunch.buffer = this.noiseBuffer;
      const filt = ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(isPlayer ? 920 : 1220, now);
      filt.frequency.exponentialRampToValueAtTime(280, now + 0.12);
      filt.Q.value = 1.4;
      const cGain = ctx.createGain();
      cGain.gain.setValueAtTime(isPlayer ? 0.34 : 0.2, now);
      cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      crunch.connect(filt);
      filt.connect(cGain);
      cGain.connect(this.sfxBus);
      this.trackVoice(crunch, 0.14);
      crunch.start(now, (nowMs % 1000) * 0.001);
      crunch.stop(now + 0.14);
    }
  }

  public playExplosion(large = false): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus || !this.noiseBuffer) return;
    const nowMs = performance.now();
    if (!large && nowMs - this.lastExplosionMs < 95) return;
    this.lastExplosionMs = nowMs;
    if (!this.acquireVoice(true)) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const dur = large ? 1.05 : 0.62;

    // Low-passed roaring shockwave noise
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(large ? 620 : 840, now);
    filter.frequency.exponentialRampToValueAtTime(58, now + dur);
    filter.Q.value = 1.2;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(large ? 0.65 : 0.44, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxBus);
    this.trackVoice(src, dur + 0.04);
    src.start(now);
    src.stop(now + dur + 0.04);

    // Visceral sub-bass blast punch
    if (this.acquireVoice(true)) {
      const sub = ctx.createOscillator();
      const subG = ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(large ? 96 : 124, now);
      sub.frequency.exponentialRampToValueAtTime(24, now + dur * 0.72);
      subG.gain.setValueAtTime(large ? 0.52 : 0.34, now);
      subG.gain.exponentialRampToValueAtTime(0.001, now + dur * 0.76);
      sub.connect(subG);
      subG.connect(this.sfxBus);
      this.trackVoice(sub, dur * 0.78);
      sub.start(now);
      sub.stop(now + dur * 0.78);
    }
  }

  public playJumpCharge(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (!this.acquireVoice(true)) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(88, now);
    osc.frequency.exponentialRampToValueAtTime(440, now + 1.15);
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(220, now);
    lp.frequency.exponentialRampToValueAtTime(2200, now + 1.15);
    lp.Q.value = 3.2;

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.28, now + 0.95);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.25);

    osc.connect(lp);
    lp.connect(gain);
    gain.connect(this.sfxBus);
    this.trackVoice(osc, 1.28);
    osc.start(now);
    osc.stop(now + 1.28);
  }

  public playJumpEnter(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (!this.acquireVoice(true)) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Deep fold-space boom
    const boom = ctx.createOscillator();
    const boomG = ctx.createGain();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(160, now);
    boom.frequency.exponentialRampToValueAtTime(34, now + 0.65);
    boomG.gain.setValueAtTime(0.45, now);
    boomG.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
    boom.connect(boomG);
    boomG.connect(this.sfxBus);
    this.trackVoice(boom, 0.75);
    boom.start(now);
    boom.stop(now + 0.75);

    // Shimmering warp tunnel sweep
    if (this.noiseBuffer && this.acquireVoice(true)) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(380, now);
      bp.frequency.exponentialRampToValueAtTime(2100, now + 0.45);
      bp.frequency.exponentialRampToValueAtTime(620, now + 1.0);
      bp.Q.value = 2.0;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.02, now);
      g.gain.linearRampToValueAtTime(0.32, now + 0.14);
      g.gain.exponentialRampToValueAtTime(0.001, now + 1.05);
      src.connect(bp);
      bp.connect(g);
      g.connect(this.sfxBus);
      this.trackVoice(src, 1.08);
      src.start(now);
      src.stop(now + 1.08);
    }
  }

  public playJumpExit(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (!this.acquireVoice(true)) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Crisp deceleration drop + subtle harmonic arrival resonance
    const drop = ctx.createOscillator();
    const dropG = ctx.createGain();
    drop.type = 'triangle';
    drop.frequency.setValueAtTime(360, now);
    drop.frequency.exponentialRampToValueAtTime(62, now + 0.48);
    dropG.gain.setValueAtTime(0.32, now);
    dropG.gain.exponentialRampToValueAtTime(0.001, now + 0.54);
    drop.connect(dropG);
    dropG.connect(this.sfxBus);
    this.trackVoice(drop, 0.56);
    drop.start(now);
    drop.stop(now + 0.56);

    if (this.acquireVoice(false)) {
      const chime = ctx.createOscillator();
      const chimeG = ctx.createGain();
      chime.type = 'sine';
      chime.frequency.setValueAtTime(587.33, now + 0.04);
      chimeG.gain.setValueAtTime(0.001, now + 0.04);
      chimeG.gain.linearRampToValueAtTime(0.11, now + 0.12);
      chimeG.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
      chime.connect(chimeG);
      chimeG.connect(this.sfxBus);
      this.trackVoice(chime, 0.75);
      chime.start(now + 0.04);
      chime.stop(now + 0.75);
    }
  }

  public startCruiserCallCharge(durationSec = 20): void {
    this.stopCruiserCallCharge();
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const dur = Math.max(1, durationSec);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(140, now);
    filter.frequency.exponentialRampToValueAtTime(1650, now + dur);
    filter.Q.value = 3.8;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.16, now + dur * 0.85);
    gain.gain.linearRampToValueAtTime(0.28, now + dur);

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(52, now);
    osc.frequency.exponentialRampToValueAtTime(168, now + dur);

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(34, now);
    sub.frequency.exponentialRampToValueAtTime(92, now + dur);

    osc.connect(filter);
    sub.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxBus);
    osc.start(now);
    sub.start(now);

    this.cruiserChargeOsc = osc;
    this.cruiserChargeSub = sub;
    this.cruiserChargeGain = gain;
    this.cruiserChargeFilter = filter;

    // Periodic quantum beacon telemetry pulse
    const startedAt = performance.now();
    const firePing = () => {
      if (!this.cruiserChargeOsc || !this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
      const elapsed = (performance.now() - startedAt) / 1000;
      const p = Math.min(1, elapsed / dur);
      const t = this.ctx.currentTime;
      const ping = this.ctx.createOscillator();
      const pingG = this.ctx.createGain();
      ping.type = 'sine';
      ping.frequency.setValueAtTime(420 + p * 540, t);
      ping.frequency.exponentialRampToValueAtTime(310 + p * 680, t + 0.14);
      pingG.gain.setValueAtTime(0.001, t);
      pingG.gain.linearRampToValueAtTime(0.08 + p * 0.08, t + 0.02);
      pingG.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
      ping.connect(pingG);
      pingG.connect(this.sfxBus);
      this.trackVoice(ping, 0.2);
      ping.start(t);
      ping.stop(t + 0.2);

      const nextIntervalMs = Math.max(360, 1450 - p * 1050);
      this.cruiserChargePingTimer = window.setTimeout(firePing, nextIntervalMs);
    };
    firePing();
  }

  public stopCruiserCallCharge(): void {
    if (this.cruiserChargePingTimer !== null) {
      window.clearTimeout(this.cruiserChargePingTimer);
      this.cruiserChargePingTimer = null;
    }
    const osc = this.cruiserChargeOsc;
    const sub = this.cruiserChargeSub;
    const gain = this.cruiserChargeGain;
    this.cruiserChargeOsc = null;
    this.cruiserChargeSub = null;
    this.cruiserChargeGain = null;
    this.cruiserChargeFilter = null;

    if (this.ctx && gain) {
      const now = this.ctx.currentTime;
      try {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
      } catch {
        // Ignore gain fade errors
      }
    }
    const stopLate = (node: OscillatorNode | null) => {
      if (!node) return;
      try {
        node.stop(this.ctx ? this.ctx.currentTime + 0.14 : 0);
      } catch {
        // Ignore already-stopped nodes
      }
    };
    stopLate(osc);
    stopLate(sub);
  }

  public playCruiserCallAbort(): void {
    this.stopCruiserCallCharge();
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (!this.acquireVoice(true)) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(72, now + 0.36);
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
    osc.connect(gain);
    gain.connect(this.sfxBus);
    this.trackVoice(osc, 0.42);
    osc.start(now);
    osc.stop(now + 0.42);
  }

  /** Massive capital-ship hyperspace exit sonic boom + wake tear. */
  public playCruiserArrival(): void {
    this.stopCruiserCallCharge();
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // 1. Sub-bass shockwave impact
    if (this.acquireVoice(true)) {
      const boom = ctx.createOscillator();
      const boomG = ctx.createGain();
      boom.type = 'sine';
      boom.frequency.setValueAtTime(128, now);
      boom.frequency.exponentialRampToValueAtTime(24, now + 1.35);
      boomG.gain.setValueAtTime(0.001, now);
      boomG.gain.linearRampToValueAtTime(0.62, now + 0.03);
      boomG.gain.exponentialRampToValueAtTime(0.001, now + 1.48);
      boom.connect(boomG);
      boomG.connect(this.sfxBus);
      this.trackVoice(boom, 1.52);
      boom.start(now);
      boom.stop(now + 1.52);
    }

    // 2. Sonic hyperspace rip (filtered noise)
    if (this.noiseBuffer && this.acquireVoice(true)) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2600, now);
      bp.frequency.exponentialRampToValueAtTime(160, now + 1.15);
      bp.Q.value = 1.4;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.45, now + 0.04);
      g.gain.exponentialRampToValueAtTime(0.001, now + 1.25);
      src.connect(bp);
      bp.connect(g);
      g.connect(this.sfxBus);
      this.trackVoice(src, 1.3);
      src.start(now);
      src.stop(now + 1.3);
    }

    // 3. Resonant steel horn / arrival chord
    if (this.acquireVoice(false)) {
      const horn = ctx.createOscillator();
      const hornLp = ctx.createBiquadFilter();
      const hornG = ctx.createGain();
      horn.type = 'sawtooth';
      horn.frequency.setValueAtTime(82.41, now + 0.06);
      horn.frequency.exponentialRampToValueAtTime(73.42, now + 1.8);
      hornLp.type = 'lowpass';
      hornLp.frequency.setValueAtTime(520, now + 0.06);
      hornLp.frequency.exponentialRampToValueAtTime(140, now + 1.8);
      hornG.gain.setValueAtTime(0.001, now + 0.06);
      hornG.gain.linearRampToValueAtTime(0.24, now + 0.18);
      hornG.gain.exponentialRampToValueAtTime(0.001, now + 1.9);
      horn.connect(hornLp);
      hornLp.connect(hornG);
      hornG.connect(this.sfxBus);
      this.trackVoice(horn, 1.95);
      horn.start(now + 0.06);
      horn.stop(now + 1.95);
    }
  }

  /** Crisp fast cockpit transfer cue (< 1.2 s). */
  public playShipTransfer(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (!this.acquireVoice(true)) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.34);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.56);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.18, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.62);
    osc.connect(g);
    g.connect(this.sfxBus);
    this.trackVoice(osc, 0.65);
    osc.start(now);
    osc.stop(now + 0.65);
  }

  public playUiClick(variant: 'tap' | 'confirm' = 'tap'): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const nowMs = performance.now();
    if (nowMs - this.lastUiClickMs < 48) return;
    this.lastUiClickMs = nowMs;
    if (!this.acquireVoice(false)) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    if (variant === 'confirm') {
      osc.frequency.setValueAtTime(920, now);
      osc.frequency.exponentialRampToValueAtTime(1320, now + 0.045);
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    } else {
      osc.frequency.setValueAtTime(1180, now);
      osc.frequency.exponentialRampToValueAtTime(740, now + 0.032);
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
    }
    osc.connect(gain);
    gain.connect(this.sfxBus);
    this.trackVoice(osc, 0.07);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  public playLootPickup(rare = false): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const notes = rare ? [660, 880, 1320] : [587, 880];
    notes.forEach((freq, idx) => {
      if (!this.sfxBus || !this.acquireVoice(false)) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t = now + idx * 0.055;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.16, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      osc.connect(gain);
      gain.connect(this.sfxBus);
      this.trackVoice(osc, 0.16 + idx * 0.055);
      osc.start(t);
      osc.stop(t + 0.15);
    });
  }

  public playRepair(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (!this.acquireVoice(false)) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(260, now);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.28);
    gain.gain.setValueAtTime(0.2, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    osc.connect(gain);
    gain.connect(this.sfxBus);
    this.trackVoice(osc, 0.34);
    osc.start(now);
    osc.stop(now + 0.34);
  }

  public dispose(): void {
    this.disposed = true;
    this.stopMusicTimer();
    const safeStop = (n: AudioScheduledSourceNode | null) => {
      try {
        n?.stop();
      } catch {
        // Ignore already-stopped nodes
      }
    };
    this.stopCruiserCallCharge();
    safeStop(this.lowOsc);
    safeStop(this.subOsc);
    safeStop(this.noiseSource);
    safeStop(this.miningOsc);
    safeStop(this.padLfo);
    safeStop(this.shimmerOsc);
    safeStop(this.shimmerLfo);
    safeStop(this.combatPulseOsc);
    safeStop(this.combatPulseLfo);
    safeStop(this.musicAirSource);
    for (let i = 0; i < this.padOscs.length; i++) {
      safeStop(this.padOscs[i]);
    }
    this.padOscs = [];

    try {
      if (this.ctx) {
        void this.ctx.close();
      }
    } catch {
      // Ignore cleanup errors
    }

    this.ctx = null;
    this.masterOutput = null;
    this.musicBus = null;
    this.sfxBus = null;
    this.engineBus = null;
    this.lowOsc = null;
    this.lowFilter = null;
    this.subOsc = null;
    this.noiseSource = null;
    this.noiseFilter = null;
    this.noiseGain = null;
    this.noiseBuffer = null;
    this.miningOsc = null;
    this.miningGain = null;
    this.padFilter = null;
    this.padLfo = null;
    this.shimmerOsc = null;
    this.shimmerGain = null;
    this.shimmerLfo = null;
    this.combatPulseOsc = null;
    this.combatPulseFilter = null;
    this.combatPulseGain = null;
    this.combatPulseLfo = null;
    this.musicAirSource = null;
  }
}
