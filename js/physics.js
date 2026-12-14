// ============================================================================
// Car Physics, Tire Wear, Fuel Burn, Pit Stops, Collisions & Checkpoints (§4, §4a, §9b)
// ============================================================================
(function (global) {
  'use strict';

  const C = global.NeuroConfig;
  const { forward } = global.NeuroNN;

  function wrapAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function createCar(team, carIdx, genome, slot, carJitter, driver, startCompoundId) {
    const sg = genome.setupGenes;
    const initialCompound = startCompoundId !== undefined ? startCompoundId : sg.tireCompound;
    const compObj = C.COMPOUNDS[initialCompound] || C.COMPOUNDS[2];
    const dryUsed = new Set();
    if (!compObj.isWet) dryUsed.add(initialCompound);
    return {
      id: team.id * 2 + carIdx,
      teamId: team.id,
      carIdx,
      teamColor: team.color,
      teamAccent: team.accent,
      teamName: team.name,
      driver: driver || null,
      driverName: driver ? driver.name : `${team.name} #${carIdx + 1}`,
      driverCode: driver ? driver.code : `#${carIdx + 1}`,
      genome,

      // Effective traits (team trait × ±2% per-car jitter)
      effEngine: team.traits.engine * carJitter.engine,
      effAero: team.traits.aero * carJitter.aero,
      effTireSens: team.traits.tireSens * carJitter.tireSens,

      // Kinematics
      x: slot.x,
      y: slot.y,
      angle: slot.angle,
      speed: 0,
      steer: 0,
      throttle: 0,
      slipRatio: 0,
      currentBankDeg: 0,

      // Tire & Fuel state
      tireCompound: initialCompound,
      pendingCompound: null,
      dryCompoundsUsed: dryUsed,
      usedWetTire: !!compObj.isWet,
      tireWear: 0,
      fuel: sg.startFuelRatio,
      totalWearAccumulated: 0,
      totalFuelBurned: 0,

      // Status: 'RUN' | 'PIT' | 'WALL' | 'DRY' | 'MECH' | 'FIN'
      status: 'RUN',
      finishTick: null,
      finishSec: null,
      finishRank: 0,
      lapsDown: 0,
      retireTick: null,
      classRank: 12,
      pitRemainingSec: 0,
      pitTotalSec: 0,
      pitIsPenalty: false,
      pitExitFlash: 0,
      pitGhostSec: 0,
      skipPitThisTick: false,
      driveThroughPending: false,
      penaltyCooldownSec: 0,
      penaltiesServed: 0,
      carCollisions: 0,
      wallHits: 0,
      mechRestarts: 0,
      guardHits: 0,
      overtakes: 0,
      gridPos: 12,
      prevRacePos: 0,
      damage: 0,
      wallCooldownSec: 0,
      timePenaltySec: 0,
      lapInvalid: false,
      yawRate: 0,
      latUse: 0,

      // Lap & Checkpoint tracking
      startedLap: false,
      nextCp: 0,
      laps: 0,
      lapProgress: 0,
      lapStartTick: 0,
      bestLapSec: null,
      activeDrivingTicks: 0,
      activeRaceTicks: 0,
      ticksAlive: 0,

      // Stagnation tracking
      stationaryTicks: 0,
      noProgressTicks: 0,
      lastProgressKey: 0,

      // v2 Aero, ERS, Slipstream, Pit Queue & Mini-Sector state
      aeroMode: 'Z',
      ersEnergy: 0.65,
      overtakeUnlocked: false,
      overtakeTimer: 0,
      boostActive: false,
      slipstreamFactor: 0,
      dirtyAirFactor: 0,
      pitQueueWait: 0,
      currentMiniSector: 0,
      miniSectorStartTick: 0,

      // v2 Wave 2: Thermal Tires, Recurrent NN, Lookahead, Radar, Confidence/Stress, Blue Flags
      tireTempC: C.TIRE_OUTLAP_TEMP_C,
      graining: 0,
      blistering: 0,
      prevSteer: 0,
      hiddenContext: new Float64Array(C.NN_HIDDEN),
      lookaheadPts: [],
      opponentRadar: { dist: 1, latOffset: 0, relSpeed: 0, rearDist: 0, targetX: null, targetY: null },
      ersDeploy: 0,
      confidence: 0.5,
      stress: 0,
      blueFlagActive: false,
      scSpeedCap: Infinity,
      paceMode: 'BALANCED',
      releaseTick: 0,
      lapHistory: [],
      speedSum: 0,
      speedSamples: 0,
      quarterSpeedSum: [0, 0, 0, 0],
      quarterSpeedCount: [0, 0, 0, 0],

      // Sensor & NN telemetry
      rays: new Float64Array(C.RAY_ANGLES.length).fill(1),
      nnTelemetry: null
    };
  }

  function isCollidable(car, env) {
    if (env && env.ghostTraffic) return false;
    return car.status === 'RUN' && car.pitGhostSec <= 0;
  }

  function isRetired(car) {
    return car.status === 'WALL' || car.status === 'DRY' || car.status === 'MECH' || car.status === 'FIN' || car.status === 'OUT';
  }

  function rayCircleIntersect(ox, oy, dx, dy, cx, cy, r, maxDist) {
    const fx = ox - cx;
    const fy = oy - cy;
    const b = 2 * (fx * dx + fy * dy);
    const c = fx * fx + fy * fy - r * r;
    let disc = b * b - 4 * c;
    if (disc < 0) return maxDist;
    disc = Math.sqrt(disc);
    const t = (-b - disc) * 0.5;
    if (t >= 0 && t < maxDist) return t;
    return maxDist;
  }

  function castRays(car, track, cars, env) {
    const noseX = car.x + Math.cos(car.angle) * (C.CAR_LENGTH * 0.5);
    const noseY = car.y + Math.sin(car.angle) * (C.CAR_LENGTH * 0.5);
    const grid = track.spatialGrid;
    const detectR = C.CAR_RADIUS + 2.5;
    const numRays = C.RAY_ANGLES.length;
    for (let i = 0; i < numRays; i++) {
      const a = car.angle + C.RAY_ANGLES[i];
      const rdx = Math.cos(a);
      const rdy = Math.sin(a);
      let d = grid.raycast(noseX, noseY, rdx, rdy, C.RAY_MAX_DIST);
      if (cars && !(env && env.ghostTraffic)) {
        for (let j = 0; j < cars.length; j++) {
          const other = cars[j];
          if (other === car || !isCollidable(other, env)) continue;
          const dc = rayCircleIntersect(noseX, noseY, rdx, rdy, other.x, other.y, detectR, d);
          if (dc < d) d = dc;
        }
      }
      car.rays[i] = d / C.RAY_MAX_DIST;
    }
  }

  function pointSegmentSide(px, py, ax, ay, bx, by) {
    return (px - ax) * (by - ay) - (py - ay) * (bx - ax);
  }

  function projAlongSegment(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-6) return 0;
    return ((px - ax) * dx + (py - ay) * dy) / lenSq;
  }

  function updateCheckpointsAndLaps(car, prevX, prevY, track, simTick, callbacks) {
    const cps = track.checkpoints;
    const nCp = cps.length;
    const cp = cps[car.nextCp];

    // Check if car crossed the checkpoint gate segment [cp.inner, cp.outer]
    // Using distance to checkpoint center + forward plane crossing
    const dx = car.x - cp.center[0];
    const dy = car.y - cp.center[1];
    const distToCenter = Math.hypot(dx, dy);

    if (distToCenter <= track.trackWidth * 0.72) {
      const dirX = Math.cos(cp.angle);
      const dirY = Math.sin(cp.angle);
      const prevDot = (prevX - cp.center[0]) * dirX + (prevY - cp.center[1]) * dirY;
      const currDot = dx * dirX + dy * dirY;

      if (prevDot <= 0 && currDot > 0) {
        if (car.nextCp === 0) {
          if (!car.startedLap) {
            car.startedLap = true;
            car.nextCp = 1;
            car.lapStartTick = simTick;
            car.currentMiniSector = 0;
            car.miniSectorStartTick = simTick;
          } else {
            const nMS = C.NUM_MINI_SECTORS;
            if (car.currentMiniSector !== 0) {
              if (callbacks && callbacks.onMiniSector) {
                callbacks.onMiniSector(car, car.currentMiniSector, (simTick - car.miniSectorStartTick) * C.DT);
              }
              car.currentMiniSector = 0;
              car.miniSectorStartTick = simTick;
            }
            car.laps += 1;
            const lapSec = (simTick - car.lapStartTick) / 60;
            car.lapStartTick = simTick;
            if (!car.lapInvalid && lapSec > 1.5) {
              car.lapHistory.push(lapSec);
              if (car.bestLapSec === null || lapSec < car.bestLapSec) {
                car.bestLapSec = lapSec;
                if (car.genome.bestLapSec === null || lapSec < car.genome.bestLapSec) {
                  car.genome.bestLapSec = lapSec;
                }
              }
            }
            car.lapInvalid = false;
            car.nextCp = 1;
            if (callbacks && callbacks.onLapCrossed) {
              callbacks.onLapCrossed(car);
            }
          }
        } else {
          car.nextCp = (car.nextCp + 1) % nCp;
        }
      }
    }

    // Fractional lap progress
    const completedGates = car.startedLap ? (car.nextCp === 0 ? nCp - 1 : car.nextCp - 1) : 0;
    const prevGate = cps[completedGates];
    const nextGate = cps[(completedGates + 1) % nCp];
    const proj = projAlongSegment(car.x, car.y, prevGate.center[0], prevGate.center[1], nextGate.center[0], nextGate.center[1]);
    const clampedProj = proj < 0 ? 0 : proj > 0.999 ? 0.999 : proj;
    car.lapProgress = (completedGates + clampedProj) / nCp;

    // Mini-sector progression tracking
    if (car.startedLap) {
      const nMS = C.NUM_MINI_SECTORS;
      const ms = Math.floor(car.lapProgress * nMS) % nMS;
      const diff = (ms - car.currentMiniSector + nMS) % nMS;
      if (diff > 0 && diff <= (nMS >> 1)) {
        if (callbacks && callbacks.onMiniSector) {
          callbacks.onMiniSector(car, car.currentMiniSector, (simTick - car.miniSectorStartTick) * C.DT);
        }
        car.currentMiniSector = ms;
        car.miniSectorStartTick = simTick;
      }
    }
  }

  function pitServiceSec(fuelAdded, track) {
    const refLap = (track && track.refLapSec) || ((track ? track.trackLength : 1500) / (0.80 * C.BASE_MAX_SPEED));
    const s = refLap / 7.0;
    return (C.PIT_STATIONARY_SEC + C.PIT_FUEL_SEC * Math.max(0, fuelAdded)) * s + C.PIT_LANE_LOSS_FRAC * refLap;
  }

  function enterPitBox(car, track, nextCompoundId, cars) {
    const sg = car.genome.setupGenes;
    const fuelAdded = Math.max(0, sg.refuelTarget - car.fuel);
    const pitSec = pitServiceSec(fuelAdded, track);
    let queueWait = 0;
    if (Array.isArray(cars)) {
      const maxQ = C.PIT_QUEUE_MAX_SEC || 6.0;
      for (let i = 0; i < cars.length; i++) {
        const other = cars[i];
        if (other && other.teamId === car.teamId && other.id !== car.id && other.status === 'PIT') {
          const wait = Math.min(maxQ, Math.max(0, other.pitRemainingSec || 0));
          if (wait > queueWait) queueWait = wait;
        }
      }
    }
    const totalPitSec = pitSec + queueWait;
    car.status = 'PIT';
    car.pitIsPenalty = false;
    car.pendingCompound = nextCompoundId !== undefined ? nextCompoundId : car.tireCompound;
    car.pitQueueWait = queueWait;
    car.pitRemainingSec = totalPitSec;
    car.pitTotalSec = totalPitSec;
    car.pitGhostSec = 0;
    car.speed = 0;
    car.slipRatio = 0;
    car.currentBankDeg = 0;
    car.boostActive = false;
    car.ersDeploy = 0;
    car.blueFlagActive = false;
    car.slipstreamFactor = 0;
    car.dirtyAirFactor = 0;
    car.aeroMode = 'Z';
    if (track && track.startFinish) {
      const sf = track.startFinish;
      const nx = -Math.sin(sf.angle);
      const ny = Math.cos(sf.angle);
      car.x = sf.x - nx * (track.trackWidth * 0.34);
      car.y = sf.y - ny * (track.trackWidth * 0.34);
      car.angle = sf.angle;
    }
  }

  function enterDriveThrough(car, track) {
    const refLap = (track && track.refLapSec) || ((track ? track.trackLength : 1500) / (0.80 * C.BASE_MAX_SPEED));
    const penSec = C.PIT_LANE_LOSS_FRAC * refLap;
    car.status = 'PIT';
    car.pitIsPenalty = true;
    car.driveThroughPending = false;
    car.penaltiesServed += 1;
    car.pitQueueWait = 0;
    car.pitRemainingSec = penSec;
    car.pitTotalSec = penSec;
    car.pitGhostSec = 0;
    car.speed = 0;
    car.slipRatio = 0;
    car.currentBankDeg = 0;
    car.boostActive = false;
    car.ersDeploy = 0;
    car.blueFlagActive = false;
    car.slipstreamFactor = 0;
    car.dirtyAirFactor = 0;
    car.aeroMode = 'Z';
    if (track && track.startFinish) {
      const sf = track.startFinish;
      const nx = -Math.sin(sf.angle);
      const ny = Math.cos(sf.angle);
      car.x = sf.x - nx * (track.trackWidth * 0.34);
      car.y = sf.y - ny * (track.trackWidth * 0.34);
      car.angle = sf.angle;
    }
  }

  function exitPitBox(car, track) {
    if (!car.pitIsPenalty) {
      const sg = car.genome.setupGenes;
      if (car.pendingCompound !== null && car.pendingCompound !== undefined) {
        car.tireCompound = car.pendingCompound;
        const compObj = C.COMPOUNDS[car.tireCompound];
        if (compObj) {
          if (compObj.isWet) car.usedWetTire = true;
          else car.dryCompoundsUsed.add(car.tireCompound);
        }
        car.pendingCompound = null;
      }
      car.tireWear = 0;
      car.tireTempC = C.TIRE_OUTLAP_TEMP_C;
      car.graining = 0;
      car.blistering = 0;
      car.fuel = Math.max(car.fuel, sg.refuelTarget);
    }
    car.status = 'RUN';
    car.pitIsPenalty = false;
    car.pitQueueWait = 0;
    car.pitRemainingSec = 0;
    car.pitTotalSec = 0;
    car.pitExitFlash = 0.6;
    car.pitGhostSec = C.PIT_EXIT_GHOST_SEC;
    car.skipPitThisTick = true;
    car.stationaryTicks = 0;
    car.noProgressTicks = 0;
    car.prevSteer = 0;
    car.yawRate = 0;
    car.ersDeploy = 0;
    car.blueFlagActive = false;
    car.lookaheadPts = [];
    car.opponentRadar = { dist: 1, latOffset: 0, relSpeed: 0, targetX: null, targetY: null };

    // Resume just past S/F, aligned to racing direction, at 30% baseline top speed
    const sf = track.startFinish;
    car.x = sf.x + Math.cos(sf.angle) * 14;
    car.y = sf.y + Math.sin(sf.angle) * 14;
    car.angle = sf.angle;
    car.speed = C.BASE_MAX_SPEED * C.PIT_EXIT_SPEED_RATIO;
  }

  function restartCarAtStartFinish(car, track, simTick) {
    const sf = track.startFinish;
    car.x = sf.x - Math.cos(sf.angle) * 10;
    car.y = sf.y - Math.sin(sf.angle) * 10;
    car.angle = sf.angle;
    car.speed = C.BASE_MAX_SPEED * 0.25;
    car.slipRatio = 0;
    car.currentBankDeg = 0;
    car.startedLap = false;
    car.nextCp = 0;
    car.lapProgress = 0;
    car.lapStartTick = simTick;
    car.lastProgressKey = car.laps;
    car.pitGhostSec = 2.0;
    car.stationaryTicks = 0;
    car.noProgressTicks = 0;
    car.aeroMode = 'Z';
    car.overtakeUnlocked = false;
    car.overtakeTimer = 0;
    car.boostActive = false;
    car.slipstreamFactor = 0;
    car.dirtyAirFactor = 0;
    car.pitQueueWait = 0;
    car.currentMiniSector = 0;
    car.miniSectorStartTick = simTick;
    car.prevSteer = 0;
    if (car.hiddenContext && car.hiddenContext.fill) {
      car.hiddenContext.fill(0);
    } else {
      car.hiddenContext = new Float64Array(C.NN_HIDDEN);
    }
    car.lookaheadPts = [];
    car.opponentRadar = { dist: 1, latOffset: 0, relSpeed: 0, targetX: null, targetY: null };
    car.ersDeploy = 0;
    car.confidence = 0.5;
    car.stress = 0;
    car.blueFlagActive = false;
    car.damage = 0;
    car.wallCooldownSec = 0;
    car.lapInvalid = false;
    car.yawRate = 0;
    car.latUse = 0;
    car.speedSum = 0;
    car.speedSamples = 0;
    car.guardHits = 0;
    car.quarterSpeedSum = [0, 0, 0, 0];
    car.quarterSpeedCount = [0, 0, 0, 0];
  }

  function stepCar(car, track, cars, simTick, heatTick, callbacks, allowPracticeRestart, env) {
    if (isRetired(car)) return;

    const dt = C.DT;
    const wetness = (env && env.wetness !== undefined) ? env.wetness : 0;
    const weatherGripMult = (env && env.weatherGripMult !== undefined) ? env.weatherGripMult : 1;
    const weatherWearMult = (env && env.weatherWearMult !== undefined) ? env.weatherWearMult : 1;
    const trackGripMult = (env && env.trackGripMult !== undefined) ? env.trackGripMult : 1;
    const safetyCarState = (env && env.safetyCarState) ? env.safetyCarState : 'NONE';
    const dTraits = car.driver ? car.driver.traits : null;

    // Handle pit stop countdown
    if (car.status === 'PIT') {
      car.activeRaceTicks += 1;
      if (car.pitQueueWait > 0) car.pitQueueWait = Math.max(0, car.pitQueueWait - dt);
      car.pitRemainingSec -= dt;
      if (car.pitRemainingSec <= 0) {
        exitPitBox(car, track);
        if (callbacks && callbacks.onPitExit) {
          callbacks.onPitExit(car);
        }
      }
      return;
    }

    // Start lights / qualifying stagger hold (WP6/WP7)
    const carHoldTicks = ((env && env.startHoldTicks) || 0) + (car.releaseTick || 0);
    if (carHoldTicks > 0 && heatTick < carHoldTicks) {
      car.speed = 0;
      car.throttle = 0;
      car.steer = 0;
      car.activeRaceTicks += 1;
      return;
    }
    const effectiveHeatTick = Math.max(0, heatTick - carHoldTicks);

    car.ticksAlive += 1;
    car.activeDrivingTicks += 1;
    car.activeRaceTicks += 1;
    if (car.pitExitFlash > 0) car.pitExitFlash = Math.max(0, car.pitExitFlash - dt);
    if (car.pitGhostSec > 0) car.pitGhostSec = Math.max(0, car.pitGhostSec - dt);
    if (car.penaltyCooldownSec > 0) car.penaltyCooldownSec = Math.max(0, car.penaltyCooldownSec - dt);
    if (car.wallCooldownSec > 0) car.wallCooldownSec = Math.max(0, car.wallCooldownSec - dt);

    // 1. Sensor rays (walls + active cars), Lookahead, Opponent Radar & Neural Network forward pass
    castRays(car, track, cars, env);

    // Velocity-scaled lookahead points & banking sampling along track centerline
    const lookaheadTimes = C.LOOKAHEAD_TIMES || [0.5, 1.2, 2.2];
    const lookaheadPts = [];
    let baseIdx = -1;
    let localBankDeg = 0;
    let aheadBankDeg = 0;
    let bankSign = 0;
    let laneRatio = 0.5;
    let effectiveBankDeg = 0;

    if (track && Array.isArray(track.centerline) && track.centerline.length > 0) {
      const cl = track.centerline;
      const clLen = cl.length;
      baseIdx = (global.NeuroTrack && global.NeuroTrack.getNearestCenterlineIdx)
        ? global.NeuroTrack.getNearestCenterlineIdx(track, car.x, car.y)
        : (((Math.floor(car.lapProgress * clLen) % clLen) + clLen) % clLen);
      const avgSeg = (track.trackLength && track.trackLength > 0) ? (track.trackLength / clLen) : 10;
      for (let k = 0; k < lookaheadTimes.length; k++) {
        const targetDist = Math.max(25, car.speed * lookaheadTimes[k]);
        const steps = targetDist / Math.max(1e-3, avgSeg);
        const i0 = (baseIdx + Math.floor(steps)) % clLen;
        const i1 = (i0 + 1) % clLen;
        const frac = steps - Math.floor(steps);
        const lx = cl[i0][0] + (cl[i1][0] - cl[i0][0]) * frac;
        const ly = cl[i0][1] + (cl[i1][1] - cl[i0][1]) * frac;
        const rawRel = wrapAngle(Math.atan2(ly - car.y, lx - car.x) - car.angle) / (Math.PI * 0.5);
        const relAngle = rawRel < -1 ? -1 : rawRel > 1 ? 1 : rawRel;
        lookaheadPts.push({ x: lx, y: ly, relAngle });
      }

      if (track.banking && track.banking.length > baseIdx) {
        const rawBank = track.banking[baseIdx];
        localBankDeg = Number.isFinite(rawBank) ? rawBank : 0;

        const aheadDist = Math.max(25, car.speed * 1.2);
        const aheadSteps = aheadDist / Math.max(1e-3, avgSeg);
        const a0 = (baseIdx + Math.floor(aheadSteps)) % clLen;
        const a1 = (a0 + 1) % clLen;
        const aFrac = aheadSteps - Math.floor(aheadSteps);
        const b0 = Number.isFinite(track.banking[a0]) ? track.banking[a0] : 0;
        const b1 = Number.isFinite(track.banking[a1]) ? track.banking[a1] : 0;
        aheadBankDeg = b0 + (b1 - b0) * aFrac;
      }

      if (track.bankSign !== undefined && track.bankSign !== null) {
        if (typeof track.bankSign === 'number') {
          bankSign = Number.isFinite(track.bankSign) ? track.bankSign : 0;
        } else if (track.bankSign.length > baseIdx) {
          bankSign = Number.isFinite(track.bankSign[baseIdx]) ? track.bankSign[baseIdx] : 0;
        }
      }

      if (track.innerWall && track.outerWall && track.innerWall[baseIdx] && track.outerWall[baseIdx]) {
        const inPt = track.innerWall[baseIdx];
        const outPt = track.outerWall[baseIdx];
        const rawLane = projAlongSegment(car.x, car.y, inPt[0], inPt[1], outPt[0], outPt[1]);
        laneRatio = rawLane < 0 ? 0 : rawLane > 1 ? 1 : rawLane;
      }

      if (track.progressiveBanking && localBankDeg > 2) {
        effectiveBankDeg = Math.max(
          0,
          Math.min(C.BANKING_MAX_DEG, localBankDeg + (laneRatio * 2 - 1) * C.BANKING_PROGRESSIVE_DELTA_DEG)
        );
      } else {
        effectiveBankDeg = localBankDeg;
      }
    } else {
      for (let k = 0; k < lookaheadTimes.length; k++) {
        lookaheadPts.push({ x: car.x, y: car.y, relAngle: 0 });
      }
    }
    car.lookaheadPts = lookaheadPts;
    car.currentBankDeg = effectiveBankDeg;

    // Opponent radar (closest active collidable rival within 120 px ahead/beside)
    const fwdX = Math.cos(car.angle);
    const fwdY = Math.sin(car.angle);
    const RADAR_DIST = C.REAR_RADAR_DIST || 120;
    let bestRadarDist = Infinity;
    let bestRadarCross = 0;
    let bestRadarTarget = null;
    let bestRearDist = Infinity;
    if (Array.isArray(cars) && !(env && env.ghostTraffic)) {
      for (let i = 0; i < cars.length; i++) {
        const other = cars[i];
        if (other === car || !isCollidable(other, env)) continue;
        const dx = other.x - car.x;
        const dy = other.y - car.y;
        const d = Math.hypot(dx, dy);
        if (d <= 1e-6 || d > RADAR_DIST) continue;
        const dot = (dx * fwdX + dy * fwdY) / d;
        if (dot > -0.2 && d < bestRadarDist) {
          bestRadarDist = d;
          bestRadarCross = fwdX * dy - fwdY * dx;
          bestRadarTarget = other;
        } else if (dot <= -0.2 && d < bestRearDist) {
          bestRearDist = d;
        }
      }
    }
    const rivalDistNorm = bestRadarTarget ? Math.min(1, bestRadarDist / RADAR_DIST) : 1;
    const rawLatOffset = bestRadarTarget ? (bestRadarCross / bestRadarDist) : 0;
    const rivalLatOffset = rawLatOffset < -1 ? -1 : rawLatOffset > 1 ? 1 : rawLatOffset;
    const rawRelSpeed = bestRadarTarget ? (bestRadarTarget.speed - car.speed) / C.BASE_MAX_SPEED : 0;
    const rivalRelSpeed = rawRelSpeed < -1 ? -1 : rawRelSpeed > 1 ? 1 : rawRelSpeed;
    const rearProx = bestRearDist < Infinity ? Math.max(0, Math.min(1, 1 - bestRearDist / RADAR_DIST)) : 0;
    car.opponentRadar = {
      dist: rivalDistNorm,
      latOffset: rivalLatOffset,
      relSpeed: rivalRelSpeed,
      rearDist: rearProx,
      targetX: bestRadarTarget ? bestRadarTarget.x : null,
      targetY: bestRadarTarget ? bestRadarTarget.y : null
    };

    const compound = C.COMPOUNDS[car.tireCompound] || C.COMPOUNDS[2];
    const compMidC = (compound.optMinC + compound.optMaxC) * 0.5;
    const compHalfC = Math.max(10, (compound.optMaxC - compound.optMinC) * 0.5);
    const rawTempNorm = (car.tireTempC - compMidC) / (compHalfC * 2.0);
    const tireTempNorm = rawTempNorm < -1 ? -1 : rawTempNorm > 1 ? 1 : rawTempNorm;

    const bankingNorm = Math.min(1, Math.max(0, (effectiveBankDeg * 0.5 + aheadBankDeg * 0.5) / C.BANKING_MAX_DEG));

    let crossTrackErr = (laneRatio - 0.5) * 2;
    crossTrackErr = crossTrackErr < -1 ? -1 : crossTrackErr > 1 ? 1 : crossTrackErr;
    let headingErr = 0;
    let curvAhead = 0;
    if (track && Array.isArray(track.centerline) && track.centerline.length > 2 && baseIdx >= 0) {
      const cl = track.centerline;
      const clLen = cl.length;
      const c0 = cl[baseIdx];
      const c1 = cl[(baseIdx + 1) % clLen];
      const centerAngle = Math.atan2(c1[1] - c0[1], c1[0] - c0[0]);
      headingErr = wrapAngle(car.angle - centerAngle) / Math.PI;
      headingErr = headingErr < -1 ? -1 : headingErr > 1 ? 1 : headingErr;

      const avgSeg = (track.trackLength && track.trackLength > 0) ? (track.trackLength / clLen) : 10;
      const aheadIdx = (baseIdx + Math.floor(Math.max(25, car.speed * 1.2) / Math.max(1e-3, avgSeg))) % clLen;
      const p0 = cl[aheadIdx];
      const p1 = cl[(aheadIdx + 1) % clLen];
      const p2 = cl[(aheadIdx + 2) % clLen];
      const a0 = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
      const a1 = Math.atan2(p2[1] - p1[1], p2[0] - p1[0]);
      const rawCurv = wrapAngle(a1 - a0) / Math.max(1e-3, avgSeg);
      const scaledCurv = rawCurv * 80;
      curvAhead = scaledCurv < -1 ? -1 : scaledCurv > 1 ? 1 : scaledCurv;
    }
    const gripMargin = Math.max(-1, Math.min(1, 1 - (car.latUse || 0)));

    const inputs = [
      car.rays[0],
      car.rays[1],
      car.rays[2],
      car.rays[3],
      car.rays[4],
      car.speed / C.BASE_MAX_SPEED,
      Math.max(0, 1 - car.tireWear),
      Math.max(0, car.fuel),
      tireTempNorm,
      lookaheadPts[0].relAngle,
      lookaheadPts[1].relAngle,
      lookaheadPts[2].relAngle,
      rivalDistNorm,
      rivalLatOffset,
      car.prevSteer,
      bankingNorm,
      car.rays[5] !== undefined ? car.rays[5] : 1,
      car.rays[6] !== undefined ? car.rays[6] : 1,
      crossTrackErr,
      headingErr,
      curvAhead,
      gripMargin,
      rivalRelSpeed,
      rearProx,
      Math.max(0, Math.min(1, car.ersEnergy)),
      Math.max(0, Math.min(1, car.slipstreamFactor || 0))
    ];
    const nnOut = (env && typeof env.expertOverrideFn === 'function')
      ? env.expertOverrideFn(car, inputs)
      : forward(car.genome.nnWeights, inputs, car.hiddenContext);
    car.nnTelemetry = nnOut;
    if (nnOut && nnOut.hidden) {
      car.hiddenContext = nnOut.hidden;
    }
    car.ersDeploy = (nnOut && nnOut.ersDeploy !== undefined) ? nnOut.ersDeploy : 0;

    // Apply deterministic driver line-picking variability & stress perturbation
    const baseLineNoise = dTraits ? dTraits.lineNoise : 0;
    const lineNoiseAmp = baseLineNoise + car.stress * 0.025;
    const linePerturb = lineNoiseAmp > 0
      ? Math.sin(simTick * 0.13 + car.id * 2.17) * lineNoiseAmp
      : 0;
    car.steer = Math.max(-1, Math.min(1, nnOut.steer + linePerturb));
    car.prevSteer = car.steer;
    // Launch control: first 45 ticks force full throttle while NN steering stays live
    car.throttle = effectiveHeatTick < C.LAUNCH_CONTROL_TICKS ? 1.0 : nnOut.throttle;
    if (C.GUARD_RAIL) {
      
      
      const rayMin = C.GUARD_RAY_MIN !== undefined ? C.GUARD_RAY_MIN : 0.06;
      const rayMax = C.GUARD_RAY_MAX !== undefined ? C.GUARD_RAY_MAX : 0.16;
      const rayThreat = Math.max(0, Math.min(1, (rayMax - car.rays[2]) / Math.max(1e-6, rayMax - rayMin)));
      const speedThreat = Math.max(0, Math.min(1, (car.speed - 60) / 120));
      const threat = rayThreat * speedThreat;
      if (threat > 0) {
        car.throttle = Math.min(car.throttle, -(C.GUARD_MAX_BRAKE !== undefined ? C.GUARD_MAX_BRAKE : 0.85) * threat);
        if (threat >= 0.95) car.guardHits = (car.guardHits || 0) + 1;
      }
    }

    // 2. Setup parameters, Driver Traits & Calibrated Physics (§9b)
    const sg = car.genome.setupGenes;
    const w = sg.wingTrim;
    const m = sg.engineMap;

    const aeroTopSpeedMult = 1.07 - 0.16 * w;
    const downforceGripMult = 0.88 + 0.28 * w;
    const wingWearMult = 0.85 + 0.35 * w;

    const mapPowerMult = 0.88 + 0.20 * m;
    const mapFuelMult = 0.72 + 0.65 * Math.pow(m, 1.4);

    const dTopSpeed = dTraits ? dTraits.topSpeedMult : 1;
    const dAccel = dTraits ? dTraits.accelMult : 1;
    const dBrake = dTraits ? dTraits.brakeMult : 1;
    const dGrip = dTraits ? dTraits.gripMult : 1;
    const dWear = dTraits ? dTraits.tireWearMult : 1;
    const dFuel = dTraits ? dTraits.fuelMult : 1;
    const dFreshBonus = (dTraits && car.tireWear < 0.25) ? (1 + dTraits.freshTireBonus) : 1;

    const paceMode = car.paceMode || 'BALANCED';
    const paceWearMult = paceMode === 'PUSH' ? 1.16 : (paceMode === 'CONSERVE' ? 0.84 : 1.0);
    const paceFuelMult = paceMode === 'PUSH' ? 1.12 : (paceMode === 'CONSERVE' ? 0.86 : 1.0);

    let vCore = C.BASE_MAX_SPEED * car.effEngine * mapPowerMult * aeroTopSpeedMult * dTopSpeed * (1 - 0.5 * (car.damage || 0));
    if (paceMode === 'CONSERVE') vCore *= 0.985;
    // Fuel-weight physics: lighter car accelerates and brakes better
    let accel = C.BASE_ACCEL * car.effEngine * mapPowerMult * dAccel * (1.08 - 0.14 * car.fuel);
    if (paceMode === 'PUSH') accel *= 1.04;
    const baseBrakeDecel = C.BRAKE_DECEL * dBrake * (1.14 - 0.20 * car.fuel);

    // 2a. Straight-zone detection, Slipstream, Dirty Air & Overtake Mode
    let onStraight = false;
    if (track.straightMask && track.straightMask.length > 0 && track.checkpoints && track.checkpoints.length > 0) {
      const clLen = track.straightMask.length;
      const clIdx = car.startedLap
        ? ((Math.floor(car.lapProgress * clLen) % clLen) + clLen) % clLen
        : (((car.nextCp / track.checkpoints.length) * clLen) | 0) % clLen;
      onStraight = !!track.straightMask[clIdx];
    }

    if (car.overtakeTimer > 0) {
      car.overtakeTimer = Math.max(0, car.overtakeTimer - dt);
      if (car.overtakeTimer <= 0) {
        car.overtakeUnlocked = false;
      }
    }

    let bestSlipstream = 0;
    let bestDirtyAir = 0;
    let overtakeUnlockNow = false;
    let blueFlagNow = false;
    const overtakeCone = C.SLIPSTREAM_MAX_CONE_RAD * 1.5;

    if (isCollidable(car, env) && Array.isArray(cars)) {
      for (let i = 0; i < cars.length; i++) {
        const other = cars[i];
        if (other === car || !isCollidable(other, env)) continue;
        const dx = other.x - car.x;
        const dy = other.y - car.y;
        const d = Math.hypot(dx, dy);

        // Blue flag detection: lapping car within 85 px behind/alongside
        if (safetyCarState === 'NONE' && other.laps > car.laps && d <= 85) {
          const fwdDot = d > 1e-6 ? (dx * fwdX + dy * fwdY) / d : 0;
          if (fwdDot <= 0.25) {
            blueFlagNow = true;
          }
        }

        if (d < C.SLIPSTREAM_MIN_DIST * 0.5) continue;

        const headingDiff = Math.abs(wrapAngle(other.angle - car.angle));
        if (headingDiff > Math.PI * 0.4) continue;

        const relAngle = Math.abs(wrapAngle(Math.atan2(dy, dx) - car.angle));
        if (
          relAngle <= C.SLIPSTREAM_MAX_CONE_RAD &&
          d >= C.SLIPSTREAM_MIN_DIST &&
          d <= C.SLIPSTREAM_MAX_DIST &&
          other.speed > 40
        ) {
          const coneFactor = Math.max(0, 1 - relAngle / C.SLIPSTREAM_MAX_CONE_RAD);
          const peakDist = 35;
          let slipDistFactor;
          if (d < peakDist) {
            slipDistFactor = 0.35 + 0.65 * ((d - C.SLIPSTREAM_MIN_DIST) / (peakDist - C.SLIPSTREAM_MIN_DIST));
          } else {
            slipDistFactor = Math.max(0, 1 - (d - peakDist) / (C.SLIPSTREAM_MAX_DIST - peakDist));
          }
          const slip = slipDistFactor * (0.5 + 0.5 * coneFactor);
          if (slip > bestSlipstream) bestSlipstream = slip;

          const dirtyProx = Math.max(0, 1 - (d - C.SLIPSTREAM_MIN_DIST) / (C.SLIPSTREAM_MAX_DIST - C.SLIPSTREAM_MIN_DIST));
          const cornerWeight = onStraight ? 0.25 : 1.0;
          const dirty = dirtyProx * coneFactor * cornerWeight;
          if (dirty > bestDirtyAir) bestDirtyAir = dirty;
        }

        if (onStraight && safetyCarState === 'NONE' && relAngle <= overtakeCone && other.speed > 40) {
          const gapSec = d / Math.max(car.speed, 120);
          if (gapSec <= C.OVERTAKE_GAP_SEC) {
            overtakeUnlockNow = true;
          }
        }
      }
    }

    car.slipstreamFactor = bestSlipstream;
    car.dirtyAirFactor = bestDirtyAir;
    car.blueFlagActive = blueFlagNow;

    if (car.blueFlagActive) {
      vCore *= 0.91;
    }

    if (overtakeUnlockNow) {
      if (!car.overtakeUnlocked) {
        car.ersEnergy = Math.min(1.0, car.ersEnergy + C.OVERTAKE_ERS_BONUS);
      }
      car.overtakeUnlocked = true;
      car.overtakeTimer = 5.0;
    }

    const slipBonus = car.slipstreamFactor > 0 ? (C.SLIPSTREAM_SPEED_BONUS * car.slipstreamFactor) : 0;

    // 2b. 2026 Active Aero (X-Mode on dry straights, Z-Mode in corners/wet/SC)
    let xBonus = 0;
    if (onStraight && wetness < 0.35 && safetyCarState === 'NONE') {
      car.aeroMode = 'X';
      xBonus = C.ACTIVE_AERO_X_SPEED_BONUS;
    } else {
      car.aeroMode = 'Z';
    }

    // 2c. ERS Harvest & Boost deployment
    let ersHarvest = C.ERS_HARVEST_PASSIVE_PER_SEC * dt;
    if (paceMode === 'PUSH') {
      ersHarvest += 0.045 * dt;
    }
    if (car.throttle < -0.15) {
      ersHarvest += C.ERS_HARVEST_BRAKE_PER_SEC * dt;
    }
    car.ersEnergy = Math.min(1.0, car.ersEnergy + ersHarvest);

    let ersBonus = 0;
    if (
      (car.ersDeploy > 0.25 || (car.overtakeTimer > 0 && car.aeroMode === 'X')) &&
      car.throttle > 0.35 &&
      car.ersEnergy > 0.08 &&
      safetyCarState === 'NONE' &&
      car.fuel > 0
    ) {
      car.boostActive = true;
      car.ersEnergy = Math.max(0, car.ersEnergy - C.ERS_DRAIN_PER_SEC * dt);
      ersBonus = C.ERS_BOOST_SPEED_BONUS;
      accel *= (1 + C.ERS_BOOST_ACCEL_BONUS);
    } else {
      car.boostActive = false;
      if (car.ersDeploy < -0.25) {
        car.ersEnergy = Math.min(1.0, car.ersEnergy + 0.08 * dt);
        ersBonus = -0.03;
      }
    }

    const bonus = Math.min(C.MAX_BONUS_STACK, (1 + slipBonus) * (1 + xBonus) * (1 + ersBonus));
    let vMax = vCore * bonus;

    // Friction circle: previous tick's lateral usage limits longitudinal accel & braking
    const prevLatUse = Math.max(0, Math.min(1, car.latUse || 0));
    const longAvail = Math.sqrt(Math.max(0.15, 1 - prevLatUse * prevLatUse));
    const accelEff = accel * longAvail;
    const effectiveBrakeDecel = baseBrakeDecel * (0.35 + 0.65 * longAvail);

    // 2d. Safety Car / VSC speed cap
    if (safetyCarState === 'SC') {
      const cap = Number.isFinite(car.scSpeedCap) ? car.scSpeedCap : (C.BASE_MAX_SPEED * C.SC_SPEED_CAP_RATIO);
      vMax = Math.min(vMax, cap);
      if (car.speed > cap) {
        car.speed = Math.max(cap, car.speed - Math.min(effectiveBrakeDecel * 0.6, (car.speed - cap) * 4) * dt);
      }
    } else if (safetyCarState === 'VSC') {
      vMax = Math.min(vMax, C.BASE_MAX_SPEED * C.VSC_SPEED_CAP_RATIO);
    }

    // Drag-based speed model (No reverse gear; terminal speed -> vMax * sqrt(throttle))
    const vRatioSq = Math.pow(car.speed / Math.max(1, vMax), 2);
    if (car.fuel <= 0) {
      car.speed -= C.DRY_COAST_RESIST * dt;
      car.speed -= C.ROLLING_DRAG * car.speed * dt;
      if (car.speed < C.DRY_MECH_SPEED) {
        car.speed = 0;
        car.status = 'DRY';
        car.retireTick = simTick;
        if (callbacks && callbacks.onRetire) callbacks.onRetire(car, 'DRY');
        return;
      }
    } else if (car.throttle > 0) {
      car.speed += accelEff * (car.throttle - vRatioSq) * dt;
    } else if (car.throttle < 0) {
      car.speed += (effectiveBrakeDecel * car.throttle - accelEff * vRatioSq * 0.4) * dt;
    } else {
      car.speed += (-C.COAST_RESIST - accelEff * vRatioSq * 0.4) * dt;
    }
    if (car.speed < 0) car.speed = 0;

    // 3. Lateral Grip, Weather, Track Evolution, Wet Tires, Thermal Window & Slip Model (§9b)
    const fuelWeightGripMult = 1.12 - 0.18 * car.fuel;
    const fuelTurnRateMult = 1.08 - 0.12 * car.fuel;
    const tireConditionFactor = car.tireWear < 0.90
      ? 1.0 - 0.45 * car.tireWear
      : Math.max(0.25, 0.595 - 2.5 * (car.tireWear - 0.90));

    // Surface / tire wet-dry grip interaction
    let surfaceTireGripMult = 1.0;
    if (compound.isWet) {
      // Wet tires excel in rain; slightly softer/squirmier on bone-dry track
      surfaceTireGripMult = 0.92 + 0.10 * wetness + (dTraits ? dTraits.wetGripBonus * wetness : 0);
    } else {
      // Dry slicks lose significant grip in wet conditions
      surfaceTireGripMult = Math.max(0.58, 1.0 - 0.34 * wetness + (dTraits ? dTraits.wetGripBonus * wetness * 0.5 : 0));
    }

    const dirtyAirMult = 1 - C.DIRTY_AIR_GRIP_PENALTY * car.dirtyAirFactor;
    const coldDelta = car.tireTempC < compound.optMinC ? (compound.optMinC - car.tireTempC) : 0;
    const coldMult = coldDelta > 0 ? (1 - 0.12 * Math.min(1, coldDelta / 30)) : 1.0;
    const thermalGripMult =
      coldMult *
      (1 - C.TIRE_GRAINING_MAX_PENALTY * car.graining) *
      (1 - C.TIRE_BLISTER_MAX_PENALTY * car.blistering);
    const confidenceGripMult = 1 + 0.025 * car.confidence;
    const maxLatGrip =
      C.BASE_LAT_GRIP *
      car.effAero *
      compound.gripMult *
      downforceGripMult *
      tireConditionFactor *
      fuelWeightGripMult *
      weatherGripMult *
      trackGripMult *
      surfaceTireGripMult *
      dGrip *
      dFreshBonus *
      dirtyAirMult *
      thermalGripMult *
      confidenceGripMult *
      (1 - (car.damage || 0));
    const desiredTurn = car.steer * C.MAX_STEER_RATE * fuelTurnRateMult * Math.min(1, car.speed / 70);
    const latDemand = Math.abs(desiredTurn) * car.speed;

    // Inclined-plane banking grip & centripetal component
    const bankRad = (effectiveBankDeg * Math.PI) / 180;
    const bankSin = Math.sin(bankRad);
    let effectiveMaxLatGrip = maxLatGrip;
    if (effectiveBankDeg > 0.5 && bankSign !== 0) {
      if (Math.abs(desiredTurn) < 0.05) {
        effectiveMaxLatGrip = maxLatGrip;
      } else if (Math.sign(desiredTurn) === Math.sign(bankSign)) {
        const normalGripMult = 1 + C.BANKING_NORMAL_GRIP_SIN_GAIN * bankSin;
        const bankCentripetal = C.BASE_LAT_GRIP * C.BANKING_CENTRIPETAL_TAN_GAIN * Math.tan(bankRad);
        effectiveMaxLatGrip = maxLatGrip * normalGripMult + bankCentripetal;
      } else {
        effectiveMaxLatGrip = maxLatGrip * (1 - C.BANKING_AGAINST_PENALTY * bankSin);
      }
    }

    car.latUse = Math.min(1, latDemand / Math.max(1, effectiveMaxLatGrip));
    let actualTurn = desiredTurn;
    let slipRatio = 0;
    if (latDemand > effectiveMaxLatGrip && effectiveMaxLatGrip > 1) {
      slipRatio = (latDemand - effectiveMaxLatGrip) / effectiveMaxLatGrip;
      actualTurn = Math.sign(desiredTurn) * (effectiveMaxLatGrip / Math.max(car.speed, 1));
      car.speed *= Math.max(0, 1 - C.SLIP_SPEED_BLEED * Math.min(1, slipRatio) * dt);
    }
    car.slipRatio = slipRatio;

    // 3a. 1D Tire Thermal Model (heating, cooling, graining, blistering)
    const ambientC = (env && env.ambientTempC) || 28;
    const coolTargetC = ambientC + (wetness > 0.2 ? -10 * wetness : 0);
    const speedNorm = Math.min(1.4, car.speed / C.BASE_MAX_SPEED);
    const speedRatioBase = car.speed / C.BASE_MAX_SPEED;
    const speedSqNorm = Math.min(1.5, speedRatioBase * speedRatioBase);
    const bankHeatMult = 1 + C.BANKING_HEAT_LOAD_GAIN * bankSin * Math.min(1.3, speedRatioBase);
    const bankWearMult = 1 + C.BANKING_WEAR_LOAD_GAIN * bankSin * speedSqNorm;
    const latLoad = Math.min(1.6, latDemand / Math.max(1, effectiveMaxLatGrip));
    const heatGen =
      (speedNorm * 2.4 +
        latLoad * 3.8 +
        slipRatio * 10.0 +
        (car.throttle > 0 ? car.throttle * 1.3 : 0)) *
      bankHeatMult;
    const coolRate = 0.086 * (0.4 + 0.6 * speedNorm) * (1 + 0.30 * wetness);
    car.tireTempC += (heatGen - coolRate * (car.tireTempC - coolTargetC)) * dt;
    if (car.tireTempC < 5) car.tireTempC = 5;
    else if (car.tireTempC > 165) car.tireTempC = 165;

    if (car.tireTempC < compound.optMinC) {
      if (slipRatio > 0.12) {
        car.graining = Math.min(1, car.graining + 0.14 * dt);
      } else {
        car.graining = Math.max(0, car.graining - 0.04 * dt);
      }
    } else {
      car.graining = Math.max(0, car.graining - 0.04 * dt);
    }

    if (car.tireTempC > compound.optMaxC) {
      car.blistering = Math.min(1, car.blistering + 0.09 * dt);
    } else if (car.tireTempC < compound.optMaxC - 5) {
      car.blistering = Math.max(0, car.blistering - 0.01 * dt);
    }

    // 3b. Driver Stress & Confidence update
    if (car.dirtyAirFactor > 0.25 || slipRatio > C.SKID_SLIP_THRESHOLD) {
      const stressGain =
        (car.dirtyAirFactor > 0.25 ? 0.14 : 0) +
        (slipRatio > C.SKID_SLIP_THRESHOLD ? Math.min(0.30, slipRatio * 0.8) : 0);
      car.stress = Math.min(1, car.stress + stressGain * dt);
      if (slipRatio > 0.15) {
        car.confidence = Math.max(0, car.confidence - 0.08 * dt);
      }
    } else {
      car.stress = Math.max(0, car.stress - 0.18 * dt);
      if (car.speed > 60) {
        car.confidence = Math.min(1, car.confidence + 0.06 * dt);
      }
    }

    // Emit skid marks when slipping or heavy braking
    if ((slipRatio > C.SKID_SLIP_THRESHOLD || (car.throttle < C.SKID_BRAKE_THRESHOLD && car.speed > 55)) && callbacks && callbacks.onSkid) {
      callbacks.onSkid(car);
    }

    // 4. Integrate position with yaw smoothing
    const prevX = car.x;
    const prevY = car.y;
    car.yawRate += (actualTurn - car.yawRate) * Math.min(1, dt / C.YAW_TAU);
    car.angle += car.yawRate * dt;
    car.x += Math.cos(car.angle) * car.speed * dt;
    car.y += Math.sin(car.angle) * car.speed * dt;
    car.speedSum += car.speed;
    car.speedSamples += 1;
    const qIdx = Math.max(0, Math.min(3, Math.floor((car.lapProgress || 0) * 4)));
    car.quarterSpeedSum[qIdx] += car.speed;
    car.quarterSpeedCount[qIdx] += 1;

    // Low-speed apron gravity drift on steep banking
    if (
      effectiveBankDeg > 8 &&
      car.speed < 90 &&
      baseIdx >= 0 &&
      track.innerWall &&
      track.outerWall &&
      track.innerWall[baseIdx] &&
      track.outerWall[baseIdx]
    ) {
      const inPt = track.innerWall[baseIdx];
      const outPt = track.outerWall[baseIdx];
      const inDx = inPt[0] - outPt[0];
      const inDy = inPt[1] - outPt[1];
      const inLen = Math.hypot(inDx, inDy);
      if (inLen > 1e-6) {
        const drift = C.BANKING_APRON_DRIFT_RATE * bankSin * (1 - car.speed / 90) * dt;
        car.x += (inDx / inLen) * drift;
        car.y += (inDy / inLen) * drift;
      }
    }

    // 5. Track-normalized Tire Wear & Fuel Burn (§9b)
    const distPx = car.speed * dt;
    const baseWearPerPx = 1.0 / (C.TIRE_BASE_LIFE_LAPS * track.trackLength);
    const fuelWearMult = 0.78 + 0.36 * car.fuel;
    // Wet tires degrade rapidly when the track turns dry
    let wetDryWearMult = 1.0;
    if (compound.isWet && wetness < 0.30) {
      wetDryWearMult = 1.0 + 1.8 * (1.0 - wetness / 0.30); // up to 2.8x wear on dry asphalt
    } else if (!compound.isWet && wetness > 0.35) {
      wetDryWearMult = 0.90; // wet cools slicks slightly, though slip still wears them
    }

    const wearDelta =
      distPx *
      baseWearPerPx *
      compound.wearMult *
      wingWearMult *
      car.effTireSens *
      fuelWearMult *
      weatherWearMult *
      wetDryWearMult *
      dWear *
      paceWearMult *
      bankWearMult *
      (1 + 0.55 * car.blistering) *
      (1 + 0.8 * (latDemand / Math.max(1, effectiveMaxLatGrip)) + 1.8 * slipRatio);

    car.tireWear = Math.min(1.0, car.tireWear + wearDelta);
    car.totalWearAccumulated += wearDelta;

    if (car.throttle > 0 && car.fuel > 0) {
      const baseFuelPerPx = 1.0 / (15.0 * track.trackLength);
      const fuelDelta =
        distPx *
        baseFuelPerPx *
        (0.25 + 0.75 * car.throttle) *
        mapFuelMult *
        paceFuelMult *
        car.effEngine *
        dFuel *
        (0.75 + 0.25 * (car.speed / C.BASE_MAX_SPEED));
      const actualBurn = Math.min(car.fuel, fuelDelta);
      car.fuel -= actualBurn;
      car.totalFuelBurned += actualBurn;
    }

    // 6. Wall collision check (graduated wall contact in Race/Quali; restart in Practice)
    let hit = track.spatialGrid.wallContact(car.x, car.y, C.CAR_RADIUS);
    if (hit) {
      const crashX = car.x;
      const crashY = car.y;
      if (allowPracticeRestart) {
        car.wallHits += 1;
        // During Practice, restart at S/F with a brief ghost window so training continues
        restartCarAtStartFinish(car, track, simTick);
        if (callbacks && callbacks.onWallRestart) callbacks.onWallRestart(car, crashX, crashY);
        return;
      }
      if (car.wallCooldownSec <= 0) {
        car.wallHits += 1;
        const vx = Math.cos(car.angle) * car.speed;
        const vy = Math.sin(car.angle) * car.speed;
        const vn = vx * hit.nx + vy * hit.ny;
        const impact = Math.max(0, -vn);
        if (impact > C.WALL_FATAL_SPEED_RATIO * C.BASE_MAX_SPEED * 0.6 || car.wallHits >= C.WALL_MAX_HITS) {
          car.speed = 0;
          car.status = 'WALL';
          car.retireTick = simTick;
          if (callbacks && callbacks.onRetire) callbacks.onRetire(car, 'WALL');
          return;
        }
        const origNx = hit.nx;
        const origNy = hit.ny;
        for (let iter = 0; iter < 4 && hit; iter++) {
          car.x += hit.nx * (hit.pen + 1);
          car.y += hit.ny * (hit.pen + 1);
          hit = track.spatialGrid.wallContact(car.x, car.y, C.CAR_RADIUS);
        }
        const rx = vx - 1.35 * Math.min(0, vn) * origNx;
        const ry = vy - 1.35 * Math.min(0, vn) * origNy;
        if (rx * rx + ry * ry > 1e-6) {
          car.angle = Math.atan2(ry, rx);
        }
        car.speed *= C.WALL_SCRUB;
        car.damage = Math.min(C.WALL_DAMAGE_MAX, (car.damage || 0) + C.WALL_DAMAGE_PER_HIT);
        car.timePenaltySec = (car.timePenaltySec || 0) + C.WALL_TIME_PENALTY_SEC;
        car.wallCooldownSec = C.WALL_HIT_COOLDOWN_SEC;
        car.lapInvalid = true;
        if (callbacks && callbacks.onWallScrape) {
          callbacks.onWallScrape(car, crashX, crashY);
        }
      } else {
        for (let iter = 0; iter < 4 && hit; iter++) {
          car.x += hit.nx * (hit.pen + 1);
          car.y += hit.ny * (hit.pen + 1);
          hit = track.spatialGrid.wallContact(car.x, car.y, C.CAR_RADIUS);
        }
      }
    }

    // 7. Checkpoints & Lap Crossing (includes 100-lap check & pit entry)
    updateCheckpointsAndLaps(car, prevX, prevY, track, simTick, callbacks);
    car.skipPitThisTick = false;

    // 8. Mechanical issue / Stagnation check (after launch control)
    if (effectiveHeatTick >= C.LAUNCH_CONTROL_TICKS) {
      if (car.speed < 8) {
        car.stationaryTicks += 1;
      } else {
        car.stationaryTicks = 0;
      }

      const progKey = car.laps + car.lapProgress;
      if (progKey > car.lastProgressKey + 0.002) {
        car.lastProgressKey = progKey;
        car.noProgressTicks = 0;
      } else {
        car.noProgressTicks += 1;
      }

      if (car.stationaryTicks >= C.MECH_STATIONARY_TICKS || car.noProgressTicks >= C.MECH_NO_PROGRESS_TICKS) {
        if (allowPracticeRestart) {
          // During Practice, cars with mechanical/stall issues restart at S/F to keep training
          car.mechRestarts += 1;
          restartCarAtStartFinish(car, track, simTick);
          if (callbacks && callbacks.onMechRestart) callbacks.onMechRestart(car);
          return;
        }
        car.speed = 0;
        car.status = 'MECH';
        car.retireTick = simTick;
        if (callbacks && callbacks.onRetire) callbacks.onRetire(car, 'MECH');
      }
    }
  }

  // Deterministic Car-Car circle collision in fixed index order (§3)
  function resolveCarCollisions(cars, simTick, heatTick, contactPairs, onSpark, onCollisionFault, onCarContact, env) {
    if (env && env.ghostTraffic) return;
    const minDist = C.CAR_RADIUS * 2;
    const minDistSq = minDist * minDist;

    for (let i = 0; i < cars.length; i++) {
      const a = cars[i];
      if (!isCollidable(a)) continue;

      for (let j = i + 1; j < cars.length; j++) {
        const b = cars[j];
        if (!isCollidable(b)) continue;

        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dSq = dx * dx + dy * dy;
        if (dSq < minDistSq && dSq > 1e-6) {
          const d = Math.sqrt(dSq);
          const nx = dx / d;
          const ny = dy / d;
          const overlap = (minDist - d) * 0.5;

          // Always perform positional separation
          a.x -= nx * overlap;
          a.y -= ny * overlap;
          b.x += nx * overlap;
          b.y += ny * overlap;

          // Event-based deduplication across consecutive ticks
          const pairKey = Math.min(a.id, b.id) * 16 + Math.max(a.id, b.id);
          const isNewEvent = contactPairs ? (contactPairs.get(pairKey) !== simTick - 1) : true;
          if (contactPairs) contactPairs.set(pairKey, simTick);
          if (!isNewEvent) continue;

          // Forward closing speed along collision normal
          const approachA = (Math.cos(a.angle) * nx + Math.sin(a.angle) * ny) * a.speed;
          const approachB = (Math.cos(b.angle) * (-nx) + Math.sin(b.angle) * (-ny)) * b.speed;
          const vc = Math.max(0, approachA) + Math.max(0, approachB);

          // Side-by-side rubbing below threshold: separation only
          if (vc <= C.CONTACT_MIN_CLOSING) continue;

          // Speed loss proportional to each car's closing approach
          a.speed = Math.max(0, a.speed - Math.max(0, approachA) * C.CONTACT_SPEED_LOSS);
          b.speed = Math.max(0, b.speed - Math.max(0, approachB) * C.CONTACT_SPEED_LOSS);

          // Yaw nudge on trailing car (higher approach)
          const trailing = approachA >= approachB ? a : b;
          const tnx = trailing === a ? nx : -nx;
          const tny = trailing === a ? ny : -ny;
          const cross = Math.cos(trailing.angle) * tny - Math.sin(trailing.angle) * tnx;
          trailing.angle += Math.sign(cross || 1) * C.CONTACT_YAW_NUDGE * Math.min(1, vc / 120);

          // Determine single at-fault car (higher approach with +10 px/s hysteresis)
          let faultCar;
          if (approachA > approachB + 10) {
            faultCar = a;
          } else if (approachB > approachA + 10) {
            faultCar = b;
          } else {
            faultCar = a.speed >= b.speed ? a : b;
          }
          const victimCar = faultCar === a ? b : a;

          // Penalty only after lap-1 start grace window and below per-race penalty cap
          const totalPens = (faultCar.penaltiesServed || 0) + (faultCar.driveThroughPending ? 1 : 0);
          if (
            faultCar.penaltyCooldownSec <= 0 &&
            totalPens < C.MAX_PENALTIES_PER_RACE &&
            heatTick >= C.START_GRACE_TICKS
          ) {
            faultCar.carCollisions += 1;
            faultCar.penaltyCooldownSec = C.PENALTY_COOLDOWN_SEC;
            if (!faultCar.driveThroughPending) {
              faultCar.driveThroughPending = true;
              if (onCollisionFault) {
                onCollisionFault(faultCar, victimCar);
              }
            }
          }

          if (onCarContact) {
            onCarContact(faultCar, victimCar, vc);
          }

          if (onSpark) {
            onSpark((a.x + b.x) * 0.5, (a.y + b.y) * 0.5);
          }
        }
      }
    }
  }

  global.NeuroPhysics = {
    createCar,
    stepCar,
    pitServiceSec,
    enterPitBox,
    enterDriveThrough,
    resolveCarCollisions,
    isCollidable,
    isRetired
  };
})(typeof window !== 'undefined' ? window : globalThis);
