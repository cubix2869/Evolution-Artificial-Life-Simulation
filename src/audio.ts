import type { Hud } from './sim/protocol';

/**
 * ECOSYSTEM SOUND (Appendix D, optional; off by default)
 * ------------------------------------------------------
 * A quiet generative soundscape driven only by measured simulation state:
 *  - drone pitch       <- mean temperature (warmer world, slightly higher)
 *  - drone brightness  <- plant biomass as a fraction of carrying capacity, dimmed at night
 *  - drone level       <- population size (log scale)
 *  - water/air bed     <- mean motor effort across organisms (neural drive)
 *  - soft bell tones   <- actual births (rate-limited); muted low tones <- actual deaths
 * There are no arcade effects and no sound that is not tied to a real event.
 */

const PENTA = [0, 2, 4, 7, 9, 12, 14, 16];

class Soundscape {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private droneGain!: GainNode;
  private filter!: BiquadFilterNode;
  private oscs: OscillatorNode[] = [];
  private noiseGain!: GainNode;
  private noiseFilter!: BiquadFilterNode;
  private reverb!: ConvolverNode;
  private wet!: GainNode;
  private lastBirths = -1;
  private lastDeaths = -1;
  private lastUpdate = 0;
  private bellsThisSecond = 0;
  private bellWindow = 0;
  on = false;

  async enable() {
    if (!this.ctx) this.build();
    const ctx = this.ctx!;
    await ctx.resume();
    this.on = true;
    this.master.gain.cancelScheduledValues(ctx.currentTime);
    this.master.gain.setTargetAtTime(0.22, ctx.currentTime, 1.2);
  }

  disable() {
    if (!this.ctx) return;
    this.on = false;
    const ctx = this.ctx;
    this.master.gain.cancelScheduledValues(ctx.currentTime);
    this.master.gain.setTargetAtTime(0, ctx.currentTime, 0.4);
    setTimeout(() => { if (!this.on) ctx.suspend(); }, 2000);
  }

  private build() {
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    // gentle limiter so nothing ever spikes
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18; comp.ratio.value = 6;
    this.master.connect(comp).connect(ctx.destination);

    // reverb from a generated exponential-decay impulse
    this.reverb = ctx.createConvolver();
    const len = ctx.sampleRate * 3.2;
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
    }
    this.reverb.buffer = ir;
    this.wet = ctx.createGain();
    this.wet.gain.value = 0.55;
    this.reverb.connect(this.wet).connect(this.master);

    // drone: root, fifth and a detuned octave through a low-pass filter
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 500;
    this.filter.Q.value = 0.7;
    this.droneGain = ctx.createGain();
    this.droneGain.gain.value = 0.1;
    this.filter.connect(this.droneGain);
    this.droneGain.connect(this.master);
    this.droneGain.connect(this.reverb);
    const parts: [OscillatorType, number, number][] = [['sine', 1, 0], ['triangle', 1.5, 3], ['sine', 2, -5]];
    for (const [type, ratio, detune] of parts) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = 55 * ratio;
      o.detune.value = detune;
      const g = ctx.createGain();
      g.gain.value = type === 'triangle' ? 0.25 : 0.5;
      o.connect(g).connect(this.filter);
      o.start();
      this.oscs.push(o);
    }
    // slow breathing on the filter
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 120;
    lfo.connect(lfoGain).connect(this.filter.frequency);
    lfo.start();

    // water/air bed: looped noise through a band-pass
    const nb = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
    const nd = nb.getChannelData(0);
    let last = 0;
    for (let i = 0; i < nd.length; i++) { last = last * 0.97 + (Math.random() * 2 - 1) * 0.03; nd[i] = last * 6; }
    const noise = ctx.createBufferSource();
    noise.buffer = nb; noise.loop = true;
    this.noiseFilter = ctx.createBiquadFilter();
    this.noiseFilter.type = 'bandpass';
    this.noiseFilter.frequency.value = 700;
    this.noiseFilter.Q.value = 0.6;
    this.noiseGain = ctx.createGain();
    this.noiseGain.gain.value = 0.02;
    noise.connect(this.noiseFilter).connect(this.noiseGain).connect(this.master);
    noise.start();
  }

  /** Feed the latest HUD; cheap to call every frame (internally throttled). */
  update(h: Hud, paused: boolean) {
    if (!this.on || !this.ctx) return;
    const ctx = this.ctx;
    const now = performance.now();
    if (now - this.lastUpdate < 250) return;
    this.lastUpdate = now;
    const t = ctx.currentTime;
    const smooth = 2.5;

    const temp = Math.max(-1, Math.min(1, h.temperature));
    const root = 55 * Math.pow(2, temp * 0.25);
    const ratios = [1, 1.5, 2];
    this.oscs.forEach((o, i) => o.frequency.setTargetAtTime(root * ratios[i], t, smooth));

    const plantFrac = h.plantCapacity > 0 ? Math.min(1, h.plant / h.plantCapacity) : 0;
    const night = 0.45 + 0.55 * h.daylight;
    this.filter.frequency.setTargetAtTime((180 + 1500 * plantFrac) * night, t, smooth);

    const popLevel = Math.min(1, Math.log1p(h.population) / Math.log(400));
    this.droneGain.gain.setTargetAtTime((paused ? 0.4 : 1) * (0.04 + 0.2 * popLevel), t, smooth);

    this.noiseGain.gain.setTargetAtTime(paused ? 0.004 : 0.008 + 0.05 * h.activity * popLevel, t, smooth);
    this.noiseFilter.frequency.setTargetAtTime(500 + 900 * h.activity, t, smooth);

    // events: only real births and deaths since the last update
    if (this.lastBirths < 0 || h.births < this.lastBirths) { this.lastBirths = h.births; this.lastDeaths = h.deaths; return; }
    const born = h.births - this.lastBirths, died = h.deaths - this.lastDeaths;
    this.lastBirths = h.births; this.lastDeaths = h.deaths;
    if (paused) return;
    if (now - this.bellWindow > 1000) { this.bellWindow = now; this.bellsThisSecond = 0; }
    const bells = Math.min(born, 3 - this.bellsThisSecond);
    for (let k = 0; k < bells; k++) this.bell(t + 0.05 + Math.random() * 0.22, root, h.species + k, 0.05);
    this.bellsThisSecond += Math.max(0, bells);
    if (died > 0 && Math.random() < Math.min(0.6, died * 0.25)) this.low(t + Math.random() * 0.2, root);
  }

  private bell(at: number, root: number, idx: number, level: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = root * 8 * Math.pow(2, PENTA[Math.abs(idx) % PENTA.length] / 12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(level, at + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 1.6);
    o.connect(g);
    g.connect(this.reverb);
    g.connect(this.master);
    o.start(at); o.stop(at + 1.7);
  }

  private low(at: number, root: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = root * 2;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 260;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(0.05, at + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 1.2);
    o.connect(f).connect(g).connect(this.reverb);
    o.start(at); o.stop(at + 1.3);
  }
}

export const soundscape = new Soundscape();
