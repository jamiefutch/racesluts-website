// ============================================================================
// Simulation Manager: Practice 1 & 2, Qualifying, 100-Lap Races, Weather,
// Track Evolution, Drivers, 2-Compound Rule, Podium & VFX State
// ============================================================================
(function (global) {
  'use strict';

  const C = global.NeuroConfig;
  const { SeededPRNG, hashSeed } = global.NeuroPRNG;
  const { generateTrack } = global.NeuroTrack;
  const GA = global.NeuroGA;
  const Physics = global.NeuroPhysics;

  class Simulation {
    constructor(seedInput) {
      this.mutationRate = C.DEFAULT_MUTATION_RATE;
      this.targetCarLaps = C.TARGET_CAR_LAPS;
      this.speedMult = 1;
      this.running = false;
      this.focusedCarId = null; // null = auto-follow leader
      this.autoDirector = true;

      // VFX buffers
      this.skidMarks = [];
      this.sparks = [];
      this.smokePuffs = [];
      this.yellBubbles = [];
      this.onCollisionYell = null;
      this._lastYellSimTick = -9999;
      this.tickerEvents = [];
      this.bannerText = '';
      this.bannerTimer = 0;

      // Wave 3: Championship Season, Team Principal Pit-Wall Orders, HoF, Ghost, Trace, Director & Predictions
      this.season = {
        active: false,
        seasonType: 'mixed',
        seasonTypeName: '',
        round: 0,
        totalRounds: C.SEASON_ROUNDS,
        baseSeed: 0,
        profileName: '',
        profiles: null,
        constructorPoints: new Array(6).fill(0),
        driverPoints: new Array(12).fill(0),
        atrBonus: [1, 1, 1, 1, 1, 1],
        history: []
      };
      this.principalTeamId = null;
      this.teamOrders = Array.from({ length: 6 }, () => ({
        boxNow: false,
        paceMode: 'BALANCED',
        compoundOverride: null,
        mutMult: 1.0
      }));
      this.hallOfFame = this.loadHallOfFame();
      this._hofCounter = 1;
      this.ghostLap = null;
      this.carLapBuffers = Array.from({ length: 12 }, () => []);
      this.raceTrace = [];
      this.decreeWearMult = 1.0;
      this.targetWetness = null;
      this.prediction = { teamId: null };
      this.predictionStats = { correct: 0, total: 0, streak: 0 };

      this.initWithTrack(generateTrack(seedInput || Date.now()));
    }

    initWithTrack(track, opts = {}) {
      if (!opts.keepSeason && this.season) {
        this.season = {
          active: false,
          seasonType: 'mixed',
          seasonTypeName: '',
          round: 0,
          totalRounds: C.SEASON_ROUNDS,
          baseSeed: 0,
          profileName: '',
          profiles: null,
          constructorPoints: new Array(6).fill(0),
          driverPoints: new Array(12).fill(0),
          atrBonus: [1, 1, 1, 1, 1, 1],
          history: []
        };
      }
      this.track = track;
      if (this.track) {
        this.track.refLapSec = this.track.trackLength / (0.80 * C.BASE_MAX_SPEED);
      }
      this.prng = new SeededPRNG(track.seed ^ 0x9e3779b9);

      // Dynamic race time limit (§9b) & practice heat limit
      if (!Number.isFinite(this.targetCarLaps)) {
        this.targetCarLaps = C.TARGET_CAR_LAPS;
      }
      this.raceTimeLimit = this.computeDefaultRaceTimeLimit();
      this.practiceHeatLimit = Math.max(30, Math.min(45, Math.round(this.track.refLapSec * 5)));
      this.gaStats = Array.from({ length: 6 }, () => ({
        evals: 0,
        bestFitness: 0,
        crashRate: 0,
        meanSpeed: 0,
        diversity: 0,
        history: []
      }));

      // Nominate 3 of the 4 dry compounds for this track/weekend
      const allocIdx = this.prng.int(0, C.DRY_ALLOCATIONS.length - 1);
      this.offeredDryCompounds = C.DRY_ALLOCATIONS[allocIdx].slice();

      // Session state: 'PRACTICE_1' -> 'PRACTICE_2' -> 'QUALI_Q1' -> 'QUALI_Q2' -> 'QUALI_Q3' -> 'RACE'
      this.phase = 'PRACTICE_1';
      this.practiceGen = 1;
      this.raceGen = 0;
      this.sessionRemainingSec = C.PRACTICE_1_WALL_SEC;
      this.sessionTimerExpired = false;
      this.hasScoredPracticeHeat = false;
      this.isRace1AfterQuali = false;
      this.parcFermeLocked = false;
      this.qualiEliminated = new Set();
      this.qualiLockedGrid = [];
      this.qualiGridOrder = null;
      this.battleForecast = null;
      this.autoDirectorCarId = null;
      this.autoDirectorHoldTimer = 0;
      this._usedWallClock = false;

      // Evolution history for live graph
      this.evoHistory = [];

      // Track heatmaps (persist across generations, reset on track change / full restart)
      this.heatmaps = {
        cols: C.HEATMAP_COLS,
        rows: C.HEATMAP_ROWS,
        crashGrid: new Float32Array(C.HEATMAP_COLS * C.HEATMAP_ROWS),
        lineGrid: new Float32Array(C.HEATMAP_COLS * C.HEATMAP_ROWS),
        crashMax: 1,
        lineMax: 1
      };

      // Mini-sector timing records (reset on track change)
      this.miniSectorAllTime = new Float64Array(C.NUM_MINI_SECTORS).fill(Infinity);
      this.carMiniSectorStatus = Array.from({ length: 12 }, () => new Array(C.NUM_MINI_SECTORS).fill(0));
      this.carMiniSectorBest = Array.from({ length: 12 }, () => new Float64Array(C.NUM_MINI_SECTORS).fill(Infinity));

      // Rivalry matrix (6x6 symmetric scores, reset on track change)
      this.rivalryMatrix = Array.from({ length: 6 }, () => new Float64Array(6));

      // Safety Car / VSC state
      this.safetyCarState = 'NONE';
      this.safetyCarLapsLeft = 0;
      this.safetyCarLeaderStartLaps = 0;
      this.safetyCarElapsedSec = 0;
      this.scCooldownTimer = 0;

      // Weather & Track Evolution state
      this.weatherId = 'DRY';
      this.wetness = 0;
      this.targetWetness = null;
      this.decreeWearMult = 1.0;
      this.raceHadWetConditions = false;
      this.weatherChangeTick = null;
      this.nextWeatherId = null;
      this.weatherForecast = null;
      this.totalSessionLaps = 0;
      this.trackEvolution = 0; // 0..1

      // Wave 3 per-track telemetry buffers
      this.ghostLap = null;
      this.carLapBuffers = Array.from({ length: 12 }, () => []);
      this.raceTrace = [];
      this.contactPairs = new Map();

      // Podium state (populated at end of each Race)
      this.podium = null;

      // Stratified pairwise-separated team traits (§4a, >=0.02 separation)
      const engines = this.prng.shuffle([0.95, 0.97, 0.99, 1.01, 1.03, 1.05]);
      const aeros = this.prng.shuffle([0.92, 0.952, 0.984, 1.016, 1.048, 1.08]);
      const tireSens = this.prng.shuffle([0.92, 0.952, 0.984, 1.016, 1.048, 1.08]);

      this.teams = C.TEAMS.map((t, idx) => {
        const driverDefs = C.DRIVERS[idx] || [
          { name: `${t.name} #1`, code: `${t.short}1`, personalityKey: 'SMOOTH' },
          { name: `${t.name} #2`, code: `${t.short}2`, personalityKey: 'AGGRESSIVE' }
        ];
        const drivers = driverDefs.map((d, ci) => {
          const p = C.DRIVER_PERSONALITIES[d.personalityKey] || C.DRIVER_PERSONALITIES.SMOOTH;
          return {
            id: t.id * 2 + ci,
            teamId: t.id,
            carIdx: ci,
            name: d.name,
            code: d.code,
            personalityKey: d.personalityKey,
            personality: p.label,
            description: p.desc,
            traits: p,
            bestLapSec: null,
            bestQualiLapSec: null,
            totalLaps: (opts.driverStats && opts.driverStats[idx] && opts.driverStats[idx][ci]) ? opts.driverStats[idx][ci].totalLaps : 0,
            podiums: (opts.driverStats && opts.driverStats[idx] && opts.driverStats[idx][ci]) ? opts.driverStats[idx][ci].podiums : 0,
            wins: (opts.driverStats && opts.driverStats[idx] && opts.driverStats[idx][ci]) ? opts.driverStats[idx][ci].wins : 0
          };
        });

        const atrMult = (this.season && this.season.active && this.season.atrBonus)
          ? (this.season.atrBonus[idx] || 1.0)
          : 1.0;
        const pool = (opts.transferredPools && Array.isArray(opts.transferredPools[idx]))
          ? GA.preparePoolForTransfer(opts.transferredPools[idx], this.prng, atrMult, this.offeredDryCompounds)
          : GA.createInitialPool(this.prng, C.POOL_SIZE, this.offeredDryCompounds);

        return {
          id: t.id,
          name: t.name,
          color: t.color,
          accent: t.accent,
          short: t.short,
          drivers,
          traits: {
            engine: engines[idx],
            aero: aeros[idx],
            tireSens: tireSens[idx]
          },
          pool,
          best100LapSec: null,
          bestSingleLapSec: null,
          lastQualiBestScore: 0,
          lastRaceBestScore: 0,
          cars: [],
          spawnedChallenger: false,
          finishTick: null,
          finishSec: null,
          stagnantGens: 0,
          bestQualiPeak: -Infinity,
          bestRacePeak: -Infinity
        };
      });

      this.gridOrderTeamIds = this.prng.shuffle([0, 1, 2, 3, 4, 5]);
      this.tickerEvents = [];
      this.bannerText = '';
      this.bannerTimer = 0;
      this.allTimeBest100 = null;
      this.allTimeBestLap = null;
      this.prevLeaderTeamId = null;

      const compNames = this.offeredDryCompounds.map((id) => C.COMPOUNDS[id].short).join('/');
      const trackLabel = track.presetName || 'Track';
      const bankNote = track.maxBankingDeg > 0 ? `, max ${Math.round(track.maxBankingDeg)}° bank` : '';
      this.pushTicker('#38bdf8', `${trackLabel} ready (${track.direction}, ${Math.round(track.trackLength)}px${bankNote}). Dry allocation: ${compNames}. Practice 1 begins.`);
      this.initWeatherForSession();
      this.setupHeatOrRace();
    }

    computeDefaultRaceTimeLimit() {
      const refLap = this.track.trackLength / (0.80 * C.BASE_MAX_SPEED);
      const stops = Math.max(1, Math.ceil(this.targetCarLaps / 15) - 1);
      const estPitLoss = (C.PIT_STATIONARY_SEC !== undefined)
        ? (C.PIT_STATIONARY_SEC + C.PIT_FUEL_SEC * 0.6) * (refLap / 7) + C.PIT_LANE_LOSS_FRAC * refLap
        : (C.PIT_BASE_SEC + C.PIT_FUEL_SEC * 0.6);
      return Math.max(60, Math.round(1.35 * (this.targetCarLaps * refLap + stops * estPitLoss)));
    }

    setTargetCarLaps(laps) {
      const minLaps = C.MIN_TARGET_CAR_LAPS || 5;
      const maxLaps = C.MAX_TARGET_CAR_LAPS || 250;
      const parsed = Math.round(Number(laps));
      if (!Number.isFinite(parsed)) return this.targetCarLaps;
      const clamped = Math.max(minLaps, Math.min(maxLaps, parsed));
      if (clamped === this.targetCarLaps) return this.targetCarLaps;

      this.targetCarLaps = clamped;
      this.allTimeBest100 = null;
      if (this.teams) {
        for (const t of this.teams) t.best100LapSec = null;
      }
      this.raceTimeLimit = this.computeDefaultRaceTimeLimit();
      this.pushTicker('#38bdf8', `🏁 RACE DIRECTOR: Race distance set to ${clamped} laps (per car)`);
      return this.targetCarLaps;
    }

    setTargetTeamLaps(laps) {
      return this.setTargetCarLaps(laps);
    }

    initWeatherForSession() {
      // Practice & Qualifying are mostly dry/cool/hot with occasional wet; Races can change mid-race (never snow)
      const profile = this.getCurrentSeasonProfile();
      const bias = (profile && profile.weatherBias && C.WEATHER_TYPES[profile.weatherBias])
        ? profile.weatherBias
        : null;
      const r = this.prng.next();
      const useBias = bias ? (this.prng.next() < 0.65) : false;

      if (this.phase === 'PRACTICE_1') {
        this.weatherId = useBias ? bias : (r < 0.25 ? 'COOL' : r < 0.75 ? 'DRY' : 'HOT');
        this.weatherChangeTick = null;
        this.nextWeatherId = null;
      } else if (this.phase === 'PRACTICE_2') {
        this.weatherId = useBias ? bias : (r < 0.20 ? 'WET' : r < 0.45 ? 'COOL' : r < 0.80 ? 'DRY' : 'HOT');
        this.weatherChangeTick = null;
        this.nextWeatherId = null;
      } else if (this.isQualiPhase()) {
        this.weatherId = useBias ? bias : (r < 0.15 ? 'WET' : r < 0.45 ? 'COOL' : r < 0.80 ? 'DRY' : 'HOT');
        this.weatherChangeTick = null;
        this.nextWeatherId = null;
      } else {
        // RACE: varied weather with ~45% chance of a mid-race weather change (Dry->Wet, Wet->Dry, Cool->Hot, etc.)
        if (useBias) this.weatherId = bias;
        else if (r < 0.20) this.weatherId = 'WET';
        else if (r < 0.45) this.weatherId = 'COOL';
        else if (r < 0.78) this.weatherId = 'DRY';
        else this.weatherId = 'HOT';

        if (this.prng.next() < 0.48) {
          const minTick = Math.round(this.raceTimeLimit * 0.20 * 60);
          const maxTick = Math.round(this.raceTimeLimit * 0.65 * 60);
          this.weatherChangeTick = this.prng.int(minTick, Math.max(minTick + 60, maxTick));
          if (this.weatherId === 'WET') {
            this.nextWeatherId = this.prng.next() < 0.5 ? 'COOL' : 'DRY';
          } else {
            // Dry/Cool/Hot can turn Wet or shift temperature
            const c = this.prng.next();
            if (c < 0.60) this.nextWeatherId = 'WET';
            else if (this.weatherId === 'HOT') this.nextWeatherId = 'COOL';
            else this.nextWeatherId = 'HOT';
          }
        } else {
          this.weatherChangeTick = null;
          this.nextWeatherId = null;
        }
      }

      const w = C.WEATHER_TYPES[this.weatherId] || C.WEATHER_TYPES.DRY;
      this.targetWetness = w.targetWetness;
      this.wetness = w.targetWetness;
      this.raceHadWetConditions = this.wetness >= 0.30;
      this.weatherForecast = null;
    }

    updateWeatherForecast() {
      if (this.phase === 'RACE' && this.weatherChangeTick !== null && this.nextWeatherId) {
        const etaSec = (this.weatherChangeTick - this.simTick) / 60;
        if (etaSec > 0 && etaSec <= C.WEATHER_FORECAST_LEAD_SEC) {
          this.weatherForecast = { nextWeather: this.nextWeatherId, etaSec };
          return;
        }
      }
      this.weatherForecast = null;
    }

    getMaxCarLaps() {
      let maxLaps = 0;
      for (let i = 0; i < this.cars.length; i++) {
        const total = this.cars[i].laps + this.cars[i].lapProgress;
        if (total > maxLaps) maxLaps = total;
      }
      return maxLaps;
    }

    deploySafetyCar(mode = 'SC') {
      const scMode = mode === 'VSC' ? 'VSC' : 'SC';
      this.safetyCarState = scMode;
      this.safetyCarLapsLeft = scMode === 'SC' ? C.SC_DURATION_LAPS : C.VSC_DURATION_LAPS;
      this.safetyCarLeaderStartLaps = this.getMaxCarLaps();
      this.safetyCarElapsedSec = 0;
      if (scMode === 'SC') {
        this.pushTicker('#fbbf24', '⚠️ SAFETY CAR DEPLOYED! Pack neutralised.');
      } else {
        this.pushTicker('#fbbf24', '⚠️ VIRTUAL SAFETY CAR! Pit window open!');
      }
    }

    recordHeatmapPoint(gridName, x, y, amount = 1) {
      if (!this.heatmaps) return;
      const cols = this.heatmaps.cols;
      const rows = this.heatmaps.rows;
      const col = Math.max(0, Math.min(cols - 1, Math.floor((x / C.CANVAS_WIDTH) * cols)));
      const row = Math.max(0, Math.min(rows - 1, Math.floor((y / C.CANVAS_HEIGHT) * rows)));
      const idx = row * cols + col;
      if (gridName === 'crashGrid' || gridName === 'crash') {
        const val = (this.heatmaps.crashGrid[idx] += amount);
        if (val > this.heatmaps.crashMax) this.heatmaps.crashMax = val;
      } else if (gridName === 'lineGrid' || gridName === 'line') {
        const val = (this.heatmaps.lineGrid[idx] += amount);
        if (val > this.heatmaps.lineMax) this.heatmaps.lineMax = val;
      }
    }

    handleMiniSector(car, sectorIdx, secTime) {
      if (sectorIdx < 0 || sectorIdx >= C.NUM_MINI_SECTORS) return;
      if (typeof secTime !== 'number' || !Number.isFinite(secTime) || secTime < 0.08 || secTime > 15) return;
      const carId = car.id;
      if (carId < 0 || carId >= 12) return;

      let status = 1; // 1 = yellow
      if (secTime < this.miniSectorAllTime[sectorIdx]) {
        this.miniSectorAllTime[sectorIdx] = secTime;
        this.carMiniSectorBest[carId][sectorIdx] = secTime;
        status = 3; // 3 = purple
      } else if (secTime < this.carMiniSectorBest[carId][sectorIdx]) {
        this.carMiniSectorBest[carId][sectorIdx] = secTime;
        status = 2; // 2 = green
      }
      this.carMiniSectorStatus[carId][sectorIdx] = status;
    }

    addRivalry(teamA, teamB, amount) {
      if (teamA === null || teamA === undefined || teamB === null || teamB === undefined) return;
      if (teamA === teamB || teamA < 0 || teamA >= 6 || teamB < 0 || teamB >= 6) return;
      this.rivalryMatrix[teamA][teamB] += amount;
      this.rivalryMatrix[teamB][teamA] += amount;
    }

    getTopRivalry() {
      let bestScore = 0;
      let bestA = -1;
      let bestB = -1;
      for (let a = 0; a < 6; a++) {
        for (let b = a + 1; b < 6; b++) {
          const s = this.rivalryMatrix[a][b];
          if (s > bestScore) {
            bestScore = s;
            bestA = a;
            bestB = b;
          }
        }
      }
      if (bestScore >= 4 && bestA !== -1) {
        return { teamA: bestA, teamB: bestB, score: bestScore };
      }
      return null;
    }

    isQualiPhase(phase = this.phase) {
      return phase === 'QUALI_Q1' || phase === 'QUALI_Q2' || phase === 'QUALI_Q3' || phase === 'QUALIFYING';
    }

    setAutoDirector(flag) {
      this.autoDirector = Boolean(flag);
      if (!this.autoDirector) {
        this.autoDirectorCarId = null;
        this.autoDirectorHoldTimer = 0;
      }
    }

    getWeatherObj() {
      return C.WEATHER_TYPES[this.weatherId] || C.WEATHER_TYPES.DRY;
    }

    getTrackGripMult() {
      // Track surface rubbers in as laps grow (+12% max); rain dampens rubber benefit
      return 1.0 + C.TRACK_EVO_MAX_GRIP_BONUS * this.trackEvolution * (1 - 0.75 * this.wetness);
    }

    pushTicker(color, text) {
      const timeStr = `${(this.simTick / 60).toFixed(1)}s`;
      this.tickerEvents.unshift({ color, text, timeStr });
      if (this.tickerEvents.length > 18) this.tickerEvents.length = 18;
    }

    showBanner(text, durationSec = 5.0) {
      this.bannerText = text;
      this.bannerTimer = durationSec;
    }

    setupHeatOrRace() {
      this.simTick = 0;
      this.heatTick = 0;
      this.raceWinner = null;
      this.raceWinnerCar = null;
      this.chequeredFlag = false;
      this.chequeredTick = null;
      this.finishCount = 0;
      this.raceEnded = false;
      this.podium = null;
      this.prevLeaderTeamId = null;
      this.safetyCarState = 'NONE';
      this.safetyCarLapsLeft = 0;
      this.safetyCarLeaderStartLaps = 0;
      this.safetyCarElapsedSec = 0;
      this.scCooldownTimer = 0;
      this.weatherForecast = null;
      this.battleForecast = null;
      this.autoDirectorCarId = null;
      this.autoDirectorHoldTimer = 0;
      for (let i = 0; i < this.carMiniSectorStatus.length; i++) {
        this.carMiniSectorStatus[i].fill(0);
      }
      this.skidMarks = [];
      this.sparks = [];
      this.smokePuffs = [];
      this.yellBubbles = [];
      this._lastYellSimTick = -9999;
      this.carLapBuffers = Array.from({ length: 12 }, () => []);
      if (this.contactPairs) this.contactPairs.clear();
      else this.contactPairs = new Map();
      if (this.teamOrders) {
        for (let i = 0; i < this.teamOrders.length; i++) {
          this.teamOrders[i].boxNow = false;
        }
      }

      if (this.phase === 'RACE') {
        // Fresh track evolution & race trace at the start of each Race
        this.raceTrace = [];
        this.totalSessionLaps = 0;
        this.trackEvolution = 0;
        this.initWeatherForSession();
        this.updateWeatherForecast();
        const w = this.getWeatherObj();
        const ruleNote = this.raceHadWetConditions ? 'Wet race (2-dry-compound rule waived)' : 'Dry race (2 dry compounds required)';
        this.pushTicker('#38bdf8', `Race ${this.raceGen} Weather: ${w.icon} ${w.label} ${w.tempC}°C — ${ruleNote}`);
      }

      const slotByCarId = new Array(12);
      const useQualiGrid =
        this.phase === 'RACE' &&
        this.raceGen === 1 &&
        Array.isArray(this.qualiGridOrder) &&
        this.qualiGridOrder.length === 12;

      if (useQualiGrid) {
        for (let pos = 0; pos < 12; pos++) {
          const cid = this.qualiGridOrder[pos];
          if (cid !== null && cid !== undefined) {
            slotByCarId[cid] = this.track.gridSlots[pos];
          }
        }
      } else if (this.isQualiPhase() && this.qualiEliminated && this.qualiEliminated.size > 0) {
        let activePos = 0;
        let outIdx = 0;
        const sf = this.track.startFinish;
        const nx = -Math.sin(sf.angle);
        const ny = Math.cos(sf.angle);
        for (let r = 0; r < this.gridOrderTeamIds.length; r++) {
          const tid = this.gridOrderTeamIds[r];
          for (let ci = 0; ci < 2; ci++) {
            const cid = tid * 2 + ci;
            if (this.qualiEliminated.has(cid)) {
              slotByCarId[cid] = {
                x: sf.x - nx * (this.track.trackWidth * 0.34) - Math.cos(sf.angle) * (outIdx * 14),
                y: sf.y - ny * (this.track.trackWidth * 0.34) - Math.sin(sf.angle) * (outIdx * 14),
                angle: sf.angle
              };
              outIdx += 1;
            } else {
              slotByCarId[cid] = this.track.gridSlots[activePos++];
            }
          }
        }
      } else {
        for (let r = 0; r < this.gridOrderTeamIds.length; r++) {
          const tid = this.gridOrderTeamIds[r];
          slotByCarId[tid * 2 + 0] = this.track.gridSlots[r * 2];
          slotByCarId[tid * 2 + 1] = this.track.gridSlots[r * 2 + 1];
        }
      }

      const gaPhase = this.isQualiPhase() ? 'QUALIFYING' : this.phase;
      this.cars = [];
      for (const team of this.teams) {
        team.cars = [];
        team.finishTick = null;
        team.finishSec = null;
        const order = this.teamOrders && this.teamOrders[team.id];
        const mutMult = order ? order.mutMult : 1.0;
        const atrMult = (this.season && this.season.active && this.season.atrBonus)
          ? (this.season.atrBonus[team.id] || 1.0)
          : 1.0;
        const sel = GA.selectPairForTeam(
          team,
          gaPhase,
          this.isRace1AfterQuali,
          this.prng,
          this.mutationRate * mutMult * atrMult,
          this.offeredDryCompounds,
          this.parcFermeLocked
        );
        team.spawnedChallenger = sel.spawnedChallenger;
        team.spawnedCount = sel.spawnedCount !== undefined ? sel.spawnedCount : (sel.spawnedChallenger ? 1 : 0);

        for (let ci = 0; ci < 2; ci++) {
          const cid = team.id * 2 + ci;
          const slot = slotByCarId[cid] || this.track.gridSlots[cid];
          const jitter = {
            engine: this.prng.range(0.98, 1.02),
            aero: this.prng.range(0.98, 1.02),
            tireSens: this.prng.range(0.98, 1.02)
          };
          const driver = team.drivers[ci];
          const genome = sel.genomes[ci];
          // Start on Wet tires if track is currently wet; in quali use softest offered dry + low fuel
          const isQuali = this.isQualiPhase();
          const softestDry = Array.isArray(this.offeredDryCompounds) && this.offeredDryCompounds.length
            ? Math.min(...this.offeredDryCompounds)
            : genome.setupGenes.tireCompound;
          const startComp = this.wetness >= 0.40
            ? C.WET_COMPOUND_ID
            : (isQuali ? softestDry : genome.setupGenes.tireCompound);
          const car = Physics.createCar(team, ci, genome, slot, jitter, driver, startComp);
          const slotIdx = this.track.gridSlots.indexOf(slot);
          car.gridPos = (slotIdx >= 0 ? slotIdx : cid) + 1;
          if (isQuali) {
            car.fuel = C.QUALI_FUEL;
          }
          if (isQuali && this.qualiEliminated && this.qualiEliminated.has(car.id)) {
            car.status = 'OUT';
            car.speed = 0;
          }
          team.cars.push(car);
          this.cars.push(car);
        }
      }

      // Stagger release order for time-attack qualifying (WP7)
      if (this.isQualiPhase()) {
        const slotIndexByCarId = new Map();
        for (let cid = 0; cid < 12; cid++) {
          const sl = slotByCarId[cid];
          const idx = sl ? this.track.gridSlots.indexOf(sl) : cid;
          slotIndexByCarId.set(cid, idx >= 0 ? idx : cid);
        }
        const activeQuali = this.cars
          .filter((c) => c.status !== 'OUT')
          .sort((a, b) => (slotIndexByCarId.get(a.id) ?? a.id) - (slotIndexByCarId.get(b.id) ?? b.id));
        for (let k = 0; k < activeQuali.length; k++) {
          activeQuali[k].releaseTick = k * C.QUALI_STAGGER_TICKS;
        }
      }

      // Deterministic car order by id for collision resolution
      this.cars.sort((a, b) => a.id - b.id);
    }

    discardUnfinishedChallengers() {
      for (let t = 0; t < this.teams.length; t++) {
        const team = this.teams[t];
        while (team.pool.length > C.POOL_SIZE) {
          team.pool.pop();
        }
        team.spawnedChallenger = false;
        team.spawnedCount = 0;
      }
    }

    rankQualiCars(carsList) {
      return carsList.slice().sort((a, b) => {
        const aHasLap = a.bestLapSec !== null && a.bestLapSec !== undefined;
        const bHasLap = b.bestLapSec !== null && b.bestLapSec !== undefined;
        if (aHasLap && bHasLap) {
          if (a.bestLapSec !== b.bestLapSec) return a.bestLapSec - b.bestLapSec;
          const a2 = (a.lapHistory && a.lapHistory.length >= 2) ? a.lapHistory.slice().sort((x, y) => x - y)[1] : Infinity;
          const b2 = (b.lapHistory && b.lapHistory.length >= 2) ? b.lapHistory.slice().sort((x, y) => x - y)[1] : Infinity;
          if (a2 !== b2) return a2 - b2;
        } else if (aHasLap !== bHasLap) {
          return aHasLap ? -1 : 1;
        }
        const distA = (a.laps || 0) + (a.lapProgress || 0);
        const distB = (b.laps || 0) + (b.lapProgress || 0);
        if (distB !== distA) return distB - distA;
        const fitA = a.genome && a.genome.qualiFitness !== null ? a.genome.qualiFitness : -Infinity;
        const fitB = b.genome && b.genome.qualiFitness !== null ? b.genome.qualiFitness : -Infinity;
        if (fitB !== fitA) return fitB - fitA;
        return a.id - b.id;
      });
    }

    lockQualiKnockoutRound(roundPhase) {
      if (!Array.isArray(this.qualiLockedGrid) || this.qualiLockedGrid.length !== 12) {
        this.qualiLockedGrid = new Array(12).fill(null);
      }
      if (roundPhase === 'QUALI_Q1') {
        const ranked = this.rankQualiCars(this.cars);
        const knockedOut = ranked.slice(8, 12);
        for (let k = 0; k < knockedOut.length; k++) {
          this.qualiLockedGrid[8 + k] = knockedOut[k].id;
          this.qualiEliminated.add(knockedOut[k].id);
        }
        const names = knockedOut.map((c) => c.driverCode).join(', ');
        this.pushTicker('#f97316', `Q1 Knockouts (P9–P12): ${names}`);
        return ranked;
      }
      if (roundPhase === 'QUALI_Q2') {
        const active = this.cars.filter((c) => !this.qualiEliminated.has(c.id));
        const ranked = this.rankQualiCars(active);
        const knockedOut = ranked.slice(4, 8);
        for (let k = 0; k < knockedOut.length; k++) {
          this.qualiLockedGrid[4 + k] = knockedOut[k].id;
          this.qualiEliminated.add(knockedOut[k].id);
        }
        const names = knockedOut.map((c) => c.driverCode).join(', ');
        this.pushTicker('#f97316', `Q2 Knockouts (P5–P8): ${names}`);
        return ranked;
      }
      if (roundPhase === 'QUALI_Q3') {
        const active = this.cars.filter((c) => !this.qualiEliminated.has(c.id));
        const ranked = this.rankQualiCars(active);
        for (let k = 0; k < Math.min(4, ranked.length); k++) {
          this.qualiLockedGrid[k] = ranked[k].id;
        }
        this.qualiGridOrder = this.qualiLockedGrid.slice();
        if (ranked[0]) {
          const lapNote = ranked[0].bestLapSec !== null ? ` (${ranked[0].bestLapSec.toFixed(2)}s)` : '';
          this.pushTicker('#fde047', `🏁 POLE POSITION: ${ranked[0].driverCode} (${ranked[0].teamName})${lapNote}!`);
        }
        return ranked;
      }
      return [];
    }

    transitionToPractice2(immediateSkip) {
      if (this.phase !== 'PRACTICE_1') return;
      if (immediateSkip) this.discardUnfinishedChallengers();
      this.phase = 'PRACTICE_2';
      this.parcFermeLocked = false;
      this.sessionRemainingSec = C.PRACTICE_2_WALL_SEC;
      this.sessionTimerExpired = false;
      this.initWeatherForSession();
      const w = this.getWeatherObj();
      this.pushTicker('#38bdf8', `Practice 1 Complete → Practice 2 (3:30) · ${w.icon} ${w.label} ${w.tempC}°C · Live Traffic (racecraft training)`);
      this.showBanner('PRACTICE 2 (3:30) — FINAL TRAINING · LIVE TRAFFIC', 4.5);
      this.setupHeatOrRace();
    }

    transitionToQualiQ1(immediateSkip) {
      if (this.phase !== 'PRACTICE_1' && this.phase !== 'PRACTICE_2') return;
      if (immediateSkip) this.discardUnfinishedChallengers();
      this.phase = 'QUALI_Q1';
      this.parcFermeLocked = true;
      this.qualiEliminated = new Set();
      this.qualiLockedGrid = new Array(12).fill(null);
      this.qualiGridOrder = null;
      this.sessionRemainingSec = C.QUALI_Q1_WALL_SEC;
      this.sessionTimerExpired = false;
      this.initWeatherForSession();
      const w = this.getWeatherObj();
      this.pushTicker('#fbbf24', `Practice Complete → Q1 Knockout (12 cars → 8 advance, ${C.QUALI_Q1_WALL_SEC}s) · ${w.icon} ${w.label} ${w.tempC}°C · Parc Fermé Locked`);
      this.showBanner('QUALIFYING Q1 (1:00) — BOTTOM 4 ELIMINATED', 4.5);
      this.setupHeatOrRace();
    }

    transitionToQualifying(immediateSkip) {
      this.transitionToQualiQ1(immediateSkip);
    }

    transitionToQualiQ2(immediateSkip) {
      if (this.phase !== 'QUALI_Q1') return;
      if (immediateSkip) {
        this.discardUnfinishedChallengers();
        this.lockQualiKnockoutRound('QUALI_Q1');
      }
      this.phase = 'QUALI_Q2';
      this.parcFermeLocked = true;
      this.sessionRemainingSec = C.QUALI_Q2_WALL_SEC;
      this.sessionTimerExpired = false;
      this.pushTicker('#fbbf24', `Q1 Complete → Q2 Knockout (8 cars → 4 advance, ${C.QUALI_Q2_WALL_SEC}s)`);
      this.showBanner('QUALIFYING Q2 (0:50) — TOP 8 BATTLE FOR Q3', 4.5);
      this.setupHeatOrRace();
    }

    transitionToQualiQ3(immediateSkip) {
      if (this.phase !== 'QUALI_Q2') return;
      if (immediateSkip) {
        this.discardUnfinishedChallengers();
        this.lockQualiKnockoutRound('QUALI_Q2');
      }
      this.phase = 'QUALI_Q3';
      this.parcFermeLocked = true;
      this.sessionRemainingSec = C.QUALI_Q3_WALL_SEC;
      this.sessionTimerExpired = false;
      this.pushTicker('#fbbf24', `Q2 Complete → Q3 Pole Shootout (Top 4, ${C.QUALI_Q3_WALL_SEC}s)`);
      this.showBanner('QUALIFYING Q3 (0:45) — POLE SHOOTOUT', 4.5);
      this.setupHeatOrRace();
    }

    transitionToRace1(immediateSkip) {
      if (this.phase === 'RACE') return;
      if (immediateSkip) this.discardUnfinishedChallengers();

      // Determine Race 1 starting grid from Q1/Q2/Q3 knockout results (or Practice if Quali skipped)
      if (this.phase === 'QUALI_Q3') {
        if (immediateSkip) {
          this.lockQualiKnockoutRound('QUALI_Q3');
        }
        const allEvaluated = this.teams.every((t) => !t.pool.some(GA.isUnevaluated));
        this.isRace1AfterQuali = allEvaluated;
      } else if (this.phase === 'QUALI_Q1' || this.phase === 'QUALI_Q2') {
        if (!Array.isArray(this.qualiLockedGrid) || this.qualiLockedGrid.length !== 12) {
          this.qualiLockedGrid = new Array(12).fill(null);
        }
        const remaining = this.cars.filter((c) => !this.qualiEliminated.has(c.id));
        const rankedRem = this.rankQualiCars(remaining);
        for (let k = 0; k < rankedRem.length; k++) {
          this.qualiLockedGrid[k] = rankedRem[k].id;
        }
        this.qualiGridOrder = this.qualiLockedGrid.slice();
        const allEvaluated = this.teams.every((t) => !t.pool.some(GA.isUnevaluated));
        this.isRace1AfterQuali = allEvaluated;
      } else {
        this.qualiGridOrder = null;
        this.qualiLockedGrid = [];
        this.qualiEliminated.clear();
        if (!this.hasScoredPracticeHeat) {
          this.gridOrderTeamIds = this.prng.shuffle([0, 1, 2, 3, 4, 5]);
          this.isRace1AfterQuali = false;
        } else {
          const ranked = this.teams.slice().sort((a, b) => {
            GA.sortPoolByQuali(a.pool);
            GA.sortPoolByQuali(b.pool);
            const fa = a.pool[0].qualiFitness ?? -Infinity;
            const fb = b.pool[0].qualiFitness ?? -Infinity;
            if (fb !== fa) return fb - fa;
            const la = a.pool[0].bestLapSec ?? Infinity;
            const lb = b.pool[0].bestLapSec ?? Infinity;
            return la - lb;
          });
          this.gridOrderTeamIds = ranked.map((t) => t.id);
          const allEvaluated = this.teams.every((t) => !t.pool.some(GA.isUnevaluated));
          this.isRace1AfterQuali = allEvaluated;
        }
      }

      if (Array.isArray(this.qualiGridOrder) && this.qualiGridOrder.length === 12) {
        const seenTeams = [];
        for (let pos = 0; pos < 12; pos++) {
          const cid = this.qualiGridOrder[pos];
          if (cid === null || cid === undefined) continue;
          const tid = Math.floor(cid / 2);
          if (!seenTeams.includes(tid)) seenTeams.push(tid);
        }
        if (seenTeams.length === this.teams.length) {
          this.gridOrderTeamIds = seenTeams;
        }
      }

      this.phase = 'RACE';
      this.raceGen = 1;
      this.parcFermeLocked = true;
      this.sessionRemainingSec = 0;
      this.sessionTimerExpired = false;

      for (const team of this.teams) {
        team.stagnantGens = 0;
      }

      this.pushTicker('#4ade80', `Qualifying Complete → Race 1 (${this.targetCarLaps} Laps)! Grid & Parc Fermé locked.`);
      this.showBanner(`QUALIFYING COMPLETE → RACE 1 (${this.targetCarLaps} LAPS)`, 5.5);
      this.setupHeatOrRace();
    }

    skipCurrentSession() {
      if (this.phase === 'PRACTICE_1') {
        this.transitionToPractice2(true);
      } else if (this.phase === 'PRACTICE_2') {
        this.transitionToQualiQ1(true);
      } else if (this.phase === 'QUALI_Q1') {
        this.transitionToQualiQ2(true);
      } else if (this.phase === 'QUALI_Q2') {
        this.transitionToQualiQ3(true);
      } else if (this.phase === 'QUALI_Q3' || this.phase === 'QUALIFYING') {
        this.transitionToRace1(true);
      }
    }

    skipToRace() {
      this.transitionToRace1(true);
    }

    turboTrain(generations = 5) {
      if (this.raceEnded) return 0;
      const gens = Math.max(1, Math.floor(generations || 1));
      const inPractice = this.phase === 'PRACTICE_1' || this.phase === 'PRACTICE_2';
      const targetHeats = inPractice ? gens : 1;
      const maxTicks = Math.min(18000, gens * 2800);
      const startEvoLen = this.evoHistory.length;
      const prevRunning = this.running;

      this.running = true;
      try {
        for (let t = 0; t < maxTicks; t++) {
          if (this.raceEnded) break;
          if (this.isQualiPhase()) {
            this.stepWallClock(C.DT);
            if (this.phase === 'RACE') {
              // Transitioned to Race 1 at end of Q3; stop after finishing Quali
              break;
            }
          } else if (this.phase === 'RACE') {
            this.stepWallClock(C.DT);
          }
          this.stepTick();
          const heatsDone = this.evoHistory.length - startEvoLen;
          if (heatsDone >= targetHeats) break;
          if (inPractice && this.phase !== 'PRACTICE_1' && this.phase !== 'PRACTICE_2') break;
        }
      } finally {
        if (!this.raceEnded) {
          this.running = prevRunning;
        }
      }

      const actualGens = this.evoHistory.length - startEvoLen;
      const n = actualGens > 0 ? actualGens : 1;
      this.pushTicker('#38bdf8', `⚡ Turbo-Trained +${n} generations!`);
      return actualGens;
    }

    restartSimulation() {
      this.initWithTrack(this.track);
    }

    stepWallClock(dtWall) {
      if (!this.running) return;
      this._usedWallClock = true;
      if (this.autoDirectorHoldTimer > 0) {
        this.autoDirectorHoldTimer = Math.max(0, this.autoDirectorHoldTimer - dtWall);
      }
      if (this.bannerTimer > 0) {
        this.bannerTimer = Math.max(0, this.bannerTimer - dtWall);
        if (this.bannerTimer === 0) this.bannerText = '';
      }
      if (this.phase !== 'RACE' && !this.sessionTimerExpired) {
        this.sessionRemainingSec = Math.max(0, this.sessionRemainingSec - dtWall);
        if (this.sessionRemainingSec <= 0) {
          this.sessionTimerExpired = true;
          if (this.isQualiPhase()) {
            // Qualifying round ends immediately when its clock hits 0:00
            this.concludeHeatOrRace(false);
          } else {
            const label = this.phase === 'PRACTICE_1' ? 'Practice 1' : 'Practice 2';
            this.pushTicker('#fbbf24', `${label} clock 0:00 — finishing current heat...`);
          }
        }
      }

      // Fade VFX slightly
      for (let i = this.sparks.length - 1; i >= 0; i--) {
        this.sparks[i].life -= dtWall * 3.5;
        this.sparks[i].x += this.sparks[i].vx * dtWall;
        this.sparks[i].y += this.sparks[i].vy * dtWall;
        if (this.sparks[i].life <= 0) this.sparks.splice(i, 1);
      }
      for (let i = this.smokePuffs.length - 1; i >= 0; i--) {
        this.smokePuffs[i].life -= dtWall * 1.1;
        this.smokePuffs[i].r += dtWall * 12;
        if (this.smokePuffs[i].life <= 0) this.smokePuffs.splice(i, 1);
      }
      for (let i = this.yellBubbles.length - 1; i >= 0; i--) {
        this.yellBubbles[i].life -= dtWall;
        if (this.yellBubbles[i].life <= 0) this.yellBubbles.splice(i, 1);
      }
    }

    triggerCollisionYell(faultCar, victimCar) {
      if (!faultCar || !victimCar || !C.COLLISION_YELLS) return;
      if (this.simTick - this._lastYellSimTick < 90) return;
      this._lastYellSimTick = this.simTick;

      const victimYells = this.prng.next() < 0.65;
      const yeller = victimYells ? victimCar : faultCar;
      const other = victimYells ? faultCar : victimCar;
      const lines = victimYells ? C.COLLISION_YELLS.victim : C.COLLISION_YELLS.aggressor;
      if (!lines || lines.length === 0) return;

      const line = lines[this.prng.int(0, lines.length - 1)];
      this.yellBubbles.push({
        carId: yeller.id,
        x: yeller.x,
        y: yeller.y,
        code: yeller.driverCode,
        text: line,
        color: yeller.teamColor,
        life: 2.4,
        maxLife: 2.4
      });
      if (this.yellBubbles.length > 4) {
        this.yellBubbles.shift();
      }
      if (typeof this.onCollisionYell === 'function') {
        this.onCollisionYell(yeller, other, line);
      }
    }

    stepWeatherAndTrack() {
      // Check scheduled mid-race weather change
      if (this.phase === 'RACE' && this.weatherChangeTick !== null && this.simTick >= this.weatherChangeTick) {
        this.weatherId = this.nextWeatherId;
        this.weatherChangeTick = null;
        this.nextWeatherId = null;
        this.weatherForecast = null;
        const w = this.getWeatherObj();
        this.targetWetness = w.targetWetness;
        this.pushTicker('#38bdf8', `Weather Change! Now ${w.icon} ${w.label} (${w.tempC}°C)`);
        this.showBanner(`WEATHER UPDATE: ${w.label.toUpperCase()} (${w.tempC}°C)`, 4.0);
      } else {
        this.updateWeatherForecast();
      }

      const w = this.getWeatherObj();
      const targetWet = (this.targetWetness !== null && this.targetWetness !== undefined)
        ? this.targetWetness
        : w.targetWetness;
      const rate = 0.05 * C.DT; // ~20s smooth transition between dry and wet
      if (this.wetness < targetWet) {
        this.wetness = Math.min(targetWet, this.wetness + rate);
      } else if (this.wetness > targetWet) {
        this.wetness = Math.max(targetWet, this.wetness - rate);
      }

      if (this.phase === 'RACE' && this.wetness >= 0.30 && !this.raceHadWetConditions) {
        this.raceHadWetConditions = true;
        this.pushTicker('#38bdf8', 'Wet conditions declared — mandatory 2-dry-compound rule waived!');
      }

      // Rain washes away laid rubber on the track surface
      if (this.wetness > 0.35 && this.trackEvolution > 0) {
        this.trackEvolution = Math.max(0, this.trackEvolution - 0.03 * C.DT);
      }
    }

    stepTick() {
      if (!this.running) return;

      this.stepWeatherAndTrack();
      const w = this.getWeatherObj();
      const env = {
        wetness: this.wetness,
        weatherGripMult: w.gripMult,
        weatherWearMult: w.wearMult * (this.decreeWearMult || 1.0),
        trackGripMult: this.getTrackGripMult(),
        safetyCarState: this.safetyCarState,
        ambientTempC: w.tempC,
        startHoldTicks: this.phase === 'RACE' ? C.START_LIGHTS_TICKS : 0,
        ghostTraffic: this.isQualiPhase() || this.phase === 'PRACTICE_1'
      };

      const callbacks = {
        onLapCrossed: (car) => this.handleLapCrossed(car),
        onMiniSector: (car, sectorIdx, secTime) => this.handleMiniSector(car, sectorIdx, secTime),
        onPitExit: (car) => {
          this.pushTicker(car.teamColor, `${car.driverCode} (${car.teamName}) exits pit (${C.COMPOUNDS[car.tireCompound].name})`);
        },
        onWallRestart: (car, cx, cy) => {
          this.smokePuffs.push({ x: cx, y: cy, r: 6, life: 1.0, color: '#f87171' });
          this.recordHeatmapPoint('crashGrid', cx, cy, 1);
          if (this.carLapBuffers && this.carLapBuffers[car.id]) {
            this.carLapBuffers[car.id] = [];
          }
        },
        onWallScrape: (car, cx, cy) => {
          this.smokePuffs.push({ x: cx, y: cy, r: 5, life: 0.8, color: '#f59e0b' });
          if (this.sparks.length < 80) {
            for (let k = 0; k < 3; k++) {
              const ang = this.prng.range(0, Math.PI * 2);
              const spd = this.prng.range(25, 85);
              this.sparks.push({ x: cx, y: cy, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd, life: 1.0 });
            }
          }
          this.pushTicker('#f59e0b', `${car.driverCode} touches the wall (+${C.WALL_TIME_PENALTY_SEC}s)`);
        },
        onMechRestart: (car) => {
          this.smokePuffs.push({ x: car.x, y: car.y, r: 6, life: 1.0, color: '#94a3b8' });
          if (this.carLapBuffers && this.carLapBuffers[car.id]) {
            this.carLapBuffers[car.id] = [];
          }
        },
        onRetire: (car, reason) => {
          this.smokePuffs.push({ x: car.x, y: car.y, r: 6, life: 1.0, color: reason === 'WALL' ? '#f87171' : '#94a3b8' });
          if (reason === 'DRY') {
            this.pushTicker(car.teamColor, `${car.driverCode} (${car.teamName}) out of fuel!`);
          } else if (reason === 'WALL') {
            this.recordHeatmapPoint('crashGrid', car.x, car.y, 1);
            this.pushTicker(car.teamColor, `${car.driverCode} (${car.teamName}) crashed into wall`);
            if (this.phase === 'RACE' && this.safetyCarState === 'NONE' && this.scCooldownTimer <= 0) {
              if (this.prng.next() < C.SC_TRIGGER_PROB) {
                const mode = this.prng.next() < 0.5 ? 'SC' : 'VSC';
                this.deploySafetyCar(mode);
              }
            }
          } else if (reason === 'MECH') {
            this.pushTicker(car.teamColor, `${car.driverCode} (${car.teamName}) retired — Mechanical issue`);
          }
          if ((reason === 'MECH' || reason === 'DRY') && this.phase === 'RACE' && this.safetyCarState === 'NONE' && this.scCooldownTimer <= 0) {
            if (this.prng.next() < C.SC_TRIGGER_MECH) {
              this.deploySafetyCar('VSC');
            }
          }
        },
        onSkid: (car) => {
          if (this.skidMarks.length > 900) this.skidMarks.shift();
          this.skidMarks.push({
            x: car.x - Math.cos(car.angle) * 5,
            y: car.y - Math.sin(car.angle) * 5,
            angle: car.angle,
            alpha: 0.42
          });
        }
      };

      // Safety Car pack-bunching speed caps (WP5)
      if (this.safetyCarState === 'SC' && this.track && this.track.trackLength > 0) {
        const running = this.cars
          .filter((c) => c.status === 'RUN')
          .sort((a, b) => (b.laps + b.lapProgress) - (a.laps + a.lapProgress));
        const baseScCap = C.BASE_MAX_SPEED * C.SC_SPEED_CAP_RATIO;
        const tLen = this.track.trackLength;
        for (let i = 0; i < running.length; i++) {
          const c = running[i];
          if (i === 0) {
            c.scSpeedCap = baseScCap;
          } else {
            const ahead = running[i - 1];
            const gapPx = ((ahead.laps + ahead.lapProgress) - (c.laps + c.lapProgress)) * tLen;
            if (gapPx > C.SC_CATCHUP_GAP) {
              c.scSpeedCap = baseScCap * 1.25;
            } else if (gapPx < C.SC_GAP_PX) {
              c.scSpeedCap = Math.max(20, ahead.speed * (gapPx / C.SC_GAP_PX));
            } else {
              c.scSpeedCap = baseScCap;
            }
          }
        }
      } else {
        for (let i = 0; i < this.cars.length; i++) {
          this.cars[i].scSpeedCap = Infinity;
        }
      }

      const allowPracticeRestart = this.phase === 'PRACTICE_1' || this.phase === 'PRACTICE_2';
      for (let i = 0; i < this.cars.length; i++) {
        const car = this.cars[i];
        if (car.status === 'OUT') continue;
        const order = this.teamOrders && this.teamOrders[car.teamId];
        car.paceMode = order ? order.paceMode : 'BALANCED';
        Physics.stepCar(car, this.track, this.cars, this.simTick, this.heatTick, callbacks, allowPracticeRestart, env);
      }

      Physics.resolveCarCollisions(
        this.cars,
        this.simTick,
        this.heatTick,
        this.contactPairs,
        (sx, sy) => {
          this.recordHeatmapPoint('crashGrid', sx, sy, 1);
          if (this.sparks.length < 80) {
            for (let k = 0; k < 3; k++) {
              const ang = this.prng.range(0, Math.PI * 2);
              const spd = this.prng.range(25, 85);
              this.sparks.push({ x: sx, y: sy, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd, life: 1.0 });
            }
          }
        },
        (faultCar, otherCar) => {
          if (otherCar && faultCar.teamId !== otherCar.teamId) {
            this.addRivalry(faultCar.teamId, otherCar.teamId, 2.0);
          }
          this.pushTicker('#f59e0b', `${faultCar.driverCode} (${faultCar.teamName}): 2s Drive-Through Penalty (collision)`);
        },
        (faultCar, victimCar, vc) => {
          this.triggerCollisionYell(faultCar, victimCar);
          if (vc > 120 && this.phase === 'RACE' && this.safetyCarState === 'NONE' && this.scCooldownTimer <= 0) {
            if (this.prng.next() < C.SC_TRIGGER_CRASHCONTACT) {
              this.deploySafetyCar('VSC');
            }
          }
        },
        env
      );

      // Ensure car-car separation never leaves a running car overlapping a wall
      if (!allowPracticeRestart && this.track && this.track.spatialGrid) {
        const grid = this.track.spatialGrid;
        for (let i = 0; i < this.cars.length; i++) {
          const c = this.cars[i];
          if (c.status !== 'RUN') continue;
          let hit = grid.wallContact(c.x, c.y, C.CAR_RADIUS);
          for (let iter = 0; iter < 2 && hit; iter++) {
            c.x += hit.nx * (hit.pen + 0.5);
            c.y += hit.ny * (hit.pen + 0.5);
            hit = grid.wallContact(c.x, c.y, C.CAR_RADIUS);
          }
        }
      }

      this.simTick += 1;
      this.heatTick += 1;

      
      
      
      if (this.phase === 'RACE' && this.simTick % 30 === 0) {
        const ordered = this.cars.slice().sort(
          (a, b) => ((b.laps + b.lapProgress) - (a.laps + a.lapProgress)) || (a.id - b.id)
        );
        for (let i = 0; i < ordered.length; i++) {
          const c = ordered[i];
          const pos = i + 1;
          if (c.prevRacePos && pos < c.prevRacePos && c.status === 'RUN' &&
              c.pitRemainingSec <= 0 && c.pitGhostSec <= 0) {
            c.overtakes = (c.overtakes || 0) + 1;
          }
          c.prevRacePos = pos;
        }
      }
      if (!this._usedWallClock && this.autoDirectorHoldTimer > 0) {
        this.autoDirectorHoldTimer = Math.max(0, this.autoDirectorHoldTimer - C.DT);
      }

      if (this.simTick % 15 === 0) {
        this.updateBattleForecast();
      }

      // Sample active non-pitting racing lines into heatmap every 6 sim ticks
      if (this.simTick % 6 === 0) {
        for (let i = 0; i < this.cars.length; i++) {
          const c = this.cars[i];
          if (c.status === 'RUN') {
            this.recordHeatmapPoint('lineGrid', c.x, c.y, 1);
          }
        }
      }

      // Record ghost lap buffers every 3 ticks for active cars on a flying lap
      if (this.simTick % 3 === 0 && this.carLapBuffers) {
        for (let i = 0; i < this.cars.length; i++) {
          const c = this.cars[i];
          if (c.status === 'RUN' && c.startedLap && this.carLapBuffers[c.id] && this.carLapBuffers[c.id].length < 2000) {
            this.carLapBuffers[c.id].push({ x: c.x, y: c.y, angle: c.angle });
          }
        }
      }

      // Record Race Trace every 120 ticks (2s) during RACE
      if (this.phase === 'RACE' && this.simTick % 120 === 0 && this.raceTrace.length < 400) {
        this.raceTrace.push({
          t: this.simTick / 60,
          teamLaps: this.teams.map((t) => {
            const c0 = t.cars[0];
            const c1 = t.cars[1];
            return (c0 ? c0.laps + c0.lapProgress : 0) + (c1 ? c1.laps + c1.lapProgress : 0);
          })
        });
      }

      // Safety Car / VSC cooldown & green-flag resolution, plus lead changes in Race phase
      if (this.phase === 'RACE') {
        if (this.scCooldownTimer > 0) {
          this.scCooldownTimer = Math.max(0, this.scCooldownTimer - C.DT);
        }
        if (this.safetyCarState !== 'NONE') {
          this.safetyCarElapsedSec += C.DT;
          if (this.getMaxCarLaps() >= this.safetyCarLeaderStartLaps + this.safetyCarLapsLeft || this.safetyCarElapsedSec > C.SC_MAX_ELAPSED_SEC) {
            this.safetyCarState = 'NONE';
            this.safetyCarLapsLeft = 0;
            this.safetyCarElapsedSec = 0;
            this.scCooldownTimer = C.SC_COOLDOWN_SEC;
            for (let i = 0; i < this.cars.length; i++) {
              this.cars[i].scSpeedCap = Infinity;
            }
            this.pushTicker('#4ade80', '🟢 GREEN FLAG! Restart — Racing resumes!');
          }
        }
      }

      if (this.phase === 'RACE' && this.simTick % 30 === 0) {
        const standings = this.getTeamStandings();
        const leader = standings[0];
        if (leader && leader.totalLaps > 0 && this.prevLeaderTeamId !== null && leader.team.id !== this.prevLeaderTeamId) {
          this.pushTicker(leader.team.color, `${leader.team.name} take the lead!`);
          this.addRivalry(this.prevLeaderTeamId, leader.team.id, 1.5);
        }
        if (leader) this.prevLeaderTeamId = leader.team.id;
      }

      // Check heat/race end conditions
      const allRetired = this.cars.every((c) => Physics.isRetired(c) || c.status === 'OUT');
      const chequeredTimedOut = this.phase === 'RACE' && this.chequeredFlag && this.chequeredTick !== null &&
        (this.simTick - this.chequeredTick) > (C.CHEQUERED_MAX_EXTRA_SEC * 60);
      const simSec = this.simTick / 60;

      if (this.phase === 'PRACTICE_1' || this.phase === 'PRACTICE_2') {
        if (allRetired || simSec >= this.practiceHeatLimit) {
          this.concludeHeatOrRace(false);
        }
      } else if (this.isQualiPhase()) {
        if (allRetired || this.sessionTimerExpired) {
          this.concludeHeatOrRace(false);
        }
      } else if (allRetired || chequeredTimedOut || simSec >= this.raceTimeLimit) {
        this.concludeHeatOrRace(true);
      }
    }

    updateBattleForecast() {
      if (this.heatTick < C.LAUNCH_CONTROL_TICKS || !this.track || !this.track.trackLength) {
        this.battleForecast = null;
        if (this.autoDirectorHoldTimer <= 0) this.autoDirectorCarId = null;
        return;
      }

      let bestBattle = null;
      let bestGap = Infinity;

      for (let i = 0; i < this.cars.length; i++) {
        const chaser = this.cars[i];
        if (chaser.status !== 'RUN') continue;
        const progChaser = chaser.laps + chaser.lapProgress;

        for (let j = 0; j < this.cars.length; j++) {
          if (i === j) continue;
          const defender = this.cars[j];
          if (defender.status !== 'RUN' || defender.teamId === chaser.teamId) continue;

          const progDef = defender.laps + defender.lapProgress;
          const progDelta = progDef - progChaser;
          if (progDelta <= 0 || progDelta > 0.35) continue;

          const distPx = progDelta * this.track.trackLength;
          const refSpeed = Math.max(120, (chaser.speed + defender.speed) * 0.5);
          const gapSec = distPx / refSpeed;
          if (gapSec > 1.2) continue;

          if (gapSec < bestGap) {
            bestGap = gapSec;
            const speedDelta = chaser.speed - defender.speed;
            const closingRate = Number((speedDelta / refSpeed).toFixed(2));
            const ersDelta = (chaser.ersEnergy || 0) - (defender.ersEnergy || 0);
            const slip = chaser.slipstreamFactor || 0;
            const tireLifeDelta = (1 - chaser.tireWear) - (1 - defender.tireWear);

            const clampVal = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
            const rawProb =
              44 +
              clampVal(speedDelta / 35, -1, 1) * 22 +
              clampVal(ersDelta, -1, 1) * 16 +
              slip * 15 +
              clampVal(tireLifeDelta, -1, 1) * 20 +
              ((1.2 - gapSec) / 1.2) * 8;

            bestBattle = {
              chaserId: chaser.id,
              defenderId: defender.id,
              chaserCode: chaser.driverCode,
              defenderCode: defender.driverCode,
              chaserColor: chaser.teamColor,
              defenderColor: defender.teamColor,
              gapSec: Math.round(gapSec * 1000) / 1000,
              closingRate,
              overtakeProb: Math.round(clampVal(rawProb, 15, 92))
            };
          }
        }
      }

      this.battleForecast = bestBattle;

      // Smoothly latch Auto-Director onto chaser for at least 3s when a close battle (<0.9s) occurs
      if (this.autoDirector && this.focusedCarId === null) {
        let holdCar = null;
        if (this.autoDirectorHoldTimer > 0 && this.autoDirectorCarId !== null) {
          holdCar = this.cars.find((c) => c.id === this.autoDirectorCarId);
          if (!holdCar || (holdCar.status !== 'RUN' && holdCar.status !== 'PIT')) {
            this.autoDirectorHoldTimer = 0;
            this.autoDirectorCarId = null;
            holdCar = null;
          }
        }
        if (!holdCar) {
          if (bestBattle && bestBattle.gapSec < 0.9) {
            this.autoDirectorCarId = bestBattle.chaserId;
            this.autoDirectorHoldTimer = 3.0;
          } else {
            this.autoDirectorCarId = null;
          }
        }
      } else {
        this.autoDirectorCarId = null;
        this.autoDirectorHoldTimer = 0;
      }
    }

    choosePitCompound(car) {
      const sg = car.genome.setupGenes;
      // Wet conditions: switch to Wet tires
      if (this.wetness >= 0.42) {
        return C.WET_COMPOUND_ID;
      }
      // Dry conditions: in a dry RACE, enforce F1 mandatory 2-dry-compound rule
      if (this.phase === 'RACE' && !this.raceHadWetConditions) {
        if (car.dryCompoundsUsed.size < 2) {
          return car.dryCompoundsUsed.has(sg.tireCompound) ? sg.secondCompound : sg.tireCompound;
        }
      }
      return sg.tireCompound;
    }

    finishCar(car) {
      if (car.finishTick !== null) return;
      const holdTicks = this.phase === 'RACE' ? C.START_LIGHTS_TICKS : 0;
      car.finishTick = this.simTick;
      car.finishSec = Math.max(0, (this.simTick - holdTicks) / 60);
      car.finishRank = ++this.finishCount;
      car.status = 'FIN';
      car.speed = 0;
      this.pushTicker(car.teamColor, `🏁 ${car.driverCode} (${car.teamName}) finishes P${car.finishRank} (${car.laps}L)`);
    }

    handleLapCrossed(car) {
      const team = this.teams[car.teamId];
      const driver = car.driver;

      // Track evolution: rubber builds up on dry/damp asphalt as laps accumulate
      this.totalSessionLaps += 1;
      if (this.wetness < 0.35) {
        this.trackEvolution = Math.min(1, this.trackEvolution + 1 / C.TRACK_EVO_FULL_LAPS);
      }

      if (driver) {
        driver.totalLaps += 1;
        if (car.bestLapSec !== null) {
          if (driver.bestLapSec === null || car.bestLapSec < driver.bestLapSec) {
            driver.bestLapSec = car.bestLapSec;
          }
          if (this.isQualiPhase() && (driver.bestQualiLapSec === null || car.bestLapSec < driver.bestQualiLapSec)) {
            driver.bestQualiLapSec = car.bestLapSec;
          }
        }
      }

      if (car.bestLapSec !== null) {
        if (team.bestSingleLapSec === null || car.bestLapSec < team.bestSingleLapSec) {
          team.bestSingleLapSec = car.bestLapSec;
        }
        if (this.allTimeBestLap === null || car.bestLapSec < this.allTimeBestLap.sec) {
          this.allTimeBestLap = {
            teamName: team.name,
            driverName: driver ? driver.name : team.name,
            color: team.color,
            sec: car.bestLapSec
          };
          const buf = this.carLapBuffers && this.carLapBuffers[car.id];
          if (buf && buf.length > 0) {
            this.ghostLap = {
              frames: buf.map((f) => ({ x: f.x, y: f.y, angle: f.angle })),
              lapSec: car.bestLapSec,
              teamColor: team.color,
              driverCode: car.driverCode
            };
          }
        }
      }
      if (this.carLapBuffers && this.carLapBuffers[car.id]) {
        this.carLapBuffers[car.id] = [];
      }

      // Individual-car chequered flag finish in RACE phase
      if (this.phase === 'RACE') {
        if (!this.chequeredFlag && car.laps >= this.targetCarLaps) {
          this.chequeredFlag = true;
          this.chequeredTick = this.simTick;
          this.finishCar(car);
          this.raceWinner = team;
          this.raceWinnerCar = car;
          if (team.finishTick === null) {
            team.finishTick = car.finishTick;
            team.finishSec = car.finishSec;
          }
          const isRecord = team.best100LapSec === null || car.finishSec < team.best100LapSec;
          if (isRecord) {
            team.best100LapSec = car.finishSec;
            if (this.allTimeBest100 === null || car.finishSec < this.allTimeBest100.sec) {
              this.allTimeBest100 = { teamName: team.name, driverCode: car.driverCode, color: team.color, sec: car.finishSec };
              this.pushTicker('#fde047', `New ${this.targetCarLaps}L Record: ${car.driverCode} (${team.name}) ${car.finishSec.toFixed(2)}s!`);
            }
          }
          this.showBanner(`🏁 ${car.driverName.toUpperCase()} (${team.name.toUpperCase()}) WINS RACE ${this.raceGen} — ${this.targetCarLaps} LAPS IN ${car.finishSec.toFixed(2)}s!`, 6.5);
          this.pushTicker(team.color, `🏆 ${car.driverCode} (${team.name}) wins Race ${this.raceGen} (${car.finishSec.toFixed(2)}s)!`);
          return;
        } else if (this.chequeredFlag && car.finishTick === null) {
          this.finishCar(car);
          if (car.laps >= this.targetCarLaps && (team.best100LapSec === null || car.finishSec < team.best100LapSec)) {
            team.best100LapSec = car.finishSec;
          }
          return;
        }
      }

      // Drive-through & Pit-stop checks skipped during time-attack Qualifying (WP7)
      if (this.isQualiPhase()) return;

      // Drive-through penalty check on S/F crossing under own power (takes precedence; no tire/fuel service)
      if (!car.skipPitThisTick && car.status === 'RUN' && car.fuel > 0 && car.driveThroughPending) {
        Physics.enterDriveThrough(car, this.track);
        this.pushTicker('#f59e0b', `${car.driverCode} (${car.teamName}) serves drive-through penalty`);
        return;
      }

      // Pit-stop check on S/F crossing under own power
      if (!car.skipPitThisTick && car.status === 'RUN' && car.fuel > 0) {
        const sg = car.genome.setupGenes;
        const currentComp = C.COMPOUNDS[car.tireCompound] || C.COMPOUNDS[2];
        const needsWetSwitch = this.wetness >= 0.42 && !currentComp.isWet;
        const needsDrySwitch = this.wetness <= 0.18 && currentComp.isWet;
        const needsMandatorySecondDry =
          this.phase === 'RACE' &&
          !this.raceHadWetConditions &&
          car.dryCompoundsUsed.size < 2 &&
          car.laps >= Math.max(4, Math.floor(this.targetCarLaps * 0.50));
        const opportunisticScPit =
          this.safetyCarState !== 'NONE' &&
          (car.tireWear >= sg.pitTireThreshold * 0.65 || car.fuel <= sg.pitFuelThreshold * 1.6);
        const order = this.teamOrders && this.teamOrders[car.teamId];
        const teamOrderBox = Boolean(order && order.boxNow);

        if (
          car.tireWear >= sg.pitTireThreshold ||
          car.fuel <= sg.pitFuelThreshold ||
          needsWetSwitch ||
          needsDrySwitch ||
          needsMandatorySecondDry ||
          opportunisticScPit ||
          teamOrderBox
        ) {
          const hasOverride =
            teamOrderBox &&
            order.compoundOverride !== null &&
            order.compoundOverride !== undefined &&
            Boolean(C.COMPOUNDS[order.compoundOverride]);
          const nextComp = hasOverride ? order.compoundOverride : this.choosePitCompound(car);
          if (teamOrderBox) {
            order.boxNow = false;
          }
          Physics.enterPitBox(car, this.track, nextComp, this.cars);
          const reason = teamOrderBox
            ? `on Pit-Wall Order (${C.COMPOUNDS[nextComp].name})`
            : needsWetSwitch
              ? 'for Wets'
              : needsDrySwitch
                ? 'for Slicks'
                : opportunisticScPit
                  ? `under ${this.safetyCarState} (${C.COMPOUNDS[nextComp].name})`
                  : `(${C.COMPOUNDS[nextComp].name})`;
          this.pushTicker(car.teamColor, `${car.driverCode} (${car.teamName}) pits ${reason}`);
        }
      }
    }

    concludeHeatOrRace(pauseForPodium = false) {
      const rawScores = new Array(this.teams.length).fill(0);
      const isQualiOrPractice = this.phase !== 'RACE';
      const gaPhase = this.isQualiPhase() ? 'QUALIFYING' : this.phase;
      const classification = !isQualiOrPractice ? this.getRaceClassification() : null;
      if (classification) {
        for (const row of classification) {
          row.car.classRank = row.rank;
          row.car.lapsDown = row.lapsDown;
        }
      }

      for (let i = 0; i < this.teams.length; i++) {
        const team = this.teams[i];
        let bestThisHeat = -Infinity;
        let activeCarsInHeat = 0;

        for (const car of team.cars) {
          if (car.status === 'OUT') continue;
          activeCarsInHeat += 1;
          if (this.isQualiPhase()) {
            // WP7: Qualifying is time-attack only; do not pollute practice fitness
            if (car.bestLapSec !== null) {
              const prevQ = car.genome.qualiLapSec ?? Infinity;
              car.genome.qualiLapSec = Math.min(prevQ, car.bestLapSec);
            }
            const score = car.bestLapSec !== null ? Math.max(0, 5000 - car.bestLapSec * 50) : (car.lapProgress * 100);
            if (score > bestThisHeat) bestThisHeat = score;
          } else if (isQualiOrPractice) {
            if (car.quarterSpeedSum && car.quarterSpeedCount) {
              car.genome.behavior = [0, 1, 2, 3].map((q) =>
                car.quarterSpeedCount[q] > 0 ? (car.quarterSpeedSum[q] / car.quarterSpeedCount[q]) / C.BASE_MAX_SPEED : 0
              );
            }
            const score = GA.computeQualifyingFitness(car, this.targetCarLaps, this.track);
            GA.recordFitness(car.genome, gaPhase, score);
            if (score > bestThisHeat) bestThisHeat = score;
          } else {
            const score = GA.computeRaceFitness(car, this.raceTimeLimit);
            GA.recordFitness(car.genome, gaPhase, score);
            if (score > bestThisHeat) bestThisHeat = score;
          }
        }

        if (activeCarsInHeat === 0) {
          bestThisHeat = isQualiOrPractice ? (team.lastQualiBestScore || 0) : (team.lastRaceBestScore || 0);
        }

        GA.finalizeTeamHeat(team, gaPhase, team.spawnedCount !== undefined ? team.spawnedCount : team.spawnedChallenger);
        if (this.gaStats && this.gaStats[i]) {
          const st = this.gaStats[i];
          let teamSpeedSum = 0;
          let teamSpeedSamples = 0;
          let crashes = 0;
          for (const car of team.cars) {
            if (car.status === 'OUT') continue;
            st.evals += 1;
            teamSpeedSum += car.speedSum || 0;
            teamSpeedSamples += car.speedSamples || 0;
            if ((car.wallHits || 0) > 0 || car.status === 'WALL') crashes += 1;
          }
          const heatCrashRate = activeCarsInHeat > 0 ? crashes / activeCarsInHeat : 0;
          st.crashRate = st.evals <= 2 ? heatCrashRate : st.crashRate * 0.75 + heatCrashRate * 0.25;
          st.meanSpeed = teamSpeedSamples > 0 ? teamSpeedSum / teamSpeedSamples : 0;
          const topG = team.pool[0];
          st.bestFitness = topG ? (this.phase === 'RACE' ? (topG.raceFitness ?? topG.qualiFitness ?? 0) : (topG.qualiFitness ?? 0)) : 0;
          st.diversity = GA.computePoolDiversity ? GA.computePoolDiversity(team.pool) : 0;
          st.history.push({ crashRate: st.crashRate, diversity: st.diversity });
          if (st.history.length > 60) st.history.shift();
        }
        if (this.phase === 'PRACTICE_1' || this.phase === 'PRACTICE_2') {
          if (bestThisHeat > team.bestQualiPeak + 10) {
            team.bestQualiPeak = bestThisHeat;
            team.stagnantGens = 0;
          } else {
            team.stagnantGens += 1;
          }
        } else if (this.phase === 'RACE') {
          if (bestThisHeat > team.bestRacePeak + 100) {
            team.bestRacePeak = bestThisHeat;
            team.stagnantGens = 0;
          } else {
            team.stagnantGens += 1;
          }
        }
        rawScores[i] = bestThisHeat;
        if (isQualiOrPractice) {
          team.lastQualiBestScore = bestThisHeat;
        } else {
          team.lastRaceBestScore = bestThisHeat;
        }
      }

      const histPhase = this.phase === 'RACE' ? 'RACE' : 'QUALIFYING';
      const histLabel =
        this.phase === 'PRACTICE_1' ? `P1.${this.practiceGen}` :
        this.phase === 'PRACTICE_2' ? `P2.${this.practiceGen}` :
        this.phase === 'QUALI_Q1' ? 'Q1' :
        this.phase === 'QUALI_Q2' ? 'Q2' :
        this.phase === 'QUALI_Q3' ? 'Q3' :
        this.phase === 'QUALIFYING' ? 'Q' : `R${this.raceGen}`;

      this.evoHistory.push({
        phase: histPhase,
        label: histLabel,
        rawScores
      });

      if (this.phase === 'PRACTICE_1') {
        this.hasScoredPracticeHeat = true;
        if (this.sessionTimerExpired) {
          this.transitionToPractice2(false);
          return;
        }
        this.practiceGen += 1;
        const ranked = this.teams.slice().sort((a, b) => (b.pool[0].qualiFitness ?? -Infinity) - (a.pool[0].qualiFitness ?? -Infinity));
        this.gridOrderTeamIds = ranked.map((t) => t.id);
        this.setupHeatOrRace();
      } else if (this.phase === 'PRACTICE_2') {
        this.hasScoredPracticeHeat = true;
        if (this.sessionTimerExpired) {
          this.transitionToQualiQ1(false);
          return;
        }
        this.practiceGen += 1;
        const ranked = this.teams.slice().sort((a, b) => (b.pool[0].qualiFitness ?? -Infinity) - (a.pool[0].qualiFitness ?? -Infinity));
        this.gridOrderTeamIds = ranked.map((t) => t.id);
        this.setupHeatOrRace();
      } else if (this.phase === 'QUALI_Q1') {
        this.hasScoredPracticeHeat = true;
        this.lockQualiKnockoutRound('QUALI_Q1');
        this.transitionToQualiQ2(false);
      } else if (this.phase === 'QUALI_Q2') {
        this.hasScoredPracticeHeat = true;
        this.lockQualiKnockoutRound('QUALI_Q2');
        this.transitionToQualiQ3(false);
      } else if (this.phase === 'QUALI_Q3' || this.phase === 'QUALIFYING') {
        this.hasScoredPracticeHeat = true;
        if (this.phase === 'QUALI_Q3') {
          this.lockQualiKnockoutRound('QUALI_Q3');
        }
        this.transitionToRace1(false);
      } else {
        this.isRace1AfterQuali = false;
        this.parcFermeLocked = false;
        const standings = this.getTeamStandings();
        if (standings.length >= 2) {
          this.addRivalry(standings[0].team.id, standings[1].team.id, 3.0);
        }
        this.gridOrderTeamIds = standings.map((s) => s.team.id);

        // Evaluate Micro-Prediction
        if (this.prediction && this.prediction.teamId !== null && standings[0]) {
          this.predictionStats.total += 1;
          const won = standings[0].team.id === this.prediction.teamId;
          if (won) {
            this.predictionStats.correct += 1;
            this.predictionStats.streak += 1;
            this.pushTicker('#4ade80', `🎯 Prediction HIT! ${standings[0].team.name} won! (Streak: ${this.predictionStats.streak})`);
          } else {
            this.predictionStats.streak = 0;
            const pickedTeam = this.teams[this.prediction.teamId];
            this.pushTicker('#f87171', `🎯 Prediction missed (picked ${pickedTeam ? pickedTeam.name : '?'}, ${standings[0].team.name} won).`);
          }
          this.prediction.teamId = null;
        }

        // Archive Race Winner into Hall of Fame
        if (this.raceWinner) {
          this.archiveRaceWinnerToHoF(this.raceWinner, standings);
        }

        // Tech transfer (N2): once per race, lagging teams (<60% of leader best fitness) receive 0.5x-mutated leader NN
        let leaderChamp = null;
        let leaderBest = -Infinity;
        for (const t of this.teams) {
          const bf = t.pool && t.pool[0] ? (t.pool[0].raceFitness ?? t.pool[0].qualiFitness ?? -Infinity) : -Infinity;
          if (bf > leaderBest) {
            leaderBest = bf;
            leaderChamp = t.pool[0];
          }
        }
        if (leaderChamp && leaderBest > 0) {
          for (const t of this.teams) {
            const bf = t.pool && t.pool[0] ? (t.pool[0].raceFitness ?? t.pool[0].qualiFitness ?? 0) : 0;
            if (t.pool[0] !== leaderChamp && bf < 0.60 * leaderBest) {
              const wCopy = new Float64Array(leaderChamp.nnWeights);
              for (let k = 0; k < wCopy.length; k++) {
                if (this.prng.next() < 0.08) {
                  wCopy[k] = Math.max(-4.5, Math.min(4.5, wCopy[k] + this.prng.gaussian(0, 0.07)));
                }
              }
              const ownSetup = t.pool[0] ? Object.assign({}, t.pool[0].setupGenes) : Object.assign({}, leaderChamp.setupGenes);
              t.pool.push({
                id: (this._techTransferId = (this._techTransferId || 900000) + 1),
                nnWeights: wCopy,
                setupGenes: ownSetup,
                qualiFitness: null,
                raceFitness: null,
                qualiEvals: 0,
                raceEvals: 0,
                evalCount: 0,
                mutSigma: 0.14,
                behavior: null,
                bestLapSec: null,
                est100LapSec: null
              });
              GA.finalizeTeamHeat(t, 'RACE', 1);
            }
          }
        }

        // Championship Season Scoring & ATR Sliding-Scale Handicap
        if (this.season && this.season.active && this.season.history.length < this.season.round) {
          const roundTeamPts = new Array(6).fill(0);
          const classRows = classification || this.getRaceClassification();
          let flCar = null;
          let flBest = Infinity;
          for (const row of classRows) {
            const c = row.car;
            const pts = C.SEASON_DRIVER_POINTS[row.rank - 1] || 0;
            this.season.driverPoints[c.id] += pts;
            this.season.constructorPoints[c.teamId] += pts;
            roundTeamPts[c.teamId] += pts;
            if (row.rank <= 10 && c.bestLapSec !== null && c.bestLapSec < flBest) {
              flBest = c.bestLapSec;
              flCar = c;
            }
          }
          if (flCar && (C.FASTEST_LAP_POINT || 0) > 0) {
            const flPts = C.FASTEST_LAP_POINT;
            this.season.driverPoints[flCar.id] += flPts;
            this.season.constructorPoints[flCar.teamId] += flPts;
            roundTeamPts[flCar.teamId] += flPts;
          }

          const atrScale = [0.90, 0.96, 1.02, 1.08, 1.16, 1.25];
          const raceOrder = new Map(standings.map((s, idx) => [s.team.id, idx]));
          const rankedBySeason = [0, 1, 2, 3, 4, 5].sort((a, b) => {
            const diff = this.season.constructorPoints[b] - this.season.constructorPoints[a];
            if (diff !== 0) return diff;
            return (raceOrder.get(a) ?? a) - (raceOrder.get(b) ?? b);
          });
          for (let r = 0; r < rankedBySeason.length; r++) {
            this.season.atrBonus[rankedBySeason[r]] = atrScale[r];
          }

          const roundWinner = standings[0] ? standings[0].team : null;
          this.season.history.push({
            round: this.season.round,
            profileName: this.season.profileName,
            winnerTeamId: roundWinner ? roundWinner.id : null,
            winnerTeamName: roundWinner ? roundWinner.name : '',
            winnerColor: roundWinner ? roundWinner.color : '#fde047',
            finishSec: roundWinner && roundWinner.finishSec !== null ? roundWinner.finishSec : null,
            standings: standings.map((s, idx) => ({
              rank: idx + 1,
              teamId: s.team.id,
              teamName: s.team.name,
              points: roundTeamPts[s.team.id] || 0
            }))
          });
        }

        if (pauseForPodium) {
          for (const c of this.cars) c.speed = 0;
          const classRows = classification || this.getRaceClassification();
          // Build Top 3 Car Podium & record driver podiums/wins
          this.podium = classRows.slice(0, 3).map((row) => {
            const c = row.car;
            const t = this.teams[c.teamId];
            if (c.driver) {
              c.driver.podiums += 1;
              if (row.rank === 1) c.driver.wins += 1;
            }
            return {
              rank: row.rank,
              car: c,
              team: t,
              driverName: c.driverName,
              driverCode: c.driverCode,
              laps: c.laps,
              totalLaps: c.laps,
              finishSec: c.finishSec,
              gapSec: row.gapSec,
              bestLap: c.bestLapSec !== null ? c.bestLapSec : null
            };
          });
          this.raceEnded = true;
          this.running = false;
          return;
        }
        this.raceGen += 1;
        this.setupHeatOrRace();
      }
    }

    startNextRace() {
      if (!this.raceEnded) return;
      this.raceGen += 1;
      this.parcFermeLocked = false;
      this.bannerText = '';
      this.bannerTimer = 0;
      this.podium = null;
      this.setupHeatOrRace();
      this.running = true;
    }

    getRaceClassification() {
      const sorted = this.cars.slice().sort((a, b) => {
        const aFin = a.finishTick !== null;
        const bFin = b.finishTick !== null;
        if (aFin && bFin) {
          if (b.laps !== a.laps) return b.laps - a.laps;
          const effA = a.finishTick + (a.timePenaltySec || 0) * 60;
          const effB = b.finishTick + (b.timePenaltySec || 0) * 60;
          if (effA !== effB) return effA - effB;
          return a.id - b.id;
        }
        if (aFin) return -1;
        if (bFin) return 1;
        const distA = (a.laps || 0) + (a.lapProgress || 0);
        const distB = (b.laps || 0) + (b.lapProgress || 0);
        if (distB !== distA) return distB - distA;
        const retA = a.retireTick !== null ? a.retireTick : Infinity;
        const retB = b.retireTick !== null ? b.retireTick : Infinity;
        if (retB !== retA) return retB - retA;
        return a.id - b.id;
      });

      const leader = sorted[0];
      const leaderLaps = leader ? leader.laps : 0;
      const leaderEffSec = leader && leader.finishSec !== null
        ? leader.finishSec + (leader.timePenaltySec || 0)
        : null;

      return sorted.map((car, idx) => {
        const lapsDown = Math.max(0, leaderLaps - (car.laps || 0));
        const gapSec = (car.finishSec !== null && leaderEffSec !== null && lapsDown === 0)
          ? Math.max(0, (car.finishSec + (car.timePenaltySec || 0)) - leaderEffSec)
          : null;
        return {
          car,
          rank: idx + 1,
          gapSec,
          lapsDown,
          status: car.status
        };
      });
    }

    getTeamStandings() {
      const classRows = this.getRaceClassification();
      const rankByCarId = new Map();
      for (const r of classRows) rankByCarId.set(r.car.id, r.rank);

      const rows = this.teams.map((team) => {
        const c0 = team.cars[0];
        const c1 = team.cars[1];
        const totalLaps = (c0 ? c0.laps : 0) + (c1 ? c1.laps : 0);
        const totalProgress = (c0 ? c0.lapProgress : 0) + (c1 ? c1.lapProgress : 0);
        const bestLap = team.bestSingleLapSec !== null ? team.bestSingleLapSec : Infinity;
        const r0 = c0 ? (rankByCarId.get(c0.id) || 12) : 12;
        const r1 = c1 ? (rankByCarId.get(c1.id) || 12) : 12;
        const points = (C.SEASON_DRIVER_POINTS[r0 - 1] || 0) + (C.SEASON_DRIVER_POINTS[r1 - 1] || 0);
        const bestCarRank = Math.min(r0, r1);
        return {
          team,
          totalLaps,
          totalProgress,
          bestLap,
          points,
          bestCarRank,
          finishTick: team.finishTick
        };
      });

      rows.sort((a, b) => {
        if (this.phase === 'RACE' && b.points !== a.points) return b.points - a.points;
        if (a.bestCarRank !== b.bestCarRank) return a.bestCarRank - b.bestCarRank;
        const distA = a.totalLaps + a.totalProgress;
        const distB = b.totalLaps + b.totalProgress;
        if (distB !== distA) return distB - distA;
        return a.bestLap - b.bestLap;
      });
      return rows;
    }

    getAllDrivers() {
      const list = [];
      for (const t of this.teams) {
        for (let ci = 0; ci < t.drivers.length; ci++) {
          list.push({
            driver: t.drivers[ci],
            team: t,
            car: t.cars[ci] || null
          });
        }
      }
      return list;
    }

    getFocusedCar() {
      if (this.focusedCarId !== null) {
        const found = this.cars.find((c) => c.id === this.focusedCarId);
        if (found) return found;
      }
      if (this.autoDirector && this.autoDirectorCarId !== null) {
        const battleCar = this.cars.find((c) => c.id === this.autoDirectorCarId);
        if (battleCar && battleCar.status !== 'OUT' && !Physics.isRetired(battleCar)) {
          return battleCar;
        }
      }
      // Auto-follow leading active car
      let best = this.cars[0];
      let bestScore = -Infinity;
      for (const c of this.cars) {
        const activeBonus = c.status === 'RUN' ? 1000 : c.status === 'PIT' ? 500 : c.status === 'OUT' ? -1000 : 0;
        const s = activeBonus + c.laps + c.lapProgress;
        if (s > bestScore) {
          bestScore = s;
          best = c;
        }
      }
      return best;
    }

    // ------------------------------------------------------------------------
    // Wave 3: Multi-Track Championship Season & Transfer Learning
    // ------------------------------------------------------------------------
    getSeasonCalendar(seasonType = 'mixed') {
      const calendars = C.SEASON_CALENDARS || {};
      if (calendars[seasonType]) return calendars[seasonType];
      if (calendars.mixed) return calendars.mixed;
      return {
        id: 'mixed',
        name: 'Mixed (Road & Oval)',
        desc: '',
        profiles: C.SEASON_PROFILES || []
      };
    }

    getCurrentSeasonProfile() {
      if (!this.season || !this.season.active) return null;
      const profiles = (Array.isArray(this.season.profiles) && this.season.profiles.length)
        ? this.season.profiles
        : this.getSeasonCalendar(this.season.seasonType).profiles;
      if (!profiles || !profiles.length) return null;
      return profiles[(this.season.round - 1) % profiles.length] || null;
    }

    startSeason(baseSeed, seasonType = 'mixed') {
      const seedNum = (baseSeed !== undefined && baseSeed !== null && baseSeed !== '')
        ? hashSeed(baseSeed)
        : (this.track ? this.track.seed : hashSeed(Date.now()));
      const calendar = this.getSeasonCalendar(seasonType);
      const profiles = calendar.profiles || [];
      const totalRounds = profiles.length || C.SEASON_ROUNDS;
      const profile = profiles[0] || { name: 'Round 1', weatherBias: 'DRY', seedSalt: 101 };

      this.season = {
        active: true,
        seasonType: calendar.id,
        seasonTypeName: calendar.name,
        round: 1,
        totalRounds,
        baseSeed: seedNum,
        profileName: profile.name,
        profiles,
        constructorPoints: new Array(6).fill(0),
        driverPoints: new Array(12).fill(0),
        atrBonus: [1, 1, 1, 1, 1, 1],
        history: []
      };

      const track = generateTrack((seedNum + profile.seedSalt) >>> 0, profile.presetId || 'classic');
      this.initWithTrack(track, { keepSeason: true });
      this.pushTicker('#fde047', `🏆 ${calendar.name} Season Started — Round 1/${totalRounds}! (${profile.name})`);
      this.showBanner(`🏆 ${calendar.name.toUpperCase()} — ROUND 1/${totalRounds}!`, 5.5);
    }

    advanceSeasonRound() {
      if (!this.season || !this.season.active) return false;

      if (this.season.round >= this.season.totalRounds) {
        const ranked = [0, 1, 2, 3, 4, 5].sort((a, b) => {
          const diff = this.season.constructorPoints[b] - this.season.constructorPoints[a];
          if (diff !== 0) return diff;
          const ta = this.teams[a].best100LapSec ?? Infinity;
          const tb = this.teams[b].best100LapSec ?? Infinity;
          if (ta !== tb) return ta - tb;
          return a - b;
        });
        const champTeam = this.teams[ranked[0]];
        const pts = this.season.constructorPoints[ranked[0]];
        this.showBanner(`🏆 SEASON CHAMPION: ${champTeam.name.toUpperCase()} (${pts} PTS)!`, 8.0);
        this.pushTicker('#fde047', `🏆 Season Complete! Champion: ${champTeam.name} (${pts} pts)!`);
        this.season.active = false;
        return false;
      }

      this.season.round += 1;
      const profiles = (Array.isArray(this.season.profiles) && this.season.profiles.length)
        ? this.season.profiles
        : this.getSeasonCalendar(this.season.seasonType).profiles;
      const profile = profiles[(this.season.round - 1) % Math.max(1, profiles.length)] || {
        name: `Round ${this.season.round}`,
        weatherBias: 'DRY',
        seedSalt: this.season.round * 101
      };
      this.season.profileName = profile.name;

      const savedPools = this.teams.map((t) => t.pool);
      const driverStats = this.teams.map((t) =>
        t.drivers.map((d) => ({ totalLaps: d.totalLaps, podiums: d.podiums, wins: d.wins }))
      );

      const nextTrack = generateTrack((this.season.baseSeed + profile.seedSalt) >>> 0, profile.presetId || 'classic');
      this.initWithTrack(nextTrack, {
        keepSeason: true,
        transferredPools: savedPools,
        driverStats
      });
      this.running = true;
      this.pushTicker('#fde047', `🏆 Season Round ${this.season.round}/${this.season.totalRounds}: ${profile.name} — Practice 1 begins!`);
      this.showBanner(`ROUND ${this.season.round}/${this.season.totalRounds}: ${profile.name.toUpperCase()}`, 5.0);
      return true;
    }

    // ------------------------------------------------------------------------
    // Wave 3: Team Principal Pit-Wall Orders
    // ------------------------------------------------------------------------
    setPrincipalTeam(teamId) {
      if (teamId === null || teamId === undefined || teamId === '') {
        this.principalTeamId = null;
        return;
      }
      const id = Number(teamId);
      if (Number.isInteger(id) && id >= 0 && id < 6) {
        this.principalTeamId = id;
      }
    }

    setTeamOrder(teamId, patch) {
      const id = Number(teamId);
      if (!Number.isInteger(id) || id < 0 || id >= 6 || !patch || typeof patch !== 'object') return;
      const order = this.teamOrders[id];
      if (!order) return;
      if ('boxNow' in patch) order.boxNow = Boolean(patch.boxNow);
      if ('paceMode' in patch && (patch.paceMode === 'PUSH' || patch.paceMode === 'BALANCED' || patch.paceMode === 'CONSERVE')) {
        order.paceMode = patch.paceMode;
      }
      if ('compoundOverride' in patch) {
        if (patch.compoundOverride === null || patch.compoundOverride === undefined || patch.compoundOverride === '') {
          order.compoundOverride = null;
        } else {
          const cid = Number(patch.compoundOverride);
          if (Number.isInteger(cid) && C.COMPOUNDS[cid]) {
            order.compoundOverride = cid;
          }
        }
      }
      if ('mutMult' in patch) {
        const m = Number(patch.mutMult);
        if (Number.isFinite(m)) {
          order.mutMult = Math.max(0.25, Math.min(3.0, m));
        }
      }
    }

    // ------------------------------------------------------------------------
    // Wave 3: Hall of Fame & Silly Season Transfers
    // ------------------------------------------------------------------------
    loadHallOfFame() {
      try {
        if (typeof localStorage === 'undefined') return [];
        const raw = localStorage.getItem(C.HOF_STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed
          .filter((e) => e && typeof e === 'object' && e.genome && GA.deserializeGenome(e.genome) !== null)
          .slice(0, 12);
      } catch (_err) {
        return [];
      }
    }

    saveHallOfFame() {
      try {
        if (typeof localStorage === 'undefined') return;
        localStorage.setItem(C.HOF_STORAGE_KEY, JSON.stringify(this.hallOfFame.slice(0, 12)));
      } catch (_err) {
        // Ignore storage quota / security errors
      }
    }

    archiveRaceWinnerToHoF(winnerTeam) {
      if (!winnerTeam || !Array.isArray(winnerTeam.pool) || winnerTeam.pool.length === 0) return;
      const sortedPool = winnerTeam.pool.slice();
      GA.sortPoolByRace(sortedPool);
      const champGenome = sortedPool[0];
      if (!champGenome) return;

      const c0 = winnerTeam.cars[0];
      const c1 = winnerTeam.cars[1];
      const leadCar = (c1 && (!c0 || (c1.laps + c1.lapProgress) > (c0.laps + c0.lapProgress))) ? c1 : c0;
      const leadDriver = leadCar && leadCar.driver ? leadCar.driver : winnerTeam.drivers[0];
      const finishSec = winnerTeam.finishSec !== null ? winnerTeam.finishSec : (this.simTick / 60);
      const fitness = champGenome.raceFitness ?? champGenome.qualiFitness ?? 0;

      const meta = {
        teamName: winnerTeam.name,
        driverCode: leadDriver ? leadDriver.code : winnerTeam.short,
        trackSeed: this.track ? this.track.seed : 0,
        finishSec,
        raceGen: this.raceGen
      };
      const serialized = GA.serializeGenome(champGenome, meta);
      if (!serialized) return;

      const entryId = `hof_${this.track ? this.track.seed : 0}_r${this.raceGen}_t${winnerTeam.id}_${this._hofCounter++}`;
      const entry = {
        id: entryId,
        teamId: winnerTeam.id,
        teamName: winnerTeam.name,
        teamColor: winnerTeam.color,
        driverName: leadDriver ? leadDriver.name : winnerTeam.name,
        driverCode: leadDriver ? leadDriver.code : winnerTeam.short,
        trackName: (this.season && this.season.active && this.season.profileName)
          ? this.season.profileName
          : `Track #${this.track ? this.track.seed : 0}`,
        trackSeed: this.track ? this.track.seed : 0,
        finishSec,
        bestLapSec: winnerTeam.bestSingleLapSec,
        raceGen: this.raceGen,
        seasonRound: (this.season && this.season.active) ? this.season.round : null,
        fitness,
        genome: serialized
      };

      this.hallOfFame.push(entry);
      this.hallOfFame.sort((a, b) => {
        const fa = typeof a.fitness === 'number' ? a.fitness : -Infinity;
        const fb = typeof b.fitness === 'number' ? b.fitness : -Infinity;
        if (fb !== fa) return fb - fa;
        return (a.finishSec ?? Infinity) - (b.finishSec ?? Infinity);
      });
      if (this.hallOfFame.length > 12) {
        this.hallOfFame.length = 12;
      }
      this.saveHallOfFame();
    }

    getHallOfFame() {
      return this.hallOfFame.slice();
    }

    cloneHoFGenome(hofId, targetTeamId) {
      const tid = Number(targetTeamId);
      if (!Number.isInteger(tid) || tid < 0 || tid >= this.teams.length) return false;

      let entry = this.hallOfFame.find((e) => e.id === hofId);
      if (!entry && typeof hofId === 'number' && this.hallOfFame[hofId]) {
        entry = this.hallOfFame[hofId];
      }
      if (!entry || !entry.genome) return false;

      const cloned = GA.deserializeGenome(entry.genome);
      if (!cloned) return false;
      cloned.qualiFitness = null;
      cloned.raceFitness = null;
      cloned.qualiEvals = 0;
      cloned.raceEvals = 0;
      cloned.evalCount = 0;

      const targetTeam = this.teams[tid];
      if (targetTeam.pool.length >= 2) {
        targetTeam.pool[1] = cloned;
      } else {
        targetTeam.pool.push(cloned);
      }
      this.pushTicker(targetTeam.color, `🧬 Hall of Fame genome (${entry.driverCode || entry.teamName}) cloned into ${targetTeam.name}!`);
      return true;
    }

    sillySeasonTransfer(fromTeamId, toTeamId) {
      const fromId = Number(fromTeamId);
      const toId = Number(toTeamId);
      if (
        !Number.isInteger(fromId) || !Number.isInteger(toId) ||
        fromId < 0 || fromId >= this.teams.length ||
        toId < 0 || toId >= this.teams.length ||
        fromId === toId
      ) {
        return false;
      }

      const fromTeam = this.teams[fromId];
      const toTeam = this.teams[toId];
      if (!fromTeam.pool || fromTeam.pool.length === 0) return false;

      const sorted = fromTeam.pool.slice();
      if (this.phase === 'RACE') GA.sortPoolByRace(sorted);
      else GA.sortPoolByQuali(sorted);

      const ser = GA.serializeGenome(sorted[0], { fromTeam: fromTeam.name });
      const cloned = GA.deserializeGenome(ser);
      if (!cloned) return false;
      cloned.qualiFitness = null;
      cloned.raceFitness = null;
      cloned.qualiEvals = 0;
      cloned.raceEvals = 0;
      cloned.evalCount = 0;

      if (toTeam.pool.length >= 2) {
        toTeam.pool[1] = cloned;
      } else {
        toTeam.pool.push(cloned);
      }
      this.pushTicker(toTeam.color, `🔀 Silly Season Transfer: ${fromTeam.name} champion genome → ${toTeam.name}!`);
      return true;
    }

    exportHoFJson() {
      return JSON.stringify(this.hallOfFame, null, 2);
    }

    importHoFJson(jsonText) {
      let parsed;
      try {
        parsed = typeof jsonText === 'string' ? JSON.parse(jsonText) : jsonText;
      } catch (_err) {
        return 0;
      }
      const list = Array.isArray(parsed) ? parsed : (parsed && typeof parsed === 'object' ? [parsed] : []);
      let imported = 0;
      const existingIds = new Set(this.hallOfFame.map((e) => e.id));

      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (!item || typeof item !== 'object') continue;
        const genomeObj = item.genome && item.genome.nnWeights ? item.genome : item;
        const testDeser = GA.deserializeGenome(genomeObj);
        if (!testDeser) continue;

        const ser = GA.serializeGenome(testDeser, genomeObj.meta || {});
        let eid = typeof item.id === 'string' && item.id ? item.id : `hof_imp_${this._hofCounter++}`;
        if (existingIds.has(eid)) {
          eid = `${eid}_${this._hofCounter++}`;
        }
        existingIds.add(eid);

        this.hallOfFame.push({
          id: eid,
          teamId: Number.isInteger(item.teamId) ? item.teamId : 0,
          teamName: typeof item.teamName === 'string' ? item.teamName : (ser.meta.teamName || 'Imported Team'),
          teamColor: typeof item.teamColor === 'string' ? item.teamColor : '#38bdf8',
          driverName: typeof item.driverName === 'string' ? item.driverName : 'Imported Champion',
          driverCode: typeof item.driverCode === 'string' ? item.driverCode : (ser.meta.driverCode || 'IMP'),
          trackName: typeof item.trackName === 'string' ? item.trackName : 'Imported Circuit',
          trackSeed: Number.isFinite(item.trackSeed) ? item.trackSeed : 0,
          finishSec: typeof item.finishSec === 'number' ? item.finishSec : null,
          bestLapSec: typeof item.bestLapSec === 'number' ? item.bestLapSec : null,
          raceGen: Number.isFinite(item.raceGen) ? item.raceGen : 1,
          seasonRound: Number.isFinite(item.seasonRound) ? item.seasonRound : null,
          fitness: typeof item.fitness === 'number' ? item.fitness : (testDeser.raceFitness ?? testDeser.qualiFitness ?? 0),
          genome: ser
        });
        imported += 1;
      }

      if (imported > 0) {
        this.hallOfFame.sort((a, b) => (b.fitness ?? -Infinity) - (a.fitness ?? -Infinity));
        if (this.hallOfFame.length > 12) {
          this.hallOfFame.length = 12;
        }
        this.saveHallOfFame();
        this.pushTicker('#38bdf8', `📥 Imported ${imported} Hall of Fame genome(s).`);
      }
      return imported;
    }

    // ------------------------------------------------------------------------
    // Wave 3: Race Director & Micro-Predictions
    // ------------------------------------------------------------------------
    triggerRainNow() {
      this.weatherId = 'WET';
      this.targetWetness = 1.0;
      this.weatherChangeTick = null;
      this.nextWeatherId = null;
      this.weatherForecast = null;
      this.pushTicker('#38bdf8', '🌧️ RACE DIRECTOR: Sudden rainstorm!');
      this.showBanner('🌧️ RACE DIRECTOR: SUDDEN RAINSTORM!', 4.0);
    }

    applyRegulationDecree(decreeId) {
      if (decreeId === 'MONSOON') {
        this.weatherId = 'WET';
        this.targetWetness = 1.0;
        this.weatherChangeTick = null;
        this.nextWeatherId = null;
        this.weatherForecast = null;
        this.pushTicker('#38bdf8', '📜 RACE DIRECTOR DECREE: Monsoon Conditions!');
        this.showBanner('📜 DECREE: MONSOON CONDITIONS', 4.0);
      } else if (decreeId === 'HIGH_WEAR') {
        this.decreeWearMult = 1.45;
        this.pushTicker('#f97316', '📜 RACE DIRECTOR DECREE: High Tire Wear (+45%)!');
        this.showBanner('📜 DECREE: HIGH TIRE WEAR (+45%)', 4.0);
      } else if (decreeId === 'REVERSE_GRID') {
        if (Array.isArray(this.qualiGridOrder) && this.qualiGridOrder.length === 12) {
          this.qualiGridOrder = this.qualiGridOrder.slice().reverse();
        }
        this.gridOrderTeamIds = this.gridOrderTeamIds.slice().reverse();
        this.pushTicker('#fbbf24', '📜 RACE DIRECTOR DECREE: Reverse Grid Applied!');
        this.showBanner('📜 DECREE: REVERSE GRID', 4.0);
      } else if (decreeId === 'RESET') {
        this.decreeWearMult = 1.0;
        this.targetWetness = null;
        this.pushTicker('#94a3b8', '📜 RACE DIRECTOR: Regulation decrees reset.');
      }
    }

    setPrediction(teamId) {
      if (teamId === null || teamId === undefined || teamId === '') {
        this.prediction = { teamId: null };
        return;
      }
      const id = Number(teamId);
      if (Number.isInteger(id) && id >= 0 && id < this.teams.length) {
        this.prediction = { teamId: id };
      }
    }

    // ------------------------------------------------------------------------
    // Wave 3 UI Facade Aliases (clean bindings for ui.js Pit Wall / Season / HoF)
    // ------------------------------------------------------------------------
    get playerTeamId() { return this.principalTeamId; }
    set playerTeamId(id) { this.setPrincipalTeam(id); }
    setPlayerTeam(teamId) { this.setPrincipalTeam(teamId); }

    get predictedTeamId() { return this.prediction ? this.prediction.teamId : null; }
    set predictedTeamId(id) { this.setPrediction(id); }
    get predictionStreak() { return this.predictionStats ? this.predictionStats.streak : 0; }
    get activeDecree() { return this._activeDecree || null; }
    set activeDecree(v) { this._activeDecree = v; }

    applyRaceDecree(decreeId) {
      this._activeDecree = decreeId === 'RESET' ? null : decreeId;
      this.applyRegulationDecree(decreeId);
    }

    boxThisLap(teamId, compId) {
      const patch = { boxNow: true };
      if (Number.isInteger(compId)) patch.compoundOverride = compId;
      this.setTeamOrder(teamId, patch);
    }

    requestPitStop(carId, compId) {
      const car = this.cars.find((c) => c.id === carId);
      if (!car) return;
      this.boxThisLap(car.teamId, compId);
    }

    setPitWallCompound(teamId, compId) {
      this.setTeamOrder(teamId, { compoundOverride: Number.isInteger(compId) ? compId : null });
    }

    setTeamPaceMode(teamId, mode) {
      const m = String(mode || 'BALANCED').toUpperCase();
      this.setTeamOrder(teamId, { paceMode: m });
    }

    setTeamRdMultiplier(teamId, mult) {
      const v = Math.max(0.5, Math.min(2.0, Number(mult) || 1.0));
      this.setTeamOrder(teamId, { mutMult: v });
    }

    transferDriver(carIdA, carIdB) {
      const cA = this.cars.find((c) => c.id === carIdA);
      const cB = this.cars.find((c) => c.id === carIdB);
      if (!cA || !cB || cA.teamId === cB.teamId) return false;
      return this.sillySeasonTransfer(cA.teamId, cB.teamId);
    }

    getSeasonStandings() {
      const pts = (this.season && this.season.constructorPoints) || new Array(6).fill(0);
      const atr = (this.season && this.season.atrBonus) || [1, 1, 1, 1, 1, 1];
      return this.teams.map((t) => ({
        team: t,
        teamId: t.id,
        points: pts[t.id] || 0,
        atrMult: atr[t.id] || 1.0
      })).sort((a, b) => b.points - a.points);
    }

    exportHallOfFame() { return this.exportHoFJson(); }
    importHallOfFame(jsonText) { return this.importHoFJson(jsonText); }
    archiveChampionToHoF() {
      const standings = this.getTeamStandings();
      if (standings[0] && standings[0].team) {
        this.archiveRaceWinnerToHoF(standings[0].team);
        return true;
      }
      return false;
    }
  }

  global.NeuroSim = { Simulation };
})(typeof window !== 'undefined' ? window : globalThis);
