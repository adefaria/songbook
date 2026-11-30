/**
 * Real-time stereo-locked WSOLA (Waveform Similarity Overlap-Add) + Catmull-Rom
 * cubic resampler AudioWorkletProcessor for inline musical key transposition.
 *
 * Shifts pitch by `semitones` (multiplier `2^(semitones / 12)`) without altering
 * playback tempo (`1.0x`), keeping `<audio>` element duration, seek bar, and A/B
 * loop markers intact.
 */

class WsolaPitchShifterEngine {
  constructor(sr) {
    this.sr = sr || 48000;
    // 40 ms Hann window (even length), 20 ms synthesis hop (50% overlap -> exact COLA = 1.0)
    this.W = Math.max(256, Math.round(0.040 * this.sr) & ~1);
    this.Hs = this.W >> 1;
    this.corrLen = Math.min(this.Hs, Math.max(128, Math.round(0.015 * this.sr)));
    this.S = Math.max(64, Math.round(0.012 * this.sr));

    // Ring buffer sizes (powers of 2; IN_SIZE must exceed W + 2*S + max(Hs/p) + safety)
    this.IN_SIZE = 16384;
    this.IN_MASK = this.IN_SIZE - 1;
    this.ST_SIZE = 8192;
    this.ST_MASK = this.ST_SIZE - 1;

    this.hann = new Float32Array(this.W);
    for (let k = 0; k < this.W; k++) {
      this.hann[k] = 0.5 * (1.0 - Math.cos((2.0 * Math.PI * k) / this.W));
    }

    this.inL = new Float32Array(this.IN_SIZE);
    this.inR = new Float32Array(this.IN_SIZE);
    this.inMono = new Float32Array(this.IN_SIZE);

    this.stL = new Float32Array(this.ST_SIZE);
    this.stR = new Float32Array(this.ST_SIZE);

    this.tailL = new Float32Array(this.Hs);
    this.tailR = new Float32Array(this.Hs);
    this.targetMono = new Float32Array(this.corrLen);

    this.targetPitch = 1.0;
    this.currentPitch = 1.0;

    this.reset();
  }

  reset() {
    this.inL.fill(0);
    this.inR.fill(0);
    this.inMono.fill(0);
    this.stL.fill(0);
    this.stR.fill(0);
    this.tailL.fill(0);
    this.tailR.fill(0);
    this.targetMono.fill(0);

    this.cushion = this.W + this.S + 256;
    this.inWritePos = this.cushion;
    this.nominalReadPos = 0.0;
    this.hasTarget = false;

    this.stWritePos = 2;
    this.stReadPos = 1.0;
  }

  setSemitones(semitones) {
    const clamped = Math.max(-12, Math.min(12, Number(semitones) || 0));
    const factor = Math.pow(2.0, clamped / 12.0);
    this.targetPitch = Math.max(0.5, Math.min(2.0, factor));
  }

