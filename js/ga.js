// ============================================================================
// Per-Team Genetic Algorithm & Setup Evolution (§4a, §6, §9d)
// ============================================================================
(function (global) {
  'use strict';

  const C = global.NeuroConfig;
  const { WEIGHT_COUNT, REC_COUNT, createPriorWeights } = global.NeuroNN;

  const IN = C.NN_INPUTS;
  const HID = C.NN_HIDDEN;
  const OUT = C.NN_OUTPUTS;
  const REC = REC_COUNT || C.NN_RECURRENT_UNITS || 4;
  const rhBase = IN * HID;
  const hbBase = rhBase + REC * HID;
  const hoBase = hbBase + HID;
  const obBase = hoBase + HID * OUT;
  let nextGenomeId = 1;

  function clamp(v, min, max) {
    return v < min ? min : v > max ? max : v;
  }

  function pickDifferentCompound(primary, offered, rng) {
    const alts = offered.filter((c) => c !== primary);
    return alts[rng.int(0, alts.length - 1)];
  }

  function createDiverseSetup(index, rng, offeredDry) {
    const offered = offeredDry && offeredDry.length === 3 ? offeredDry : [1, 2, 3];
    const primary = offered[index % 3];
    const second = offered[(index + 1 + (index % 2)) % 3];
    return {
      tireCompound: primary,
      secondCompound: second === primary ? pickDifferentCompound(primary, offered, rng) : second,
      wingTrim: clamp(rng.range(0.15, 0.85), 0, 1),
      engineMap: clamp(rng.range(0.20, 0.90), 0, 1),
      startFuelRatio: clamp(rng.range(0.50, 1.00), 0.40, 1.00),
      refuelTarget: clamp(rng.range(0.55, 1.00), 0.40, 1.00),
      pitTireThreshold: clamp(rng.range(0.60, 0.88), 0.55, 0.90),
      pitFuelThreshold: clamp(rng.range(0.06, 0.18), 0.04, 0.20)
    };
  }

  function cloneSetup(s) {
    return {
      tireCompound: s.tireCompound,
      secondCompound: s.secondCompound,
      wingTrim: s.wingTrim,
      engineMap: s.engineMap,
      startFuelRatio: s.startFuelRatio,
      refuelTarget: s.refuelTarget,
      pitTireThreshold: s.pitTireThreshold,
      pitFuelThreshold: s.pitFuelThreshold
    };
  }

  function createInitialPool(rng, poolSize = C.POOL_SIZE, offeredDry = [1, 2, 3]) {
    const pool = [];
    for (let i = 0; i < poolSize; i++) {
      pool.push({
        id: nextGenomeId++,
        nnWeights: createPriorWeights(rng),
        setupGenes: createDiverseSetup(i, rng, offeredDry),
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
    }
    return pool;
  }

  function isUnevaluated(g) {
    return g.qualiFitness === null && g.raceFitness === null;
  }

  function computePoolDiversity(pool) {
    if (!Array.isArray(pool) || pool.length < 2) return 0;
    let sumDist = 0;
    let pairs = 0;
    const invSqrtW = 1 / Math.sqrt(WEIGHT_COUNT);
    for (let i = 0; i < pool.length; i++) {
      const wa = pool[i].nnWeights;
      if (!wa) continue;
      for (let j = i + 1; j < pool.length; j++) {
        const wb = pool[j].nnWeights;
        if (!wb) continue;
        let sq = 0;
        for (let k = 0; k < wa.length; k++) {
          const d = wa[k] - wb[k];
          sq += d * d;
        }
        sumDist += Math.sqrt(sq) * invSqrtW;
        pairs++;
      }
    }
    return pairs > 0 ? sumDist / pairs : 0;
  }

  // Record fitness with eval-count-decayed EMA (N0)
  function recordFitness(genome, phase, score) {
    genome.evalCount = (genome.evalCount || 0) + 1;
    if (phase === 'PRACTICE_1' || phase === 'PRACTICE_2' || phase === 'QUALIFYING') {
      if (genome.qualiFitness === null) {
        genome.qualiFitness = score;
        genome.qualiEvals = 1;
      } else {
        const prevEvals = genome.qualiEvals || 1;
        const alpha = Math.max(0.2, 1 / (1 + prevEvals));
        genome.qualiFitness = genome.qualiFitness * (1 - alpha) + score * alpha;
        genome.qualiEvals = prevEvals + 1;
      }
    } else if (phase === 'RACE') {
      if (genome.raceFitness === null) {
        genome.raceFitness = score;
        genome.raceEvals = 1;
      } else {
        const prevEvals = genome.raceEvals || 1;
        const alpha = Math.max(0.2, 1 / (1 + prevEvals));
        genome.raceFitness = genome.raceFitness * (1 - alpha) + score * alpha;
        genome.raceEvals = prevEvals + 1;
      }
    }
  }

  function sortPoolByQuali(pool) {
    pool.sort((a, b) => {
      const fa = a.qualiFitness === null ? -Infinity : a.qualiFitness;
      const fb = b.qualiFitness === null ? -Infinity : b.qualiFitness;
      return fb - fa;
    });
  }

  function sortPoolByRace(pool) {
    pool.sort((a, b) => {
      const fa = a.raceFitness === null ? -Infinity : a.raceFitness;
      const fb = b.raceFitness === null ? -Infinity : b.raceFitness;
      if (fb !== fa) return fb - fa;
      const qa = a.qualiFitness === null ? -Infinity : a.qualiFitness;
      const qb = b.qualiFitness === null ? -Infinity : b.qualiFitness;
      return qb - qa;
    });
  }

  function tournamentPick(candidates, rng) {
    const k = Math.min(3, candidates.length);
    let best = candidates[rng.int(0, candidates.length - 1)];
    for (let i = 1; i < k; i++) {
      const c = candidates[rng.int(0, candidates.length - 1)];
      if (c._rankScore > best._rankScore) best = c;
    }
    return best;
  }

  function breedOffspring(parentA, parentB, rng, mutationRate, offeredDry, parcFermeLocked = false) {
    const offered = offeredDry && offeredDry.length === 3 ? offeredDry : [1, 2, 3];
    const childWeights = new Float64Array(WEIGHT_COUNT);
    const wa = parentA.nnWeights;
    const wb = parentB.nnWeights;

    // Coherent hidden neuron crossover preserving co-adapted hidden units (ih + rh + hb + ho)
    for (let h = 0; h < HID; h++) {
      const choice = rng.next();
      if (choice < 0.40) {
        for (let i = 0; i < IN; i++) {
          childWeights[h * IN + i] = wa[h * IN + i];
        }
        for (let r = 0; r < REC; r++) {
          childWeights[rhBase + h * REC + r] = wa[rhBase + h * REC + r];
        }
        childWeights[hbBase + h] = wa[hbBase + h];
        for (let o = 0; o < OUT; o++) {
          childWeights[hoBase + o * HID + h] = wa[hoBase + o * HID + h];
        }
      } else if (choice < 0.80) {
        for (let i = 0; i < IN; i++) {
          childWeights[h * IN + i] = wb[h * IN + i];
        }
        for (let r = 0; r < REC; r++) {
          childWeights[rhBase + h * REC + r] = wb[rhBase + h * REC + r];
        }
        childWeights[hbBase + h] = wb[hbBase + h];
        for (let o = 0; o < OUT; o++) {
          childWeights[hoBase + o * HID + h] = wb[hoBase + o * HID + h];
        }
      } else {
        const alpha = rng.range(0.25, 0.75);
        const beta = 1 - alpha;
        for (let i = 0; i < IN; i++) {
          childWeights[h * IN + i] = alpha * wa[h * IN + i] + beta * wb[h * IN + i];
        }
        for (let r = 0; r < REC; r++) {
          childWeights[rhBase + h * REC + r] = alpha * wa[rhBase + h * REC + r] + beta * wb[rhBase + h * REC + r];
        }
        childWeights[hbBase + h] = alpha * wa[hbBase + h] + beta * wb[hbBase + h];
        for (let o = 0; o < OUT; o++) {
          childWeights[hoBase + o * HID + h] = alpha * wa[hoBase + o * HID + h] + beta * wb[hoBase + o * HID + h];
        }
      }
    }

    // Output biases
    for (let o = 0; o < OUT; o++) {
      const choice = rng.next();
      if (choice < 0.40) {
        childWeights[obBase + o] = wa[obBase + o];
      } else if (choice < 0.80) {
        childWeights[obBase + o] = wb[obBase + o];
      } else {
        const alpha = rng.range(0.25, 0.75);
        childWeights[obBase + o] = alpha * wa[obBase + o] + (1 - alpha) * wb[obBase + o];
      }
    }

    // Self-adaptive mutation sigma (N2) + Mutation + 20% Prior Pull
    const parentMeanSigma = ((parentA.mutSigma || 0.14) + (parentB.mutSigma || 0.14)) * 0.5;
    const childSigma = clamp(parentMeanSigma * Math.exp(0.2 * rng.gaussian(0, 1)), 0.03, 0.40);
    const scaledSigma = childSigma * (mutationRate / Math.max(0.01, C.DEFAULT_MUTATION_RATE));
    for (let i = 0; i < WEIGHT_COUNT; i++) {
      let w = childWeights[i];
      const r = rng.next();
      if (r < 0.01) {
        w += rng.gaussian(0, 0.5);
      } else if (r < 0.01 + mutationRate) {
        w += rng.gaussian(0, scaledSigma);
      }
      childWeights[i] = clamp(w, -4.5, 4.5);
    }
    if (rng.next() < 0.20) {
      const prior = createPriorWeights(rng);
      for (let i = 0; i < WEIGHT_COUNT; i++) {
        childWeights[i] = clamp(0.95 * childWeights[i] + 0.05 * prior[i], -4.5, 4.5);
      }
    }

    let childSetup;
    if (parcFermeLocked) {
      childSetup = cloneSetup(parentA.setupGenes);
    } else {
      const sa = parentA.setupGenes;
      const sb = parentB.setupGenes;
      childSetup = {
        tireCompound: rng.next() < 0.5 ? sa.tireCompound : sb.tireCompound,
        secondCompound: rng.next() < 0.5 ? sa.secondCompound : sb.secondCompound,
        wingTrim: rng.next() < 0.5 ? sa.wingTrim : sb.wingTrim,
        engineMap: rng.next() < 0.5 ? sa.engineMap : sb.engineMap,
        startFuelRatio: rng.next() < 0.5 ? sa.startFuelRatio : sb.startFuelRatio,
        refuelTarget: rng.next() < 0.5 ? sa.refuelTarget : sb.refuelTarget,
        pitTireThreshold: rng.next() < 0.5 ? sa.pitTireThreshold : sb.pitTireThreshold,
        pitFuelThreshold: rng.next() < 0.5 ? sa.pitFuelThreshold : sb.pitFuelThreshold
      };

      const compMutProb = Math.max(C.COMPOUND_MUTATION_RATE, mutationRate * 0.8);
      if (!offered.includes(childSetup.tireCompound) || rng.next() < compMutProb) {
        childSetup.tireCompound = offered[rng.int(0, 2)];
      }
      if (!offered.includes(childSetup.secondCompound) || childSetup.secondCompound === childSetup.tireCompound || rng.next() < compMutProb) {
        childSetup.secondCompound = pickDifferentCompound(childSetup.tireCompound, offered, rng);
      }

      const mutateContinuous = (val, min, max, std) => {
        if (rng.next() < mutationRate) {
          return clamp(val + rng.gaussian(0, std), min, max);
        }
        return val;
      };

      childSetup.wingTrim = mutateContinuous(childSetup.wingTrim, 0, 1, 0.10);
      childSetup.engineMap = mutateContinuous(childSetup.engineMap, 0, 1, 0.10);
      childSetup.startFuelRatio = mutateContinuous(childSetup.startFuelRatio, 0.40, 1.00, 0.08);
      childSetup.refuelTarget = mutateContinuous(childSetup.refuelTarget, 0.40, 1.00, 0.08);
      childSetup.pitTireThreshold = mutateContinuous(childSetup.pitTireThreshold, 0.55, 0.90, 0.05);
      childSetup.pitFuelThreshold = mutateContinuous(childSetup.pitFuelThreshold, 0.04, 0.20, 0.03);
    }

    return {
      id: nextGenomeId++,
      nnWeights: childWeights,
      setupGenes: childSetup,
      qualiFitness: null,
      raceFitness: null,
      qualiEvals: 0,
      raceEvals: 0,
      evalCount: 0,
      mutSigma: childSigma,
      behavior: null,
      bestLapSec: null,
      est100LapSec: null
    };
  }

  // Select 2 genomes for a team's 2 cars for the upcoming heat or race.
  function selectPairForTeam(team, phase, isRace1AfterQuali, rng, mutationRate, offeredDry, parcFermeLocked = false) {
    const pool = team.pool;
    const uneval = pool.filter(isUnevaluated);

    if (uneval.length >= 2) {
      return { genomes: [uneval[0], uneval[1]], spawnedChallenger: false, spawnedCount: 0 };
    }
    if (uneval.length === 1) {
      const evaluated = pool.filter((g) => !isUnevaluated(g));
      evaluated.sort((a, b) => {
        const fa = phase === 'RACE'
          ? (a.raceFitness ?? a.qualiFitness ?? -Infinity)
          : (a.qualiFitness ?? -Infinity);
        const fb = phase === 'RACE'
          ? (b.raceFitness ?? b.qualiFitness ?? -Infinity)
          : (b.qualiFitness ?? -Infinity);
        return fb - fa;
      });
      const partner = evaluated[0] || pool[0];
      return { genomes: [uneval[0], partner], spawnedChallenger: false, spawnedCount: 0 };
    }

    const stag = team.stagnantGens || 0;
    const effectiveMut = Math.min(0.35, mutationRate * (1 + Math.min(stag, 6) * 0.2));

    if (phase === 'PRACTICE_1' || phase === 'PRACTICE_2') {
      sortPoolByQuali(pool);
      const champion = pool[0];
      const topHalf = pool.slice(0, Math.max(2, Math.ceil(pool.length * 0.5)));

      // Novelty rank bonus using 4-quarter speed behavior descriptor (N2)
      const novScores = topHalf.map((g) => {
        if (!Array.isArray(g.behavior)) return 0;
        let sumD = 0;
        let cnt = 0;
        for (let j = 0; j < pool.length; j++) {
          const o = pool[j];
          if (o === g || !Array.isArray(o.behavior)) continue;
          let sq = 0;
          for (let q = 0; q < 4; q++) {
            const diff = g.behavior[q] - o.behavior[q];
            sq += diff * diff;
          }
          sumD += Math.sqrt(sq);
          cnt++;
        }
        return cnt > 0 ? sumD / cnt : 0;
      });
      const novOrder = topHalf.map((_, idx) => idx).sort((a, b) => novScores[a] - novScores[b]);
      const novRank = new Array(topHalf.length).fill(0);
      const denom = Math.max(1, topHalf.length - 1);
      for (let r = 0; r < novOrder.length; r++) {
        novRank[novOrder[r]] = r / denom;
      }
      topHalf.forEach((g, idx) => {
        const base = g.qualiFitness ?? 0;
        g._rankScore = base + 0.05 * novRank[idx] * Math.max(100, Math.abs(base));
      });

      const pickPair = () => {
        const pA = tournamentPick(topHalf, rng);
        let pB = tournamentPick(topHalf, rng);
        for (let retry = 0; retry < 4 && pB === pA && topHalf.length >= 2; retry++) {
          pB = tournamentPick(topHalf, rng);
        }
        return breedOffspring(pA, pB, rng, effectiveMut, offeredDry, parcFermeLocked);
      };

      team.practiceHeatCount = (team.practiceHeatCount || 0) + 1;
      if (team.practiceHeatCount % 4 === 0) {
        const challenger = pickPair();
        pool.push(challenger);
        return { genomes: [champion, challenger], spawnedChallenger: true, spawnedCount: 1 };
      }
      const c1 = pickPair();
      let c2;
      if (team.practiceHeatCount % 8 === 0 && stag >= 2) {
        // Prior-seeded immigrant to escape local optima (N2)
        c2 = {
          id: nextGenomeId++,
          nnWeights: createPriorWeights(rng),
          setupGenes: createDiverseSetup(team.practiceHeatCount % 6, rng, offeredDry),
          qualiFitness: null,
          raceFitness: null,
          qualiEvals: 0,
          raceEvals: 0,
          evalCount: 0,
          mutSigma: 0.14,
          behavior: null,
          bestLapSec: null,
          est100LapSec: null
        };
      } else {
        c2 = pickPair();
      }
      pool.push(c1, c2);
      return { genomes: [c1, c2], spawnedChallenger: true, spawnedCount: 2 };
    }

    if (phase === 'QUALIFYING') {
      // Pool ranking comes from practice fitness (projected race pace); field top 2 for time-attack quali
      sortPoolByQuali(pool);
      return { genomes: [pool[0], pool[1]], spawnedChallenger: false };
    }

    // RACE phase
    if (isRace1AfterQuali) {
      sortPoolByQuali(pool);
      return { genomes: [pool[0], pool[1]], spawnedChallenger: false };
    }

    sortPoolByRace(pool);
    const champion = pool[0];

    if (stag >= 3 && (champion.raceFitness ?? 0) < 500 && rng.next() < 0.5) {
      const freshWeights = createPriorWeights(rng);
      const freshSetup = cloneSetup(champion.setupGenes);
      if (!parcFermeLocked) {
        const mutateContinuous = (val, min, max, std) => clamp(val + rng.gaussian(0, std), min, max);
        freshSetup.wingTrim = mutateContinuous(freshSetup.wingTrim, 0, 1, 0.15);
        freshSetup.engineMap = mutateContinuous(freshSetup.engineMap, 0, 1, 0.15);
      }
      const challenger = {
        id: nextGenomeId++,
        nnWeights: freshWeights,
        setupGenes: freshSetup,
        qualiFitness: null,
        raceFitness: null,
        qualiEvals: 0,
        raceEvals: 0,
        evalCount: 0,
        mutSigma: 0.14,
        behavior: null,
        bestLapSec: null,
        est100LapSec: null
      };
      pool.push(challenger);
      return { genomes: [champion, challenger], spawnedChallenger: true };
    }

    const raceEvaluated = pool.filter((g) => g.raceFitness !== null);
    let parentPool;
    if (raceEvaluated.length >= 2) {
      parentPool = raceEvaluated.slice(0, Math.max(2, Math.ceil(raceEvaluated.length * 0.5)));
      parentPool.forEach((g) => { g._rankScore = g.raceFitness; });
    } else {
      const sortedByQuali = pool.slice().sort((a, b) => (b.qualiFitness ?? -Infinity) - (a.qualiFitness ?? -Infinity));
      parentPool = sortedByQuali.slice(0, Math.max(2, Math.ceil(sortedByQuali.length * 0.5)));
      parentPool.forEach((g) => { g._rankScore = g.raceFitness ?? g.qualiFitness ?? 0; });
    }
    const pA = tournamentPick(parentPool, rng);
    let pB = tournamentPick(parentPool, rng);
    for (let retry = 0; retry < 4 && pB === pA && parentPool.length >= 2; retry++) {
      pB = tournamentPick(parentPool, rng);
    }
    const challenger = breedOffspring(pA, pB, rng, effectiveMut, offeredDry);
    pool.push(challenger);
    return { genomes: [champion, challenger], spawnedChallenger: true };
  }

  // Record evaluation results and cull back to POOL_SIZE if challengers were added
  function finalizeTeamHeat(team, phase, spawnedCount) {
    const pool = team.pool;
    const hasSpawned = typeof spawnedCount === 'number' ? spawnedCount > 0 : Boolean(spawnedCount);
    if (phase === 'PRACTICE_1' || phase === 'PRACTICE_2' || phase === 'QUALIFYING') {
      sortPoolByQuali(pool);
      while (pool.length > C.POOL_SIZE) {
        pool.pop(); // Cull weakest by Practice/Quali fitness
      }
      return;
    }

    if (hasSpawned && pool.length > C.POOL_SIZE) {
      sortPoolByRace(pool);
      const protectedSet = new Set(pool.slice(0, 2)); // Top-2 elitism (N2)
      while (pool.length > C.POOL_SIZE) {
        const nonRace = pool.filter((g) => g.raceFitness === null && !protectedSet.has(g));
        if (nonRace.length > 0) {
          nonRace.sort((a, b) => (a.qualiFitness ?? -Infinity) - (b.qualiFitness ?? -Infinity));
          const victim = nonRace[0];
          const idx = pool.indexOf(victim);
          if (idx !== -1) pool.splice(idx, 1);
          else pool.pop();
        } else {
          sortPoolByRace(pool);
          pool.pop();
        }
      }
    } else {
      sortPoolByRace(pool);
    }
  }

  // Hierarchical Practice/Qualifying Fitness (§9d)
  function computeQualifyingFitness(car, targetCarLaps = C.TARGET_CAR_LAPS, track = null) {
    const laps = car.laps;
    const progress = car.lapProgress;
    const retiredBad = car.status === 'WALL' || car.status === 'DRY' || car.status === 'MECH';
    const collisionPenalty = (car.carCollisions || 0);
    const wallHits = (car.wallHits || 0);
    const mechRestarts = (car.mechRestarts || 0);
    const guardPenalty = (car.guardHits || 0) * 2;
    if (laps < 1) {
      const survivalSec = (car.activeDrivingTicks || 0) / 60;
      const avgSpeedNorm = car.speedSamples > 0 ? Math.min(1.2, (car.speedSum / car.speedSamples) / C.BASE_MAX_SPEED) : 0;
      return (
        progress * 100 +
        Math.min(30, survivalSec * 0.5) +
        avgSpeedNorm * 20 -
        (retiredBad ? 15 : 0) -
        wallHits * 15 -
        mechRestarts * 15 -
        collisionPenalty * 2.5 -
        guardPenalty
      );
    }

    const totalLaps = laps + progress;
    const onTrackSec = Math.max(0.5, car.activeDrivingTicks / 60);
    const avgLapSec = onTrackSec / totalLaps;
    const wearPerLap = car.totalWearAccumulated / totalLaps;
    const fuelPerLap = car.totalFuelBurned / totalLaps;

    const perCarLaps = Math.max(1, targetCarLaps || C.TARGET_CAR_LAPS);
    const sg = car.genome.setupGenes;
    const tirePits = Math.floor((perCarLaps * wearPerLap) / Math.max(0.1, sg.pitTireThreshold));
    const usableStartFuel = Math.max(0.05, sg.startFuelRatio - sg.pitFuelThreshold);
    const usableRefuel = Math.max(0.10, sg.refuelTarget - sg.pitFuelThreshold);
    const fuelPits = Math.ceil(Math.max(0, perCarLaps * fuelPerLap - usableStartFuel) / usableRefuel);
    const estFuelAdded = Math.max(0, sg.refuelTarget - sg.pitFuelThreshold);
    const avgPitSec = (global.NeuroPhysics && global.NeuroPhysics.pitServiceSec)
      ? global.NeuroPhysics.pitServiceSec(estFuelAdded, track)
      : (C.PIT_STATIONARY_SEC + C.PIT_FUEL_SEC * estFuelAdded);
    const stintWearFactor = 1 + 0.08 * Math.max(0, sg.pitTireThreshold - 0.65);

    const est100LapSec =
      perCarLaps * avgLapSec * stintWearFactor +
      Math.max(tirePits, fuelPits) * avgPitSec +
      (retiredBad ? 250 : 0) +
      wallHits * 450 +
      mechRestarts * 450 +
      collisionPenalty * 8 +
      guardPenalty;

    car.genome.est100LapSec = est100LapSec;
    return 1000 + Math.max(0, 5000 - est100LapSec);
  }

  // Race Fitness (§9d)
  function computeRaceFitness(car, raceTimeLimit) {
    const laps = car.laps;
    const progress = car.lapProgress;
    const retiredBad = car.status === 'WALL' || car.status === 'DRY' || car.status === 'MECH';
    const finBonus = car.finishTick !== null
      ? Math.max(0, (raceTimeLimit - (car.finishSec + (car.timePenaltySec || 0))) * 50) + Math.max(0, (13 - (car.classRank || 12))) * 150
      : 0;
    const collisionPenalty = (car.carCollisions || 0) * 15;
    const wallPenalty = (car.wallHits || 0) * 40;

    
    
    const gridPos = Number.isFinite(car.gridPos) ? car.gridPos : 12;
    const classRank = Number.isFinite(car.classRank) ? car.classRank : 12;
    const overtakeBonus = (C.RACECRAFT_OVERTAKE_BONUS !== undefined ? C.RACECRAFT_OVERTAKE_BONUS : 8) * (car.overtakes || 0);
    const positionBonus = (C.RACECRAFT_POSITION_BONUS !== undefined ? C.RACECRAFT_POSITION_BONUS : 12) * Math.max(0, gridPos - classRank);
    const racecraftBonus = Math.min(
      C.RACECRAFT_BONUS_CAP !== undefined ? C.RACECRAFT_BONUS_CAP : 60,
      overtakeBonus + positionBonus
    );

    return (
      laps * 1000 +
      progress * 900 +
      finBonus +
      racecraftBonus -
      (retiredBad ? 300 : 0) -
      collisionPenalty -
      wallPenalty
    );
  }

  function formatSetupBadge(setup) {
    const c1 = C.COMPOUNDS[setup.tireCompound] ? C.COMPOUNDS[setup.tireCompound].short : 'M';
    const c2 = C.COMPOUNDS[setup.secondCompound] ? C.COMPOUNDS[setup.secondCompound].short : 'H';
    const w = Math.round(setup.wingTrim * 100);
    const m = Math.round(setup.engineMap * 100);
    const p = Math.round(setup.pitTireThreshold * 100);
    return `${c1}/${c2} · W${w} · M${m} · P${p}%`;
  }

  function preparePoolForTransfer(pool, rng, atrBonus = 1.0, offeredDry = [1, 2, 3]) {
    if (!Array.isArray(pool)) return [];
    const mult = Number.isFinite(atrBonus) && atrBonus > 0 ? atrBonus : 1.0;
    const sigma = (C.SEASON_NN_TRANSFER ? 0.07 : 0.03) * mult;
    return pool.map((g, idx) => {
      const weights = new Float64Array(WEIGHT_COUNT);
      if (g && g.nnWeights) {
        let src = g.nnWeights;
        if ((src.length || 0) !== WEIGHT_COUNT &&
            global.NeuroNN && typeof global.NeuroNN.remapLegacyPrior === 'function') {
          const remapped = global.NeuroNN.remapLegacyPrior(src);
          if (remapped) src = remapped;
        }
        const len = Math.min(WEIGHT_COUNT, src.length || 0);
        for (let i = 0; i < len; i++) {
          let w = src[i];
          if (idx >= 1 && rng) {
            w += rng.gaussian(0, sigma);
          }
          weights[i] = clamp(w, -4.5, 4.5);
        }
      }
      return {
        id: nextGenomeId++,
        nnWeights: weights,
        setupGenes: C.SEASON_NN_TRANSFER
          ? createDiverseSetup(idx, rng || { int: () => 0, range: (a, b) => (a + b) * 0.5 }, offeredDry)
          : (g && g.setupGenes
            ? cloneSetup(g.setupGenes)
            : createDiverseSetup(idx, rng || { int: () => 0, range: (a, b) => (a + b) * 0.5 }, offeredDry)),
        qualiFitness: null,
        raceFitness: null,
        qualiEvals: 0,
        raceEvals: 0,
        evalCount: 0,
        mutSigma: 0.14,
        behavior: null,
        bestLapSec: null,
        est100LapSec: null
      };
    });
  }

  function serializeGenome(genome, meta) {
    if (!genome || !genome.nnWeights || genome.nnWeights.length !== WEIGHT_COUNT) {
      return null;
    }
    return {
      id: genome.id ?? null,
      nnWeights: Array.from(genome.nnWeights),
      setupGenes: genome.setupGenes ? cloneSetup(genome.setupGenes) : null,
      qualiFitness: genome.qualiFitness ?? null,
      raceFitness: genome.raceFitness ?? null,
      qualiEvals: genome.qualiEvals || 0,
      raceEvals: genome.raceEvals || 0,
      evalCount: genome.evalCount || 0,
      bestLapSec: genome.bestLapSec ?? null,
      est100LapSec: genome.est100LapSec ?? null,
      meta: meta && typeof meta === 'object' ? Object.assign({}, meta) : {}
    };
  }

  function deserializeGenome(obj) {
    if (!obj || typeof obj !== 'object') return null;
    const rawWeights = obj.nnWeights;
    if (!rawWeights || typeof rawWeights.length !== 'number') {
      return null;
    }
    const isCurrent = rawWeights.length === WEIGHT_COUNT;
    let srcWeights = rawWeights;
    if (!isCurrent) {
      
      
      srcWeights = (global.NeuroNN && typeof global.NeuroNN.remapLegacyPrior === 'function')
        ? global.NeuroNN.remapLegacyPrior(rawWeights)
        : null;
      if (!srcWeights) return null;
    }
    const nnWeights = new Float64Array(WEIGHT_COUNT);
    for (let i = 0; i < WEIGHT_COUNT; i++) {
      const val = Number(srcWeights[i]);
      if (!Number.isFinite(val)) return null;
      nnWeights[i] = clamp(val, -4.5, 4.5);
    }
    const sg = obj.setupGenes && typeof obj.setupGenes === 'object' ? obj.setupGenes : {};
    const c1 = Number.isInteger(sg.tireCompound) && sg.tireCompound >= 0 && sg.tireCompound <= 4 ? sg.tireCompound : 2;
    let c2 = Number.isInteger(sg.secondCompound) && sg.secondCompound >= 0 && sg.secondCompound <= 4 ? sg.secondCompound : 3;
    if (c2 === c1) c2 = c1 === 2 ? 3 : 2;
    const numOr = (v, def, min, max) => {
      const n = Number(v);
      return Number.isFinite(n) ? clamp(n, min, max) : def;
    };
    const setupGenes = {
      tireCompound: c1,
      secondCompound: c2,
      wingTrim: numOr(sg.wingTrim, 0.5, 0, 1),
      engineMap: numOr(sg.engineMap, 0.5, 0, 1),
      startFuelRatio: numOr(sg.startFuelRatio, 0.75, 0.40, 1.00),
      refuelTarget: numOr(sg.refuelTarget, 0.75, 0.40, 1.00),
      pitTireThreshold: numOr(sg.pitTireThreshold, 0.75, 0.55, 0.90),
      pitFuelThreshold: numOr(sg.pitFuelThreshold, 0.12, 0.04, 0.20)
    };
    return {
      id: nextGenomeId++,
      nnWeights,
      setupGenes,
      qualiFitness: typeof obj.qualiFitness === 'number' && Number.isFinite(obj.qualiFitness) ? obj.qualiFitness : null,
      raceFitness: typeof obj.raceFitness === 'number' && Number.isFinite(obj.raceFitness) ? obj.raceFitness : null,
      qualiEvals: Number.isFinite(obj.qualiEvals) ? obj.qualiEvals : 0,
      raceEvals: Number.isFinite(obj.raceEvals) ? obj.raceEvals : 0,
      evalCount: Number.isFinite(obj.evalCount) ? obj.evalCount : 0,
      bestLapSec: typeof obj.bestLapSec === 'number' && Number.isFinite(obj.bestLapSec) ? obj.bestLapSec : null,
      est100LapSec: typeof obj.est100LapSec === 'number' && Number.isFinite(obj.est100LapSec) ? obj.est100LapSec : null
    };
  }

  global.NeuroGA = {
    createInitialPool,
    isUnevaluated,
    recordFitness,
    sortPoolByQuali,
    sortPoolByRace,
    breedOffspring,
    selectPairForTeam,
    finalizeTeamHeat,
    computeQualifyingFitness,
    computeRaceFitness,
    computePoolDiversity,
    formatSetupBadge,
    cloneSetup,
    preparePoolForTransfer,
    serializeGenome,
    deserializeGenome
  };
})(typeof window !== 'undefined' ? window : globalThis);
