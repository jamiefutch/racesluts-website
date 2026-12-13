// ============================================================================
// Procedural & Preset Track Generator, Spatial Hash Grid, and Track JSON I/O
// ============================================================================
(function (global) {
  'use strict';

  const C = global.NeuroConfig;
  const { SeededPRNG, hashSeed } = global.NeuroPRNG;

  function dist(a, b) {
    return Math.hypot(b[0] - a[0], b[1] - a[1]);
  }

  function catmullRomPoint(p0, p1, p2, p3, t) {
    const t2 = t * t;
    const t3 = t2 * t;
    return [
      0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
      0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
    ];
  }

  // Segment-segment intersection test (excluding shared endpoints when adjacent)
  function segmentsIntersect(a1, a2, b1, b2) {
    const d1x = a2[0] - a1[0];
    const d1y = a2[1] - a1[1];
    const d2x = b2[0] - b1[0];
    const d2y = b2[1] - b1[1];
    const denom = d1x * d2y - d1y * d2x;
    if (Math.abs(denom) < 1e-9) return false;
    const dx = b1[0] - a1[0];
    const dy = b1[1] - a1[1];
    const t = (dx * d2y - dy * d2x) / denom;
    const u = (dx * d1y - dy * d1x) / denom;
    return t > 0.001 && t < 0.999 && u > 0.001 && u < 0.999;
  }

  function polylineSelfIntersects(pts) {
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a1 = pts[i];
      const a2 = pts[(i + 1) % n];
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;
        const b1 = pts[j];
        const b2 = pts[(j + 1) % n];
        if (segmentsIntersect(a1, a2, b1, b2)) return true;
      }
    }
    return false;
  }

  function polylinesIntersect(ptsA, ptsB) {
    const na = ptsA.length;
    const nb = ptsB.length;
    for (let i = 0; i < na; i++) {
      const a1 = ptsA[i];
      const a2 = ptsA[(i + 1) % na];
      for (let j = 0; j < nb; j++) {
        const b1 = ptsB[j];
        const b2 = ptsB[(j + 1) % nb];
        if (segmentsIntersect(a1, a2, b1, b2)) return true;
      }
    }
    return false;
  }

  function pointToSegmentDistSq(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-9) return (px - ax) * (px - ax) + (py - ay) * (py - ay);
    let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const cx = ax + t * dx;
    const cy = ay + t * dy;
    return (px - cx) * (px - cx) + (py - cy) * (py - cy);
  }

  // Circumradius of 3 points to check minimum corner radius
  function circumradius(a, b, c) {
    const ab = dist(a, b);
    const bc = dist(b, c);
    const ca = dist(c, a);
    const area2 = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
    if (area2 < 1e-4) return 1e6;
    return (ab * bc * ca) / (2 * area2);
  }

  // Signed polygon area in canvas coords (+x right, +y down):
  // positive => CW, negative => CCW
  function computeSignedArea(pts) {
    let area2 = 0;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      area2 += a[0] * b[1] - b[0] * a[1];
    }
    return area2 * 0.5;
  }

  // Lightweight 12x8 spatial hash grid for fast ray-wall and car-wall queries
  class SpatialWallGrid {
    constructor(width, height, cols, rows, segments) {
      this.width = width;
      this.height = height;
      this.cols = cols;
      this.rows = rows;
      this.cellW = width / cols;
      this.cellH = height / rows;
      this.segments = segments;
      this.cells = Array.from({ length: cols * rows }, () => []);

      for (let idx = 0; idx < segments.length; idx++) {
        const s = segments[idx];
        const minX = Math.max(0, Math.floor(Math.min(s.ax, s.bx) / this.cellW));
        const maxX = Math.min(cols - 1, Math.floor(Math.max(s.ax, s.bx) / this.cellW));
        const minY = Math.max(0, Math.floor(Math.min(s.ay, s.by) / this.cellH));
        const maxY = Math.min(rows - 1, Math.floor(Math.max(s.ay, s.by) / this.cellH));
        for (let cy = minY; cy <= maxY; cy++) {
          for (let cx = minX; cx <= maxX; cx++) {
            this.cells[cy * cols + cx].push(idx);
          }
        }
      }
      this._seenStamp = new Int32Array(segments.length);
      this._stamp = 1;
    }

    raycast(ox, oy, dx, dy, maxDist) {
      const ex = ox + dx * maxDist;
      const ey = oy + dy * maxDist;
      const minX = Math.max(0, Math.floor(Math.min(ox, ex) / this.cellW));
      const maxX = Math.min(this.cols - 1, Math.floor(Math.max(ox, ex) / this.cellW));
      const minY = Math.max(0, Math.floor(Math.min(oy, ey) / this.cellH));
      const maxY = Math.min(this.rows - 1, Math.floor(Math.max(oy, ey) / this.cellH));

      const stamp = ++this._stamp;
      let bestT = maxDist;

      for (let cy = minY; cy <= maxY; cy++) {
        for (let cx = minX; cx <= maxX; cx++) {
          const list = this.cells[cy * this.cols + cx];
          for (let k = 0; k < list.length; k++) {
            const idx = list[k];
            if (this._seenStamp[idx] === stamp) continue;
            this._seenStamp[idx] = stamp;

            const s = this.segments[idx];
            const sx = s.bx - s.ax;
            const sy = s.by - s.ay;
            const denom = dx * sy - dy * sx;
            if (Math.abs(denom) < 1e-8) continue;
            const qx = s.ax - ox;
            const qy = s.ay - oy;
            const t = (qx * sy - qy * sx) / denom;
            if (t < 0 || t >= bestT) continue;
            const u = (qx * dy - qy * dx) / denom;
            if (u >= 0 && u <= 1) {
              bestT = t;
            }
          }
        }
      }
      return bestT;
    }

    wallContact(px, py, radius) {
      const minX = Math.max(0, Math.floor((px - radius) / this.cellW));
      const maxX = Math.min(this.cols - 1, Math.floor((px + radius) / this.cellW));
      const minY = Math.max(0, Math.floor((py - radius) / this.cellH));
      const maxY = Math.min(this.rows - 1, Math.floor((py + radius) / this.cellH));
      const rSq = radius * radius;
      const stamp = ++this._stamp;
      let best = null;

      for (let cy = minY; cy <= maxY; cy++) {
        for (let cx = minX; cx <= maxX; cx++) {
          const list = this.cells[cy * this.cols + cx];
          for (let k = 0; k < list.length; k++) {
            const idx = list[k];
            if (this._seenStamp[idx] === stamp) continue;
            this._seenStamp[idx] = stamp;
            const s = this.segments[idx];
            const sdx = s.bx - s.ax;
            const sdy = s.by - s.ay;
            const lenSq = sdx * sdx + sdy * sdy;
            let t = 0;
            if (lenSq >= 1e-9) {
              t = ((px - s.ax) * sdx + (py - s.ay) * sdy) / lenSq;
              if (t < 0) t = 0;
              else if (t > 1) t = 1;
            }
            const cpx = s.ax + t * sdx;
            const cpy = s.ay + t * sdy;
            const dx = px - cpx;
            const dy = py - cpy;
            const dSq = dx * dx + dy * dy;
            if (dSq <= rSq) {
              const d = Math.sqrt(dSq);
              const pen = radius - d;
              if (!best || pen > best.pen) {
                let nx, ny;
                if (d > 1e-6) {
                  nx = dx / d;
                  ny = dy / d;
                } else {
                  const len = Math.sqrt(lenSq) || 1;
                  nx = -sdy / len;
                  ny = sdx / len;
                  if (s.wall === 'outer') {
                    nx = -nx;
                    ny = -ny;
                  }
                }
                best = { nx, ny, pen, wall: s.wall };
              }
            }
          }
        }
      }
      return best;
    }

    checkCircleCollision(px, py, radius) {
      return !!this.wallContact(px, py, radius);
    }
  }

  function buildWallSegments(innerWall, outerWall) {
    const segs = [];
    for (let i = 0; i < innerWall.length; i++) {
      const a = innerWall[i];
      const b = innerWall[(i + 1) % innerWall.length];
      segs.push({ ax: a[0], ay: a[1], bx: b[0], by: b[1], wall: 'inner' });
    }
    for (let i = 0; i < outerWall.length; i++) {
      const a = outerWall[i];
      const b = outerWall[(i + 1) % outerWall.length];
      segs.push({ ax: a[0], ay: a[1], bx: b[0], by: b[1], wall: 'outer' });
    }
    return segs;
  }

  function computeCurvatures(centerline) {
    const n = centerline.length;
    const curv = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const prev = centerline[(i - 2 + n) % n];
      const curr = centerline[i];
      const next = centerline[(i + 2) % n];
      const r = circumradius(prev, curr, next);
      curv[i] = 1 / Math.max(1, r);
    }
    return curv;
  }

  function computeStraightMask(curvatures) {
    const n = curvatures.length;
    const raw = new Array(n);
    for (let i = 0; i < n; i++) {
      raw[i] = curvatures[i] < C.ACTIVE_AERO_CURV_THRESH;
    }
    // 3-point cyclic majority smooth so isolated 1-point blips don't flicker
    const mask = new Array(n);
    for (let i = 0; i < n; i++) {
      const votes =
        (raw[(i - 1 + n) % n] ? 1 : 0) +
        (raw[i] ? 1 : 0) +
        (raw[(i + 1) % n] ? 1 : 0);
      mask[i] = votes >= 2;
    }
    return mask;
  }

  function computeStraightZones(straightMask, centerline) {
    const n = straightMask.length;
    if (n === 0) return [];
    let firstFalse = -1;
    for (let i = 0; i < n; i++) {
      if (!straightMask[i]) {
        firstFalse = i;
        break;
      }
    }

    const calcZoneLen = (startIdx, count) => {
      if (!centerline || centerline.length !== n || count < 2) return 0;
      let len = 0;
      const segs = count >= n ? n : count - 1;
      for (let k = 0; k < segs; k++) {
        const a = centerline[(startIdx + k) % n];
        const b = centerline[(startIdx + k + 1) % n];
        len += dist(a, b);
      }
      return Number(len.toFixed(1));
    };

    if (firstFalse === -1) {
      if (n < 4) return [];
      return [{ startIdx: 0, endIdx: n - 1, lengthPx: calcZoneLen(0, n) }];
    }

    const zones = [];
    let runStart = -1;
    let runLen = 0;
    for (let step = 1; step <= n; step++) {
      const idx = (firstFalse + step) % n;
      if (straightMask[idx]) {
        if (runStart === -1) runStart = idx;
        runLen += 1;
      } else {
        if (runLen >= 4) {
          zones.push({
            startIdx: runStart,
            endIdx: (idx - 1 + n) % n,
            lengthPx: calcZoneLen(runStart, runLen)
          });
        }
        runStart = -1;
        runLen = 0;
      }
    }
    return zones;
  }

  function computeMiniSectors(centerlineLen, numSectors) {
    const sectors = [];
    for (let id = 0; id < numSectors; id++) {
      const startIdx = Math.floor((id * centerlineLen) / numSectors);
      const endIdx = Math.floor(((id + 1) * centerlineLen) / numSectors) - 1;
      sectors.push({ id, startIdx, endIdx });
    }
    return sectors;
  }

  function computeBankSigns(centerline, banking, direction) {
    const n = centerline.length;
    const bankSign = new Int8Array(n);
    const fallbackSign = direction === 'CW' ? 1 : -1;
    const curvThresh = C.ACTIVE_AERO_CURV_THRESH || 0.0028;
    for (let i = 0; i < n; i++) {
      if (!banking || banking[i] <= 0.5) {
        bankSign[i] = 0;
        continue;
      }
      const prev = centerline[(i - 2 + n) % n];
      const curr = centerline[i];
      const next = centerline[(i + 2) % n];
      const r = circumradius(prev, curr, next);
      if (1 / Math.max(1, r) < curvThresh) {
        // On straightaways, banking tilts inward toward the track interior
        bankSign[i] = fallbackSign;
        continue;
      }
      const v1x = curr[0] - prev[0];
      const v1y = curr[1] - prev[1];
      const v2x = next[0] - curr[0];
      const v2y = next[1] - curr[1];
      const cross = v1x * v2y - v1y * v2x;
      if (Math.abs(cross) < 0.05) {
        bankSign[i] = fallbackSign;
      } else {
        bankSign[i] = cross > 0 ? 1 : -1;
      }
    }
    return bankSign;
  }

  function getNearestCenterlineIdx(track, x, y) {
    if (!track || !track.centerline || track.centerline.length === 0) return 0;
    const cl = track.centerline;
    let bestIdx = 0;
    let bestDistSq = Infinity;
    for (let i = 0; i < cl.length; i++) {
      const dx = cl[i][0] - x;
      const dy = cl[i][1] - y;
      const dSq = dx * dx + dy * dy;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  function getBankingInfoAt(track, idx) {
    if (!track || !track.banking || track.banking.length === 0) {
      return { deg: 0, sign: 0, progressive: false };
    }
    const n = track.banking.length;
    const i = ((Math.floor(idx) % n) + n) % n;
    return {
      deg: track.banking[i] || 0,
      sign: (track.bankSign && track.bankSign[i]) || 0,
      progressive: Boolean(track.progressiveBanking)
    };
  }

  function hydrateTrack(data, label) {
    const wallSegments = buildWallSegments(data.innerWall, data.outerWall);
    const spatialGrid = new SpatialWallGrid(C.CANVAS_WIDTH, C.CANVAS_HEIGHT, 12, 8, wallSegments);
    const curvatures = computeCurvatures(data.centerline);
    const straightMask = computeStraightMask(curvatures);
    const straightZones = computeStraightZones(straightMask, data.centerline);
    const numMS = C.NUM_MINI_SECTORS;
    const nCenter = data.centerline.length;
    const nCp = data.checkpoints.length;
    const miniSectors = computeMiniSectors(nCenter, numMS);

    const straightZoneLen = new Float32Array(nCenter);
    for (let z = 0; z < straightZones.length; z++) {
      const zone = straightZones[z];
      const count = ((zone.endIdx - zone.startIdx + nCenter) % nCenter) + 1;
      for (let k = 0; k < count; k++) {
        straightZoneLen[(zone.startIdx + k) % nCenter] = zone.lengthPx;
      }
    }

    const maxBank = C.BANKING_MAX_DEG || 35;
    const banking = new Float32Array(nCenter);
    if (data.banking && data.banking.length === nCenter) {
      for (let i = 0; i < nCenter; i++) {
        const val = Number(data.banking[i]);
        banking[i] = Number.isFinite(val) ? Math.max(0, Math.min(maxBank, val)) : 0;
      }
    }

    let bankSign;
    if (data.bankSign && data.bankSign.length === nCenter) {
      bankSign = new Int8Array(data.bankSign);
    } else {
      bankSign = computeBankSigns(data.centerline, banking, data.direction);
    }

    let maxBankingDeg = 0;
    for (let i = 0; i < nCenter; i++) {
      if (banking[i] > maxBankingDeg) maxBankingDeg = banking[i];
    }

    return {
      version: data.version || 2,
      seed: data.seed,
      label: label || String(data.seed),
      presetId: data.presetId || 'classic',
      presetName: data.presetName || 'Classic Procedural',
      category: data.category || 'classic',
      progressiveBanking: Boolean(data.progressiveBanking),
      direction: data.direction,
      trackWidth: data.trackWidth,
      trackLength: data.trackLength,
      centerline: data.centerline,
      innerWall: data.innerWall,
      outerWall: data.outerWall,
      checkpoints: data.checkpoints,
      startFinish: data.startFinish,
      gridSlots: data.gridSlots,
      wallSegments,
      spatialGrid,
      curvatures,
      straightMask,
      straightZones,
      straightZoneLen,
      banking,
      bankSign,
      maxBankingDeg,
      miniSectors,
      getMiniSector(centerlineIdx) {
        if (nCenter <= 0) return 0;
        const idx = ((Math.floor(centerlineIdx) % nCenter) + nCenter) % nCenter;
        return Math.min(numMS - 1, Math.floor((idx * numMS) / nCenter));
      },
      getMiniSectorForCheckpoint(cpIdx) {
        if (nCp <= 0) return 0;
        const cp = ((Math.floor(cpIdx) % nCp) + nCp) % nCp;
        return Math.min(numMS - 1, Math.floor((cp * numMS) / nCp));
      },
      getMiniSectorForProgress(progress) {
        const p = ((progress % 1) + 1) % 1;
        return Math.min(numMS - 1, Math.floor(p * numMS));
      }
    };
  }

  // Evaluate cosine-eased banking array from zone descriptors or curvature config
  function evaluateBanking(orderedCenter, curvatures, totalLen, direction, bankingZones) {
    const N = orderedCenter.length;
    const banking = new Float32Array(N);
    const maxBank = C.BANKING_MAX_DEG || 35;
    if (!bankingZones) return banking;

    if (typeof bankingZones === 'function') {
      const res = bankingZones(orderedCenter, curvatures, totalLen, direction);
      for (let i = 0; i < N; i++) {
        banking[i] = Math.max(0, Math.min(maxBank, res[i] || 0));
      }
      return banking;
    }

    const segLen = totalLen / N;

    // Curvature-driven mode (useful for ovals with clear turn vs straight curvature)
    if (!Array.isArray(bankingZones) && bankingZones.mode === 'curvature') {
      const straightDeg = bankingZones.straightDeg || 0;
      const turnDeg = bankingZones.turnDeg || 0;
      const curvLow = bankingZones.curvLow != null ? bankingZones.curvLow : 0.0022;
      const curvHigh = bankingZones.curvHigh != null ? bankingZones.curvHigh : 0.0052;
      // Smooth curvature with a 7-point cyclic window
      const smoothC = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        let sum = 0;
        for (let k = -3; k <= 3; k++) {
          sum += curvatures[(i + k + N) % N];
        }
        smoothC[i] = sum / 7;
      }
      for (let i = 0; i < N; i++) {
        const u = Math.max(0, Math.min(1, (smoothC[i] - curvLow) / Math.max(1e-6, curvHigh - curvLow)));
        const eased = 0.5 * (1 - Math.cos(Math.PI * u));
        banking[i] = Math.max(0, Math.min(maxBank, straightDeg + eased * (turnDeg - straightDeg)));
      }
      return banking;
    }

    // Zone list / object with baseDeg + zones (targetPt-based or frac-based)
    const baseDeg = Array.isArray(bankingZones) ? 0 : (bankingZones.baseDeg || 0);
    const zones = Array.isArray(bankingZones) ? bankingZones : (bankingZones.zones || []);

    const resolvedZones = zones.map((z) => {
      if (z.targetPt) {
        let bestIdx = 0;
        let bestD = Infinity;
        for (let i = 0; i < N; i++) {
          const d = dist(orderedCenter[i], z.targetPt);
          if (d < bestD) {
            bestD = d;
            bestIdx = i;
          }
        }
        return {
          centerIdx: bestIdx,
          halfArcPx: z.halfArcPx != null ? z.halfArcPx : 120,
          rampPx: z.rampPx != null ? z.rampPx : 90,
          deg: z.deg
        };
      }
      const centerFrac = ((z.centerFrac || 0) % 1 + 1) % 1;
      return {
        centerIdx: Math.round(centerFrac * N) % N,
        halfArcPx: z.halfArcPx != null ? z.halfArcPx : (z.halfSpanFrac || 0.1) * totalLen,
        rampPx: z.rampPx != null ? z.rampPx : (z.rampFrac || 0.06) * totalLen,
        deg: z.deg
      };
    });

    for (let i = 0; i < N; i++) {
      let val = baseDeg;
      for (let zIdx = 0; zIdx < resolvedZones.length; zIdx++) {
        const z = resolvedZones[zIdx];
        const diffIdx = Math.min(Math.abs(i - z.centerIdx), N - Math.abs(i - z.centerIdx));
        const dPx = diffIdx * segLen;
        let w = 0;
        if (dPx <= z.halfArcPx) {
          w = 1;
        } else if (z.rampPx > 0 && dPx < z.halfArcPx + z.rampPx) {
          const u = (dPx - z.halfArcPx) / z.rampPx;
          w = 0.5 * (1 + Math.cos(Math.PI * u));
        }
        if (w > 0) {
          const zVal = baseDeg + w * (z.deg - baseDeg);
          if (z.deg >= baseDeg) {
            if (zVal > val) val = zVal;
          } else {
            if (zVal < val) val = zVal;
          }
        }
      }
      banking[i] = Math.max(0, Math.min(maxBank, val));
    }

    return banking;
  }

  // Shared builder for presets and procedural road/oval tracks
  function buildTrackFromControlPoints(opts) {
    const {
      baseSeed,
      ctrl,
      direction,
      trackWidth,
      presetId,
      presetName,
      category,
      progressiveBanking = false,
      bankingZones = null,
      sfTargetPt = null,
      minCornerRadius = 0,
      minWallSep = trackWidth * 0.72,
      minSfStraight = 0
    } = opts;

    if (!Array.isArray(ctrl) || ctrl.length < 4) return null;

    const samplesPerSeg = opts.samplesPerSeg || 20;
    const dense = [];
    const nCtrl = ctrl.length;
    for (let i = 0; i < nCtrl; i++) {
      const p0 = ctrl[(i - 1 + nCtrl) % nCtrl];
      const p1 = ctrl[i];
      const p2 = ctrl[(i + 1) % nCtrl];
      const p3 = ctrl[(i + 2) % nCtrl];
      for (let s = 0; s < samplesPerSeg; s++) {
        dense.push(catmullRomPoint(p0, p1, p2, p3, s / samplesPerSeg));
      }
    }

    // Compute arc length & resample uniformly
    const cumLen = [0];
    for (let i = 0; i < dense.length; i++) {
      const a = dense[i];
      const b = dense[(i + 1) % dense.length];
      cumLen.push(cumLen[cumLen.length - 1] + dist(a, b));
    }
    const totalLen = cumLen[cumLen.length - 1];
    if (!Number.isFinite(totalLen) || totalLen < 400) return null;

    const N = Math.max(180, Math.min(360, Math.round(totalLen / 9)));
    const centerline = [];
    let segIdx = 0;
    for (let i = 0; i < N; i++) {
      const target = (i / N) * totalLen;
      while (segIdx < dense.length - 1 && cumLen[segIdx + 1] < target) {
        segIdx++;
      }
      const segStart = cumLen[segIdx];
      const segEnd = cumLen[segIdx + 1];
      const t = segEnd > segStart ? (target - segStart) / (segEnd - segStart) : 0;
      const a = dense[segIdx];
      const b = dense[(segIdx + 1) % dense.length];
      centerline.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }

    // Orient centerline using signed polygon area (+x right, +y down: >0 is CW, <0 is CCW)
    const signedArea = computeSignedArea(centerline);
    if (Math.abs(signedArea) < 1e-3) return null;
    if ((direction === 'CW' && signedArea < 0) || (direction === 'CCW' && signedArea > 0)) {
      centerline.reverse();
    }

    // Rotate centerline so index 0 is closest to sfTargetPt
    let sfIdx = 0;
    if (sfTargetPt) {
      let bestSfDist = Infinity;
      for (let i = 0; i < N; i++) {
        const d = dist(centerline[i], sfTargetPt);
        if (d < bestSfDist) {
          bestSfDist = d;
          sfIdx = i;
        }
      }
    }
    const orderedCenter = [];
    for (let i = 0; i < N; i++) {
      orderedCenter.push(centerline[(sfIdx + i) % N]);
    }

    const segLen = totalLen / N;

    // Optional S/F straightaway check
    if (minSfStraight > 0) {
      const halfWin = Math.max(10, Math.round((minSfStraight * 0.85) / segLen));
      let straightRun = 0;
      for (let offset = -halfWin; offset <= halfWin; offset++) {
        const idx = (offset + N) % N;
        const prev = orderedCenter[(idx - 2 + N) % N];
        const curr = orderedCenter[idx];
        const next = orderedCenter[(idx + 2) % N];
        if (circumradius(prev, curr, next) > 190) {
          straightRun += segLen;
        }
      }
      if (straightRun < minSfStraight) return null;
    }

    // Optional minimum corner radius check
    if (minCornerRadius > 0) {
      for (let i = 0; i < N; i++) {
        const r = circumradius(
          orderedCenter[(i - 2 + N) % N],
          orderedCenter[i],
          orderedCenter[(i + 2) % N]
        );
        if (r < minCornerRadius) return null;
      }
    }

    // Extrude inner & outer walls using exact signed orientation normal
    const halfW = trackWidth / 2;
    const margin = opts.margin != null ? opts.margin : (category === 'classic' ? C.TRACK_MARGIN : 20);
    const innerWall = [];
    const outerWall = [];

    for (let i = 0; i < N; i++) {
      const prev = orderedCenter[(i - 1 + N) % N];
      const next = orderedCenter[(i + 1) % N];
      const tx = next[0] - prev[0];
      const ty = next[1] - prev[1];
      const tLen = Math.hypot(tx, ty) || 1;
      // For CW (signedArea > 0): outward normal = (+ty/len, -tx/len); for CCW: (-ty/len, +tx/len)
      const outX = direction === 'CW' ? (ty / tLen) : (-ty / tLen);
      const outY = direction === 'CW' ? (-tx / tLen) : (tx / tLen);

      const pOut = [orderedCenter[i][0] + outX * halfW, orderedCenter[i][1] + outY * halfW];
      const pIn = [orderedCenter[i][0] - outX * halfW, orderedCenter[i][1] - outY * halfW];

      if (
        pOut[0] < margin || pOut[0] > C.CANVAS_WIDTH - margin ||
        pOut[1] < margin || pOut[1] > C.CANVAS_HEIGHT - margin ||
        pIn[0] < margin || pIn[0] > C.CANVAS_WIDTH - margin ||
        pIn[1] < margin || pIn[1] > C.CANVAS_HEIGHT - margin
      ) {
        return null;
      }
      outerWall.push(pOut);
      innerWall.push(pIn);
    }

    // Validate wall non-intersection
    if (polylineSelfIntersects(innerWall) || polylineSelfIntersects(outerWall)) return null;
    if (polylinesIntersect(innerWall, outerWall)) return null;

    // Validate wall separation (innerWall[i] vs outerWall[j] for all i, j)
    const minSepSq = minWallSep * minWallSep;
    for (let i = 0; i < N; i++) {
      const p = innerWall[i];
      for (let j = 0; j < N; j++) {
        const q = outerWall[j];
        const dx = p[0] - q[0];
        const dy = p[1] - q[1];
        if (dx * dx + dy * dy < minSepSq) return null;
      }
    }

    // Curvatures & banking
    const curvatures = computeCurvatures(orderedCenter);
    const banking = evaluateBanking(orderedCenter, curvatures, totalLen, direction, bankingZones);
    const bankSign = computeBankSigns(orderedCenter, banking, direction);

    // Proportional evenly spaced checkpoints
    const numCp = Math.max(C.NUM_CHECKPOINTS, Math.min(42, Math.round(totalLen / 75)));
    const checkpoints = [];
    for (let g = 0; g < numCp; g++) {
      const idx = Math.floor((g / numCp) * N);
      const prev = orderedCenter[(idx - 1 + N) % N];
      const next = orderedCenter[(idx + 1) % N];
      const angle = Math.atan2(next[1] - prev[1], next[0] - prev[0]);
      checkpoints.push({
        inner: innerWall[idx],
        outer: outerWall[idx],
        center: orderedCenter[idx],
        angle
      });
    }

    const sfPrev = orderedCenter[N - 1];
    const sfNext = orderedCenter[1];
    const sfAngle = Math.atan2(sfNext[1] - sfPrev[1], sfNext[0] - sfPrev[0]);
    const startFinish = {
      x: orderedCenter[0][0],
      y: orderedCenter[0][1],
      angle: sfAngle,
      inner: innerWall[0],
      outer: outerWall[0]
    };

    // 12 staggered grid slots behind S/F safely inside trackWidth
    const gridSlots = [];
    const rowSpacing = 28;
    const colOffset = Math.min(16, trackWidth * 0.24);
    for (let slot = 0; slot < 12; slot++) {
      const row = Math.floor(slot / 2);
      const col = slot % 2;
      const backDist = 20 + row * rowSpacing + (col === 1 ? 8 : 0);
      const lat = col === 0 ? -colOffset : colOffset;
      const backIdx = (N - (Math.round(backDist / segLen) % N)) % N;
      const bp = orderedCenter[backIdx];
      const bPrev = orderedCenter[(backIdx - 1 + N) % N];
      const bNext = orderedCenter[(backIdx + 1) % N];
      const bAngle = Math.atan2(bNext[1] - bPrev[1], bNext[0] - bPrev[0]);
      const bNx = -Math.sin(bAngle);
      const bNy = Math.cos(bAngle);
      gridSlots.push({
        x: bp[0] + bNx * lat,
        y: bp[1] + bNy * lat,
        angle: bAngle
      });
    }

    return hydrateTrack({
      version: 2,
      seed: baseSeed,
      presetId,
      presetName,
      category,
      progressiveBanking: Boolean(progressiveBanking),
      banking,
      bankSign,
      direction,
      trackWidth,
      trackLength: Number(totalLen.toFixed(2)),
      centerline: orderedCenter,
      innerWall,
      outerWall,
      checkpoints,
      startFinish,
      gridSlots
    }, String(baseSeed));
  }

  // Preserved original classic procedural track generator
  function generateClassicTrack(baseSeed) {
    const cx = C.CANVAS_WIDTH / 2;
    const cy = C.CANVAS_HEIGHT / 2;
    const halfW = C.TRACK_WIDTH / 2;

    for (let attempt = 0; attempt < 250; attempt++) {
      const rng = new SeededPRNG((baseSeed + attempt * 7919) >>> 0);
      const direction = rng.next() < 0.5 ? 'CW' : 'CCW';

      // 12 control points on elliptical base, with 3 consecutive points aligned on bottom straight
      // Bottom straight is around angle PI/2 (y = cy + ryBottom)
      const ryBottom = rng.range(165, 215);
      const ctrl = [];
      // 3 aligned bottom-straight points (x spanning ~300-370px for >=220px straightaway)
      const straightHalf = rng.range(150, 185);
      const bottomAngles = [
        Math.atan2(ryBottom, straightHalf),
        Math.PI / 2,
        Math.atan2(ryBottom, -straightHalf)
      ];
      const bottomPts = [
        [cx + straightHalf, cy + ryBottom],
        [cx, cy + ryBottom],
        [cx - straightHalf, cy + ryBottom]
      ];

      // 9 remaining points distributed around the rest of the ellipse
      const startAng = bottomAngles[2] + 0.24;
      const endAng = bottomAngles[0] + Math.PI * 2 - 0.24;
      const numFree = 9;
      const step = (endAng - startAng) / numFree;

      const rawPts = [];
      for (let i = 0; i < 3; i++) {
        rawPts.push({ ang: bottomAngles[i], pt: bottomPts[i] });
      }
      // Smoothly varying radii around an elliptical base so corners flow without jagged kinks
      const rxBase = rng.range(270, 330);
      const ryBase = rng.range(180, 210);
      const phase1 = rng.range(0, Math.PI * 2);
      const phase2 = rng.range(0, Math.PI * 2);
      const amp1 = rng.range(14, 36);
      const amp2 = rng.range(8, 20);
      for (let i = 0; i < numFree; i++) {
        const ang = startAng + (i + 0.5 + rng.range(-0.12, 0.12)) * step;
        const wave = amp1 * Math.sin(2 * ang + phase1) + amp2 * Math.cos(3 * ang + phase2);
        const rx = Math.max(230, Math.min(385, rxBase + wave + rng.range(-12, 12)));
        const ry = Math.max(150, Math.min(225, ryBase + wave * 0.45 + rng.range(-10, 10)));
        rawPts.push({
          ang: ((ang % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2),
          pt: [cx + Math.cos(ang) * rx, cy + Math.sin(ang) * ry]
        });
      }

      rawPts.sort((a, b) => a.ang - b.ang);
      for (let i = 0; i < rawPts.length; i++) {
        ctrl.push(rawPts[i].pt);
      }

      // Sample Catmull-Rom spline (~180 points)
      const samplesPerSeg = 15;
      const dense = [];
      const nCtrl = ctrl.length;
      for (let i = 0; i < nCtrl; i++) {
        const p0 = ctrl[(i - 1 + nCtrl) % nCtrl];
        const p1 = ctrl[i];
        const p2 = ctrl[(i + 1) % nCtrl];
        const p3 = ctrl[(i + 2) % nCtrl];
        for (let s = 0; s < samplesPerSeg; s++) {
          dense.push(catmullRomPoint(p0, p1, p2, p3, s / samplesPerSeg));
        }
      }

      // Resample uniformly to 180 points
      const cumLen = [0];
      for (let i = 0; i < dense.length; i++) {
        const a = dense[i];
        const b = dense[(i + 1) % dense.length];
        cumLen.push(cumLen[cumLen.length - 1] + dist(a, b));
      }
      const totalLen = cumLen[cumLen.length - 1];
      const N = 180;
      const centerline = [];
      let segIdx = 0;
      for (let i = 0; i < N; i++) {
        const target = (i / N) * totalLen;
        while (segIdx < dense.length - 1 && cumLen[segIdx + 1] < target) {
          segIdx++;
        }
        const segStart = cumLen[segIdx];
        const segEnd = cumLen[segIdx + 1];
        const t = segEnd > segStart ? (target - segStart) / (segEnd - segStart) : 0;
        const a = dense[segIdx];
        const b = dense[(segIdx + 1) % dense.length];
        centerline.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }

      // Orient centerline in racing direction:
      // Increasing angle around (cx, cy) in canvas (+x right, +y down) is CW.
      if (direction === 'CCW') {
        centerline.reverse();
      }

      // Find S/F index on the bottom straight (nearest to (cx, cy + ryBottom))
      let sfIdx = 0;
      let bestSfDist = Infinity;
      for (let i = 0; i < N; i++) {
        const d = Math.hypot(centerline[i][0] - cx, centerline[i][1] - (cy + ryBottom));
        if (d < bestSfDist) {
          bestSfDist = d;
          sfIdx = i;
        }
      }
      // Rotate centerline so index 0 is S/F
      const orderedCenter = [];
      for (let i = 0; i < N; i++) {
        orderedCenter.push(centerline[(sfIdx + i) % N]);
      }

      // Check straightaway length around S/F (at least 220px with gentle curvature r > 200)
      const segLen = totalLen / N;
      let straightRun = 0;
      for (let offset = -18; offset <= 18; offset++) {
        const idx = (offset + N) % N;
        const prev = orderedCenter[(idx - 2 + N) % N];
        const curr = orderedCenter[idx];
        const next = orderedCenter[(idx + 2) % N];
        const r = circumradius(prev, curr, next);
        if (r > 200) {
          straightRun += segLen;
        }
      }
      if (straightRun < C.MIN_SF_STRAIGHT) continue;

      // Check minimum corner radius across whole track
      let minRadius = Infinity;
      for (let i = 0; i < N; i++) {
        const r = circumradius(
          orderedCenter[(i - 2 + N) % N],
          orderedCenter[i],
          orderedCenter[(i + 2) % N]
        );
        if (r < minRadius) minRadius = r;
      }
      if (minRadius < C.MIN_CORNER_RADIUS) continue;

      // Extrude inner & outer walls
      const innerWall = [];
      const outerWall = [];
      let outOfBounds = false;
      for (let i = 0; i < N; i++) {
        const prev = orderedCenter[(i - 1 + N) % N];
        const next = orderedCenter[(i + 1) % N];
        const tx = next[0] - prev[0];
        const ty = next[1] - prev[1];
        const tLen = Math.hypot(tx, ty) || 1;
        let outX = ty / tLen;
        let outY = -tx / tLen;
        if (direction === 'CCW') {
          outX = -outX;
          outY = -outY;
        }
        const pOut = [orderedCenter[i][0] + outX * halfW, orderedCenter[i][1] + outY * halfW];
        const pIn = [orderedCenter[i][0] - outX * halfW, orderedCenter[i][1] - outY * halfW];

        if (
          pOut[0] < C.TRACK_MARGIN || pOut[0] > C.CANVAS_WIDTH - C.TRACK_MARGIN ||
          pOut[1] < C.TRACK_MARGIN || pOut[1] > C.CANVAS_HEIGHT - C.TRACK_MARGIN ||
          pIn[0] < C.TRACK_MARGIN || pIn[0] > C.CANVAS_WIDTH - C.TRACK_MARGIN ||
          pIn[1] < C.TRACK_MARGIN || pIn[1] > C.CANVAS_HEIGHT - C.TRACK_MARGIN
        ) {
          outOfBounds = true;
          break;
        }
        outerWall.push(pOut);
        innerWall.push(pIn);
      }
      if (outOfBounds) continue;

      // Check self-intersections & wall separation
      if (polylineSelfIntersects(innerWall) || polylineSelfIntersects(outerWall)) continue;
      if (polylinesIntersect(innerWall, outerWall)) continue;

      let minWallSep = Infinity;
      for (let i = 0; i < N; i += 2) {
        const p = innerWall[i];
        for (let j = 0; j < N; j += 2) {
          const d = dist(p, outerWall[j]);
          if (d < minWallSep) minWallSep = d;
        }
      }
      if (minWallSep < C.MIN_WALL_SEPARATION) continue;

      // Build 28 checkpoints (Gate 0 at S/F)
      const checkpoints = [];
      for (let g = 0; g < C.NUM_CHECKPOINTS; g++) {
        const idx = Math.floor((g / C.NUM_CHECKPOINTS) * N);
        const prev = orderedCenter[(idx - 1 + N) % N];
        const next = orderedCenter[(idx + 1) % N];
        const angle = Math.atan2(next[1] - prev[1], next[0] - prev[0]);
        checkpoints.push({
          inner: innerWall[idx],
          outer: outerWall[idx],
          center: orderedCenter[idx],
          angle
        });
      }

      const sfPrev = orderedCenter[N - 1];
      const sfNext = orderedCenter[1];
      const sfAngle = Math.atan2(sfNext[1] - sfPrev[1], sfNext[0] - sfPrev[0]);
      const startFinish = {
        x: orderedCenter[0][0],
        y: orderedCenter[0][1],
        angle: sfAngle,
        inner: innerWall[0],
        outer: outerWall[0]
      };

      // Build 12 staggered grid slots (2 columns x 6 rows behind Gate 0)
      const gridSlots = [];
      const rowSpacing = 28;
      const colOffset = 16;
      for (let slot = 0; slot < 12; slot++) {
        const row = Math.floor(slot / 2);
        const col = slot % 2;
        const backDist = 20 + row * rowSpacing + (col === 1 ? 8 : 0);
        const lat = col === 0 ? -colOffset : colOffset;
        const backIdx = (N - Math.round(backDist / segLen) % N) % N;
        const bp = orderedCenter[backIdx];
        const bPrev = orderedCenter[(backIdx - 1 + N) % N];
        const bNext = orderedCenter[(backIdx + 1) % N];
        const bAngle = Math.atan2(bNext[1] - bPrev[1], bNext[0] - bPrev[0]);
        const bNx = -Math.sin(bAngle);
        const bNy = Math.cos(bAngle);
        gridSlots.push({
          x: bp[0] + bNx * lat,
          y: bp[1] + bNy * lat,
          angle: bAngle
        });
      }

      return hydrateTrack({
        version: 2,
        seed: baseSeed,
        presetId: 'classic',
        presetName: 'Classic Procedural',
        category: 'classic',
        progressiveBanking: false,
        banking: new Float32Array(N),
        bankSign: new Int8Array(N),
        direction,
        trackWidth: C.TRACK_WIDTH,
        trackLength: Number(totalLen.toFixed(2)),
        centerline: orderedCenter,
        innerWall,
        outerWall,
        checkpoints,
        startFinish,
        gridSlots
      }, String(baseSeed));
    }

    throw new Error('Failed to generate a valid track after 250 attempts');
  }

  // --------------------------------------------------------------------------
  // Road Course Presets
  // --------------------------------------------------------------------------

  function generateSierraCorkscrew(baseSeed) {
    // CCW road course (~2300-2700px): S/F straight, T2 hairpin (L),
    // flowing rights (T3/T4), T5 (L), North Straight, ridge chicane (L-R), sweeping L (T8), T10 (R), T11 hairpin (L)
    const ctrl = [
      [380, 565], [490, 565], [615, 565], [735, 558], // S/F straight -> T1 approach
      [835, 530], [875, 455], [820, 390],             // T2 tight hairpin (L)
      [710, 375], [630, 355], [615, 290], [685, 235], // T3/T4 flowing rights
      [795, 198], [855, 142], [835, 86],  [760, 78],  // T5 left onto North Straight
      [650, 78],  [530, 82],  [405, 92],              // North Straight
      [305, 102], [250, 145], [225, 208], [150, 230], // Ridge chicane (sharp L -> sharp R)
      [85, 280],  [98, 368],  [185, 396],             // Sweeping left bend
      [255, 425], [272, 480], [295, 536], [345, 565]  // T10 right -> T11 final turn (L)
    ];

    const track = buildTrackFromControlPoints({
      baseSeed,
      ctrl,
      direction: 'CCW',
      trackWidth: 60,
      presetId: 'sierra_corkscrew',
      presetName: 'Sierra Corkscrew (Road)',
      category: 'road',
      progressiveBanking: false,
      bankingZones: null,
      sfTargetPt: [485, 565],
      minCornerRadius: 30,
      minWallSep: 44,
      minSfStraight: 180
    });
    if (!track) throw new Error('Failed to build Sierra Corkscrew preset');
    return track;
  }

  function generatePinecrestPark(baseSeed) {
    // CW road course (~2400-2800px): S/F straight, fast T1 right, rapid snaking Esses (L-R-L-R),
    // T6/T7 hairpin onto ~400px back straight, T10a/b chicane, sweeping T12 final turn
    const ctrl = [
      [660, 565], [520, 565], [375, 565], [245, 558], // S/F straight heading left
      [135, 525], [88, 445],  [140, 368],             // T1 fast right
      [120, 295], [160, 222], [148, 150], [212, 92],  // Snaking Esses (L-R-L-R)
      [300, 78],  [385, 95],  [402, 160], [430, 224], // T6/T7 hairpin onto back straight
      [525, 228], [640, 228], [755, 228], [870, 230], // Long ~400px back straight
      [895, 282], [858, 348], [796, 396], [805, 448], // T10a/T10b heavy-braking chicane
      [855, 495], [835, 550], [745, 565]              // T12 sweeping final turn onto S/F
    ];

    const track = buildTrackFromControlPoints({
      baseSeed,
      ctrl,
      direction: 'CW',
      trackWidth: 60,
      presetId: 'pinecrest_park',
      presetName: 'Pinecrest Park (Road)',
      category: 'road',
      progressiveBanking: false,
      bankingZones: null,
      sfTargetPt: [520, 565],
      minCornerRadius: 30,
      minWallSep: 44,
      minSfStraight: 190
    });
    if (!track) throw new Error('Failed to build Pinecrest Park preset');
    return track;
  }

  function generateTechnicalGP(baseSeed) {
    // CW road course (~2400-2850px): Long S/F straight, rhythmic S-curves (L-R-L-R),
    // fast double-right, tight hairpin, long sweeping backstretch, double-apex curve, final chicane
    const ctrl = [
      [675, 565], [520, 565], [365, 565], [225, 560], // Long S/F straight heading left
      [120, 520], [92, 438],                          // T1/T2 sweeping right
      [130, 372], [115, 298], [156, 222], [140, 146], // Rhythmic S-curves (L-R-L-R)
      [205, 92],  [305, 80],  [372, 122], [375, 190], // Fast double-right section
      [435, 232], [505, 224], [552, 178], [556, 118], // Tight hairpin pocket
      [605, 82],  [705, 84],  [808, 110], [876, 178], // Long sweeping backstretch
      [878, 268], [820, 316], [748, 338], [738, 388], // Double-apex corner entry
      [782, 430], [852, 454], [888, 498], [862, 548], // Double-apex exit + final chicane
      [785, 565]
    ];

    const track = buildTrackFromControlPoints({
      baseSeed,
      ctrl,
      direction: 'CW',
      trackWidth: 58,
      presetId: 'technical_gp',
      presetName: 'Technical GP (Road)',
      category: 'road',
      progressiveBanking: false,
      bankingZones: null,
      sfTargetPt: [520, 565],
      minCornerRadius: 30,
      minWallSep: 42,
      minSfStraight: 190
    });
    if (!track) throw new Error('Failed to build Technical GP preset');
    return track;
  }

  function hasLeftAndRightTurns(centerline) {
    const n = centerline.length;
    let leftPeaks = 0;
    let rightPeaks = 0;
    const thresh = 0.006;
    for (let i = 0; i < n; i += 3) {
      const prev = centerline[(i - 2 + n) % n];
      const curr = centerline[i];
      const next = centerline[(i + 2) % n];
      const r = circumradius(prev, curr, next);
      const curv = 1 / Math.max(1, r);
      if (curv > thresh) {
        const cross = (curr[0] - prev[0]) * (next[1] - curr[1]) - (curr[1] - prev[1]) * (next[0] - curr[0]);
        if (cross > 0) rightPeaks++;
        else if (cross < 0) leftPeaks++;
      }
    }
    return leftPeaks >= 2 && rightPeaks >= 2;
  }

  function generateProceduralRoad(baseSeed) {
    const cx = C.CANVAS_WIDTH / 2;
    const cy = C.CANVAS_HEIGHT / 2;
    const trackWidth = 62;

    for (let attempt = 0; attempt < 160; attempt++) {
      const rng = new SeededPRNG((baseSeed + attempt * 7919) >>> 0);
      const direction = rng.next() < 0.5 ? 'CW' : 'CCW';

      // Bottom straight aligned for clean start/finish
      const ryBottom = rng.range(202, 228);
      const straightHalf = rng.range(135, 165);
      const bottomPts = [
        [cx + straightHalf, cy + ryBottom],
        [cx, cy + ryBottom],
        [cx - straightHalf, cy + ryBottom]
      ];
      const bottomAngles = [
        Math.atan2(ryBottom, straightHalf),
        Math.PI / 2,
        Math.atan2(ryBottom, -straightHalf)
      ];

      const numFree = rng.int(12, 14);
      const startAng = bottomAngles[2] + 0.28;
      const endAng = bottomAngles[0] + Math.PI * 2 - 0.28;
      const arcSpan = endAng - startAng;
      const step = arcSpan / numFree;

      // Pick 2 or 3 inward pocket centers to guarantee chicanes / hairpins (both L & R turns)
      const numPockets = rng.int(2, 3);
      const pocketAngles = [];
      const pocketDepths = [];
      for (let p = 0; p < numPockets; p++) {
        const frac = (p + 0.5) / numPockets + rng.range(-0.08, 0.08);
        pocketAngles.push(startAng + Math.max(0.16, Math.min(0.84, frac)) * arcSpan);
        pocketDepths.push({ drx: rng.range(115, 160), dry: rng.range(75, 110) });
      }
      const pocketWidth = numPockets === 2 ? 0.85 : 0.65;
      const rxBase = rng.range(382, 412);
      const ryBase = rng.range(216, 238);

      const rawPts = [];
      for (let i = 0; i < 3; i++) {
        rawPts.push({ ang: bottomAngles[i], pt: bottomPts[i] });
      }

      for (let i = 0; i < numFree; i++) {
        const ang = startAng + (i + 0.5 + rng.range(-0.04, 0.04)) * step;
        let rx = rxBase + rng.range(-6, 6);
        let ry = ryBase + rng.range(-5, 5);

        // Smooth cosine inward dip near pocket angles so corners turn cleanly without cusps
        for (let p = 0; p < pocketAngles.length; p++) {
          const dAng = Math.abs(ang - pocketAngles[p]);
          if (dAng < pocketWidth) {
            const w = 0.5 * (1 + Math.cos((Math.PI * dAng) / pocketWidth));
            rx -= w * pocketDepths[p].drx;
            ry -= w * pocketDepths[p].dry;
          }
        }

        rawPts.push({
          ang: ((ang % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2),
          pt: [cx + Math.cos(ang) * rx, cy + Math.sin(ang) * ry]
        });
      }

      rawPts.sort((a, b) => a.ang - b.ang);
      const ctrl = rawPts.map((item) => item.pt);

      const track = buildTrackFromControlPoints({
        baseSeed,
        ctrl,
        direction,
        trackWidth,
        presetId: 'procedural_road',
        presetName: 'Procedural Road Course',
        category: 'road',
        progressiveBanking: false,
        bankingZones: null,
        sfTargetPt: [cx, cy + ryBottom],
        minCornerRadius: 32,
        minWallSep: trackWidth * 0.74,
        minSfStraight: 180
      });

      if (track && track.trackLength >= 1950 && hasLeftAndRightTurns(track.centerline)) {
        return track;
      }
    }

    // Guaranteed valid perturbed road-course fallback template
    const rng = new SeededPRNG(baseSeed);
    const direction = rng.next() < 0.5 ? 'CW' : 'CCW';
    const baseCtrl = [
      [340, 560], [480, 560], [620, 560],
      [780, 540], [875, 445], [820, 360],
      [705, 338], [700, 260], [835, 215],
      [860, 125], [750, 78],  [605, 85],
      [515, 165], [415, 165], [330, 82],
      [185, 85],  [95, 155],  [130, 255],
      [232, 295], [228, 375], [118, 420],
      [122, 515], [225, 558]
    ];
    const perturbed = baseCtrl.map((pt, idx) => {
      if (idx <= 2) return [pt[0], pt[1]]; // preserve S/F straight
      return [pt[0] + rng.range(-6, 6), pt[1] + rng.range(-6, 6)];
    });
    const fallback = buildTrackFromControlPoints({
      baseSeed,
      ctrl: perturbed,
      direction,
      trackWidth,
      presetId: 'procedural_road',
      presetName: 'Procedural Road Course',
      category: 'road',
      progressiveBanking: false,
      bankingZones: null,
      sfTargetPt: [480, 560],
      minCornerRadius: 32,
      minWallSep: trackWidth * 0.72,
      minSfStraight: 180
    });
    if (fallback) return fallback;

    // Ultimate unperturbed fallback
    return buildTrackFromControlPoints({
      baseSeed,
      ctrl: baseCtrl,
      direction,
      trackWidth,
      presetId: 'procedural_road',
      presetName: 'Procedural Road Course',
      category: 'road',
      progressiveBanking: false,
      bankingZones: null,
      sfTargetPt: [480, 560],
      minCornerRadius: 31,
      minWallSep: trackWidth * 0.72,
      minSfStraight: 180
    });
  }

  // --------------------------------------------------------------------------
  // Banked Oval & Tri-Oval Presets
  // --------------------------------------------------------------------------

  function generateOvalShort(baseSeed) {
    // Tight CCW short oval: two ~360px parallel straights, tight turns banked 11°, straights 0°
    const ctrl = [
      // Bottom straight (360px)
      [300, 495], [420, 495], [540, 495], [660, 495],
      // Turn 1-2 (semi-circular arc center (660, 320), radius 175)
      [748, 472], [812, 408], [835, 320], [812, 232], [748, 168],
      // Top straight (360px)
      [660, 145], [540, 145], [420, 145], [300, 145],
      // Turn 3-4 (semi-circular arc center (300, 320), radius 175)
      [212, 168], [148, 232], [125, 320], [148, 408], [212, 472]
    ];

    const track = buildTrackFromControlPoints({
      baseSeed,
      ctrl,
      direction: 'CCW',
      trackWidth: 78,
      presetId: 'oval_short',
      presetName: 'Short Oval (10°–12°)',
      category: 'oval',
      progressiveBanking: false,
      bankingZones: {
        baseDeg: 0,
        zones: [
          { targetPt: [835, 320], halfArcPx: 185, rampPx: 85, deg: 11 },
          { targetPt: [125, 320], halfArcPx: 185, rampPx: 85, deg: 11 }
        ]
      },
      sfTargetPt: [480, 495],
      minCornerRadius: 90,
      minWallSep: 78 * 0.85,
      minSfStraight: 240
    });
    if (!track) throw new Error('Failed to build Short Oval preset');
    return track;
  }

  function generateOvalMedium(baseSeed) {
    // Intermediate D-Oval: curved front dogleg (5°), backstretch (2°),
    // Turns 1-2 / 3-4 banked 22° (progressive ±3°)
    const ctrl = [
      // Curved front dogleg (bottom)
      [300, 505], [390, 530], [480, 540], [570, 530], [660, 505],
      // Turn 1-2 (right)
      [755, 468], [835, 392], [855, 300], [825, 205], [745, 138],
      // Backstretch (top straight)
      [645, 112], [535, 112], [425, 112], [315, 112],
      // Turn 3-4 (left)
      [215, 138], [135, 205], [105, 300], [125, 392], [205, 468]
    ];

    const track = buildTrackFromControlPoints({
      baseSeed,
      ctrl,
      direction: 'CCW',
      trackWidth: 82,
      presetId: 'oval_medium',
      presetName: 'Intermediate D-Oval (22°)',
      category: 'oval',
      progressiveBanking: true,
      bankingZones: {
        baseDeg: 2,
        zones: [
          { targetPt: [480, 540], halfArcPx: 85,  rampPx: 80, deg: 5 },
          { targetPt: [855, 300], halfArcPx: 175, rampPx: 95, deg: 22 },
          { targetPt: [105, 300], halfArcPx: 175, rampPx: 95, deg: 22 }
        ]
      },
      sfTargetPt: [480, 540],
      minCornerRadius: 90,
      minWallSep: 82 * 0.85,
      minSfStraight: 0
    });
    if (!track) throw new Error('Failed to build Intermediate D-Oval preset');
    return track;
  }

  function generateTriOvalHigh(baseSeed) {
    // High-banked Superspeedway Tri-Oval:
    // Turns 1-2 / 3-4 banked 32°, pronounced tri-oval front dogleg banked 18°, long backstretch banked 3°
    const ctrl = [
      // Pronounced tri-oval front dogleg (bottom)
      [285, 485], [380, 520], [480, 560], [580, 520], [675, 485],
      // Wide sweeping Turn 1-2 (right)
      [768, 442], [848, 368], [872, 272], [840, 176], [755, 112],
      // Long straight backstretch (top)
      [655, 92], [540, 92], [420, 92], [305, 92],
      // Wide sweeping Turn 3-4 (left)
      [205, 112], [120, 176], [88, 272], [112, 368], [192, 442]
    ];

    const track = buildTrackFromControlPoints({
      baseSeed,
      ctrl,
      direction: 'CCW',
      trackWidth: 86,
      presetId: 'tri_oval_high',
      presetName: 'Superspeedway Tri-Oval (32°)',
      category: 'tri_oval',
      progressiveBanking: true,
      bankingZones: {
        baseDeg: 3,
        zones: [
          { targetPt: [480, 560], halfArcPx: 70,  rampPx: 95,  deg: 18 },
          { targetPt: [872, 272], halfArcPx: 185, rampPx: 110, deg: 32 },
          { targetPt: [88, 272],  halfArcPx: 185, rampPx: 110, deg: 32 }
        ]
      },
      sfTargetPt: [480, 560],
      minCornerRadius: 58,
      minWallSep: 86 * 0.85,
      minSfStraight: 0
    });
    if (!track) throw new Error('Failed to build Superspeedway Tri-Oval preset');
    return track;
  }

  function generateTriOvalAsymmetric(baseSeed) {
    // Asymmetric Tri-Oval: 3 long straightaways (front ~420px, back ~340px, short chute ~230px)
    // and 3 distinct corners: Turn 1 = 14°, Turn 2 = 8°, Turn 3 = 6°, straights 1°
    const ctrl = [
      // Front straight (~420-440px, bottom)
      [225, 550], [335, 550], [445, 550], [555, 550], [670, 550],
      // Turn 1 (sharpest corner, bottom-right, 14°)
      [775, 540], [855, 485], [845, 396],
      // Long back straight (~340px, diagonal right-to-top)
      [775, 342], [685, 270], [595, 198], [505, 126],
      // Turn 2 (Tunnel Turn, top, 8°)
      [420, 82], [335, 96], [272, 152],
      // Short chute (~230px, top-left down to bottom-left)
      [224, 232], [176, 312], [128, 392],
      // Turn 3 (wide sweeping flat corner, bottom-left, 6°)
      [100, 462], [142, 532]
    ];

    const track = buildTrackFromControlPoints({
      baseSeed,
      ctrl,
      direction: 'CCW',
      trackWidth: 80,
      presetId: 'tri_oval_asymmetric',
      presetName: 'Asymmetric Tri-Oval (14°/8°/6°)',
      category: 'tri_oval',
      progressiveBanking: false,
      bankingZones: {
        baseDeg: 1,
        zones: [
          { targetPt: [855, 485], halfArcPx: 85, rampPx: 75, deg: 14 }, // Turn 1
          { targetPt: [335, 96],  halfArcPx: 85, rampPx: 75, deg: 8 },  // Turn 2
          { targetPt: [142, 532], halfArcPx: 85, rampPx: 75, deg: 6 }   // Turn 3
        ]
      },
      sfTargetPt: [445, 550],
      minCornerRadius: 50,
      minWallSep: 80 * 0.85,
      minSfStraight: 240
    });
    if (!track) throw new Error('Failed to build Asymmetric Tri-Oval preset');
    return track;
  }

  function generateProceduralOval(baseSeed) {
    const cx = C.CANVAS_WIDTH / 2;
    const cy = C.CANVAS_HEIGHT / 2;

    for (let attempt = 0; attempt < 60; attempt++) {
      const rng = new SeededPRNG((baseSeed + attempt * 7919) >>> 0);
      const shape = rng.int(0, 2); // 0 = oval, 1 = D-oval, 2 = tri-oval
      const trackWidth = rng.int(39, 43) * 2; // 78..86
      const progressiveBanking = rng.next() < 0.55;
      const straightDeg = Number(rng.range(0, 6).toFixed(1));
      const turn1Deg = Math.round(rng.range(6, 33));
      const turn2Deg = Math.round(Math.max(6, Math.min(33, turn1Deg + rng.range(-4, 4))));

      let ctrl;
      let bankingZones;
      let sfTargetPt;
      let category = shape === 2 ? 'tri_oval' : 'oval';

      if (shape === 0) {
        // Symmetric / slightly asymmetric oval
        const sHalf = rng.range(135, 185);
        const ry = rng.range(160, 200);
        const rEnd = rng.range(155, 190);
        const xL = cx - sHalf;
        const xR = cx + sHalf;
        const yB = cy + ry;
        const yT = cy - ry;

        ctrl = [
          [xL, yB], [xL + sHalf * 0.67, yB], [xR - sHalf * 0.67, yB], [xR, yB],
          [xR + rEnd * 0.5, cy + ry * 0.866], [xR + rEnd * 0.866, cy + ry * 0.5], [xR + rEnd, cy],
          [xR + rEnd * 0.866, cy - ry * 0.5], [xR + rEnd * 0.5, cy - ry * 0.866],
          [xR, yT], [xR - sHalf * 0.67, yT], [xL + sHalf * 0.67, yT], [xL, yT],
          [xL - rEnd * 0.5, cy - ry * 0.866], [xL - rEnd * 0.866, cy - ry * 0.5], [xL - rEnd, cy],
          [xL - rEnd * 0.866, cy + ry * 0.5], [xL - rEnd * 0.5, cy + ry * 0.866]
        ];
        sfTargetPt = [cx, yB];
        bankingZones = {
          baseDeg: straightDeg,
          zones: [
            { targetPt: [xR + rEnd, cy], halfArcPx: 175, rampPx: 90, deg: turn1Deg },
            { targetPt: [xL - rEnd, cy], halfArcPx: 175, rampPx: 90, deg: turn2Deg }
          ]
        };
      } else if (shape === 1) {
        // D-oval with curved front dogleg
        const sHalf = rng.range(155, 190);
        const yT = cy - rng.range(185, 215);
        const yBEdge = cy + rng.range(165, 190);
        const doglegOut = rng.range(26, 48);
        const yApex = yBEdge + doglegOut;
        const rEnd = rng.range(175, 205);
        const xL = cx - sHalf;
        const xR = cx + sHalf;
        const midY = (yT + yBEdge) * 0.5;
        const halfH = (yBEdge - yT) * 0.5;

        const doglegDeg = Math.round(Math.max(straightDeg, Math.min(16, turn1Deg * rng.range(0.25, 0.5))));
        ctrl = [
          [xL, yBEdge], [xL + sHalf * 0.5, yBEdge + doglegOut * 0.65], [cx, yApex], [xR - sHalf * 0.5, yBEdge + doglegOut * 0.65], [xR, yBEdge],
          [xR + rEnd * 0.5, midY + halfH * 0.82], [xR + rEnd * 0.88, midY + halfH * 0.45], [xR + rEnd, midY],
          [xR + rEnd * 0.88, midY - halfH * 0.45], [xR + rEnd * 0.5, midY - halfH * 0.82],
          [xR, yT], [xR - sHalf * 0.67, yT], [xL + sHalf * 0.67, yT], [xL, yT],
          [xL - rEnd * 0.5, midY - halfH * 0.82], [xL - rEnd * 0.88, midY - halfH * 0.45], [xL - rEnd, midY],
          [xL - rEnd * 0.88, midY + halfH * 0.45], [xL - rEnd * 0.5, midY + halfH * 0.82]
        ];
        sfTargetPt = [cx, yApex];
        bankingZones = {
          baseDeg: straightDeg,
          zones: [
            { targetPt: [cx, yApex], halfArcPx: 80, rampPx: 80, deg: doglegDeg },
            { targetPt: [xR + rEnd, midY], halfArcPx: 175, rampPx: 95, deg: turn1Deg },
            { targetPt: [xL - rEnd, midY], halfArcPx: 175, rampPx: 95, deg: turn2Deg }
          ]
        };
      } else {
        // Tri-oval with pronounced dogleg
        const sHalf = rng.range(165, 200);
        const yT = cy - rng.range(205, 232);
        const yBEdge = cy + rng.range(145, 175);
        const doglegOut = rng.range(55, 82);
        const yApex = Math.min(565, yBEdge + doglegOut);
        const rEnd = rng.range(180, 205);
        const xL = cx - sHalf;
        const xR = cx + sHalf;
        const midY = (yT + yBEdge) * 0.5 - 10;
        const halfH = (yBEdge - yT) * 0.5;
        const doglegDeg = Math.round(Math.max(straightDeg + 3, Math.min(24, turn1Deg * rng.range(0.42, 0.72))));

        ctrl = [
          [xL, yBEdge], [xL + sHalf * 0.52, (yBEdge + yApex) * 0.5], [cx, yApex], [xR - sHalf * 0.52, (yBEdge + yApex) * 0.5], [xR, yBEdge],
          [xR + rEnd * 0.5, midY + halfH * 0.85], [xR + rEnd * 0.9, midY + halfH * 0.45], [xR + rEnd, midY],
          [xR + rEnd * 0.86, midY - halfH * 0.48], [xR + rEnd * 0.48, yT + 20],
          [xR - 20, yT], [xR - sHalf * 0.67, yT], [xL + sHalf * 0.67, yT], [xL + 20, yT],
          [xL - rEnd * 0.48, yT + 20], [xL - rEnd * 0.86, midY - halfH * 0.48], [xL - rEnd, midY],
          [xL - rEnd * 0.9, midY + halfH * 0.45], [xL - rEnd * 0.5, midY + halfH * 0.85]
        ];
        sfTargetPt = [cx, yApex];
        bankingZones = {
          baseDeg: straightDeg,
          zones: [
            { targetPt: [cx, yApex], halfArcPx: 70, rampPx: 90, deg: doglegDeg },
            { targetPt: [xR + rEnd, midY], halfArcPx: 180, rampPx: 105, deg: turn1Deg },
            { targetPt: [xL - rEnd, midY], halfArcPx: 180, rampPx: 105, deg: turn2Deg }
          ]
        };
      }

      const track = buildTrackFromControlPoints({
        baseSeed,
        ctrl,
        direction: 'CCW',
        trackWidth,
        presetId: 'procedural_oval',
        presetName: 'Procedural Oval / Tri-Oval',
        category,
        progressiveBanking,
        bankingZones,
        sfTargetPt,
        minCornerRadius: 52,
        minWallSep: trackWidth * 0.82,
        minSfStraight: 0
      });

      if (track) return track;
    }

    // Fallback to clean oval
    return generateOvalMedium(baseSeed);
  }

  function generateTrack(rawSeed, presetId = 'classic') {
    const baseSeed = hashSeed(rawSeed);
    const id = (typeof presetId === 'string' && presetId.trim()) ? presetId.trim() : 'classic';

    switch (id) {
      case 'classic':             return generateClassicTrack(baseSeed);
      case 'sierra_corkscrew':    return generateSierraCorkscrew(baseSeed);
      case 'pinecrest_park':      return generatePinecrestPark(baseSeed);
      case 'technical_gp':        return generateTechnicalGP(baseSeed);
      case 'procedural_road':     return generateProceduralRoad(baseSeed);
      case 'oval_short':          return generateOvalShort(baseSeed);
      case 'oval_medium':         return generateOvalMedium(baseSeed);
      case 'tri_oval_high':       return generateTriOvalHigh(baseSeed);
      case 'tri_oval_asymmetric': return generateTriOvalAsymmetric(baseSeed);
      case 'procedural_oval':     return generateProceduralOval(baseSeed);
      default:                    return generateClassicTrack(baseSeed);
    }
  }

  function serializeTrack(track) {
    const n = track.centerline ? track.centerline.length : 0;
    const banking = track.banking
      ? Array.from(track.banking, (v) => Number(v.toFixed(1)))
      : new Array(n).fill(0);

    return JSON.stringify({
      version: 2,
      seed: track.seed,
      presetId: track.presetId || 'classic',
      presetName: track.presetName || 'Classic Procedural',
      category: track.category || 'classic',
      progressiveBanking: Boolean(track.progressiveBanking),
      banking,
      direction: track.direction,
      trackWidth: track.trackWidth,
      trackLength: track.trackLength,
      centerline: track.centerline,
      innerWall: track.innerWall,
      outerWall: track.outerWall,
      checkpoints: track.checkpoints,
      startFinish: track.startFinish,
      gridSlots: track.gridSlots
    }, null, 2);
  }

  function validateAndLoadTrack(jsonText, filename) {
    const data = JSON.parse(jsonText);
    if (!data || typeof data !== 'object') throw new Error('Invalid track JSON.');
    if (data.version !== 1 && data.version !== 2) throw new Error(`Unsupported track version: ${data.version}`);
    if (data.direction !== 'CW' && data.direction !== 'CCW') throw new Error('Invalid racing direction.');
    if (typeof data.trackLength !== 'number' || !Number.isFinite(data.trackLength) || data.trackLength <= 0) {
      throw new Error('Invalid trackLength.');
    }
    if (typeof data.trackWidth !== 'number' || !Number.isFinite(data.trackWidth) || data.trackWidth <= 0) {
      throw new Error('Invalid trackWidth.');
    }
    if (!Array.isArray(data.centerline) || data.centerline.length < 20) throw new Error('Missing centerline.');
    if (!Array.isArray(data.innerWall) || data.innerWall.length !== data.centerline.length) throw new Error('Invalid innerWall.');
    if (!Array.isArray(data.outerWall) || data.outerWall.length !== data.centerline.length) throw new Error('Invalid outerWall.');
    if (!Array.isArray(data.checkpoints) || data.checkpoints.length < 4) throw new Error('Invalid checkpoints.');
    if (
      !data.startFinish ||
      typeof data.startFinish.x !== 'number' || !Number.isFinite(data.startFinish.x) ||
      typeof data.startFinish.y !== 'number' || !Number.isFinite(data.startFinish.y) ||
      typeof data.startFinish.angle !== 'number' || !Number.isFinite(data.startFinish.angle)
    ) {
      throw new Error('Invalid startFinish.');
    }
    if (!Array.isArray(data.gridSlots) || data.gridSlots.length < 12) throw new Error('Invalid gridSlots.');
    if (data.banking !== undefined) {
      if (!Array.isArray(data.banking) || data.banking.length !== data.centerline.length) {
        throw new Error('Invalid banking array.');
      }
      for (let i = 0; i < data.banking.length; i++) {
        if (typeof data.banking[i] !== 'number' || !Number.isFinite(data.banking[i]) || data.banking[i] < 0) {
          throw new Error('Invalid banking value.');
        }
      }
    }
    return hydrateTrack(data, filename || String(data.seed || 'loaded'));
  }

  global.NeuroTrack = {
    generateTrack,
    serializeTrack,
    validateAndLoadTrack,
    getNearestCenterlineIdx,
    getBankingInfoAt
  };
})(typeof window !== 'undefined' ? window : globalThis);
