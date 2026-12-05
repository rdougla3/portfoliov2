class FpvAudioSynth {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 0.25);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private tone(freq: number, startOffset: number, duration: number, peakGain = 0.08, type: OscillatorType = 'triangle'): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peakGain, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  /** Classic 5-tone BLHeli_32 / Bluejay brushless ESC startup & arming chime */
  playEscArmChime(): void {
    this.tone(1318.5, 0.0, 0.085, 0.075, 'square');   // E6 (Phase A)
    this.tone(1480.0, 0.095, 0.085, 0.075, 'square'); // F#6 (Phase B)
    this.tone(1975.5, 0.19, 0.10, 0.08, 'square');    // B6 (Phase C)
    this.tone(1318.5, 0.36, 0.14, 0.07, 'triangle');  // E6 (Throttle zero detect)
    this.tone(1975.5, 0.52, 0.22, 0.09, 'triangle');  // B6 (Armed lock!)
  }

  /** Clean 2-tone disarm chirp */
  playDisarmChirp(): void {
    if (!this.ctx) return;
    this.tone(1480.0, 0.0, 0.07, 0.05, 'triangle');
    this.tone(987.8, 0.08, 0.11, 0.05, 'triangle');
  }

  /** Mechanical Radiomaster / EdgeTX toggle switch detent click */
  playSwitchClick(high = true): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;

    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(high ? 2450 : 1750, now);
    filter.Q.setValueAtTime(4.2, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.014);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    src.start(now);
    src.stop(now + 0.018);
  }

  /** 5.8GHz VTX channel-hop FM static burst + PLL frequency lock blip */
  playChannelHopStatic(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;

    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2900, now);
    filter.Q.setValueAtTime(1.2, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    src.start(now);
    src.stop(now + 0.07);

    this.tone(1760, 0.045, 0.045, 0.04, 'sine');
  }

  /** Full-throttle quad punch-out turbine harmonic sweep */
  playPunchOutSurge(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(185, now);
    osc.frequency.exponentialRampToValueAtTime(740, now + 0.28);
    osc.frequency.exponentialRampToValueAtTime(310, now + 0.55);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1400, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.065, now + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.58);

    osc.connect(lp);
    lp.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.6);
  }

  /** Betaflight OSD critical failsafe / segfault triple alarm */
  playSegfaultAlarm(): void {
    this.tone(2637, 0.0, 0.07, 0.085, 'square');
    this.tone(1975, 0.085, 0.07, 0.085, 'square');
    this.tone(2637, 0.17, 0.07, 0.085, 'square');
    this.tone(1975, 0.255, 0.12, 0.085, 'square');
  }
}

export const fpvSynth = new FpvAudioSynth();
