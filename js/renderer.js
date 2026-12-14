// ============================================================================
// Canvas Track, Cars, VFX, Neural Network & Evolution Graph Renderer (§7)
// ============================================================================
(function (global) {
  'use strict';

  const C = global.NeuroConfig;
  const Physics = global.NeuroPhysics;

  function getActiveTheme(overrideTheme) {
    const themes = (C && C.THEMES) || {};
    const defaultId = (C && C.DEFAULT_THEME_ID) || 'antigravity';
    const fallback = themes[defaultId] || themes.antigravity;
    if (overrideTheme) {
      if (typeof overrideTheme === 'string') {
        return themes[overrideTheme] || fallback;
      }
      return overrideTheme;
    }
    let themeId = null;
    if (typeof document !== 'undefined' && document.documentElement && document.documentElement.dataset) {
      themeId = document.documentElement.dataset.theme;
    }
    return (themeId && themes[themeId]) || fallback;
  }

  class TrackRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.offscreen = document.createElement('canvas');
      this.offscreen.width = C.CANVAS_WIDTH;
      this.offscreen.height = C.CANVAS_HEIGHT;
      this.cachedTrackRef = null;
      this.theme = getActiveTheme();
      this.heatmapMode = 'off';     // 'off' | 'crashes' | 'line'
      this.showMiniSectors = true;
      this.showGhost = true;
      this.setupDPR();
    }

    setTheme(themeOrId) {
      const themes = (C && C.THEMES) || {};
      const defaultId = (C && C.DEFAULT_THEME_ID) || 'antigravity';
      const fallback = themes[defaultId] || themes.antigravity;
      let resolved;
      if (typeof themeOrId === 'string') {
        resolved = themes[themeOrId] || fallback;
      } else if (themeOrId && typeof themeOrId === 'object') {
        resolved = themeOrId;
      } else {
        resolved = getActiveTheme();
      }
      this.theme = resolved;
      this.cachedTrackRef = null;
    }

    setHeatmapMode(mode) {
      if (mode === 'off' || mode === 'crashes' || mode === 'line') {
        this.heatmapMode = mode;
      } else {
        this.heatmapMode = 'off';
      }
    }

    setShowMiniSectors(flag) {
      this.showMiniSectors = Boolean(flag);
    }

    setShowGhost(flag) {
      this.showGhost = Boolean(flag);
    }

    setupDPR() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = C.CANVAS_WIDTH * dpr;
      this.canvas.height = C.CANVAS_HEIGHT * dpr;
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    bakeStaticTrack(track) {
      this.cachedTrackRef = track;
      const octx = this.offscreen.getContext('2d');
      const W = C.CANVAS_WIDTH;
      const H = C.CANVAS_HEIGHT;
      const pal = (this.theme && this.theme.canvas) || C.THEMES.antigravity.canvas;

      // Deep circuit grass/runoff background
      octx.fillStyle = pal.bg;
      octx.fillRect(0, 0, W, H);

      // Subtle grid lines
      octx.strokeStyle = pal.grid;
      octx.lineWidth = 1;
      for (let x = 0; x < W; x += 40) {
        octx.beginPath(); octx.moveTo(x, 0); octx.lineTo(x, H); octx.stroke();
      }
      for (let y = 0; y < H; y += 40) {
        octx.beginPath(); octx.moveTo(0, y); octx.lineTo(W, y); octx.stroke();
      }

      const tracePoly = (pts) => {
        octx.beginPath();
        octx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) octx.lineTo(pts[i][0], pts[i][1]);
        octx.closePath();
      };

      // Outer runoff margin
      octx.save();
      tracePoly(track.centerline);
      octx.lineWidth = track.trackWidth + 22;
      octx.lineJoin = 'round';
      octx.strokeStyle = pal.runoff;
      octx.stroke();

      // Asphalt surface
      octx.lineWidth = track.trackWidth;
      octx.strokeStyle = pal.asphalt;
      octx.stroke();

      // Subtle racing-line rubbering
      octx.lineWidth = track.trackWidth * 0.42;
      octx.strokeStyle = pal.rubber;
      octx.stroke();
      octx.restore();

      const n = track.centerline.length;
      const hasBanking = track.banking && track.banking.length === n && track.maxBankingDeg > 2;

      // Track banking elevation contours & outer-wall amber highlight band
      if (hasBanking) {
        octx.save();
        octx.lineCap = 'round';
        for (let i = 0; i < n; i++) {
          const deg = track.banking[i];
          if (deg <= 2) continue;
          const intensity = Math.min(1, deg / 35);

          // Outer-wall translucent amber/orange elevation band
          const oa = track.outerWall[i];
          const ob = track.outerWall[(i + 1) % n];
          octx.strokeStyle = `rgba(245, 158, 11, ${(0.14 + intensity * 0.42).toFixed(3)})`;
          octx.lineWidth = 4 + intensity * 4;
          octx.setLineDash([]);
          octx.beginPath();
          octx.moveTo(oa[0], oa[1]);
          octx.lineTo(ob[0], ob[1]);
          octx.stroke();

          // Subtle dashed elevation contour line every 4th point from innerWall toward outerWall
          if (i % 4 === 0) {
            const ia = track.innerWall[i];
            octx.strokeStyle = `rgba(251, 191, 36, ${(0.10 + intensity * 0.22).toFixed(3)})`;
            octx.lineWidth = 1;
            octx.setLineDash([3, 3]);
            octx.beginPath();
            octx.moveTo(ia[0], ia[1]);
            octx.lineTo(oa[0], oa[1]);
            octx.stroke();
          }
        }
        octx.restore();
      }

      // Red-and-white apex kerbs on tight corners
      for (let i = 0; i < n; i++) {
        if (track.curvatures[i] > 1 / 145) {
          const a = track.innerWall[i];
          const b = track.innerWall[(i + 1) % n];
          octx.strokeStyle = i % 2 === 0 ? pal.kerbA : pal.kerbB;
          octx.lineWidth = 4;
          octx.beginPath();
          octx.moveTo(a[0], a[1]);
          octx.lineTo(b[0], b[1]);
          octx.stroke();

          const oa = track.outerWall[i];
          const ob = track.outerWall[(i + 1) % n];
          octx.strokeStyle = i % 2 === 0 ? pal.kerbB : pal.kerbA;
          octx.beginPath();
          octx.moveTo(oa[0], oa[1]);
          octx.lineTo(ob[0], ob[1]);
          octx.stroke();
        }
      }

      // Sector / checkpoint tick marks along outer edge
      for (let g = 0; g < track.checkpoints.length; g++) {
        const cp = track.checkpoints[g];
        octx.strokeStyle = g === 0 ? 'rgba(255,255,255,0.4)' : pal.cpLine;
        octx.lineWidth = g === 0 ? 2 : 1;
        octx.beginPath();
        octx.moveTo(cp.inner[0], cp.inner[1]);
        octx.lineTo(cp.outer[0], cp.outer[1]);
        octx.stroke();
      }

      // Highlighted Pit Box zone at S/F
      const sf = track.startFinish;
      octx.save();
      octx.translate(sf.x, sf.y);
      octx.rotate(sf.angle);
      octx.fillStyle = 'rgba(56, 189, 248, 0.12)';
      octx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
      octx.lineWidth = 1.5;
      octx.setLineDash([4, 3]);
      octx.fillRect(-16, -track.trackWidth * 0.44, 32, 16);
      octx.strokeRect(-16, -track.trackWidth * 0.44, 32, 16);
      octx.restore();

      // Checkered Start/Finish gantry line
      const dx = sf.outer[0] - sf.inner[0];
      const dy = sf.outer[1] - sf.inner[1];
      const steps = 10;
      for (let s = 0; s < steps; s++) {
        const t0 = s / steps;
        const t1 = (s + 1) / steps;
        octx.strokeStyle = s % 2 === 0 ? '#f8fafc' : '#0f172a';
        octx.lineWidth = 5;
        octx.beginPath();
        octx.moveTo(sf.inner[0] + dx * t0, sf.inner[1] + dy * t0);
        octx.lineTo(sf.inner[0] + dx * t1, sf.inner[1] + dy * t1);
        octx.stroke();
      }

      // Directional arrows along centerline (every 30 points)
      for (let i = 15; i < n; i += 30) {
        const p = track.centerline[i];
        const next = track.centerline[(i + 2) % n];
        const ang = Math.atan2(next[1] - p[1], next[0] - p[0]);
        octx.save();
        octx.translate(p[0], p[1]);
        octx.rotate(ang);
        octx.fillStyle = pal.arrow;
        octx.beginPath();
        octx.moveTo(8, 0);
        octx.lineTo(-4, -5);
        octx.lineTo(-2, 0);
        octx.lineTo(-4, 5);
        octx.closePath();
        octx.fill();
        octx.restore();
      }

      // Crisp inner & outer barrier walls
      octx.strokeStyle = pal.wall;
      octx.lineWidth = 2.2;
      tracePoly(track.innerWall);
      octx.stroke();
      tracePoly(track.outerWall);
      octx.stroke();

      // Banked turn degree pill badges
      if (hasBanking) {
        const zones = [];
        let firstLow = -1;
        for (let i = 0; i < n; i++) {
          if (track.banking[i] < 5) {
            firstLow = i;
            break;
          }
        }
        if (firstLow === -1) {
          if (n >= 4) {
            const allIndices = [];
            for (let i = 0; i < n; i++) allIndices.push(i);
            zones.push(allIndices);
          }
        } else {
          let current = [];
          for (let step = 1; step <= n; step++) {
            const idx = (firstLow + step) % n;
            if (track.banking[idx] >= 5) {
              current.push(idx);
            } else {
              if (current.length >= 4) zones.push(current);
              current = [];
            }
          }
        }

        if (zones.length > 0) {
          octx.save();
          octx.font = 'bold 10px ui-monospace, SFMono-Regular, Menlo, monospace';
          octx.textAlign = 'center';
          octx.textBaseline = 'middle';

          for (let z = 0; z < zones.length; z++) {
            const zone = zones[z];
            let peakIdx = zone[0];
            let peakDeg = track.banking[peakIdx];
            for (let k = 1; k < zone.length; k++) {
              const idx = zone[k];
              if (track.banking[idx] > peakDeg) {
                peakDeg = track.banking[idx];
                peakIdx = idx;
              }
            }

            const inPt = track.innerWall[peakIdx];
            const outPt = track.outerWall[peakIdx];
            const vx = outPt[0] - inPt[0];
            const vy = outPt[1] - inPt[1];
            const vLen = Math.hypot(vx, vy) || 1;
            const ux = vx / vLen;
            const uy = vy / vLen;

            const bx = Math.max(26, Math.min(W - 26, outPt[0] + ux * 22));
            const by = Math.max(16, Math.min(H - 16, outPt[1] + uy * 22));

            const label = `${Math.round(peakDeg)}°${track.progressiveBanking ? '↗' : ''}`;
            const tw = octx.measureText(label).width;
            const pw = tw + 12;
            const ph = 18;
            const px = Math.max(4, Math.min(W - pw - 4, bx - pw / 2));
            const py = Math.max(4, Math.min(H - ph - 4, by - ph / 2));
            const r = ph / 2;

            octx.beginPath();
            octx.moveTo(px + r, py);
            octx.arcTo(px + pw, py, px + pw, py + ph, r);
            octx.arcTo(px + pw, py + ph, px, py + ph, r);
            octx.arcTo(px, py + ph, px, py, r);
            octx.arcTo(px, py, px + pw, py, r);
            octx.closePath();

            octx.fillStyle = pal.bankBadgeBg;
            octx.fill();
            octx.strokeStyle = '#f59e0b';
            octx.lineWidth = 1.2;
            octx.stroke();

            octx.fillStyle = '#fbbf24';
            octx.fillText(label, px + pw / 2, py + ph / 2 + 0.5);
          }
          octx.restore();
        }
      }
    }

    render(sim) {
      if (this.cachedTrackRef !== sim.track) {
        this.bakeStaticTrack(sim.track);
      }

      const ctx = this.ctx;
      ctx.drawImage(this.offscreen, 0, 0);

      // Dynamic track rubbering-in (darker racing line as trackEvolution grows)
      if (sim.trackEvolution > 0.02) {
        ctx.save();
        ctx.beginPath();
        const cl = sim.track.centerline;
        ctx.moveTo(cl[0][0], cl[0][1]);
        for (let i = 1; i < cl.length; i++) ctx.lineTo(cl[i][0], cl[i][1]);
        ctx.closePath();
        ctx.lineWidth = sim.track.trackWidth * 0.36;
        ctx.lineJoin = 'round';
        ctx.strokeStyle = `rgba(4, 7, 12, ${(sim.trackEvolution * 0.32).toFixed(3)})`;
        ctx.stroke();
        ctx.restore();
      }

      // Wet asphalt sheen when damp or raining
      if (sim.wetness > 0.05) {
        ctx.save();
        ctx.beginPath();
        const cl = sim.track.centerline;
        ctx.moveTo(cl[0][0], cl[0][1]);
        for (let i = 1; i < cl.length; i++) ctx.lineTo(cl[i][0], cl[i][1]);
        ctx.closePath();
        ctx.lineWidth = sim.track.trackWidth;
        ctx.lineJoin = 'round';
        ctx.strokeStyle = `rgba(56, 189, 248, ${(sim.wetness * 0.14).toFixed(3)})`;
        ctx.stroke();
        ctx.restore();
      }

      // Track heatmap overlay ('crashes' | 'line') right after asphalt surface
      if (this.heatmapMode !== 'off' && sim.heatmaps) {
        this.drawHeatmap(ctx, sim);
      }

      // Skid marks
      for (let i = 0; i < sim.skidMarks.length; i++) {
        const sk = sim.skidMarks[i];
        ctx.save();
        ctx.translate(sk.x, sk.y);
        ctx.rotate(sk.angle);
        ctx.fillStyle = `rgba(8, 10, 14, ${sk.alpha})`;
        ctx.fillRect(-3, -3.5, 6, 2);
        ctx.fillRect(-3, 1.5, 6, 2);
        ctx.restore();
      }

      // Smoke puffs
      for (const sm of sim.smokePuffs) {
        ctx.fillStyle = `rgba(148, 163, 184, ${sm.life * 0.4})`;
        ctx.beginPath();
        ctx.arc(sm.x, sm.y, sm.r, 0, Math.PI * 2);
        ctx.fill();
      }

      const focusedCar = sim.getFocusedCar();

      // Mini-sector purple/green/yellow edge ribbon for focused car
      if (this.showMiniSectors && focusedCar && sim.track && sim.track.miniSectors && sim.carMiniSectorStatus) {
        this.drawMiniSectors(ctx, sim, focusedCar);
      }

      // Draw sensor rays, lookahead spline & opponent radar for focused car
      if (focusedCar && focusedCar.status === 'RUN') {
        const noseX = focusedCar.x + Math.cos(focusedCar.angle) * (C.CAR_LENGTH * 0.5);
        const noseY = focusedCar.y + Math.sin(focusedCar.angle) * (C.CAR_LENGTH * 0.5);
        for (let i = 0; i < C.RAY_ANGLES.length; i++) {
          const norm = focusedCar.rays[i] !== undefined ? focusedCar.rays[i] : 1;
          const distPx = norm * C.RAY_MAX_DIST;
          const a = focusedCar.angle + C.RAY_ANGLES[i];
          const ex = noseX + Math.cos(a) * distPx;
          const ey = noseY + Math.sin(a) * distPx;
          ctx.strokeStyle = norm > 0.5 ? 'rgba(34, 197, 94, 0.45)' : norm > 0.25 ? 'rgba(245, 158, 11, 0.65)' : 'rgba(239, 68, 68, 0.85)';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(noseX, noseY);
          ctx.lineTo(ex, ey);
          ctx.stroke();

          ctx.fillStyle = ctx.strokeStyle;
          ctx.beginPath();
          ctx.arc(ex, ey, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }

        // Lookahead target dots & dashed spline from nose
        const laPts = focusedCar.lookaheadPts;
        if (Array.isArray(laPts) && laPts.length > 0) {
          const getX = (p) => (Array.isArray(p) ? p[0] : p.x);
          const getY = (p) => (Array.isArray(p) ? p[1] : p.y);
          const nowT = performance.now() * 0.008;

          ctx.save();
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.36)';
          ctx.lineWidth = 1.2;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(noseX, noseY);
          for (let i = 0; i < laPts.length; i++) {
            const p = laPts[i];
            const px = getX(p);
            const py = getY(p);
            if (i < laPts.length - 1) {
              const np = laPts[i + 1];
              const mx = (px + getX(np)) * 0.5;
              const my = (py + getY(np)) * 0.5;
              ctx.quadraticCurveTo(px, py, mx, my);
            } else {
              ctx.lineTo(px, py);
            }
          }
          ctx.stroke();
          ctx.setLineDash([]);

          for (let i = 0; i < laPts.length; i++) {
            const p = laPts[i];
            const px = getX(p);
            const py = getY(p);
            const pulse = 0.55 + 0.45 * Math.sin(nowT - i * 0.8);
            const isTight = (p && typeof p.curv === 'number' && Math.abs(p.curv) > (C.ACTIVE_AERO_CURV_THRESH || 0.0028)) || i === laPts.length - 1;
            const rgb = isTight ? '245, 158, 11' : '56, 189, 248';
            const dotR = 2.3 + 0.9 * pulse;

            ctx.fillStyle = `rgba(${rgb}, ${(0.45 + 0.45 * pulse).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(px, py, dotR, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = `rgba(${rgb}, ${(0.25 + 0.35 * pulse).toFixed(3)})`;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.arc(px, py, dotR + 2.0, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.restore();
        }

        // Opponent radar dotted orange line to detected rival
        const radar = focusedCar.opponentRadar;
        if (radar && radar.targetX != null && radar.targetY != null && radar.dist < 0.95) {
          ctx.save();
          ctx.strokeStyle = 'rgba(249, 115, 22, 0.52)';
          ctx.lineWidth = 1.3;
          ctx.setLineDash([2, 4]);
          ctx.beginPath();
          ctx.moveTo(focusedCar.x, focusedCar.y);
          ctx.lineTo(radar.targetX, radar.targetY);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = 'rgba(249, 115, 22, 0.78)';
          ctx.beginPath();
          ctx.arc(radar.targetX, radar.targetY, 2.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // All-time fastest lap Ghost Car silhouette
      if (this.showGhost && sim.ghostLap && sim.ghostLap.frames && sim.ghostLap.frames.length > 2) {
        const tick = typeof sim.heatTick === 'number' ? sim.heatTick : (sim.simTick || 0);
        const frames = sim.ghostLap.frames;
        const idx = Math.abs(Math.floor(tick / 3)) % frames.length;
        const frame = frames[idx];
        if (frame && typeof frame.x === 'number' && typeof frame.y === 'number') {
          this.drawGhostCar(ctx, frame);
        }
      }

      // Draw all 12 cars (retired/pitting ghosted first, active on top)
      const sortedCars = sim.cars.slice().sort((a, b) => {
        const aAct = a.status === 'RUN' ? 1 : 0;
        const bAct = b.status === 'RUN' ? 1 : 0;
        return aAct - bAct;
      });

      for (const car of sortedCars) {
        this.drawCar(ctx, car, focusedCar && focusedCar.id === car.id, sim.targetCarLaps);
      }

      // Collision sparks
      for (const sp of sim.sparks) {
        ctx.fillStyle = `rgba(253, 224, 71, ${sp.life})`;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }

      // Animated rain streaks when weather is wet
      if (sim.wetness > 0.12) {
        const count = Math.round(sim.wetness * 90);
        const t = performance.now() * 0.001;
        ctx.save();
        ctx.strokeStyle = `rgba(147, 197, 253, ${(0.18 + sim.wetness * 0.25).toFixed(2)})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let i = 0; i < count; i++) {
          const rx = ((i * 97.3 + t * 240) % (C.CANVAS_WIDTH + 40)) - 20;
          const ry = ((i * 61.7 + t * 520) % (C.CANVAS_HEIGHT + 40)) - 20;
          ctx.moveTo(rx, ry);
          ctx.lineTo(rx - 4, ry + 11);
        }
        ctx.stroke();
        ctx.restore();
      }

      // Floating comic collision speech bubbles
      if (Array.isArray(sim.yellBubbles) && sim.yellBubbles.length > 0) {
        this.drawYellBubbles(ctx, sim);
      }

      // Safety Car / Virtual Safety Car broadcast overlay
      if (sim.safetyCarState === 'SC' || sim.safetyCarState === 'VSC') {
        this.drawSafetyCarOverlay(ctx, sim);
      }

      // Race Start Lights Gantry (5 red lights above grid, extinguished at lights-out)
      if (sim.phase === 'RACE' && sim.heatTick < C.START_LIGHTS_TICKS) {
        this.drawStartLightsOverlay(ctx, sim.heatTick, C.START_LIGHTS_TICKS);
      }
    }

    drawStartLightsOverlay(ctx, heatTick, totalHoldTicks) {
      const litCount = Math.min(5, Math.floor((heatTick / totalHoldTicks) * 5) + 1);
      const boxW = 164;
      const boxH = 38;
      const bx = (C.CANVAS_WIDTH - boxW) * 0.5;
      const by = 18;
      ctx.save();
      ctx.fillStyle = 'rgba(15, 23, 42, 0.90)';
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(bx, by, boxW, boxH, 8);
      ctx.fill();
      ctx.stroke();

      for (let i = 0; i < 5; i++) {
        const cx = bx + 22 + i * 30;
        const cy = by + boxH * 0.5;
        const isLit = i < litCount;
        ctx.beginPath();
        ctx.arc(cx, cy, 9, 0, Math.PI * 2);
        ctx.fillStyle = isLit ? '#ef4444' : '#334155';
        ctx.fill();
        if (isLit) {
          ctx.shadowColor = '#ef4444';
          ctx.shadowBlur = 10;
          ctx.fill();
          ctx.shadowBlur = 0;
        }
      }
      ctx.restore();
    }

    drawYellBubbles(ctx, sim) {
      const pal = (this.theme && this.theme.canvas) || getActiveTheme().canvas;
      const cars = Array.isArray(sim.cars) ? sim.cars : [];

      for (let i = 0; i < sim.yellBubbles.length; i++) {
        const b = sim.yellBubbles[i];
        if (!b || b.life <= 0) continue;
        const alpha = Math.max(0, Math.min(1, b.life / 0.45));
        if (alpha <= 0.01) continue;

        let car = null;
        for (let c = 0; c < cars.length; c++) {
          if (cars[c].id === b.carId) {
            car = cars[c];
            break;
          }
        }
        const carX = car ? car.x : b.x;
        const carY = car ? car.y : b.y;
        if (typeof carX !== 'number' || typeof carY !== 'number') continue;

        const anchorX = carX;
        const anchorY = carY - 18;
        const label = `${b.code}: "${b.text}"`;

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.font = 'bold 10px system-ui, -apple-system, sans-serif';
        const tw = ctx.measureText(label).width;
        const pw = tw + 16;
        const ph = 20;
        const px = Math.max(8, Math.min(C.CANVAS_WIDTH - pw - 8, anchorX - pw / 2));
        const py = Math.max(8, Math.min(C.CANVAS_HEIGHT - ph - 12, anchorY - ph));
        const r = 8;
        const strokeColor = b.color || '#f59e0b';

        // Rounded speech pill
        ctx.beginPath();
        ctx.moveTo(px + r, py);
        ctx.arcTo(px + pw, py, px + pw, py + ph, r);
        ctx.arcTo(px + pw, py + ph, px, py + ph, r);
        ctx.arcTo(px, py + ph, px, py, r);
        ctx.arcTo(px, py, px + pw, py, r);
        ctx.closePath();

        ctx.fillStyle = pal.bubbleBg;
        ctx.fill();
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 1.6;
        ctx.stroke();

        // Tiny pointer tail toward the car
        const pointingDown = carY >= py + ph / 2;
        const tailBaseX = Math.max(px + 10, Math.min(px + pw - 10, anchorX));
        const tailTipX = Math.max(px + 6, Math.min(px + pw - 6, anchorX));
        const baseY = pointingDown ? py + ph : py;
        const innerY = pointingDown ? py + ph - 1.5 : py + 1.5;
        const tipY = pointingDown ? py + ph + 5.5 : py - 5.5;

        ctx.beginPath();
        ctx.moveTo(tailBaseX - 4, baseY);
        ctx.lineTo(tailTipX, tipY);
        ctx.lineTo(tailBaseX + 4, baseY);
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 1.6;
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(tailBaseX - 3.6, innerY);
        ctx.lineTo(tailTipX, tipY);
        ctx.lineTo(tailBaseX + 3.6, innerY);
        ctx.closePath();
        ctx.fillStyle = pal.bubbleBg;
        ctx.fill();

        // Bubble label text
        ctx.fillStyle = pal.bubbleText;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, px + pw / 2, py + ph / 2 + 0.5);
        ctx.restore();
      }
    }

    drawHeatmap(ctx, sim) {
      const hm = sim.heatmaps;
      const isCrash = this.heatmapMode === 'crashes';
      const grid = isCrash ? hm.crashes : hm.line;
      if (!grid || !grid.length) return;

      const cols = hm.cols || C.HEATMAP_COLS || 48;
      const rows = hm.rows || C.HEATMAP_ROWS || 32;
      const is2D = Array.isArray(grid[0]);

      let maxVal = isCrash ? hm.crashMax : hm.lineMax;
      if (typeof maxVal !== 'number') {
        maxVal = 0;
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const v = is2D ? (grid[r] ? grid[r][c] : 0) : grid[r * cols + c];
            if (v > maxVal) maxVal = v;
          }
        }
      }
      if (!(maxVal > 0)) return;

      const cellW = C.CANVAS_WIDTH / cols;
      const cellH = C.CANVAS_HEIGHT / rows;

      ctx.save();
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const val = is2D ? (grid[r] ? grid[r][c] : 0) : grid[r * cols + c];
          if (!(val > 0)) continue;
          const norm = Math.min(1, val / maxVal);
          if (norm <= 0.01) continue;

          if (isCrash) {
            const cx = (c + 0.5) * cellW;
            const cy = (r + 0.5) * cellH;
            const rad = Math.max(cellW, cellH) * (0.75 + norm * 0.85);
            const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
            grad.addColorStop(0, `rgba(251, 146, 60, ${(0.22 + norm * 0.56).toFixed(3)})`);
            grad.addColorStop(0.45, `rgba(239, 68, 68, ${(0.14 + norm * 0.40).toFixed(3)})`);
            grad.addColorStop(1, 'rgba(239, 68, 68, 0)');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(cx, cy, rad, 0, Math.PI * 2);
            ctx.fill();
          } else {
            const rCol = Math.round(16 + norm * 18);
            const gCol = Math.round(185 + norm * 26);
            const bCol = Math.round(129 + norm * 109);
            const alpha = (0.07 + Math.pow(norm, 0.75) * 0.42).toFixed(3);
            ctx.fillStyle = `rgba(${rCol}, ${gCol}, ${bCol}, ${alpha})`;
            ctx.fillRect(c * cellW + 0.5, r * cellH + 0.5, cellW - 1, cellH - 1);
          }
        }
      }
      ctx.restore();
    }

    drawMiniSectors(ctx, sim, focusedCar) {
      const track = sim.track;
      const wall = track.outerWall;
      const miniSectors = track.miniSectors;
      const statuses = sim.carMiniSectorStatus[focusedCar.id];
      if (!Array.isArray(wall) || wall.length === 0 || !Array.isArray(miniSectors) || !statuses) return;

      const N = wall.length;
      const numMS = miniSectors.length;
      const colorMap = {
        3: '#a855f7', // Purple: all-time best
        2: '#22c55e', // Green: personal best
        1: '#eab308'  // Yellow: slower
      };

      ctx.save();
      ctx.lineWidth = 3;
      ctx.lineCap = 'butt';
      ctx.lineJoin = 'round';
      ctx.globalAlpha = 0.9;

      for (let m = 0; m < numMS; m++) {
        const status = statuses[m];
        const color = colorMap[status];
        if (!color) continue;

        const ms = miniSectors[m];
        let startIdx = typeof ms?.startIdx === 'number' ? ms.startIdx
          : typeof ms?.startIndex === 'number' ? ms.startIndex
          : typeof ms?.start === 'number' ? ms.start
          : Math.floor((m / numMS) * N);
        let endIdx = typeof ms?.endIdx === 'number' ? ms.endIdx
          : typeof ms?.endIndex === 'number' ? ms.endIndex
          : typeof ms?.end === 'number' ? ms.end
          : Math.floor(((m + 1) / numMS) * N);

        const nextMs = miniSectors[(m + 1) % numMS];
        const nextStart = typeof nextMs?.startIdx === 'number' ? nextMs.startIdx
          : typeof nextMs?.startIndex === 'number' ? nextMs.startIndex
          : typeof nextMs?.start === 'number' ? nextMs.start
          : Math.floor((((m + 1) % numMS) / numMS) * N);

        startIdx = ((startIdx % N) + N) % N;
        endIdx = ((endIdx % N) + N) % N;
        const normalizedNext = ((nextStart % N) + N) % N;
        if ((endIdx + 1) % N === normalizedNext) {
          endIdx = normalizedNext;
        }

        const steps = endIdx >= startIdx ? (endIdx - startIdx) : (N - startIdx + endIdx);
        if (steps <= 0) continue;

        ctx.strokeStyle = color;
        ctx.beginPath();
        const p0 = wall[startIdx];
        ctx.moveTo(p0[0], p0[1]);
        for (let s = 1; s <= steps; s++) {
          const pt = wall[(startIdx + s) % N];
          ctx.lineTo(pt[0], pt[1]);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    drawSafetyCarOverlay(ctx, sim) {
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.006);
      const W = C.CANVAS_WIDTH;
      const H = C.CANVAS_HEIGHT;

      ctx.save();
      // Pulsing yellow broadcast edge border
      ctx.strokeStyle = `rgba(250, 204, 21, ${(0.45 + pulse * 0.45).toFixed(3)})`;
      ctx.lineWidth = 4;
      ctx.strokeRect(2, 2, W - 4, H - 4);

      // Compact top-center track banner pill
      const label = sim.safetyCarState === 'SC'
        ? '⚠️ SAFETY CAR DEPLOYED'
        : '⚠️ VIRTUAL SAFETY CAR';
      ctx.font = 'bold 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      const tw = ctx.measureText(label).width;
      const pw = tw + 24;
      const ph = 24;
      const px = (W - pw) / 2;
      const py = 12;
      const r = ph / 2;

      ctx.beginPath();
      ctx.moveTo(px + r, py);
      ctx.arcTo(px + pw, py, px + pw, py + ph, r);
      ctx.arcTo(px + pw, py + ph, px, py + ph, r);
      ctx.arcTo(px, py + ph, px, py, r);
      ctx.arcTo(px, py, px + pw, py, r);
      ctx.closePath();

      ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
      ctx.fill();
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = '#facc15';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, W / 2, py + ph / 2 + 0.5);
      ctx.restore();
    }

    drawGhostCar(ctx, frame) {
      ctx.save();
      ctx.translate(frame.x, frame.y);
      ctx.rotate(frame.angle || 0);

      // Subtle dashed cyan halo
      ctx.save();
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.55)';
      ctx.lineWidth = 1.1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(0, 0, 12, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Wireframe wheels
      ctx.strokeStyle = 'rgba(103, 232, 249, 0.65)';
      ctx.lineWidth = 0.9;
      const wx = [-4.8, 3.2];
      const wy = [-4.8, 3.3];
      for (const x of wx) {
        for (const y of wy) {
          ctx.strokeRect(x, y, 3.2, 1.6);
        }
      }

      // Front & rear wings wireframe
      ctx.strokeRect(-7.5, -4.4, 2.0, 8.8);
      ctx.strokeRect(6.2, -3.7, 1.6, 7.4);

      // Sleek translucent cyan wireframe F1 body silhouette
      ctx.fillStyle = 'rgba(34, 211, 238, 0.16)';
      ctx.strokeStyle = 'rgba(103, 232, 249, 0.88)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(7.5, 0);
      ctx.lineTo(2.5, 3.6);
      ctx.lineTo(-6.2, 3.2);
      ctx.lineTo(-6.2, -3.2);
      ctx.lineTo(2.5, -3.6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Cockpit outline
      ctx.beginPath();
      ctx.ellipse(0.4, 0, 2.3, 1.3, 0, 0, Math.PI * 2);
      ctx.stroke();

      ctx.restore();

      // Tiny unrotated "GHOST" label
      ctx.save();
      ctx.font = 'bold 7.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.strokeStyle = 'rgba(12, 18, 28, 0.88)';
      ctx.lineWidth = 2.5;
      ctx.strokeText('GHOST', frame.x, frame.y - 13);
      ctx.fillStyle = 'rgba(103, 232, 249, 0.92)';
      ctx.fillText('GHOST', frame.x, frame.y - 13);
      ctx.restore();
    }

    drawCar(ctx, car, isFocused, targetLaps) {
      const retired = Physics.isRetired(car);
      const inPit = car.status === 'PIT';
      const pitGhost = car.pitGhostSec > 0;
      ctx.save();
      ctx.translate(car.x, car.y);
      ctx.rotate(car.angle);

      if (retired || inPit || pitGhost) {
        ctx.globalAlpha = (inPit || pitGhost) ? 0.65 : 0.42;
      }

      // Focused car glow ring
      if (isFocused) {
        ctx.save();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(0, 0, 12.5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Fresh-rubber flash on pit exit
      if (car.pitExitFlash > 0) {
        ctx.save();
        ctx.strokeStyle = `rgba(74, 222, 128, ${car.pitExitFlash})`;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(0, 0, 14, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Subtle push/exhaust glow when running high engine map & throttle
      if (car.status === 'RUN' && car.throttle > 0.3 && car.genome.setupGenes.engineMap > 0.65) {
        ctx.fillStyle = 'rgba(251, 146, 60, 0.55)';
        ctx.beginPath();
        ctx.ellipse(-9, 0, 3.5, 1.8, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // ERS Boost: bright cyan/electric-blue exhaust flame + subtle rear diffuser halo
      if (car.status === 'RUN' && car.boostActive) {
        ctx.fillStyle = 'rgba(56, 189, 248, 0.30)';
        ctx.beginPath();
        ctx.arc(-8.5, 0, 6.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = 'rgba(14, 165, 233, 0.92)';
        ctx.beginPath();
        ctx.moveTo(-7.2, -2.1);
        ctx.lineTo(-15.5, 0);
        ctx.lineTo(-7.2, 2.1);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = 'rgba(224, 242, 254, 0.95)';
        ctx.beginPath();
        ctx.moveTo(-7.4, -1.0);
        ctx.lineTo(-12.2, 0);
        ctx.lineTo(-7.4, 1.0);
        ctx.closePath();
        ctx.fill();
      }

      // Slipstream VFX: 2 faint white/cyan aerodynamic airflow streaks off front nose
      if (car.status === 'RUN' && car.slipstreamFactor > 0.15) {
        const slipAlpha = Math.min(0.65, 0.20 + car.slipstreamFactor * 0.45);
        const streakLen = 6 + car.slipstreamFactor * 5;
        ctx.save();
        ctx.strokeStyle = `rgba(224, 242, 254, ${slipAlpha.toFixed(3)})`;
        ctx.lineWidth = 1.1;
        for (const side of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(7.8, side * 1.9);
          ctx.quadraticCurveTo(1.5, side * 4.4, -streakLen, side * 5.2);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 4 wheels with color-coded tire sidewall indicators (Pink=SS, Red=Soft, Yellow=Med, White=Hard, Blue=Wet)
      const compObj = C.COMPOUNDS[car.tireCompound] || C.COMPOUNDS[2];
      const tireColor = compObj.color;
      ctx.fillStyle = tireColor;
      const wx = [-4.8, 3.2];
      const wy = [-4.8, 3.3];
      for (const x of wx) {
        for (const y of wy) {
          ctx.fillRect(x, y, 3.2, 1.6);
        }
      }

      // Rear & Front wings scaled subtly by evolved wingTrim
      const wingSpan = 3.6 + car.genome.setupGenes.wingTrim * 1.8;
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(-7.5, -wingSpan, 2.0, wingSpan * 2);
      // 2026 Active Aero (X-Mode): crisp ice-blue rear wing highlight when open on straights
      if (car.status === 'RUN' && car.aeroMode === 'X') {
        ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
        ctx.fillRect(-8.2, -wingSpan - 0.6, 3.2, wingSpan * 2 + 1.2);
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(-7.6, -wingSpan, 1.5, wingSpan * 2);
      }
      ctx.fillRect(6.2, -wingSpan * 0.85, 1.6, wingSpan * 1.7);

      // Sleek open-wheel/GT body silhouette
      ctx.fillStyle = car.teamColor;
      ctx.beginPath();
      ctx.moveTo(7.5, 0);
      ctx.lineTo(2.5, 3.6);
      ctx.lineTo(-6.2, 3.2);
      ctx.lineTo(-6.2, -3.2);
      ctx.lineTo(2.5, -3.6);
      ctx.closePath();
      ctx.fill();

      // F1 cockpit opening
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.ellipse(0.4, 0, 2.3, 1.3, 0, 0, Math.PI * 2);
      ctx.fill();

      // Authentic Formula 1 FIA T-Cam above roll hoop (Driver #1 = Black, Driver #2 = Fluorescent Yellow)
      if (car.carIdx === 1) {
        // Driver #2: high-vis F1 yellow T-Cam + matching nose accent
        ctx.fillStyle = '#0b0f17';
        ctx.fillRect(-3.3, -2.5, 2.2, 5.0);
        ctx.fillStyle = '#facc15';
        ctx.fillRect(-3.0, -2.2, 1.6, 4.4);
        ctx.fillRect(5.2, -0.8, 1.8, 1.6);
      } else {
        // Driver #1: classic F1 black/carbon T-Cam with crisp silver outline
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(-3.3, -2.5, 2.2, 5.0);
        ctx.fillStyle = '#0b0f17';
        ctx.fillRect(-3.0, -2.2, 1.6, 4.4);
      }

      ctx.restore();

      // Pit-stop progress arc, double-stack tag, or retirement badge (unrotated)
      if (inPit && car.pitTotalSec > 0) {
        const pct = 1 - Math.max(0, car.pitRemainingSec / car.pitTotalSec);
        ctx.save();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(car.x, car.y, 11, -Math.PI / 2, -Math.PI / 2 + pct * Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (retired) {
        ctx.save();
        ctx.font = 'bold 9px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = car.status === 'FIN' ? '#fde047' : '#f87171';
        const badgeText = car.status === 'FIN' ? 'FIN' : car.status;
        ctx.fillText(badgeText, car.x, car.y - 10);
        ctx.restore();
      }

      if (inPit && car.pitQueueWait > 0.1) {
        ctx.save();
        ctx.font = 'bold 9px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
        ctx.lineWidth = 2.5;
        ctx.strokeText('STACK', car.x, car.y - 15);
        ctx.fillStyle = '#f59e0b';
        ctx.fillText('STACK', car.x, car.y - 15);
        ctx.restore();
      }
    }
  }

  // Render [16 -> 10 (+4 recurrent) -> 3] Neural Network diagram onto #nnCanvas
  const NN_INPUT_LABELS = ['R1', 'R2', 'R3', 'R4', 'R5', 'Spd', 'Tir', 'Ful', 'Tmp', 'LA1', 'LA2', 'LA3', 'RDst', 'RLat', 'PSt', 'Bnk', 'L90', 'R90', 'CTE', 'Hdg', 'Crv', 'Grp', 'RSpd', 'Rear', 'ERS', 'Slp'];
  const NN_OUTPUT_LABELS = ['STR', 'THR', 'BRK', 'ERS'];

  function renderNNDiagram(canvas, car) {
    if (!canvas) return;
    const { ctx, W, H } = setupChartCanvas(canvas);
    const pal = getActiveTheme().canvas;

    if (!car || !car.nnTelemetry) {
      ctx.fillStyle = pal.chartText;
      ctx.font = '11px ui-monospace, monospace';
      ctx.fillText('Waiting for telemetry...', 16, H / 2);
      return;
    }

    const { inputs, hidden, outputs } = car.nnTelemetry;
    const weights = car.genome.nnWeights;
    const IN = C.NN_INPUTS;
    const HID = C.NN_HIDDEN;
    const OUT = C.NN_OUTPUTS;
    const REC = C.NN_RECURRENT_UNITS || 4;

    // Weight layout: ih (IN*HID), rh (REC*HID), hb (HID), ho (HID*OUT), ob (OUT)
    const ihSize = IN * HID;
    const rhSize = REC * HID;
    const hasRecWeights = weights.length >= ihSize + rhSize + HID + HID * OUT;
    const rhBase = ihSize;
    const hbBase = hasRecWeights ? ihSize + rhSize : ihSize;
    const hoBase = hbBase + HID;

    const layerX = [34, W * 0.56, W - 34];
    const inPos = [];
    const hidPos = [];
    const outPos = [];

    const padY = 9;
    const spanY = H - padY * 2;
    for (let i = 0; i < IN; i++) {
      inPos.push([layerX[0], IN > 1 ? padY + (i / (IN - 1)) * spanY : H * 0.5]);
    }
    for (let h = 0; h < HID; h++) {
      hidPos.push([layerX[1], HID > 1 ? padY + (h / (HID - 1)) * spanY : H * 0.5]);
    }
    for (let o = 0; o < OUT; o++) {
      const y = OUT > 1 ? H * (0.24 + (o / (OUT - 1)) * 0.52) : H * 0.5;
      outPos.push([layerX[2], y]);
    }

    // Input->Hidden edges
    for (let h = 0; h < HID; h++) {
      for (let i = 0; i < IN; i++) {
        const w = weights[h * IN + i] || 0;
        const mag = Math.min(1, Math.abs(w) / 1.5);
        if (mag < 0.14) continue;
        ctx.strokeStyle = w >= 0 ? `rgba(56, 189, 248, ${(mag * 0.45).toFixed(3)})` : `rgba(248, 113, 113, ${(mag * 0.45).toFixed(3)})`;
        ctx.lineWidth = 0.5 + mag * 1.1;
        ctx.beginPath();
        ctx.moveTo(inPos[i][0], inPos[i][1]);
        ctx.lineTo(hidPos[h][0], hidPos[h][1]);
        ctx.stroke();
      }
    }

    // Recurrent->Hidden arcs (subtle purple feedback curves for h_prev[0..REC-1] -> h_curr[0..HID-1])
    if (hasRecWeights) {
      for (let h = 0; h < HID; h++) {
        for (let r = 0; r < REC; r++) {
          const w = weights[rhBase + h * REC + r] || 0;
          const mag = Math.min(1, Math.abs(w) / 1.5);
          if (mag < 0.25) continue;
          ctx.strokeStyle = `rgba(168, 85, 247, ${(0.14 + mag * 0.28).toFixed(3)})`;
          ctx.lineWidth = 0.6 + mag * 0.8;
          ctx.beginPath();
          if (r === h) {
            ctx.arc(hidPos[h][0] - 6, hidPos[h][1], 5, 0, Math.PI * 2);
          } else {
            const midX = layerX[1] - 10 - Math.abs(h - r) * 1.6;
            const midY = (hidPos[r][1] + hidPos[h][1]) * 0.5;
            ctx.moveTo(hidPos[r][0], hidPos[r][1]);
            ctx.quadraticCurveTo(midX, midY, hidPos[h][0], hidPos[h][1]);
          }
          ctx.stroke();
        }
      }
    }

    // Hidden->Output edges
    for (let o = 0; o < OUT; o++) {
      for (let h = 0; h < HID; h++) {
        const w = weights[hoBase + o * HID + h] || 0;
        const mag = Math.min(1, Math.abs(w) / 1.5);
        if (mag < 0.08) continue;
        ctx.strokeStyle = w >= 0 ? `rgba(56, 189, 248, ${(0.18 + mag * 0.65).toFixed(3)})` : `rgba(248, 113, 113, ${(0.18 + mag * 0.65).toFixed(3)})`;
        ctx.lineWidth = 0.7 + mag * 1.5;
        ctx.beginPath();
        ctx.moveTo(hidPos[h][0], hidPos[h][1]);
        ctx.lineTo(outPos[o][0], outPos[o][1]);
        ctx.stroke();
      }
    }

    const drawNode = (x, y, val, r, isRecurrent) => {
      const clamped = Math.max(-1, Math.min(1, val || 0));
      ctx.fillStyle = clamped >= 0
        ? `rgba(56, 189, 248, ${(0.25 + 0.75 * clamped).toFixed(3)})`
        : `rgba(248, 113, 113, ${(0.25 + 0.75 * Math.abs(clamped)).toFixed(3)})`;
      ctx.strokeStyle = pal.chartLabel;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (isRecurrent) {
        ctx.strokeStyle = 'rgba(168, 85, 247, 0.8)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(x, y, r + 2.1, 0, Math.PI * 2);
        ctx.stroke();
      }
    };

    for (let i = 0; i < IN; i++) drawNode(inPos[i][0], inPos[i][1], inputs[i], 3.1, false);
    for (let h = 0; h < HID; h++) drawNode(hidPos[h][0], hidPos[h][1], hidden[h], 4.0, h < REC);
    for (let o = 0; o < OUT; o++) drawNode(outPos[o][0], outPos[o][1], outputs[o], 5.5, false);

    // Compact input labels
    ctx.fillStyle = pal.chartLabel;
    ctx.font = '7.5px ui-monospace, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < IN; i++) {
      const lbl = NN_INPUT_LABELS[i] || `I${i}`;
      ctx.fillText(lbl, inPos[i][0] - 5, inPos[i][1] + 0.5);
    }

    // Output labels
    ctx.font = '8.5px ui-monospace, monospace';
    ctx.textAlign = 'left';
    for (let o = 0; o < OUT; o++) {
      const lbl = NN_OUTPUT_LABELS[o] || `O${o}`;
      ctx.fillText(lbl, outPos[o][0] + 8, outPos[o][1] + 0.5);
    }
    ctx.textBaseline = 'alphabetic';
  }

  function setupChartCanvas(canvas) {
    const ctx = canvas.getContext('2d');
    const dpr = Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, 2);
    const cssW = canvas.clientWidth;
    const cssH = canvas.clientHeight;
    let W;
    let H;
    if (cssW > 0 && cssH > 0) {
      W = cssW;
      H = cssH;
      const targetW = Math.round(W * dpr);
      const targetH = Math.round(H * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      if (typeof ctx.setTransform === 'function') {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    } else {
      W = canvas.width || 400;
      H = canvas.height || 170;
      if (typeof ctx.setTransform === 'function') {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      }
    }
    ctx.clearRect(0, 0, W, H);
    return { ctx, W, H };
  }

  function formatTraceClock(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${String(rem).padStart(2, '0')}`;
  }

  // Render 6-line Evolution Graph normalized 0-100 separately per phase with QUALI | RACE divider
  function renderEvolutionGraph(canvas, sim) {
    if (!canvas) return;
    const { ctx, W, H } = setupChartCanvas(canvas);
    const pal = getActiveTheme().canvas;

    const padL = 28;
    const padR = 10;
    const padT = 14;
    const padB = 20;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    // Grid lines
    ctx.strokeStyle = pal.chartGrid;
    ctx.lineWidth = 1;
    ctx.fillStyle = pal.chartText;
    ctx.font = '9px ui-monospace, monospace';
    for (let p = 0; p <= 100; p += 25) {
      const y = padT + plotH * (1 - p / 100);
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(W - padR, y);
      ctx.stroke();
      ctx.fillText(String(p), 4, y + 3);
    }

    const hist = sim.evoHistory;
    if (hist.length === 0) {
      ctx.fillStyle = pal.chartText;
      ctx.font = '11px ui-monospace, monospace';
      ctx.fillText('Evolution scores will plot after Gen 1...', padL + 16, H / 2);
      return;
    }

    // Compute per-phase min/max so Qualifying and Race each normalize cleanly 0..100
    const phaseStats = {
      QUALIFYING: { min: Infinity, max: -Infinity },
      RACE: { min: Infinity, max: -Infinity }
    };
    let raceStartIdx = -1;
    for (let i = 0; i < hist.length; i++) {
      const h = hist[i];
      if (h.phase === 'RACE' && raceStartIdx === -1) raceStartIdx = i;
      const bucket = h.phase === 'RACE' ? 'RACE' : 'QUALIFYING';
      const st = phaseStats[bucket];
      for (const s of h.rawScores) {
        if (s < st.min) st.min = s;
        if (s > st.max) st.max = s;
      }
    }

    const xFor = (i) => {
      if (hist.length === 1) return padL + plotW * 0.5;
      return padL + (i / (hist.length - 1)) * plotW;
    };

    // Draw QUALI | RACE vertical divider
    if (raceStartIdx > 0) {
      const divX = (xFor(raceStartIdx - 1) + xFor(raceStartIdx)) * 0.5;
      ctx.save();
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.65)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(divX, padT);
      ctx.lineTo(divX, padT + plotH);
      ctx.stroke();
      ctx.fillStyle = '#fde047';
      ctx.font = 'bold 9px ui-monospace, monospace';
      ctx.fillText('QUALI | RACE', Math.min(W - 72, Math.max(padL + 2, divX - 30)), padT - 3);
      ctx.restore();
    }

    // Plot 6 team lines
    for (let t = 0; t < sim.teams.length; t++) {
      ctx.strokeStyle = sim.teams[t].color;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      for (let i = 0; i < hist.length; i++) {
        const h = hist[i];
        const bucket = h.phase === 'RACE' ? 'RACE' : 'QUALIFYING';
        const st = phaseStats[bucket];
        const span = Math.max(1e-3, st.max - st.min);
        const norm = hist.length === 1 || st.max === st.min ? 50 : ((h.rawScores[t] - st.min) / span) * 100;
        const x = xFor(i);
        const y = padT + plotH * (1 - norm / 100);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // X-axis endpoints
    ctx.fillStyle = pal.chartText;
    ctx.font = '9px ui-monospace, monospace';
    ctx.fillText(hist[0].label, padL, H - 5);
    if (hist.length > 1) {
      ctx.fillText(hist[hist.length - 1].label, W - padR - 22, H - 5);
    }
  }

  // Render F1-style Gap-to-Leader Race Trace on #evoCanvas
  function renderRaceTrace(canvas, sim) {
    if (!canvas) return;
    const { ctx, W, H } = setupChartCanvas(canvas);
    const pal = getActiveTheme().canvas;

    const trace = sim && Array.isArray(sim.raceTrace) ? sim.raceTrace : [];
    if (trace.length < 2) {
      ctx.save();
      ctx.fillStyle = pal.chartText;
      ctx.font = '11px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`Race Trace populates during the ${(sim && sim.targetCarLaps) || C.TARGET_CAR_LAPS}-Lap Race`, W / 2, H / 2);
      ctx.restore();
      return;
    }

    const padL = 34;
    const padR = 12;
    const padT = 16;
    const padB = 20;
    const plotW = Math.max(10, W - padL - padR);
    const plotH = Math.max(10, H - padT - padB);
    const teams = (sim && sim.teams) || C.TEAMS;
    const numTeams = teams.length;

    let minDelta = 0;
    const sampleDeltas = new Array(trace.length);
    for (let i = 0; i < trace.length; i++) {
      const laps = (trace[i] && Array.isArray(trace[i].teamLaps)) ? trace[i].teamLaps : [];
      let leaderLaps = -Infinity;
      for (let t = 0; t < numTeams; t++) {
        const v = typeof laps[t] === 'number' && Number.isFinite(laps[t]) ? laps[t] : 0;
        if (v > leaderLaps) leaderLaps = v;
      }
      if (!Number.isFinite(leaderLaps)) leaderLaps = 0;

      const row = new Array(numTeams);
      for (let t = 0; t < numTeams; t++) {
        const v = typeof laps[t] === 'number' && Number.isFinite(laps[t]) ? laps[t] : 0;
        const delta = Math.min(0, v - leaderLaps);
        row[t] = delta;
        if (delta < minDelta) minDelta = delta;
      }
      sampleDeltas[i] = row;
    }

    const absMin = Math.abs(minDelta);
    let yFloor;
    if (absMin <= 0.5) yFloor = -0.5;
    else if (absMin <= 1) yFloor = -1;
    else if (absMin <= 2) yFloor = -2;
    else yFloor = -Math.ceil(absMin);

    const yFor = (delta) => {
      const clamped = Math.max(yFloor, Math.min(0, delta));
      return padT + (clamped / yFloor) * plotH;
    };
    const xFor = (i) => padL + (i / (trace.length - 1)) * plotW;

    // Subtle horizontal gridlines
    ctx.save();
    ctx.font = '9px ui-monospace, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const gridSteps = 4;
    for (let k = 0; k <= gridSteps; k++) {
      const val = (yFloor * k) / gridSteps;
      const y = yFor(val);
      ctx.strokeStyle = k === 0 ? 'rgba(56, 189, 248, 0.45)' : pal.chartGrid;
      ctx.lineWidth = k === 0 ? 1.2 : 1;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(W - padR, y);
      ctx.stroke();

      ctx.fillStyle = k === 0 ? pal.chartLabel : pal.chartText;
      const lbl = k === 0 ? '0L' : `${Number.isInteger(val) ? val : val.toFixed(1)}L`;
      ctx.fillText(lbl, padL - 4, y);
    }

    // 0L (Leader) baseline caption
    ctx.fillStyle = pal.chartLabel;
    ctx.font = 'bold 8.5px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText('0L (Leader)', padL + 2, padT - 3);
    ctx.restore();

    // Plot 6 team gap traces
    ctx.save();
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (let t = 0; t < numTeams; t++) {
      const color = (teams[t] && teams[t].color) || pal.chartLabel;
      ctx.strokeStyle = color;
      ctx.beginPath();
      for (let i = 0; i < trace.length; i++) {
        const x = xFor(i);
        const y = yFor(sampleDeltas[i][t]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      const lastY = yFor(sampleDeltas[trace.length - 1][t]);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(W - padR, lastY, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // X-axis time endpoints
    ctx.save();
    ctx.fillStyle = pal.chartText;
    ctx.font = '9px ui-monospace, monospace';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillText(formatTraceClock(trace[0].t), padL, H - 5);
    ctx.textAlign = 'right';
    ctx.fillText(formatTraceClock(trace[trace.length - 1].t), W - padR, H - 5);
    ctx.restore();
  }

  // Render Team Dominance Streamgraph / Muller Plot using sim.evoHistory
  function renderLineageStreamgraph(canvas, sim) {
    if (!canvas) return;
    const { ctx, W, H } = setupChartCanvas(canvas);
    const pal = getActiveTheme().canvas;

    const hist = sim && Array.isArray(sim.evoHistory) ? sim.evoHistory : [];
    if (hist.length < 2) {
      ctx.save();
      ctx.fillStyle = pal.chartText;
      ctx.font = '11px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Streamgraph populates after 2+ generations', W / 2, H / 2);
      ctx.restore();
      return;
    }

    const padL = 26;
    const padR = 10;
    const padT = 14;
    const padB = 20;
    const plotW = Math.max(10, W - padL - padR);
    const plotH = Math.max(10, H - padT - padB);
    const teams = (sim && sim.teams) || C.TEAMS;
    const numTeams = teams.length;
    const temp = 0.38;

    // Compute softmax fitness share per generation and cumulative stacked Y curves
    const xCoords = new Array(hist.length);
    const cumBottom = Array.from({ length: numTeams }, () => new Array(hist.length));
    const cumTop = Array.from({ length: numTeams }, () => new Array(hist.length));
    let raceStartIdx = -1;

    for (let i = 0; i < hist.length; i++) {
      xCoords[i] = padL + (i / (hist.length - 1)) * plotW;
      const entry = hist[i];
      if (entry.phase === 'RACE' && raceStartIdx === -1) raceStartIdx = i;

      const raw = Array.isArray(entry.rawScores) ? entry.rawScores : [];
      let minS = Infinity;
      let maxS = -Infinity;
      for (let t = 0; t < numTeams; t++) {
        const v = typeof raw[t] === 'number' && Number.isFinite(raw[t]) ? raw[t] : 0;
        if (v < minS) minS = v;
        if (v > maxS) maxS = v;
      }

      const weights = new Array(numTeams);
      let weightSum = 0;
      const span = maxS - minS;
      for (let t = 0; t < numTeams; t++) {
        const v = typeof raw[t] === 'number' && Number.isFinite(raw[t]) ? raw[t] : 0;
        const norm = span > 1e-6 ? (v - minS) / span : 0.5;
        const w = Math.exp(norm / temp);
        weights[t] = w;
        weightSum += w;
      }

      let acc = 0;
      for (let t = 0; t < numTeams; t++) {
        const share = weightSum > 0 ? weights[t] / weightSum : 1 / numTeams;
        const nextAcc = t === numTeams - 1 ? 1 : acc + share;
        cumBottom[t][i] = padT + acc * plotH;
        cumTop[t][i] = padT + nextAcc * plotH;
        acc = nextAcc;
      }
    }

    // Draw 6 stacked smooth translucent team-colored ribbons
    for (let t = 0; t < numTeams; t++) {
      const color = (teams[t] && teams[t].color) || pal.chartLabel;
      const topY = cumBottom[t];
      const botY = cumTop[t];

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(xCoords[0], topY[0]);
      for (let i = 0; i < hist.length - 1; i++) {
        const cx = (xCoords[i] + xCoords[i + 1]) * 0.5;
        ctx.bezierCurveTo(cx, topY[i], cx, topY[i + 1], xCoords[i + 1], topY[i + 1]);
      }
      ctx.lineTo(xCoords[hist.length - 1], botY[hist.length - 1]);
      for (let i = hist.length - 1; i > 0; i--) {
        const cx = (xCoords[i] + xCoords[i - 1]) * 0.5;
        ctx.bezierCurveTo(cx, botY[i], cx, botY[i - 1], xCoords[i - 1], botY[i - 1]);
      }
      ctx.closePath();

      ctx.fillStyle = color;
      ctx.globalAlpha = 0.72;
      ctx.fill();

      ctx.globalAlpha = 0.88;
      ctx.strokeStyle = color;
      ctx.lineWidth = 0.8;
      ctx.stroke();
      ctx.restore();
    }

    // Subtle percentage gridlines & labels
    ctx.save();
    ctx.strokeStyle = pal.chartGrid;
    ctx.lineWidth = 1;
    ctx.fillStyle = pal.chartText;
    ctx.font = '8.5px ui-monospace, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let p = 0; p <= 100; p += 50) {
      const y = padT + (1 - p / 100) * plotH;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(W - padR, y);
      ctx.stroke();
      ctx.fillText(`${p}%`, padL - 3, y);
    }
    ctx.restore();

    // QUALI | RACE vertical divider if present
    if (raceStartIdx > 0) {
      const divX = (xCoords[raceStartIdx - 1] + xCoords[raceStartIdx]) * 0.5;
      ctx.save();
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.75)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(divX, padT);
      ctx.lineTo(divX, padT + plotH);
      ctx.stroke();
      ctx.fillStyle = '#fde047';
      ctx.font = 'bold 9px ui-monospace, monospace';
      ctx.fillText('QUALI | RACE', Math.min(W - 72, Math.max(padL + 2, divX - 30)), padT - 3);
      ctx.restore();
    }

    // X-axis endpoints
    ctx.save();
    ctx.fillStyle = pal.chartText;
    ctx.font = '9px ui-monospace, monospace';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillText(hist[0].label || 'G1', padL, H - 5);
    ctx.textAlign = 'right';
    ctx.fillText(hist[hist.length - 1].label || `G${hist.length}`, W - padR, H - 5);
    ctx.restore();
  }

  global.NeuroRenderer = {
    TrackRenderer,
    getActiveTheme,
    renderNNDiagram,
    renderEvolutionGraph,
    renderRaceTrace,
    renderLineageStreamgraph
  };
})(typeof window !== 'undefined' ? window : globalThis);
