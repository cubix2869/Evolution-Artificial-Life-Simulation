import { BrainGene } from './genome';

/**
 * NEURAL CONTROLLER
 * -----------------
 * Bounded recurrent network:
 *   h(t) = tanh(Wi x(t) + Wr h(t-1) + b)
 *   y(t) = tanh(Wo h(t) + bo)
 * Inputs are normalised to roughly [-1, 1] by the sensing system, hidden
 * state and outputs are bounded by tanh, so activity can never diverge.
 * Disabled connections (mask = 0) contribute nothing.
 */
/** Learning rate used when the Hebbian plasticity rule is on. */
export const PLASTICITY_RATE = 0.003;
const PLASTIC_RELAX = 0.01;
const PLASTIC_MAX = 0.5;

export class Brain {
  readonly NI: number;
  readonly NH: number;
  readonly NO: number;
  readonly wIn: Float32Array;
  readonly wRec: Float32Array;
  readonly bH: Float32Array;
  readonly wOut: Float32Array;
  readonly bO: Float32Array;
  readonly input: Float32Array;
  hidden: Float32Array;
  prevHidden: Float32Array;
  readonly output: Float32Array;
  readonly inIndex: Map<string, number>;
  readonly outIndex: Map<string, number>;
  readonly activeConnections: number;
  /** Hebbian plasticity rate (0 = off). Acquired changes are NOT inherited. */
  plasticity = 0;
  private plastic: Float32Array | null = null;

  constructor(g: BrainGene) {
    this.NI = g.inLabels.length;
    this.NH = g.hiddenIds.length;
    this.NO = g.outLabels.length;
    this.wIn = new Float32Array(this.NI * this.NH);
    let active = 0;
    for (let i = 0; i < this.wIn.length; i++) {
      this.wIn[i] = g.mIn[i] ? g.wIn[i] : 0;
      active += g.mIn[i] ? 1 : 0;
    }
    this.wRec = new Float32Array(this.NH * this.NH);
    for (let i = 0; i < this.wRec.length; i++) {
      this.wRec[i] = g.mRec[i] ? g.wRec[i] : 0;
      active += g.mRec[i] ? 1 : 0;
    }
    this.bH = Float32Array.from(g.bH);
    this.wOut = Float32Array.from(g.wOut);
    this.bO = Float32Array.from(g.bO);
    this.input = new Float32Array(this.NI);
    this.hidden = new Float32Array(this.NH);
    this.prevHidden = new Float32Array(this.NH);
    this.output = new Float32Array(this.NO);
    this.inIndex = new Map(g.inLabels.map((l, i) => [l, i]));
    this.outIndex = new Map(g.outLabels.map((l, i) => [l, i]));
    this.activeConnections = active + this.wOut.length;
  }

  step(): void {
    const { NI, NH, NO, wIn, wRec, bH, wOut, bO, input } = this;
    const prev = this.prevHidden;
    prev.set(this.hidden);
    const h = this.hidden;
    for (let j = 0; j < NH; j++) {
      let s = bH[j];
      const ro = j * NI;
      for (let i = 0; i < NI; i++) s += wIn[ro + i] * input[i];
      const rr = j * NH;
      for (let k = 0; k < NH; k++) s += wRec[rr + k] * prev[k];
      h[j] = Math.tanh(s);
    }
    if (this.plasticity > 0) this.hebbian();
    for (let o = 0; o < NO; o++) {
      let s = bO[o];
      const ro = o * NH;
      for (let j = 0; j < NH; j++) s += wOut[ro + j] * h[j];
      this.output[o] = Math.tanh(s);
    }
  }

  /**
   * Optional Hebbian plasticity on input->hidden weights that are already
   * enabled. Each weight drifts with the correlation of its input and hidden
   * unit, and relaxes back toward its inherited value (time constant about
   * 6.7 s at 15 Hz), with the change capped at ±0.5. Plain Oja learning, used
   * before, rewrote the evolved controller within a lifetime: hidden units
   * converged on the same input direction, rhythmic movement stopped, and
   * GENESIS collapsed to the immigration floor. Only affects this
   * individual's lifetime brain, never its genome.
   */
  private hebbian(): void {
    const { NI, NH, wIn, input, hidden } = this;
    if (!this.plastic) {
      this.plastic = new Float32Array(wIn.length);
      for (let i = 0; i < wIn.length; i++) this.plastic[i] = wIn[i];
    }
    const base = this.plastic;
    const eta = this.plasticity;
    const relax = PLASTIC_RELAX;
    for (let j = 0; j < NH; j++) {
      const hj = hidden[j];
      for (let i = 0; i < NI; i++) {
        const idx = j * NI + i;
        const w0 = base[idx];
        if (w0 === 0) continue; // disabled connections stay disabled
        let d = wIn[idx] - w0;
        d += eta * hj * input[i] - relax * d;
        if (d > PLASTIC_MAX) d = PLASTIC_MAX; else if (d < -PLASTIC_MAX) d = -PLASTIC_MAX;
        wIn[idx] = w0 + d;
      }
    }
  }

  /** Lifetime (plastic) changes to input weights, for saving; null if none. */
  plasticState(): number[] | null {
    return this.plastic ? Array.from(this.wIn) : null;
  }

  restorePlastic(w: number[]): void {
    if (w.length !== this.wIn.length) return;
    if (!this.plastic) this.plastic = Float32Array.from(this.wIn);
    this.wIn.set(w);
  }

  setInput(label: string, v: number): void {
    const i = this.inIndex.get(label);
    if (i !== undefined) this.input[i] = v;
  }

  out(label: string): number {
    const i = this.outIndex.get(label);
    return i === undefined ? 0 : this.output[i];
  }

  reset(): void {
    this.hidden.fill(0);
    this.prevHidden.fill(0);
    this.output.fill(0);
  }
}
