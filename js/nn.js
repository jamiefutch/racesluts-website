// ============================================================================
// Elman Recurrent Neural Network [22 (+10 rec) -> 10 -> 4] with Prior (§5, §9d)
// ============================================================================
(function (global) {
  'use strict';

  const C = global.NeuroConfig;
  const IN = C.NN_INPUTS;                    // 22
  const HID = C.NN_HIDDEN;                   // 10
  const OUT = C.NN_OUTPUTS;                  // 4
  const REC = C.NN_RECURRENT_UNITS || HID;   // 10 Elman recurrent context units

  // Weight layout: ih (IN*HID) + rh (REC*HID) + hb (HID) + ho (HID*OUT) + ob (OUT) = 374
  const rhBase = IN * HID;
  const hbBase = rhBase + REC * HID;
  const hoBase = hbBase + HID;
  const obBase = hoBase + HID * OUT;
  const WEIGHT_COUNT = obBase + OUT;

  
  const LEGACY_INPUT_COUNTS = [22, 15];

  function layout(inCount) {
    const rh = inCount * HID;
    const hb = rh + REC * HID;
    const ho = hb + HID;
    const ob = ho + HID * OUT;
    return { rhBase: rh, hbBase: hb, hoBase: ho, obBase: ob, count: ob + OUT };
  }

  
  
  
  function remapLegacyPrior(src) {
    if (!src || typeof src.length !== 'number') return null;
    if (src.length === WEIGHT_COUNT) return null;
    for (let li = 0; li < LEGACY_INPUT_COUNTS.length; li++) {
      const legacyIn = LEGACY_INPUT_COUNTS[li];
      if (legacyIn >= IN) continue;
      const l = layout(legacyIn);
      if (src.length !== l.count) continue;
      const out = new Float64Array(WEIGHT_COUNT);
      for (let h = 0; h < HID; h++) {
        for (let i = 0; i < legacyIn; i++) {
          out[h * IN + i] = src[h * legacyIn + i];
        }
        for (let r = 0; r < REC; r++) {
          out[rhBase + h * REC + r] = src[l.rhBase + h * REC + r];
        }
        out[hbBase + h] = src[l.hbBase + h];
        for (let o = 0; o < OUT; o++) {
          out[hoBase + o * HID + h] = src[l.hoBase + o * HID + h];
        }
      }
      for (let o = 0; o < OUT; o++) {
        out[obBase + o] = src[l.obBase + o];
      }
      return out;
    }
    return null;
  }

  function createPriorWeights(rng) {
    const w = new Float64Array(WEIGHT_COUNT);
    const loadedPrior = (global.NeuroPrior && global.NeuroPrior.length === WEIGHT_COUNT)
      ? global.NeuroPrior
      : remapLegacyPrior(global.NeuroPrior);
    if (loadedPrior) {
      for (let i = 0; i < WEIGHT_COUNT; i++) {
        w[i] = loadedPrior[i];
      }
      if (!rng) return w;
      for (let i = 0; i < WEIGHT_COUNT; i++) {
        let isH012 = false;
        if (i < rhBase) {
          if (Math.floor(i / IN) <= 2) isH012 = true;
        } else if (i < hbBase) {
          if (Math.floor((i - rhBase) / REC) <= 2) isH012 = true;
        } else if (i < hoBase) {
          if ((i - hbBase) <= 2) isH012 = true;
        } else if (i < obBase) {
          if (((i - hoBase) % HID) <= 2) isH012 = true;
        }
        w[i] += rng.gaussian(0, isH012 ? 0.06 : 0.12);
      }
      return w;
    }

    if (rng) {
      for (let i = 0; i < WEIGHT_COUNT; i++) {
        w[i] = rng.range(-0.1, 0.1);
      }
    }

    // Input->Hidden weights: index = h * IN + i
    // Inputs:
    //   0..4: forward rays (-60°, -25°, 0°, +25°, +60°)
    //   5: speed / BASE_MAX_SPEED, 6: tireLife, 7: fuel, 8: tireTempNorm
    //   9..11: lookahead curvature angles, 12: rivalDistNorm, 13: rivalLatOffset, 14: prevSteer,
    //   15: bankingNorm (0..1, local + upcoming banking / 35°)
    //   16: rayLeft90 (-90°), 17: rayRight90 (+90°), 18: crossTrackErr, 19: headingErr,
    //   20: curvAhead, 21: gripMargin

    // Hidden unit 0: wall & car avoidance steering + lookahead
    w[0 * IN + 0] = -1.55;
    w[0 * IN + 1] = -1.20;
    w[0 * IN + 3] = 1.20;
    w[0 * IN + 4] = 1.55;
    w[0 * IN + 9] = 0.35;
    w[0 * IN + 10] = 0.20;
    w[0 * IN + 16] = -0.45;
    w[0 * IN + 17] = 0.45;
    w[0 * IN + 18] = -0.35;
    w[0 * IN + 19] = -0.55;
    w[rhBase + 0 * REC + 0] = 0.15;

    // Hidden unit 1: throttle control (accelerate when center ray clear, ease off at high speed)
    w[1 * IN + 2] = 1.90;
    w[1 * IN + 5] = -0.95;
    w[1 * IN + 15] = 0.45;
    w[hbBase + 1] = 0.05;

    // Hidden unit 2: corner/obstacle braking (active when center ray is short and speed is high)
    w[2 * IN + 2] = -1.60;
    w[2 * IN + 5] = 1.15;
    w[2 * IN + 15] = -0.35;
    w[hbBase + 2] = -0.25;

    // Hidden unit 3: tire-wear awareness (input 6: tireLife = 1 - tireWear)
    w[3 * IN + 6] = 0.6;

    // Hidden unit 4: ERS deploy prior
    w[4 * IN + 2] = 1.1;
    w[4 * IN + 5] = 0.5;
    w[4 * IN + 12] = -0.3;

    // Hidden->Output weights: index = hoBase + o * HID + h
    // Outputs: 0=steer(tanh), 1=throttle(sigmoid), 2=brake(sigmoid), 3=ers(tanh)
    w[hoBase + 0 * HID + 0] = 1.55;
    w[hoBase + 1 * HID + 1] = 1.80;
    w[hoBase + 1 * HID + 3] = 0.30;
    w[hoBase + 2 * HID + 2] = 1.80;
    w[hoBase + 3 * HID + 4] = 1.10;

    w[obBase + 1] = 0.60;
    w[obBase + 2] = -1.20;

    if (rng) {
      for (let i = 0; i < WEIGHT_COUNT; i++) {
        let isH012 = false;
        if (i < rhBase) {
          if (Math.floor(i / IN) <= 2) isH012 = true;
        } else if (i < hbBase) {
          if (Math.floor((i - rhBase) / REC) <= 2) isH012 = true;
        } else if (i < hoBase) {
          if ((i - hbBase) <= 2) isH012 = true;
        } else if (i < obBase) {
          if (((i - hoBase) % HID) <= 2) isH012 = true;
        }
        w[i] += rng.gaussian(0, isH012 ? 0.08 : 0.16);
      }
    }
    return w;
  }

  function forward(weights, inputs, prevHidden) {
    const hidden = new Float64Array(HID);

    for (let h = 0; h < HID; h++) {
      let sum = weights[hbBase + h];
      const row = h * IN;
      for (let i = 0; i < IN; i++) {
        sum += weights[row + i] * inputs[i];
      }
      if (prevHidden) {
        const rRow = rhBase + h * REC;
        for (let r = 0; r < REC; r++) {
          sum += weights[rRow + r] * (prevHidden[r] || 0);
        }
      }
      hidden[h] = Math.tanh(sum);
    }

    const raw = new Float64Array(OUT);
    for (let o = 0; o < OUT; o++) {
      let sum = weights[obBase + o];
      const row = hoBase + o * HID;
      for (let h = 0; h < HID; h++) {
        sum += weights[row + h] * hidden[h];
      }
      raw[o] = sum;
    }

    const steer = Math.tanh(raw[0]);
    const throttleRaw = 1 / (1 + Math.exp(-raw[1]));
    const brakeRaw = 1 / (1 + Math.exp(-raw[2]));
    const ersDeploy = Math.tanh(raw[3]);
    const outputs = new Float64Array([steer, throttleRaw, brakeRaw, ersDeploy]);

    return {
      steer,
      throttle: throttleRaw - brakeRaw,
      throttleRaw,
      brakeRaw,
      ersDeploy,
      inputs,
      hidden,
      outputs
    };
  }

  global.NeuroNN = {
    WEIGHT_COUNT,
    REC_COUNT: REC,
    createPriorWeights,
    remapLegacyPrior,
    forward
  };
})(typeof window !== 'undefined' ? window : globalThis);
