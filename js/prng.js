// ============================================================================
// PRNG (Mulberry32) & Deterministic Math Helpers
// ============================================================================
(function (global) {
  'use strict';

  function hashSeed(input) {
    if (typeof input === 'number' && Number.isFinite(input)) {
      return (input >>> 0) || 1;
    }
    const str = String(input || '').trim();
    if (!str) {
      return (Math.floor(Math.random() * 0xffffffff) >>> 0) || 1;
    }
    if (/^\d+$/.test(str)) {
      return (parseInt(str, 10) >>> 0) || 1;
    }
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) || 1;
  }

  class SeededPRNG {
    constructor(seed) {
      this.seed = hashSeed(seed);
      this.state = this.seed;
      this._spare = null;
    }

    // Mulberry32 returning float in [0, 1)
    next() {
      let t = (this.state += 0x6d2b79f5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    range(min, max) {
      return min + (max - min) * this.next();
    }

    int(min, maxInclusive) {
      return Math.floor(this.range(min, maxInclusive + 1));
    }

    pick(arr) {
      return arr[Math.floor(this.next() * arr.length)];
    }

    shuffle(arr) {
      const copy = arr.slice();
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(this.next() * (i + 1));
        const tmp = copy[i];
        copy[i] = copy[j];
        copy[j] = tmp;
      }
      return copy;
    }

    gaussian(mean = 0, std = 1) {
      if (this._spare !== null) {
        const val = this._spare;
        this._spare = null;
        return mean + std * val;
      }
      let u = 0;
      let v = 0;
      while (u <= 1e-12) u = this.next();
      v = this.next();
      const mag = Math.sqrt(-2.0 * Math.log(u));
      const z0 = mag * Math.cos(2.0 * Math.PI * v);
      const z1 = mag * Math.sin(2.0 * Math.PI * v);
      this._spare = z1;
      return mean + std * z0;
    }
  }

  global.NeuroPRNG = {
    SeededPRNG,
    hashSeed
  };
})(typeof window !== 'undefined' ? window : globalThis);