  findBestDelta(nominalStart) {
    if (!this.hasTarget || Math.abs(this.currentPitch - 1.0) < 1e-4) {
      return 0;
    }

    const inMono = this.inMono;
    const target = this.targetMono;
    const mask = this.IN_MASK;
    const corrLen = this.corrLen;
    const S = this.S;

    // Check target energy; if near-silent, prefer zero offset
    let targetEnergy = 0.0;
    for (let k = 0; k < corrLen; k += 2) {
      const tv = target[k];
      targetEnergy += tv * tv;
    }
    if (targetEnergy < 1e-8) {
      return 0;
    }

    // Coarse search (stride 4) keeping top 3 candidate deltas
    let bestD0 = 0, bestD1 = 0, bestD2 = 0;
    let bestS0 = -2.0, bestS1 = -2.0, bestS2 = -2.0;

    for (let d = -S; d <= S; d += 4) {
      const base = nominalStart + d;
      let dot = 0.0;
      let candEnergy = 1e-9;
      for (let k = 0; k < corrLen; k += 2) {
        const cv = inMono[(base + k) & mask];
        dot += target[k] * cv;
        candEnergy += cv * cv;
      }
      const normCorr = (dot / Math.sqrt(targetEnergy * candEnergy)) * (1.0 - 0.015 * (Math.abs(d) / S));
      if (normCorr > bestS0) {
        bestS2 = bestS1; bestD2 = bestD1;
        bestS1 = bestS0; bestD1 = bestD0;
        bestS0 = normCorr; bestD0 = d;
      } else if (normCorr > bestS1) {
        bestS2 = bestS1; bestD2 = bestD1;
        bestS1 = normCorr; bestD1 = d;
      } else if (normCorr > bestS2) {
        bestS2 = normCorr; bestD2 = d;
      }
    }

    // Fine search (stride 1) around top 3 coarse candidates
    const centers = [bestD0, bestD1, bestD2];
    let finalDelta = bestD0;
    let finalScore = -2.0;

    for (let cIdx = 0; cIdx < 3; cIdx++) {
      const center = centers[cIdx];
      const lo = Math.max(-S, center - 3);
      const hi = Math.min(S, center + 3);
      for (let d = lo; d <= hi; d++) {
        const base = nominalStart + d;
        let dot = 0.0;
        let candEnergy = 1e-9;
        for (let k = 0; k < corrLen; k += 2) {
          const cv = inMono[(base + k) & mask];
          dot += target[k] * cv;
          candEnergy += cv * cv;
        }
        const normCorr = (dot / Math.sqrt(targetEnergy * candEnergy)) * (1.0 - 0.015 * (Math.abs(d) / S));
        if (normCorr > finalScore) {
          finalScore = normCorr;
          finalDelta = d;
        }
      }
    }

    return finalDelta;
  }

  synthesizeGrain(pitch) {
    const minLag = this.W + this.S + 16;
    const maxLag = this.W + this.S + 4096;
    const lag = this.inWritePos - this.nominalReadPos;

    if (lag < minLag) {
      this.nominalReadPos = this.inWritePos - this.cushion;
    } else if (lag > maxLag) {
      this.nominalReadPos = this.inWritePos - (this.cushion + 256);
    }

    const nominalStart = Math.round(this.nominalReadPos);
    const delta = this.findBestDelta(nominalStart);
    const actualStart = nominalStart + delta;

    const inL = this.inL;
    const inR = this.inR;
    const inMono = this.inMono;
    const stL = this.stL;
    const stR = this.stR;
    const tailL = this.tailL;
    const tailR = this.tailR;
    const hann = this.hann;
    const inMask = this.IN_MASK;
    const stMask = this.ST_MASK;
    const Hs = this.Hs;

    // First half: overlap-add with previous grain's second-half tail
    let wp = this.stWritePos;
    for (let k = 0; k < Hs; k++) {
      const rIdx = (actualStart + k) & inMask;
      const w = hann[k];
      const outIdx = (wp + k) & stMask;
      stL[outIdx] = tailL[k] + inL[rIdx] * w;
      stR[outIdx] = tailR[k] + inR[rIdx] * w;
    }
    this.stWritePos = wp + Hs;

    // Second half: store windowed tail for next grain's overlap-add
    const secondHalfStart = actualStart + Hs;
    for (let k = 0; k < Hs; k++) {
      const rIdx = (secondHalfStart + k) & inMask;
      const w = hann[Hs + k];
      tailL[k] = inL[rIdx] * w;
      tailR[k] = inR[rIdx] * w;
    }

    // Save unwindowed mono reference of second half for next grain's correlation search
    const corrLen = this.corrLen;
    for (let k = 0; k < corrLen; k++) {
      this.targetMono[k] = inMono[(secondHalfStart + k) & inMask];
    }
    this.hasTarget = true;

    // Advance nominal input read pointer by exact analysis hop Ha = Hs / pitch
    this.nominalReadPos += Hs / pitch;

    // Periodically rebase monotonic counters cleanly on ring buffer wrap multiples
    if (this.nominalReadPos > 1048576) {
      const shiftIn = Math.floor(this.nominalReadPos) & ~inMask;
      this.inWritePos -= shiftIn;
      this.nominalReadPos -= shiftIn;
    }
    if (this.stReadPos > 1048576) {
      const shiftSt = Math.floor(this.stReadPos) & ~stMask;
      this.stWritePos -= shiftSt;
      this.stReadPos -= shiftSt;
    }
  }

