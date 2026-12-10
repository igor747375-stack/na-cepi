/**
 * audio.ts — весь звук синтезируется через Web Audio: шаги, лязг цепи, гул лавы, ветер, UI.
 * Без единого аудиофайла. M — mute, громкость регулируется в настройках.
 */

export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private amb: GainNode | null = null;
  muted = false;
  private volume = 0.8;
  private stepFlip = false;
  private ambientStarted = false;

  constructor() {
    const unlock = () => {
      this.ensure();
      this.startAmbient();
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
  }

  private ensure(): void {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
  }

  setVolume(v: number): void {
    this.volume = Math.min(1, Math.max(0, v));
    if (this.master && !this.muted) this.master.gain.value = this.volume;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume;
    return this.muted;
  }

  // -------------------------------------------------------------------------
  // Гул ада: низкий рокот лавы + свист ветра — зациклено, живёт под игрой
  // -------------------------------------------------------------------------
  private startAmbient(): void {
    if (!this.ctx || !this.master || this.ambientStarted) return;
    this.ambientStarted = true;
    this.amb = this.ctx.createGain();
    this.amb.gain.value = 0.5;
    this.amb.connect(this.master);

    const loop = (dur: number, fill: (d: Float32Array) => void): AudioBufferSourceNode => {
      const n = Math.floor(this.ctx!.sampleRate * dur);
      const buf = this.ctx!.createBuffer(1, n, this.ctx!.sampleRate);
      fill(buf.getChannelData(0));
      const src = this.ctx!.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      return src;
    };

    // рокот лавы: коричневый шум через низкий фильтр, с медленной пульсацией
    const rumbleSrc = loop(4, (d) => {
      let last = 0;
      for (let i = 0; i < d.length; i++) {
        const w = Math.random() * 2 - 1;
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.2;
      }
    });
    const rumbleF = this.ctx.createBiquadFilter();
    rumbleF.type = "lowpass";
    rumbleF.frequency.value = 130;
    const rumbleG = this.ctx.createGain();
    rumbleG.gain.value = 0.5;
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 0.13;
    const lfoG = this.ctx.createGain();
    lfoG.gain.value = 0.18;
    lfo.connect(lfoG).connect(rumbleG.gain);
    rumbleSrc.connect(rumbleF).connect(rumbleG).connect(this.amb);
    rumbleSrc.start();
    lfo.start();

    // ветер: полосовой шум с медленной «качкой»
    const windSrc = loop(3, (d) => {
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    });
    const windF = this.ctx.createBiquadFilter();
    windF.type = "bandpass";
    windF.frequency.value = 700;
    windF.Q.value = 1.6;
    const windG = this.ctx.createGain();
    windG.gain.value = 0.045;
    const wlfo = this.ctx.createOscillator();
    wlfo.frequency.value = 0.07;
    const wlfoG = this.ctx.createGain();
    wlfoG.gain.value = 0.03;
    wlfo.connect(wlfoG).connect(windG.gain);
    const wf2 = this.ctx.createOscillator();
    wf2.frequency.value = 0.045;
    const wf2g = this.ctx.createGain();
    wf2g.gain.value = 320;
    wf2.connect(wf2g).connect(windF.frequency);
    windSrc.connect(windF).connect(windG).connect(this.amb);
    windSrc.start();
    wlfo.start();
    wf2.start();
  }

  // -------------------------------------------------------------------------
  // Примитивы синтеза
  // -------------------------------------------------------------------------
  private tone(freq: number, dur: number, type: OscillatorType, vol: number, slide = 0, delay = 0): void {
    this.ensure();
    if (!this.ctx || !this.master) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slide !== 0) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  private noiseHit(dur: number, vol: number, filterType: BiquadFilterType, freq: number, delay = 0): void {
    this.ensure();
    if (!this.ctx || !this.master) return;
    const t0 = this.ctx.currentTime + delay;
    const n = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const f = this.ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t0);
  }

  // -------------------------------------------------------------------------
  // Игровые события
  // -------------------------------------------------------------------------
  jump(): void {
    const v = 280 + Math.random() * 60;
    this.tone(v, 0.14, "square", 0.13, 240);
  }

  land(): void {
    this.noiseHit(0.1, 0.2, "lowpass", 420);
    this.tone(95, 0.1, "sine", 0.16, -40);
  }

  footstep(): void {
    this.stepFlip = !this.stepFlip;
    this.noiseHit(0.045, 0.055, "bandpass", this.stepFlip ? 750 : 620);
  }

  checkpoint(): void {
    this.tone(523, 0.12, "sine", 0.22);
    this.tone(659, 0.12, "sine", 0.22, 0, 0.1);
    this.tone(880, 0.24, "sine", 0.24, 0, 0.2);
    this.noiseHit(0.3, 0.05, "highpass", 4000, 0.05);
  }

  death(): void {
    // «крик» в лаву: падающий пил + булькающий шум
    this.tone(540, 0.55, "sawtooth", 0.22, -440);
    this.tone(270, 0.7, "square", 0.12, -200, 0.05);
    this.noiseHit(0.7, 0.26, "lowpass", 800);
    this.noiseHit(0.5, 0.1, "bandpass", 300, 0.15);
  }

  /** Цепь натянулась — металлический лязг из нескольких щелчков. */
  taut(): void {
    for (let i = 0; i < 3; i++) {
      this.noiseHit(0.03, 0.09, "highpass", 2800 + i * 700, i * 0.03);
      this.tone(1500 + i * 300, 0.04, "square", 0.04, -500, i * 0.03);
    }
  }

  pull(): void {
    this.tone(180, 0.12, "sawtooth", 0.08, 120);
    this.noiseHit(0.08, 0.07, "bandpass", 900);
  }

  win(): void {
    const seq = [523, 659, 784, 1047, 880, 1047, 1319];
    seq.forEach((f, i) => this.tone(f, 0.26, "triangle", 0.24, 0, i * 0.15));
    seq.forEach((f, i) => this.tone(f / 2, 0.3, "sine", 0.12, 0, i * 0.15 + 0.05));
    this.noiseHit(0.9, 0.05, "highpass", 5000, 0.3);
  }

  // -------------------------------------------------------------------------
  // UI
  // -------------------------------------------------------------------------
  click(): void { this.tone(640, 0.05, "sine", 0.14); this.tone(960, 0.04, "sine", 0.08, 0, 0.02); }
  hover(): void { this.tone(420, 0.03, "sine", 0.05); }
  join(): void { this.tone(440, 0.1, "sine", 0.18); this.tone(587, 0.14, "sine", 0.18, 0, 0.09); }
  back(): void { this.tone(520, 0.06, "sine", 0.1, -160); }
}
