// ============================================================================
// Web Audio API Motorsport Engine Synthesizer (Warm, Non-Fatiguing Ambience)
// ============================================================================
(function (global) {
  'use strict';

  const DEFAULT_CHANNELS = { engines: true, speech: true, sfx: true };

  function getConfig() {
    return global.NeuroConfig || {};
  }

  class EngineAudio {
    constructor() {
      this.ctx = null;
      this.enabled = false;
      this.masterGain = null;
      this.oscSub = null;
      this.oscWarm = null;
      this.filter = null;
      this.noiseGain = null;
      this.noiseFilter = null;
      this._lastYellWallMs = 0;
      this._squelchBuffer = null;

      const C = getConfig();
      const defaults = C.AUDIO_DEFAULTS || DEFAULT_CHANNELS;
      this.channels = {
        engines: defaults.engines !== false,
        speech: defaults.speech !== false,
        sfx: defaults.sfx !== false
      };

      const storageKey = C.AUDIO_STORAGE_KEY || 'neuro_racers_audio_v1';
      try {
        if (typeof localStorage !== 'undefined' && localStorage) {
          const raw = localStorage.getItem(storageKey);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
              for (const key of Object.keys(this.channels)) {
                if (typeof parsed[key] === 'boolean') {
                  this.channels[key] = parsed[key];
                }
              }
            }
          }
        }
      } catch (_) {}
    }

    _saveChannels() {
      const C = getConfig();
      const storageKey = C.AUDIO_STORAGE_KEY || 'neuro_racers_audio_v1';
      try {
        if (typeof localStorage !== 'undefined' && localStorage) {
          localStorage.setItem(storageKey, JSON.stringify(this.channels));
        }
      } catch (_) {}
    }

    setChannel(name, enabled) {
      const nextVal = !!enabled;
      this.channels[name] = nextVal;
      this._saveChannels();

      if (name === 'engines' && !nextVal && this.ctx && this.masterGain) {
        this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
      }
      if (name === 'speech' && !nextVal) {
        this.cancelSpeech();
      }
      return nextVal;
    }

    getChannels() {
      return { ...this.channels };
    }

    init() {
      if (this.ctx) return;
      if (typeof window === 'undefined') return;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      const masterGain = ctx.createGain();
      masterGain.gain.value = 0;

      // Gentle Butterworth low-pass filter (low Q = zero harsh/nasal resonance)
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 220;
      filter.Q.value = 0.7;

      // Warm sine fundamental (deep engine purr)
      const oscSub = ctx.createOscillator();
      oscSub.type = 'sine';
      oscSub.frequency.value = 50;

      // Soft triangle harmonic (subtle engine note without sawtooth buzz)
      const oscWarm = ctx.createOscillator();
      oscWarm.type = 'triangle';
      oscWarm.frequency.value = 100;

      const warmGain = ctx.createGain();
      warmGain.gain.value = 0.28;

      // Subtle brown-ish filtered noise for smooth exhaust/airflow texture
      const bufferSize = ctx.sampleRate * 2;
      const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        lastOut = (lastOut + 0.04 * white) / 1.04;
        data[i] = lastOut * 2.5;
      }
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = noiseBuffer;
      noiseSrc.loop = true;

      const noiseFilter = ctx.createBiquadFilter();
      noiseFilter.type = 'bandpass';
      noiseFilter.frequency.value = 240;
      noiseFilter.Q.value = 0.8;

      const noiseGain = ctx.createGain();
      noiseGain.gain.value = 0.0;

      oscSub.connect(filter);
      oscWarm.connect(warmGain);
      warmGain.connect(filter);
      filter.connect(masterGain);

      noiseSrc.connect(noiseFilter);
      noiseFilter.connect(noiseGain);
      noiseGain.connect(masterGain);

      masterGain.connect(ctx.destination);

      oscSub.start();
      oscWarm.start();
      noiseSrc.start();

      this.ctx = ctx;
      this.masterGain = masterGain;
      this.oscSub = oscSub;
      this.oscWarm = oscWarm;
      this.filter = filter;
      this.noiseGain = noiseGain;
      this.noiseFilter = noiseFilter;
    }

    setEnabled(on) {
      this.enabled = !!on;
      if (this.enabled) {
        this.init();
        if (this.ctx && this.ctx.state === 'suspended') {
          this.ctx.resume();
        }
      } else {
        if (this.ctx && this.masterGain) {
          this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.06);
        }
        this.cancelSpeech();
      }
      return this.enabled;
    }

    toggle() {
      return this.setEnabled(!this.enabled);
    }

    cancelSpeech() {
      try {
        if (typeof window !== 'undefined' && window.speechSynthesis && typeof window.speechSynthesis.cancel === 'function') {
          window.speechSynthesis.cancel();
        }
      } catch (_) {}
    }

    _ensureReadyContext() {
      if (!this.ctx) this.init();
      if (!this.ctx) return null;
      if (this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
        try {
          const res = this.ctx.resume();
          if (res && typeof res.catch === 'function') res.catch(() => {});
        } catch (_) {}
      }
      return this.ctx;
    }

    playRadioChirp(isAggressive = false) {
      const ctx = this._ensureReadyContext();
      if (!ctx) return;

      const now = ctx.currentTime;

      // Two short comical cartoon horn / radio squelch chirp tones (~0.18s total)
      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.type = 'triangle';
      osc1.frequency.setValueAtTime(isAggressive ? 600 : 460, now);
      osc1.frequency.exponentialRampToValueAtTime(isAggressive ? 890 : 690, now + 0.075);
      gain1.gain.setValueAtTime(0.0001, now);
      gain1.gain.linearRampToValueAtTime(0.065, now + 0.01);
      gain1.gain.exponentialRampToValueAtTime(0.0001, now + 0.082);
      osc1.connect(gain1);
      gain1.connect(ctx.destination);
      osc1.start(now);
      osc1.stop(now + 0.088);

      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.type = 'triangle';
      osc2.frequency.setValueAtTime(isAggressive ? 760 : 540, now + 0.078);
      osc2.frequency.exponentialRampToValueAtTime(isAggressive ? 510 : 830, now + 0.172);
      gain2.gain.setValueAtTime(0.0001, now + 0.078);
      gain2.gain.linearRampToValueAtTime(0.07, now + 0.09);
      gain2.gain.exponentialRampToValueAtTime(0.0001, now + 0.178);
      osc2.connect(gain2);
      gain2.connect(ctx.destination);
      osc2.start(now + 0.078);
      osc2.stop(now + 0.182);

      // Tiny bandpass radio squelch noise burst
      if (!this._squelchBuffer && typeof ctx.createBuffer === 'function') {
        const len = Math.max(1, Math.floor(ctx.sampleRate * 0.08));
        const buf = ctx.createBuffer(1, len, ctx.sampleRate);
        const ch = buf.getChannelData(0);
        for (let i = 0; i < len; i++) {
          ch[i] = Math.random() * 2 - 1;
        }
        this._squelchBuffer = buf;
      }
      if (this._squelchBuffer) {
        const noise = ctx.createBufferSource();
        noise.buffer = this._squelchBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(isAggressive ? 2100 : 1750, now);
        bp.Q.setValueAtTime(2.6, now);
        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.0001, now);
        nGain.gain.linearRampToValueAtTime(0.032, now + 0.008);
        nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
        noise.connect(bp);
        bp.connect(nGain);
        nGain.connect(ctx.destination);
        noise.start(now);
        noise.stop(now + 0.06);
      }
    }

    playCartoonSquawk(driverId) {
      const ctx = this._ensureReadyContext();
      if (!ctx) return;

      const id = (typeof driverId === 'number' && Number.isFinite(driverId))
        ? Math.abs(Math.floor(driverId))
        : 0;
      const now = ctx.currentTime;
      const basePitch = 190 + ((id * 43) % 11) * 18;
      const syllableCount = 3 + (id % 2); // 3 or 4 syllables

      for (let i = 0; i < syllableCount; i++) {
        const t0 = now + i * 0.095;
        const dur = i === syllableCount - 1 ? 0.135 : 0.075;
        const pitchOffset = 1 + (((i + id) % 3) - 1) * 0.09;
        const fStart = basePitch * pitchOffset;
        const fPeak = fStart * 1.18;
        const fEnd = i === syllableCount - 1 ? fStart * 0.82 : fStart * 0.96;

        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(fStart, t0);
        osc.frequency.linearRampToValueAtTime(fPeak, t0 + dur * 0.35);
        osc.frequency.linearRampToValueAtTime(fEnd, t0 + dur);

        const formant = ctx.createBiquadFilter();
        formant.type = 'bandpass';
        formant.Q.setValueAtTime(4.5, t0);
        formant.frequency.setValueAtTime(560, t0);
        formant.frequency.linearRampToValueAtTime(1320, t0 + dur * 0.4);
        formant.frequency.linearRampToValueAtTime(680, t0 + dur);

        const sGain = ctx.createGain();
        sGain.gain.setValueAtTime(0.0001, t0);
        sGain.gain.linearRampToValueAtTime(0.058, t0 + 0.014);
        sGain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

        osc.connect(formant);
        formant.connect(sGain);
        sGain.connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + dur + 0.005);
      }
    }

    playAnimeGiggle() {
      if (!this.ctx) this.init();
      const ctx = this.ctx;
      if (!ctx) return false;

      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        try {
          const p = ctx.resume();
          if (p && typeof p.then === 'function') {
            p.then(() => this._scheduleAnimeGiggle(ctx)).catch(() => {});
            return true;
          }
        } catch (_) {}
      }
      this._scheduleAnimeGiggle(ctx);
      return true;
    }

    _scheduleAnimeGiggle(ctx) {
      const now = ctx.currentTime;
      // 5 bouncy high-pitched "e-he-he-he-he!" anime-girl giggle syllables
      const notes = [620, 740, 680, 810, 760];
      const step = 0.088;

      for (let i = 0; i < notes.length; i++) {
        const t0 = now + i * step;
        const dur = i === notes.length - 1 ? 0.14 : 0.072;
        const f0 = notes[i];

        // Soft vocal-fold blend (sine + triangle) for a sweet, non-harsh tone
        const oscMain = ctx.createOscillator();
        oscMain.type = 'triangle';
        oscMain.frequency.setValueAtTime(f0 * 0.92, t0);
        oscMain.frequency.exponentialRampToValueAtTime(f0 * 1.16, t0 + dur * 0.42);
        oscMain.frequency.exponentialRampToValueAtTime(f0 * 0.98, t0 + dur);

        const oscSub = ctx.createOscillator();
        oscSub.type = 'sine';
        oscSub.frequency.setValueAtTime(f0 * 2, t0);
        oscSub.frequency.exponentialRampToValueAtTime(f0 * 2.2, t0 + dur * 0.5);

        const formant = ctx.createBiquadFilter();
        formant.type = 'bandpass';
        formant.Q.setValueAtTime(2.4, t0);
        formant.frequency.setValueAtTime(1450, t0);
        formant.frequency.linearRampToValueAtTime(2250, t0 + dur * 0.45);
        formant.frequency.linearRampToValueAtTime(1650, t0 + dur);

        const gMain = ctx.createGain();
        gMain.gain.setValueAtTime(0.0001, t0);
        gMain.gain.linearRampToValueAtTime(0.18, t0 + 0.014);
        gMain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

        const gSub = ctx.createGain();
        gSub.gain.setValueAtTime(0.0001, t0);
        gSub.gain.linearRampToValueAtTime(0.055, t0 + 0.012);
        gSub.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

        oscMain.connect(formant);
        oscSub.connect(formant);
        formant.connect(gMain);
        gMain.connect(ctx.destination);
        oscSub.connect(gSub);
        gSub.connect(ctx.destination);

        oscMain.start(t0);
        oscMain.stop(t0 + dur + 0.01);
        oscSub.start(t0);
        oscSub.stop(t0 + dur + 0.01);
      }

      // Tiny bright sparkle chime at the end
      const tSpark = now + notes.length * step - 0.03;
      const sparkOsc = ctx.createOscillator();
      const sparkGain = ctx.createGain();
      sparkOsc.type = 'sine';
      sparkOsc.frequency.setValueAtTime(1568, tSpark);
      sparkOsc.frequency.exponentialRampToValueAtTime(2093, tSpark + 0.12);
      sparkGain.gain.setValueAtTime(0.0001, tSpark);
      sparkGain.gain.linearRampToValueAtTime(0.065, tSpark + 0.015);
      sparkGain.gain.exponentialRampToValueAtTime(0.0001, tSpark + 0.16);
      sparkOsc.connect(sparkGain);
      sparkGain.connect(ctx.destination);
      sparkOsc.start(tSpark);
      sparkOsc.stop(tSpark + 0.17);
    }

    playCollisionYell(yellingCar, otherCar, text, simSpeedMult = 1, force = false) {
      if (!this.enabled || (!this.channels.speech && !this.channels.sfx)) {
        return false;
      }

      const C = getConfig();
      const yellCfg = C.COLLISION_YELLS || { cooldownSec: 2.4, fastCooldownSec: 3.8 };
      const nowMs = (typeof performance !== 'undefined' && typeof performance.now === 'function')
        ? performance.now()
        : Date.now();
      const cooldownMs = (simSpeedMult >= 8 ? yellCfg.fastCooldownSec : yellCfg.cooldownSec) * 1000;

      if (!force && this._lastYellWallMs > 0 && (nowMs - this._lastYellWallMs) < cooldownMs) {
        return false;
      }

      this._lastYellWallMs = nowMs;

      const driverId = (yellingCar && typeof yellingCar.id === 'number') ? yellingCar.id : 0;
      const isAggressive = Array.isArray(yellCfg.aggressor) && yellCfg.aggressor.indexOf(text) !== -1;

      if (this.channels.sfx) {
        this.playRadioChirp(isAggressive);
      }

      if (this.channels.speech) {
        if (typeof window !== 'undefined' && window.speechSynthesis && typeof SpeechSynthesisUtterance !== 'undefined') {
          try {
            window.speechSynthesis.cancel();
            const utterance = new SpeechSynthesisUtterance(String(text || ''));
            utterance.pitch = 0.80 + ((driverId * 37) % 12) * 0.055;
            utterance.rate = 1.18 + ((driverId * 19) % 5) * 0.055;
            utterance.volume = 0.85;
            window.speechSynthesis.speak(utterance);
          } catch (_) {
            this.playCartoonSquawk(driverId);
          }
        } else {
          this.playCartoonSquawk(driverId);
        }
      }

      return true;
    }

    testCollisionYell() {
      this._ensureReadyContext();
      const C = getConfig();
      const victimLines = (C.COLLISION_YELLS && Array.isArray(C.COLLISION_YELLS.victim) && C.COLLISION_YELLS.victim.length > 0)
        ? C.COLLISION_YELLS.victim
        : ['Hey! Watch the paint!'];
      const line = victimLines[Math.floor(Math.random() * victimLines.length)];
      return this.playCollisionYell({ id: Math.floor(Math.random() * 12) }, null, line, 1, true);
    }

    update(sim, focusedCar) {
      if (!this.ctx || !this.masterGain) return;
      if (!this.enabled || !this.channels.engines) {
        this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
        return;
      }
      const now = this.ctx.currentTime;

      if (!sim.running || !focusedCar || focusedCar.status !== 'RUN') {
        const idleVol = sim.running && focusedCar && focusedCar.status === 'PIT' ? 0.008 : 0;
        this.oscSub.frequency.setTargetAtTime(44, now, 0.08);
        this.oscWarm.frequency.setTargetAtTime(88, now, 0.08);
        this.filter.frequency.setTargetAtTime(140, now, 0.08);
        this.noiseGain.gain.setTargetAtTime(0, now, 0.08);
        this.masterGain.gain.setTargetAtTime(idleVol, now, 0.08);
        return;
      }

      const speedNorm = Math.min(1.15, Math.max(0, focusedCar.speed / 260));
      const throttlePos = Math.max(0, focusedCar.throttle);
      const engineMap = focusedCar.genome && focusedCar.genome.setupGenes ? focusedCar.genome.setupGenes.engineMap : 0.5;

      // Virtual 5-speed gearbox so pitch cycles smoothly instead of whining upward
      const gearFloat = speedNorm * 4.6;
      const gearIdx = Math.min(4, Math.floor(gearFloat));
      const gearFrac = gearFloat - gearIdx; // 0..1 within current gear
      const rpmNorm = 0.35 + 0.65 * gearFrac;

      // Smooth, low-pitched purr (48–92 Hz fundamental)
      const baseFreq = 46 + rpmNorm * 38 + throttlePos * 7 + engineMap * 4;
      const cutoff = 160 + rpmNorm * 190 + throttlePos * 90;

      // Soften slightly at high fast-forward speeds (8x/16x) to avoid rapid pitch jitter
      const speedAtten = sim.speedMult >= 8 ? 0.55 : 1.0;
      const smoothTc = sim.speedMult >= 8 ? 0.14 : 0.07;
      const volume = (0.016 + speedNorm * 0.016 + throttlePos * 0.012) * speedAtten;
      const airNoise = (0.004 + speedNorm * 0.012) * speedAtten;

      this.oscSub.frequency.setTargetAtTime(baseFreq, now, smoothTc);
      this.oscWarm.frequency.setTargetAtTime(baseFreq * 1.5, now, smoothTc); // warm fifth interval
      this.filter.frequency.setTargetAtTime(cutoff, now, smoothTc);
      this.noiseFilter.frequency.setTargetAtTime(180 + speedNorm * 320, now, smoothTc);
      this.noiseGain.gain.setTargetAtTime(airNoise, now, smoothTc);
      this.masterGain.gain.setTargetAtTime(Math.min(0.045, volume), now, smoothTc);
    }
  }

  global.NeuroAudio = { EngineAudio };
})(typeof window !== 'undefined' ? window : globalThis);