  processBlock(inputL, inputR, outputL, outputR, numFrames) {
    const inMask = this.IN_MASK;
    const stMask = this.ST_MASK;
    const inL = this.inL;
    const inR = this.inR;
    const inMono = this.inMono;

    // 1. Push incoming block into input ring buffer
    let iwp = this.inWritePos;
    for (let i = 0; i < numFrames; i++) {
      const l = inputL ? inputL[i] : 0.0;
      const r = inputR ? inputR[i] : l;
      const idx = (iwp + i) & inMask;
      inL[idx] = l;
      inR[idx] = r;
      inMono[idx] = 0.5 * (l + r);
    }
    this.inWritePos = iwp + numFrames;

    // 2. Synthesize stretched grains as needed and Catmull-Rom resample at `currentPitch`
    const stL = this.stL;
    const stR = this.stR;
    const smoothCoeff = 0.0025; // ~8 ms glide at 48 kHz for click-free pitch transitions

    for (let i = 0; i < numFrames; i++) {
      const diff = this.targetPitch - this.currentPitch;
      if (Math.abs(diff) > 1e-6) {
        this.currentPitch += diff * smoothCoeff;
      } else {
        this.currentPitch = this.targetPitch;
      }
      const p = this.currentPitch;

      while (this.stWritePos - this.stReadPos < 4.0) {
        this.synthesizeGrain(p);
      }

      const rp = this.stReadPos;
      const idx = Math.floor(rp);
      const t = rp - idx;

      const i0 = (idx - 1) & stMask;
      const i1 = idx & stMask;
      const i2 = (idx + 1) & stMask;
      const i3 = (idx + 2) & stMask;

      // Left channel Catmull-Rom cubic Hermite interpolation
      const l0 = stL[i0], l1 = stL[i1], l2 = stL[i2], l3 = stL[i3];
      const lc1 = 0.5 * (l2 - l0);
      const lc2 = l0 - 2.5 * l1 + 2.0 * l2 - 0.5 * l3;
      const lc3 = 0.5 * (l3 - l0) + 1.5 * (l1 - l2);
      outputL[i] = ((lc3 * t + lc2) * t + lc1) * t + l1;

      if (outputR) {
        const r0 = stR[i0], r1 = stR[i1], r2 = stR[i2], r3 = stR[i3];
        const rc1 = 0.5 * (r2 - r0);
        const rc2 = r0 - 2.5 * r1 + 2.0 * r2 - 0.5 * r3;
        const rc3 = 0.5 * (r3 - r0) + 1.5 * (r1 - r2);
        outputR[i] = ((rc3 * t + rc2) * t + rc1) * t + r1;
      }

      this.stReadPos = rp + p;
    }
  }
}

if (typeof AudioWorkletProcessor !== "undefined" && typeof registerProcessor === "function") {
  class SongbookPitchShifterProcessor extends AudioWorkletProcessor {
    constructor(options) {
      super();
      const initialSemitones =
        (options && options.processorOptions && options.processorOptions.semitones) || 0;
      this.engine = new WsolaPitchShifterEngine(sampleRate);
      this.engine.setSemitones(initialSemitones);
      this.engine.currentPitch = this.engine.targetPitch;

      this.port.onmessage = (event) => {
        const data = event.data;
        if (!data) return;
        if (data.type === "setSemitones") {
          this.engine.setSemitones(data.semitones);
        } else if (data.type === "reset") {
          this.engine.reset();
        }
      };
    }

    process(inputs, outputs) {
      const input = inputs[0];
      const output = outputs[0];
      if (!output || output.length === 0) {
        return true;
      }

      const outL = output[0];
      const outR = output.length > 1 ? output[1] : null;
      const numFrames = outL.length;

      if (!input || input.length === 0 || !input[0] || input[0].length === 0) {
        outL.fill(0);
        if (outR) outR.fill(0);
        return true;
      }

      const inL = input[0];
      const inR = input.length > 1 ? input[1] : inL;
      this.engine.processBlock(inL, inR, outL, outR, numFrames);
      return true;
    }
  }

  registerProcessor("songbook-pitch-shifter", SongbookPitchShifterProcessor);
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { WsolaPitchShifterEngine };
} else if (typeof window !== "undefined") {
  window.WsolaPitchShifterEngine = WsolaPitchShifterEngine;
}
