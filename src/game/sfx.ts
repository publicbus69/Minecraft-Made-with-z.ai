/* Procedural WebAudio sound effects — no audio assets. */

export type SoundMat = 'stone' | 'dirt' | 'sand' | 'wood' | 'leaf' | 'glass' | 'none';

const MAT_FREQ: Record<SoundMat, number> = {
  stone: 320, dirt: 620, sand: 950, wood: 460, leaf: 1200, glass: 1750, none: 800,
};

export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  muted = false;
  private stepFlip = false;

  /** must be called from a user gesture at least once */
  init(): void {
    if (this.ctx) return;
    try {
      const AC: typeof AudioContext | undefined =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.35;
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate * 0.6;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    } catch {
      this.ctx = null;
    }
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.35;
  }

  private burst(freq: number, dur: number, vol: number, type: BiquadFilterType = 'bandpass', q = 1.2): void {
    if (!this.ctx || !this.master || !this.noiseBuf || this.muted) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = 0.85 + Math.random() * 0.3;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq * (0.9 + Math.random() * 0.2);
    f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  private tone(f0: number, f1: number, dur: number, vol: number, type: OscillatorType = 'triangle'): void {
    if (!this.ctx || !this.master || this.muted) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  dig(mat: SoundMat): void {
    this.burst(MAT_FREQ[mat], 0.09, 0.5);
    if (mat === 'wood') this.tone(190, 150, 0.07, 0.14);
  }

  breakBlock(mat: SoundMat): void {
    this.burst(MAT_FREQ[mat] * 0.8, 0.16, 0.6);
    this.tone(360, 620, 0.06, 0.12, 'square');
  }

  place(mat: SoundMat): void {
    this.burst(MAT_FREQ[mat] * 1.1, 0.07, 0.4);
    this.tone(150, 95, 0.08, 0.22);
  }

  step(mat: SoundMat): void {
    this.stepFlip = !this.stepFlip;
    this.burst(MAT_FREQ[mat] * (this.stepFlip ? 1 : 1.25), 0.045, 0.13);
  }

  splash(): void {
    this.burst(700, 0.28, 0.4, 'lowpass', 0.7);
  }

  pop(): void {
    this.tone(300, 720, 0.06, 0.16, 'square');
  }

  click(): void {
    this.burst(2400, 0.03, 0.2, 'highpass', 0.8);
  }

  /* ---------------- mob voices / combat ---------------- */

  zombie(): void {
    this.tone(140, 95, 0.55, 0.16, 'sawtooth');
    this.burst(220, 0.4, 0.18, 'lowpass', 0.8);
  }

  sheep(): void {
    this.tone(520, 420, 0.28, 0.14, 'triangle');
    this.tone(470, 380, 0.22, 0.1, 'triangle');
  }

  pig(): void {
    this.tone(300, 190, 0.16, 0.15, 'square');
    this.burst(500, 0.12, 0.14);
  }

  hitFlesh(): void {
    this.burst(420, 0.12, 0.4, 'lowpass', 0.9);
    this.tone(220, 140, 0.1, 0.14);
  }

  hurtOuch(): void {
    this.tone(420, 260, 0.18, 0.2, 'square');
  }

  eat(): void {
    this.burst(700, 0.09, 0.3);
    this.tone(320, 260, 0.08, 0.1);
  }

  /** creeper detonation — deep thump + debris */
  boom(): void {
    this.burst(180, 0.7, 0.5, 'lowpass', 1.6);
    this.tone(120, 32, 0.75, 0.42, 'sawtooth');
    this.burst(900, 0.28, 0.22, 'lowpass', 1.2);
  }
}
