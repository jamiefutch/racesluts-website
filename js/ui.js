// ============================================================================
// UI Controller, Controls, Broadcast HUD, Leaderboard & Main Loop (§7, §9a)
// ============================================================================
(function (global) {
  'use strict';

  const C = global.NeuroConfig;
  const { generateTrack, serializeTrack, validateAndLoadTrack } = global.NeuroTrack;
  const { formatSetupBadge } = global.NeuroGA;
  const { Simulation } = global.NeuroSim;
  const {
    TrackRenderer,
    renderNNDiagram,
    renderEvolutionGraph,
    renderRaceTrace,
    renderLineageStreamgraph
  } = global.NeuroRenderer;
  const { EngineAudio } = global.NeuroAudio;

  function callSimMethod(sim, names, ...args) {
    for (let i = 0; i < names.length; i++) {
      const fn = sim[names[i]];
      if (typeof fn === 'function') {
        return { called: true, value: fn.apply(sim, args) };
      }
    }
    return { called: false, value: undefined };
  }

  function drawChartPlaceholder(canvas, message) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#64748b';
    ctx.font = '11px ui-monospace, monospace';
    ctx.fillText(message, 18, H / 2);
  }

  function formatMMSS(sec) {
    const s = Math.max(0, Math.ceil(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  function renderTeamTrend(evoHistory, phase, teamId, color) {
    const phaseHist = evoHistory.filter((h) => h.phase === phase);
    const vals = phaseHist.slice(-12).map((h) => h.rawScores[teamId]);
    if (vals.length < 2) {
      return '<span class="team-trend trend-flat" title="Training trend (waiting for 2+ generations)">—</span>';
    }

    const latest = vals[vals.length - 1];
    const prevSlice = vals.slice(Math.max(0, vals.length - 4), vals.length - 1);
    const prevAvg = prevSlice.reduce((a, b) => a + b, 0) / prevSlice.length;
    const pct = Math.round(((latest - prevAvg) / Math.max(100, Math.abs(prevAvg))) * 100);

    let cls = 'trend-flat';
    let arrow = '▬';
    if (pct >= 2) {
      cls = 'trend-up';
      arrow = '▲';
    } else if (pct <= -2) {
      cls = 'trend-down';
      arrow = '▼';
    }

    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = maxV - minV;
    const W = 40;
    const H = 12;
    const pts = vals.map((v, i) => {
      const x = (i / (vals.length - 1)) * W;
      const y = span < 1e-3 ? H * 0.5 : H - ((v - minV) / span) * (H - 2) - 1;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');

    const sign = pct > 0 ? '+' : '';
    return `
      <span class="team-trend ${cls}" title="Training trend vs recent 3-gen avg (${vals.length} gens)">
        <svg class="trend-spark" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
          <polyline fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" points="${pts}" />
        </svg>
        <span>${arrow}${sign}${pct}%</span>
      </span>
    `;
  }

  function initApp() {
    const trackCanvas = document.getElementById('trackCanvas');
    const nnCanvas = document.getElementById('nnCanvas');
    const evoCanvas = document.getElementById('evoCanvas');
    const canvasCard = document.getElementById('canvasCard');

    const btnStartPause = document.getElementById('btnStartPause');
    const btnSkipQuali = document.getElementById('btnSkipQuali');
    const btnDrivers = document.getElementById('btnDrivers');
    const btnSeason = document.getElementById('btnSeason');
    const btnPitWall = document.getElementById('btnPitWall');
    const btnHoF = document.getElementById('btnHoF');
    const btnRestart = document.getElementById('btnRestart');
    const btnSoundToggle = document.getElementById('btnSoundToggle');
    const btnAudioMenu = document.getElementById('btnAudioMenu');
    const audioSubmenu = document.getElementById('audioSubmenu');
    const chkAudioEngines = document.getElementById('chkAudioEngines');
    const chkAudioSpeech = document.getElementById('chkAudioSpeech');
    const chkAudioSfx = document.getElementById('chkAudioSfx');
    const btnTestRadio = document.getElementById('btnTestRadio');
    const themeSelect = document.getElementById('themeSelect');
    const trackPresetSelect = document.getElementById('trackPresetSelect');
    const btnHelp = document.getElementById('btnHelp');
    const speedBtns = document.querySelectorAll('[data-speed]');
    const mutationSlider = document.getElementById('mutationSlider');
    const mutationVal = document.getElementById('mutationVal');
    const timeLimitInput = document.getElementById('timeLimitInput');
    const seedInput = document.getElementById('seedInput');
    const btnNewTrack = document.getElementById('btnNewTrack');
    const btnSaveTrack = document.getElementById('btnSaveTrack');
    const loadTrackInput = document.getElementById('loadTrackInput');

    const liveDot = document.getElementById('liveDot');
    const phasePill = document.getElementById('phasePill');
    const genLabel = document.getElementById('genLabel');
    const aliveLabel = document.getElementById('aliveLabel');
    const leaderLabel = document.getElementById('leaderLabel');
    const weatherLabel = document.getElementById('weatherLabel');
    const trackGripLabel = document.getElementById('trackGripLabel');
    const tireAllocLabel = document.getElementById('tireAllocLabel');
    const simTimeLabel = document.getElementById('simTimeLabel');
    const trackMetaLabel = document.getElementById('trackMetaLabel');
    const winnerBanner = document.getElementById('winnerBanner');
    const podiumOverlay = document.getElementById('podiumOverlay');
    const bestRecordLabel = document.getElementById('bestRecordLabel');
    const tickerList = document.getElementById('tickerList');
    const teamList = document.getElementById('teamList');
    const focusedCarLabel = document.getElementById('focusedCarLabel');
    const teamDetailModal = document.getElementById('teamDetailModal');
    const modalTeamSwatch = document.getElementById('modalTeamSwatch');
    const modalTeamName = document.getElementById('modalTeamName');
    const modalTeamBody = document.getElementById('modalTeamBody');
    const btnCloseTeamModal = document.getElementById('btnCloseTeamModal');
    const driversModal = document.getElementById('driversModal');
    const driversModalBody = document.getElementById('driversModalBody');
    const btnCloseDriversModal = document.getElementById('btnCloseDriversModal');
    const seasonModal = document.getElementById('seasonModal');
    const seasonModalBody = document.getElementById('seasonModalBody');
    const btnCloseSeasonModal = document.getElementById('btnCloseSeasonModal');
    const pitWallModal = document.getElementById('pitWallModal');
    const pitWallModalBody = document.getElementById('pitWallModalBody');
    const btnClosePitWallModal = document.getElementById('btnClosePitWallModal');
    const hofModal = document.getElementById('hofModal');
    const hofModalBody = document.getElementById('hofModalBody');
    const btnCloseHoFModal = document.getElementById('btnCloseHoFModal');
    const helpModal = document.getElementById('helpModal');
    const btnCloseHelpModal = document.getElementById('btnCloseHelpModal');
    const titleModal = document.getElementById('titleModal');
    const btnTitleHero = document.getElementById('btnTitleHero');
    const btnCloseTitleModal = document.getElementById('btnCloseTitleModal');
    const btnTitleStart = document.getElementById('btnTitleStart');
    const btnTitleHelp = document.getElementById('btnTitleHelp');
    const titleHeroArt = document.getElementById('titleHeroArt');
    const newTrackModal = document.getElementById('newTrackModal');
    const btnCloseNewTrackModal = document.getElementById('btnCloseNewTrackModal');
    const btnCancelNewTrack = document.getElementById('btnCancelNewTrack');
    const btnQuickNewRoad = document.getElementById('btnQuickNewRoad');
    const btnQuickNewOval = document.getElementById('btnQuickNewOval');
    const newTrackPresetSelect = document.getElementById('newTrackPresetSelect');
    const newTrackSeedInput = document.getElementById('newTrackSeedInput');
    const btnCreateNewTrack = document.getElementById('btnCreateNewTrack');
    const targetLapsHeader = document.getElementById('targetLapsHeader');
    const raceLapCountdown = document.getElementById('raceLapCountdown');
    const raceLapProgress = document.getElementById('raceLapProgress');
    const raceLapPct = document.getElementById('raceLapPct');
    const raceLapRemaining = document.getElementById('raceLapRemaining');
    const raceLapFill = document.getElementById('raceLapFill');
    let selectedModalTeamId = null;
    let pointerDownInList = false;
    let pointerDownInModal = false;
    let pointerDownInDrivers = false;
    let pointerDownInSeason = false;
    let pointerDownInHoF = false;
    let pointerDownInPitWall = false;

    const teleSetup = document.getElementById('teleSetup');
    const teleSpeed = document.getElementById('teleSpeed');
    const teleSteerVal = document.getElementById('teleSteerVal');
    const teleSteerBar = document.getElementById('teleSteerBar');
    const teleThrottleVal = document.getElementById('teleThrottleVal');
    const teleThrottleBar = document.getElementById('teleThrottleBar');
    const teleTireVal = document.getElementById('teleTireVal');
    const teleTireBar = document.getElementById('teleTireBar');
    const teleFuelVal = document.getElementById('teleFuelVal');
    const teleFuelBar = document.getElementById('teleFuelBar');
    const teleSlipVal = document.getElementById('teleSlipVal');
    const teleDmgVal = document.getElementById('teleDmgVal');
    const teleBankRow = document.getElementById('teleBankRow');
    const teleBankVal = document.getElementById('teleBankVal');
    const teleErsVal = document.getElementById('teleErsVal');
    const teleErsBar = document.getElementById('teleErsBar');
    const radarChip = document.getElementById('radarChip');
    const radarLabel = document.getElementById('radarLabel');
    const scChip = document.getElementById('scChip');
    const scLabel = document.getElementById('scLabel');
    const heatmapSelect = document.getElementById('heatmapSelect');
    const btnMiniSectors = document.getElementById('btnMiniSectors');
    const btnGhostToggle = document.getElementById('btnGhostToggle');
    const btnAutoDirector = document.getElementById('btnAutoDirector');
    const btnTurboTrain = document.getElementById('btnTurboTrain');
    const battleForecastPill = document.getElementById('battleForecastPill');
    const parcFermeChip = document.getElementById('parcFermeChip');
    const teleConfidenceVal = document.getElementById('teleConfidenceVal');
    const evoLegend = document.getElementById('evoLegend');
    const btnDirRain = document.getElementById('btnDirRain');
    const btnDirSC = document.getElementById('btnDirSC');
    const btnDirDecree = document.getElementById('btnDirDecree');
    const dirLapsInput = document.getElementById('dirLapsInput');
    const predTeamSelect = document.getElementById('predTeamSelect');
    const predStreakLabel = document.getElementById('predStreakLabel');
    const chartPanelTitle = document.getElementById('chartPanelTitle');
    const chartPanelSub = document.getElementById('chartPanelSub');
    const chartTabBtns = document.querySelectorAll('[data-chart-tab]');

    const sim = new Simulation(seedInput.value || 104729);
    const renderer = new TrackRenderer(trackCanvas);
    const engineAudio = new EngineAudio();

    // Populate evolution legend once
    evoLegend.innerHTML = C.TEAMS.map((t) =>
      `<span class="evo-legend-item"><span class="evo-legend-swatch" style="background:${t.color}"></span>${t.name}</span>`
    ).join('');

    if (predTeamSelect) {
      predTeamSelect.innerHTML = `<option value="">Pick Winner...</option>` +
        C.TEAMS.map((t) => `<option value="${t.id}">${t.short} · ${t.name}</option>`).join('');
    }

    let activeChartTab = 'evo';
    let lastEvoLen = -1;
    let uiFrameCounter = 0;
    let lastTraceRenderTick = -1;
    let decreeCycleIdx = -1;
    const DECREE_CYCLE = ['MONSOON', 'HIGH_WEAR', 'RESET'];
    let showGhost = typeof renderer.showGhost === 'boolean' ? renderer.showGhost : true;
    let hofStatusMsg = '';
    let pitWallUi = {
      teamId: -1,
      compoundId: (sim.offeredDryCompounds && sim.offeredDryCompounds[0]) ?? 2,
      paceMode: 'BALANCED',
      rdMult: 1.0
    };

    timeLimitInput.value = sim.raceTimeLimit;

    // Collision Radio Yell wiring
    sim.onCollisionYell = (yellingCar, otherCar, text) =>
      engineAudio.playCollisionYell(yellingCar, otherCar, text, sim.speedMult);

    // Theme Controller
    if (themeSelect && C.THEMES) {
      themeSelect.innerHTML = Object.values(C.THEMES)
        .map((t) => `<option value="${t.id}">${t.name}</option>`)
        .join('');
    }

    function applyTheme(themeId) {
      const themes = C.THEMES || {};
      const defaultId = C.DEFAULT_THEME_ID || 'antigravity';
      const theme = themes[themeId] || themes[defaultId] || Object.values(themes)[0];
      if (!theme) return;
      document.documentElement.dataset.theme = theme.id;
      const metaScheme = document.querySelector('meta[name="color-scheme"]');
      if (metaScheme) metaScheme.setAttribute('content', theme.scheme || 'dark');
      try {
        localStorage.setItem(C.THEME_STORAGE_KEY || 'neuro_racers_theme_v1', theme.id);
      } catch (_) {}
      if (themeSelect && themeSelect.value !== theme.id) {
        themeSelect.value = theme.id;
      }
      if (typeof renderer.setTheme === 'function') {
        renderer.setTheme(theme);
      }
      renderActiveChart(true);
    }

    let savedThemeId = C.DEFAULT_THEME_ID || 'antigravity';
    try {
      const storedTheme = localStorage.getItem(C.THEME_STORAGE_KEY || 'neuro_racers_theme_v1');
      if (storedTheme && C.THEMES && C.THEMES[storedTheme]) {
        savedThemeId = storedTheme;
      }
    } catch (_) {}
    applyTheme(savedThemeId);

    if (themeSelect) {
      themeSelect.addEventListener('change', () => applyTheme(themeSelect.value));
    }

    // Track Preset Selector
    if (trackPresetSelect && Array.isArray(C.TRACK_PRESETS)) {
      trackPresetSelect.innerHTML = C.TRACK_PRESETS
        .map((p) => `<option value="${p.id}" title="${p.desc || ''}">${p.name}</option>`)
        .join('');
      if (sim.track && sim.track.presetId) {
        trackPresetSelect.value = sim.track.presetId;
      }
      trackPresetSelect.addEventListener('change', () => {
        const rawSeed = seedInput.value.trim();
        const track = generateTrack(rawSeed || Math.floor(Math.random() * 999999) + 1, trackPresetSelect.value);
        sim.initWithTrack(track);
        timeLimitInput.value = sim.raceTimeLimit;
        updateUI();
      });
    }

    window.addEventListener('resize', () => renderer.setupDPR());

    // Transport Controls
    btnStartPause.addEventListener('click', () => {
      if (sim.raceEnded) {
        if (sim.season && sim.season.active && !sim.season.completed && typeof sim.advanceSeasonRound === 'function') {
          sim.advanceSeasonRound();
        } else {
          sim.startNextRace();
        }
      } else {
        sim.running = !sim.running;
      }
      const nextLabel = sim.season && sim.season.active && !sim.season.completed ? 'Next Round' : 'Next Race';
      btnStartPause.textContent = sim.running ? 'Pause' : (sim.raceEnded ? nextLabel : 'Start');
      liveDot.classList.toggle('live', sim.running);
      updateUI();
    });

    btnSkipQuali.addEventListener('click', () => {
      sim.skipCurrentSession();
      sim.running = true;
      btnStartPause.textContent = 'Pause';
      liveDot.classList.add('live');
      updateUI();
    });

    btnDrivers.addEventListener('click', () => {
      if (!driversModal.open) driversModal.showModal();
      renderDriversModal();
    });

    btnCloseDriversModal.addEventListener('click', () => {
      if (driversModal.open) driversModal.close();
    });
    driversModal.addEventListener('click', (e) => {
      if (e.target === driversModal) driversModal.close();
    });
    driversModalBody.addEventListener('pointerdown', () => { pointerDownInDrivers = true; });
    driversModalBody.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-focus-driver-car]');
      if (!btn) return;
      sim.focusedCarId = parseInt(btn.dataset.focusDriverCar, 10);
      if (driversModal.open) driversModal.close();
      updateUI();
    });

    podiumOverlay.addEventListener('click', (e) => {
      if (e.target.closest('#btnPodiumNextSeasonRound')) {
        if (typeof sim.advanceSeasonRound === 'function') {
          sim.advanceSeasonRound();
        } else {
          sim.startNextRace();
        }
        btnStartPause.textContent = sim.running ? 'Pause' : 'Start';
        liveDot.classList.toggle('live', sim.running);
        updateUI();
        return;
      }
      if (e.target.closest('#btnPodiumSeasonStandings')) {
        if (seasonModal && !seasonModal.open) seasonModal.showModal();
        renderSeasonModal(true);
        return;
      }
      if (e.target.closest('#btnPodiumNextRace')) {
        sim.startNextRace();
        btnStartPause.textContent = 'Pause';
        liveDot.classList.add('live');
        updateUI();
      }
    });

    // Wave 3: Season, Pit Wall, Hall of Fame Modals
    let selectedSeasonType = 'mixed';
    if (btnSeason && seasonModal) {
      btnSeason.addEventListener('click', () => {
        if (sim.season && sim.season.active && sim.season.seasonType) {
          selectedSeasonType = sim.season.seasonType;
        }
        if (!seasonModal.open) seasonModal.showModal();
        renderSeasonModal(true);
      });
      if (btnCloseSeasonModal) {
        btnCloseSeasonModal.addEventListener('click', () => {
          if (seasonModal.open) seasonModal.close();
        });
      }
      seasonModal.addEventListener('click', (e) => {
        if (e.target === seasonModal) seasonModal.close();
      });
      seasonModalBody.addEventListener('pointerdown', () => { pointerDownInSeason = true; });
      seasonModalBody.addEventListener('change', (e) => {
        if (e.target && e.target.id === 'seasonTypeSelect') {
          selectedSeasonType = e.target.value || 'mixed';
          renderSeasonModal(true);
        }
      });
      seasonModalBody.addEventListener('click', (e) => {
        if (e.target.closest('#btnStartSeason')) {
          const typeEl = seasonModalBody.querySelector('#seasonTypeSelect');
          if (typeEl) selectedSeasonType = typeEl.value || selectedSeasonType;
          const res = callSimMethod(sim, ['startSeason', 'startNewSeason'], undefined, selectedSeasonType);
          if (res.called && sim.running) {
            btnStartPause.textContent = 'Pause';
            liveDot.classList.add('live');
          }
          renderSeasonModal(true);
          updateUI();
          return;
        }
        if (e.target.closest('#btnSeasonNextRound')) {
          callSimMethod(sim, ['advanceSeasonRound']);
          renderSeasonModal(true);
          updateUI();
        }
      });
    }

    if (btnPitWall && pitWallModal) {
      btnPitWall.addEventListener('click', () => {
        if (!pitWallModal.open) pitWallModal.showModal();
        renderPitWallModal();
      });
      if (btnClosePitWallModal) {
        btnClosePitWallModal.addEventListener('click', () => {
          if (pitWallModal.open) pitWallModal.close();
        });
      }
      pitWallModal.addEventListener('click', (e) => {
        if (e.target === pitWallModal) pitWallModal.close();
      });
      pitWallModalBody.addEventListener('pointerdown', () => { pointerDownInPitWall = true; });
      pitWallModalBody.addEventListener('change', (e) => {
        if (e.target.id === 'pitWallTeamSelect') {
          const tid = parseInt(e.target.value, 10);
          pitWallUi.teamId = Number.isFinite(tid) ? tid : -1;
          callSimMethod(sim, ['setPlayerTeam', 'adoptTeam'], pitWallUi.teamId >= 0 ? pitWallUi.teamId : null);
          if (typeof sim.playerTeamId === 'undefined' || sim.playerTeamId !== (pitWallUi.teamId >= 0 ? pitWallUi.teamId : null)) {
            sim.playerTeamId = pitWallUi.teamId >= 0 ? pitWallUi.teamId : null;
          }
          renderPitWallModal();
          updateUI();
        } else if (e.target.id === 'pitWallCompoundSelect') {
          const cid = parseInt(e.target.value, 10);
          if (Number.isFinite(cid)) {
            pitWallUi.compoundId = cid;
            if (pitWallUi.teamId >= 0) {
              callSimMethod(sim, ['setPitWallCompound', 'setNextCompound', 'setTeamCompound'], pitWallUi.teamId, cid);
            }
          }
        }
      });
      pitWallModalBody.addEventListener('input', (e) => {
        if (e.target.id === 'pitWallRdSlider') {
          const mult = parseFloat(e.target.value);
          if (Number.isFinite(mult)) {
            pitWallUi.rdMult = mult;
            const valEl = document.getElementById('pitWallRdVal');
            if (valEl) valEl.textContent = `${mult.toFixed(1)}×`;
            if (pitWallUi.teamId >= 0) {
              callSimMethod(sim, ['setTeamRdMultiplier', 'setRdMultiplier', 'setTeamMutationMult'], pitWallUi.teamId, mult);
            }
          }
        }
      });
      pitWallModalBody.addEventListener('click', (e) => {
        const paceBtn = e.target.closest('[data-pace-mode]');
        if (paceBtn && pitWallUi.teamId >= 0) {
          pitWallUi.paceMode = paceBtn.dataset.paceMode;
          callSimMethod(sim, ['setTeamPaceMode', 'setPaceMode'], pitWallUi.teamId, pitWallUi.paceMode);
          pitWallModalBody.querySelectorAll('[data-pace-mode]').forEach((b) => {
            b.classList.toggle('active', b.dataset.paceMode === pitWallUi.paceMode);
          });
          return;
        }

        const boxCarBtn = e.target.closest('[data-box-car]');
        if (boxCarBtn && pitWallUi.teamId >= 0) {
          const carId = parseInt(boxCarBtn.dataset.boxCar, 10);
          const res = callSimMethod(sim, ['requestPitStop', 'boxCarThisLap', 'boxThisLap'], carId, pitWallUi.compoundId);
          if (!res.called) {
            const car = sim.cars.find((c) => c.id === carId);
            if (car) {
              car.boxThisLap = true;
              car.requestedCompound = pitWallUi.compoundId;
            }
          }
          updatePitWallLiveStatus();
          return;
        }

        if (e.target.closest('#btnBoxThisLap') && pitWallUi.teamId >= 0) {
          const team = sim.teams[pitWallUi.teamId];
          const res = callSimMethod(sim, ['boxThisLap', 'requestTeamPitStop'], pitWallUi.teamId, pitWallUi.compoundId);
          if (!res.called && team) {
            for (const c of team.cars) {
              if (c && c.status === 'RUN') {
                const r2 = callSimMethod(sim, ['requestPitStop', 'boxCarThisLap'], c.id, pitWallUi.compoundId);
                if (!r2.called) {
                  c.boxThisLap = true;
                  c.requestedCompound = pitWallUi.compoundId;
                }
              }
            }
          }
          updatePitWallLiveStatus();
          return;
        }

        if (e.target.closest('#btnExecuteTransfer')) {
          const selA = document.getElementById('transferDriverASelect');
          const selB = document.getElementById('transferDriverBSelect');
          if (!selA || !selB) return;
          const idA = parseInt(selA.value, 10);
          const idB = parseInt(selB.value, 10);
          if (Number.isFinite(idA) && Number.isFinite(idB) && idA !== idB) {
            callSimMethod(sim, ['transferDriver', 'swapDrivers'], idA, idB);
            renderPitWallModal();
            updateUI();
          }
        }
      });
    }

    if (btnTitleHero && titleModal) {
      btnTitleHero.addEventListener('click', () => {
        // Mid-session the button only returns to the track, so it never pauses or restarts
        const canStart = !sim.running && !sim.raceEnded;
        if (btnTitleStart) btnTitleStart.textContent = canStart ? 'Start Now' : 'Back to Track';
        if (!titleModal.open) titleModal.showModal();
      });
      if (btnCloseTitleModal) {
        btnCloseTitleModal.addEventListener('click', () => {
          if (titleModal.open) titleModal.close();
        });
      }
      if (btnTitleStart) {
        btnTitleStart.addEventListener('click', () => {
          if (titleModal.open) titleModal.close();
          if (!sim.running && !sim.raceEnded) btnStartPause.click();
        });
      }
      if (btnTitleHelp && helpModal) {
        // Help stacks above the title page, so closing it returns here
        btnTitleHelp.addEventListener('click', () => {
          if (!helpModal.open) helpModal.showModal();
        });
      }
      if (titleHeroArt) {
        const triggerGiggle = () => {
          if (engineAudio && typeof engineAudio.playAnimeGiggle === 'function') {
            engineAudio.playAnimeGiggle();
          }
          titleHeroArt.classList.remove('giggling');
          void titleHeroArt.offsetWidth;
          titleHeroArt.classList.add('giggling');
        };
        titleHeroArt.addEventListener('click', triggerGiggle);
        titleHeroArt.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            triggerGiggle();
          }
        });
      }
    }

    if (btnHoF && hofModal) {
      btnHoF.addEventListener('click', () => {
        hofStatusMsg = '';
        if (!hofModal.open) hofModal.showModal();
        renderHoFModal(true);
      });
      if (btnCloseHoFModal) {
        btnCloseHoFModal.addEventListener('click', () => {
          if (hofModal.open) hofModal.close();
        });
      }
      hofModal.addEventListener('click', (e) => {
        if (e.target === hofModal) hofModal.close();
      });
      hofModalBody.addEventListener('pointerdown', () => { pointerDownInHoF = true; });
      hofModalBody.addEventListener('click', (e) => {
        const cloneBtn = e.target.closest('[data-hof-clone]');
        if (cloneBtn) {
          const idx = parseInt(cloneBtn.dataset.hofClone, 10);
          const entryId = cloneBtn.dataset.hofId || idx;
          const rowEl = cloneBtn.closest('.hof-card');
          const sel = rowEl ? rowEl.querySelector('.hof-team-select') : null;
          const targetTeamId = sel ? parseInt(sel.value, 10) : 0;
          const res = callSimMethod(sim, ['cloneHoFGenome', 'cloneFromHallOfFame', 'cloneChampionToTeam'], entryId, targetTeamId);
          const tName = C.TEAMS[targetTeamId] ? C.TEAMS[targetTeamId].name : `Team ${targetTeamId}`;
          hofStatusMsg = res.called ? `Cloned champion genome to ${tName}.` : `Clone queued for ${tName}.`;
          renderHoFModal(true);
          updateUI();
          return;
        }
        if (e.target.closest('#btnHofArchive')) {
          callSimMethod(sim, ['archiveChampionToHoF', 'saveCurrentToHallOfFame', 'archiveLeaderToHoF']);
          hofStatusMsg = 'Archived current leading genome to Hall of Fame.';
          renderHoFModal(true);
          return;
        }
        if (e.target.closest('#btnHofExport')) {
          const expRes = callSimMethod(sim, ['exportHallOfFame']);
          const entries = getHofEntries();
          const json = typeof expRes.value === 'string' ? expRes.value : JSON.stringify(entries, null, 2);
          const blob = new Blob([json], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = 'neuro-racers-hall-of-fame.json';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
          hofStatusMsg = `Exported ${entries.length} HoF entries.`;
          renderHoFModal(true);
        }
      });
      hofModalBody.addEventListener('change', (e) => {
        if (e.target.id === 'hofImportInput' && e.target.files && e.target.files[0]) {
          const file = e.target.files[0];
          const reader = new FileReader();
          reader.onload = () => {
            try {
              const raw = String(reader.result || '');
              const res = callSimMethod(sim, ['importHallOfFame'], raw);
              if (!res.called) {
                const parsed = JSON.parse(raw);
                if (!Array.isArray(parsed)) throw new Error('Expected JSON array of champion genomes');
                const existing = getHofEntries();
                localStorage.setItem(C.HOF_STORAGE_KEY, JSON.stringify([...parsed, ...existing].slice(0, 50)));
              }
              hofStatusMsg = `Imported Hall of Fame from ${file.name}.`;
            } catch (err) {
              hofStatusMsg = `Import failed: ${err.message}`;
            }
            renderHoFModal(true);
          };
          reader.readAsText(file);
          e.target.value = '';
        }
      });
    }

    // Race Director & Predictions Strip
    if (btnDirRain) {
      btnDirRain.addEventListener('click', () => {
        if (typeof sim.triggerRainNow === 'function') {
          sim.triggerRainNow();
        }
        updateUI();
      });
    }
    if (btnDirSC) {
      btnDirSC.addEventListener('click', () => {
        if (typeof sim.deploySafetyCar === 'function') {
          sim.deploySafetyCar('SC');
        }
        updateUI();
      });
    }
    if (btnDirDecree) {
      btnDirDecree.addEventListener('click', () => {
        decreeCycleIdx = (decreeCycleIdx + 1) % DECREE_CYCLE.length;
        const mode = DECREE_CYCLE[decreeCycleIdx];
        callSimMethod(sim, ['applyRaceDecree', 'setDecree', 'applyDecree', 'setRaceDecree', 'triggerDecree'], mode);
        if (typeof sim.activeDecree === 'undefined') {
          sim.activeDecree = mode === 'RESET' ? null : mode;
        }
        updateUI();
      });
    }
    if (dirLapsInput) {
      dirLapsInput.value = sim.targetCarLaps || C.TARGET_CAR_LAPS;
      dirLapsInput.addEventListener('change', () => {
        const val = sim.setTargetCarLaps(parseInt(dirLapsInput.value, 10));
        dirLapsInput.value = val;
        timeLimitInput.value = sim.raceTimeLimit;
        updateUI();
      });
    }
    if (predTeamSelect) {
      predTeamSelect.addEventListener('change', () => {
        const tid = predTeamSelect.value === '' ? null : parseInt(predTeamSelect.value, 10);
        callSimMethod(sim, ['setPrediction', 'predictWinner'], tid);
        if (typeof sim.predictedTeamId === 'undefined' || sim.predictedTeamId !== tid) {
          sim.predictedTeamId = tid;
        }
        updateUI();
      });
    }

    // Tabbed Analytics Panel
    chartTabBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTab = btn.dataset.chartTab || 'evo';
        if (activeChartTab === nextTab) return;
        activeChartTab = nextTab;
        chartTabBtns.forEach((b) => {
          const isAct = b === btn;
          b.classList.toggle('active', isAct);
          b.setAttribute('aria-selected', isAct ? 'true' : 'false');
        });
        if (chartPanelTitle && chartPanelSub) {
          if (activeChartTab === 'evo') {
            chartPanelTitle.textContent = 'Live Evolution Graph (Normalized 0–100)';
            chartPanelSub.textContent = 'QUALI | RACE';
          } else if (activeChartTab === 'trace') {
            chartPanelTitle.textContent = 'Race Trace (Lap & Gap Progression)';
            chartPanelSub.textContent = 'LIVE TRACE';
          } else {
            chartPanelTitle.textContent = 'Team Lineage Streamgraph';
            chartPanelSub.textContent = 'GENERATIONS';
          }
        }
        renderActiveChart(true);
      });
    });

    btnRestart.addEventListener('click', () => {
      sim.restartSimulation();
      timeLimitInput.value = sim.raceTimeLimit;
      updateUI();
    });

    btnSoundToggle.addEventListener('click', () => {
      const on = engineAudio.toggle();
      btnSoundToggle.textContent = on ? 'Sound: On' : 'Sound: Off';
      btnSoundToggle.classList.toggle('active-speed', on);
    });

    // Audio Channels Submenu & Radio Test
    const audioChannels = typeof engineAudio.getChannels === 'function'
      ? engineAudio.getChannels()
      : { engines: true, speech: true, sfx: true };
    if (chkAudioEngines) {
      chkAudioEngines.checked = Boolean(audioChannels.engines);
      chkAudioEngines.addEventListener('change', () => engineAudio.setChannel('engines', chkAudioEngines.checked));
    }
    if (chkAudioSpeech) {
      chkAudioSpeech.checked = Boolean(audioChannels.speech);
      chkAudioSpeech.addEventListener('change', () => engineAudio.setChannel('speech', chkAudioSpeech.checked));
    }
    if (chkAudioSfx) {
      chkAudioSfx.checked = Boolean(audioChannels.sfx);
      chkAudioSfx.addEventListener('change', () => engineAudio.setChannel('sfx', chkAudioSfx.checked));
    }

    function setAudioSubmenuOpen(open) {
      if (!audioSubmenu || !btnAudioMenu) return;
      audioSubmenu.hidden = !open;
      btnAudioMenu.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    if (btnAudioMenu && audioSubmenu) {
      btnAudioMenu.addEventListener('click', (e) => {
        e.stopPropagation();
        setAudioSubmenuOpen(audioSubmenu.hidden);
      });
      document.addEventListener('click', (e) => {
        if (!audioSubmenu.hidden && !e.target.closest('.audio-menu-wrap')) {
          setAudioSubmenuOpen(false);
        }
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !audioSubmenu.hidden) {
          setAudioSubmenuOpen(false);
        }
      });
    }
    if (btnTestRadio) {
      btnTestRadio.addEventListener('click', () => {
        if (!engineAudio.enabled) {
          const on = engineAudio.setEnabled(true);
          btnSoundToggle.textContent = on ? 'Sound: On' : 'Sound: Off';
          btnSoundToggle.classList.toggle('active-speed', on);
        }
        engineAudio.testCollisionYell();
      });
    }

    // Help Modal & '?' Shortcut
    if (helpModal) {
      const helpTabBtns = helpModal.querySelectorAll('[data-help-tab]');
      const helpPanels = helpModal.querySelectorAll('[data-help-panel]');
      const selectHelpTab = (tabId) => {
        helpTabBtns.forEach((b) => {
          const act = b.dataset.helpTab === tabId;
          b.classList.toggle('active', act);
          b.setAttribute('aria-selected', act ? 'true' : 'false');
        });
        helpPanels.forEach((p) => {
          p.hidden = p.dataset.helpPanel !== tabId;
        });
      };
      helpTabBtns.forEach((btn) => {
        btn.addEventListener('click', () => selectHelpTab(btn.dataset.helpTab));
      });
      if (btnHelp) {
        btnHelp.addEventListener('click', () => {
          if (!helpModal.open) helpModal.showModal();
        });
      }
      if (btnCloseHelpModal) {
        btnCloseHelpModal.addEventListener('click', () => {
          if (helpModal.open) helpModal.close();
        });
      }
      helpModal.addEventListener('click', (e) => {
        if (e.target === helpModal) helpModal.close();
      });
      document.addEventListener('keydown', (e) => {
        if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey) return;
        const active = document.activeElement;
        const tag = active ? active.tagName : '';
        if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || (active && active.isContentEditable)) return;
        e.preventDefault();
        if (helpModal.open) {
          helpModal.close();
        } else {
          helpModal.showModal();
        }
      });
    }

    if (heatmapSelect) {
      heatmapSelect.addEventListener('change', () => {
        renderer.setHeatmapMode(heatmapSelect.value);
      });
    }
    if (btnMiniSectors) {
      btnMiniSectors.addEventListener('click', () => {
        const next = !renderer.showMiniSectors;
        renderer.setShowMiniSectors(next);
        btnMiniSectors.textContent = next ? 'Sectors: On' : 'Sectors: Off';
        btnMiniSectors.classList.toggle('active-speed', next);
      });
    }
    if (btnGhostToggle) {
      btnGhostToggle.addEventListener('click', () => {
        showGhost = !showGhost;
        if (typeof renderer.setShowGhost === 'function') {
          renderer.setShowGhost(showGhost);
        } else {
          renderer.showGhost = showGhost;
        }
        btnGhostToggle.textContent = showGhost ? 'Ghost: On' : 'Ghost: Off';
        btnGhostToggle.classList.toggle('active-speed', showGhost);
      });
    }
    if (btnAutoDirector) {
      btnAutoDirector.addEventListener('click', () => {
        if (typeof sim.setAutoDirector === 'function') {
          sim.setAutoDirector(!sim.autoDirector);
        } else {
          sim.autoDirector = !sim.autoDirector;
        }
        updateUI();
      });
    }
    if (btnTurboTrain) {
      btnTurboTrain.addEventListener('click', () => {
        if (typeof sim.turboTrain === 'function') {
          sim.turboTrain(5);
        }
        updateUI();
      });
    }

    speedBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        sim.speedMult = parseInt(btn.dataset.speed, 10) || 1;
        speedBtns.forEach((b) => b.classList.toggle('active-speed', b === btn));
      });
    });

    mutationSlider.addEventListener('input', () => {
      const pct = parseInt(mutationSlider.value, 10);
      sim.mutationRate = pct / 100;
      mutationVal.textContent = `${pct}%`;
    });

    timeLimitInput.addEventListener('change', () => {
      const v = parseInt(timeLimitInput.value, 10);
      if (Number.isFinite(v) && v >= 30) {
        sim.raceTimeLimit = v;
      }
    });

    let newTrackTypeChoice = 'road';
    function populateNewTrackPresets(type) {
      newTrackTypeChoice = type === 'oval' ? 'oval' : 'road';
      if (newTrackModal) {
        newTrackModal.querySelectorAll('.new-track-type-btn').forEach((btn) => {
          btn.classList.toggle('active-speed', btn.dataset.trackType === newTrackTypeChoice);
        });
      }
      if (!newTrackPresetSelect || !Array.isArray(C.TRACK_PRESETS)) return;
      const filtered = C.TRACK_PRESETS.filter((p) => (
        newTrackTypeChoice === 'oval'
          ? (p.category === 'oval' || p.category === 'tri_oval')
          : (p.category === 'road' || p.category === 'classic')
      ));
      newTrackPresetSelect.innerHTML = filtered
        .map((p) => `<option value="${p.id}" title="${p.desc || ''}">${p.name}</option>`)
        .join('');
      const preferredId = newTrackTypeChoice === 'oval' ? 'procedural_oval' : 'procedural_road';
      if (filtered.some((p) => p.id === preferredId)) {
        newTrackPresetSelect.value = preferredId;
      }
    }

    function applyGeneratedTrack(presetId, rawSeedVal) {
      const seedVal = (rawSeedVal || '').trim() || (Math.floor(Math.random() * 999999) + 1);
      const track = generateTrack(seedVal, presetId);
      sim.initWithTrack(track);
      if (trackPresetSelect && track.presetId) {
        trackPresetSelect.value = track.presetId;
      }
      timeLimitInput.value = sim.raceTimeLimit;
      updateUI();
    }

    btnNewTrack.addEventListener('click', () => {
      if (!newTrackModal) {
        const rawSeed = seedInput.value.trim();
        const presetId = trackPresetSelect ? trackPresetSelect.value : 'classic';
        applyGeneratedTrack(presetId, rawSeed);
        return;
      }
      const curCat = sim.track ? sim.track.category : 'road';
      populateNewTrackPresets((curCat === 'oval' || curCat === 'tri_oval') ? 'oval' : 'road');
      if (newTrackSeedInput) {
        newTrackSeedInput.value = seedInput.value.trim();
      }
      if (!newTrackModal.open) newTrackModal.showModal();
    });

    if (newTrackModal) {
      newTrackModal.querySelectorAll('.new-track-type-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          populateNewTrackPresets(btn.dataset.trackType);
        });
      });
      if (btnQuickNewRoad) {
        btnQuickNewRoad.addEventListener('click', () => {
          const raw = newTrackSeedInput ? newTrackSeedInput.value.trim() : seedInput.value.trim();
          applyGeneratedTrack('procedural_road', raw);
          if (newTrackModal.open) newTrackModal.close();
        });
      }
      if (btnQuickNewOval) {
        btnQuickNewOval.addEventListener('click', () => {
          const raw = newTrackSeedInput ? newTrackSeedInput.value.trim() : seedInput.value.trim();
          applyGeneratedTrack('procedural_oval', raw);
          if (newTrackModal.open) newTrackModal.close();
        });
      }
      if (btnCreateNewTrack) {
        btnCreateNewTrack.addEventListener('click', () => {
          const presetId = newTrackPresetSelect ? newTrackPresetSelect.value : (newTrackTypeChoice === 'oval' ? 'procedural_oval' : 'procedural_road');
          const raw = newTrackSeedInput ? newTrackSeedInput.value.trim() : seedInput.value.trim();
          if (seedInput && newTrackSeedInput) seedInput.value = newTrackSeedInput.value.trim();
          applyGeneratedTrack(presetId, raw);
          if (newTrackModal.open) newTrackModal.close();
        });
      }
      if (btnCloseNewTrackModal) {
        btnCloseNewTrackModal.addEventListener('click', () => {
          if (newTrackModal.open) newTrackModal.close();
        });
      }
      if (btnCancelNewTrack) {
        btnCancelNewTrack.addEventListener('click', () => {
          if (newTrackModal.open) newTrackModal.close();
        });
      }
      newTrackModal.addEventListener('click', (e) => {
        if (e.target === newTrackModal) newTrackModal.close();
      });
    }

    btnSaveTrack.addEventListener('click', () => {
      const json = serializeTrack(sim.track);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `neuro-racer-track-${sim.track.seed}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    });

    function handleTrackFile(file) {
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const track = validateAndLoadTrack(reader.result, file.name);
          sim.running = false;
          btnStartPause.textContent = 'Start';
          liveDot.classList.remove('live');
          sim.initWithTrack(track);
          timeLimitInput.value = sim.raceTimeLimit;
          seedInput.value = String(track.seed || '');
          if (trackPresetSelect && track.presetId) {
            trackPresetSelect.value = track.presetId;
          }
          updateUI();
        } catch (err) {
          alert(`Failed to load track: ${err.message}`);
        }
      };
      reader.readAsText(file);
    }

    loadTrackInput.addEventListener('change', (e) => {
      handleTrackFile(e.target.files[0]);
      loadTrackInput.value = '';
    });

    canvasCard.addEventListener('dragover', (e) => {
      e.preventDefault();
      canvasCard.classList.add('drag-over');
    });
    canvasCard.addEventListener('dragleave', () => canvasCard.classList.remove('drag-over'));
    canvasCard.addEventListener('drop', (e) => {
      e.preventDefault();
      canvasCard.classList.remove('drag-over');
      if (e.dataTransfer.files && e.dataTransfer.files[0]) {
        handleTrackFile(e.dataTransfer.files[0]);
      }
    });

    // Click car on canvas to focus
    trackCanvas.addEventListener('click', (e) => {
      const rect = trackCanvas.getBoundingClientRect();
      const x = ((e.clientX - rect.left) / rect.width) * C.CANVAS_WIDTH;
      const y = ((e.clientY - rect.top) / rect.height) * C.CANVAS_HEIGHT;
      let closest = null;
      let bestDist = Math.max(24, (22 * C.CANVAS_WIDTH) / rect.width);
      for (const car of sim.cars) {
        const d = Math.hypot(car.x - x, car.y - y);
        if (d < bestDist) {
          bestDist = d;
          closest = car;
        }
      }
      sim.focusedCarId = closest ? closest.id : null;
      updateUI();
    });

    function closeTeamModal() {
      selectedModalTeamId = null;
      pointerDownInModal = false;
      if (teamDetailModal.open) teamDetailModal.close();
    }

    btnCloseTeamModal.addEventListener('click', closeTeamModal);
    teamDetailModal.addEventListener('click', (e) => {
      if (e.target === teamDetailModal) closeTeamModal();
    });
    teamDetailModal.addEventListener('close', () => {
      selectedModalTeamId = null;
      pointerDownInModal = false;
    });

    // Delegated click handlers bound once so 15 Hz UI refreshes never drop clicks
    teamList.addEventListener('pointerdown', () => { pointerDownInList = true; });
    window.addEventListener('pointerup', () => {
      pointerDownInPitWall = false;
      pointerDownInList = false;
      pointerDownInModal = false;
      pointerDownInDrivers = false;
      pointerDownInSeason = false;
      pointerDownInHoF = false;
    });
    window.addEventListener('pointercancel', () => {
      pointerDownInPitWall = false;
      pointerDownInList = false;
      pointerDownInModal = false;
      pointerDownInDrivers = false;
      pointerDownInSeason = false;
      pointerDownInHoF = false;
    });
    teamList.addEventListener('click', (e) => {
      const detailBtn = e.target.closest('[data-detail-team]');
      if (detailBtn) {
        selectedModalTeamId = parseInt(detailBtn.dataset.detailTeam, 10);
        if (!teamDetailModal.open) teamDetailModal.showModal();
        renderTeamModal(sim.getTeamStandings());
        return;
      }

      const carMini = e.target.closest('.car-mini');
      if (carMini) {
        sim.focusedCarId = parseInt(carMini.dataset.carId, 10);
        updateUI();
        return;
      }

      const card = e.target.closest('.team-card');
      if (!card) return;
      const teamId = parseInt(card.dataset.teamId, 10);
      const team = sim.teams.find((t) => t.id === teamId);
      if (team && team.cars.length > 0) {
        // Focus the team's leading active car
        const bestCar = team.cars.slice().sort((a, b) => {
          const sa = (a.status === 'RUN' ? 1000 : a.status === 'PIT' ? 500 : 0) + a.laps + a.lapProgress;
          const sb = (b.status === 'RUN' ? 1000 : b.status === 'PIT' ? 500 : 0) + b.laps + b.lapProgress;
          return sb - sa;
        })[0];
        sim.focusedCarId = bestCar.id;
        updateUI();
      }
    });

    modalTeamBody.addEventListener('pointerdown', () => { pointerDownInModal = true; });
    modalTeamBody.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-focus-car]');
      if (!btn) return;
      sim.focusedCarId = parseInt(btn.dataset.focusCar, 10);
      closeTeamModal();
      updateUI();
    });

    function renderDriversModal() {
      if (!driversModal.open || pointerDownInDrivers) return;
      const entries = sim.getAllDrivers().sort((a, b) => {
        const la = a.driver.bestLapSec ?? Infinity;
        const lb = b.driver.bestLapSec ?? Infinity;
        if (la !== lb) return la - lb;
        return b.driver.totalLaps - a.driver.totalLaps;
      });

      driversModalBody.innerHTML = `
        <div class="drivers-grid">
          ${entries.map(({ driver, team, car }) => {
            const bestStr = driver.bestLapSec !== null ? `${driver.bestLapSec.toFixed(2)}s` : '—';
            const qualiStr = driver.bestQualiLapSec !== null ? `${driver.bestQualiLapSec.toFixed(2)}s` : '—';
            const compName = car && C.COMPOUNDS[car.tireCompound] ? C.COMPOUNDS[car.tireCompound].name : '—';
            const st = car ? car.status : '—';
            const tCamDot = driver.carIdx === 1
              ? '<span title="Driver #2 (Yellow T-Cam)" style="display:inline-block;width:8px;height:8px;border-radius:2px;background:#facc15;border:1px solid #0b0f17"></span>'
              : '<span title="Driver #1 (Black T-Cam)" style="display:inline-block;width:8px;height:8px;border-radius:2px;background:#0b0f17;border:1px solid #e2e8f0"></span>';
            return `
              <div class="driver-card">
                <div class="driver-card-head">
                  <div class="driver-name-wrap">
                    <span class="team-swatch" style="background:${team.color}"></span>
                    ${tCamDot}
                    <span>${driver.name}</span>
                  </div>
                  <span class="driver-code">${driver.code}</span>
                </div>
                <div style="font-size:11px;color:var(--text-muted)">${team.name} · ${compName} · ${st}</div>
                <span class="driver-trait-pill">${driver.personality}</span>
                <div class="driver-desc">${driver.description}</div>
                <div class="driver-stats">
                  <div>Best Lap: <strong>${bestStr}</strong></div>
                  <div>Quali Lap: <strong>${qualiStr}</strong></div>
                  <div>Total Laps: <strong>${driver.totalLaps}</strong></div>
                  <div>Podiums/Wins: <strong>${driver.podiums}/${driver.wins}</strong></div>
                </div>
                ${car ? `<button type="button" class="modal-focus-btn" data-focus-driver-car="${car.id}">Focus ${driver.code} Telemetry</button>` : ''}
              </div>
            `;
          }).join('')}
        </div>
      `;
    }

    let lastRenderedPodiumKey = null;
    function renderPodium() {
      if (!sim.podium || sim.podium.length === 0) {
        if (lastRenderedPodiumKey !== null) {
          lastRenderedPodiumKey = null;
          podiumOverlay.classList.remove('visible');
        }
        return;
      }
      const inSeason = Boolean(sim.season && sim.season.active);
      const roundNum = inSeason ? (sim.season.round ?? sim.season.currentRound ?? 1) : 0;
      const totalRounds = inSeason ? (sim.season.totalRounds ?? C.SEASON_ROUNDS ?? 6) : 0;
      const seasonCompleted = inSeason ? Boolean(sim.season.completed) : false;
      const targetLaps = sim.targetCarLaps || C.TARGET_CAR_LAPS;
      const podiumKey = `${sim.raceGen}:${targetLaps}:${inSeason}:${roundNum}:${seasonCompleted}:${sim.podium.map((p) => (p.car ? p.car.id : p.team.id)).join(',')}`;
      if (lastRenderedPodiumKey === podiumKey) return;
      lastRenderedPodiumKey = podiumKey;

      // Display in classic F1 podium order: 2nd (left), 1st (center), 3rd (right)
      const order = [sim.podium[1], sim.podium[0], sim.podium[2]].filter(Boolean);
      const medals = { 1: '1ST · GOLD', 2: '2ND · SILVER', 3: '3RD · BRONZE' };
      const activeProfiles = (sim.season && Array.isArray(sim.season.profiles) && sim.season.profiles.length)
        ? sim.season.profiles
        : C.SEASON_PROFILES;
      const profile = inSeason && activeProfiles[roundNum - 1] ? activeProfiles[roundNum - 1].name : '';
      const titleText = inSeason
        ? `🏆 Round ${roundNum}/${totalRounds} Podium${profile ? ` · ${profile}` : ''}`
        : `🏆 Race ${sim.raceGen} Podium`;
      const actionHtml = inSeason
        ? (seasonCompleted
          ? `<div class="strip-group">
               <button id="btnPodiumSeasonStandings" type="button" class="primary">🏆 Final Season Standings</button>
               <button id="btnPodiumNextRace" type="button">Continue Free Race</button>
             </div>`
          : `<div class="strip-group">
               <button id="btnPodiumNextSeasonRound" type="button" class="primary">Next Season Round →</button>
               <button id="btnPodiumSeasonStandings" type="button">🏆 Season Standings</button>
             </div>`)
        : `<button id="btnPodiumNextRace" type="button" class="primary">Start Race ${sim.raceGen + 1}</button>`;

      podiumOverlay.innerHTML = `
        <div class="podium-title">${titleText}</div>
        <div class="podium-steps">
          ${order.map((p) => {
            const gapStr = p.rank === 1
              ? (p.finishSec !== null ? `${p.laps} Laps · ${p.finishSec.toFixed(2)}s` : `${p.laps} Laps`)
              : (p.gapSec !== null ? `+${p.gapSec.toFixed(2)}s (${p.laps}L)` : `${p.laps} Laps`);
            return `
            <div class="podium-card p${p.rank}">
              <span class="podium-medal">${medals[p.rank]}</span>
              <div class="podium-team">
                <span class="team-swatch" style="background:${p.team.color}"></span>
                <span>${p.driverName || p.team.name}</span>
              </div>
              <div class="podium-drivers">${p.team.name}</div>
              <div class="podium-meta">
                ${gapStr}
                ${p.bestLap !== null ? `<br/>Best Lap: ${p.bestLap.toFixed(2)}s` : ''}
              </div>
            </div>
          `;
          }).join('')}
        </div>
        ${actionHtml}
      `;
      podiumOverlay.classList.add('visible');
    }

    let lastSeasonRenderKey = '';
    function renderSeasonTypeSelect(currentType) {
      const calendars = C.SEASON_CALENDARS || {};
      const order = ['road', 'mixed', 'oval'];
      const optionsHtml = order
        .filter((id) => calendars[id])
        .map((id) => `<option value="${id}"${id === currentType ? ' selected' : ''}>${calendars[id].name}</option>`)
        .join('');
      return `
        <select id="seasonTypeSelect" title="Season track format" style="background:var(--bg-elevated, #0b1220);color:var(--text-strong);border:1px solid var(--border-subtle, #334155);border-radius:6px;padding:5px 8px;font-size:12px;font-weight:600">
          ${optionsHtml}
        </select>
      `;
    }

    function renderSeasonModal(force = false) {
      if (!seasonModal || !seasonModal.open || (pointerDownInSeason && !force)) return;
      const season = sim.season;
      const inSeason = Boolean(season && season.active);
      const calendars = C.SEASON_CALENDARS || {};
      const previewCal = calendars[selectedSeasonType] || calendars.mixed || { name: 'Mixed', desc: 'Tracks cycle through 6 curated circuit & weather profiles with ATR wind-tunnel handicap scaling.', profiles: C.SEASON_PROFILES || [] };

      if (!inSeason) {
        const key = `inactive:${selectedSeasonType}`;
        if (!force && lastSeasonRenderKey === key) return;
        lastSeasonRenderKey = key;
        const previewProfiles = previewCal.profiles || [];
        seasonModalBody.innerHTML = `
          <div class="modal-actions-row">
            <div>
              <div style="font-weight:700;font-size:14px">6-Round Constructor &amp; Driver Championship</div>
              <div style="font-size:11.5px;color:var(--text-muted)">${previewCal.desc || 'Tracks cycle through 6 curated circuit &amp; weather profiles with ATR wind-tunnel handicap scaling.'}</div>
            </div>
            <div class="strip-group">
              ${renderSeasonTypeSelect(selectedSeasonType)}
              <button id="btnStartSeason" type="button" class="primary">🏆 Start Season</button>
            </div>
          </div>
          <div>
            <div class="modal-section-title">Season Calendar · ${previewCal.name}</div>
            <div class="round-pills">
              ${previewProfiles.map((p, idx) => `
                <div class="round-pill">
                  <strong>Round ${idx + 1}</strong>
                  <span>${p.name}</span>
                  <span style="color:var(--text-muted)">Bias: ${p.weatherBias}</span>
                </div>
              `).join('')}
            </div>
          </div>
        `;
        return;
      }

      const profiles = (Array.isArray(season.profiles) && season.profiles.length)
        ? season.profiles
        : ((calendars[season.seasonType] && calendars[season.seasonType].profiles) || C.SEASON_PROFILES || []);
      const roundNum = season.round ?? season.currentRound ?? 1;
      const totalRounds = season.totalRounds ?? profiles.length ?? 6;
      const completed = Boolean(season.completed);

      const stRes = callSimMethod(sim, ['getSeasonStandings']);
      let rows;
      if (stRes.called && Array.isArray(stRes.value)) {
        rows = stRes.value.map((r) => ({
          team: r.team || sim.teams[r.teamId] || C.TEAMS[r.teamId] || C.TEAMS[0],
          points: r.points ?? r.pts ?? 0,
          wins: r.wins ?? 0,
          atr: r.atrMult ?? r.atr ?? (season.atrMultipliers && season.atrMultipliers[r.team ? r.team.id : r.teamId]) ?? 1.0
        }));
      } else {
        const ptsMap = season.teamPoints || season.constructorPoints || season.points || [];
        const atrMap = season.atrMultipliers || season.atr || season.atrHandicaps || [];
        rows = sim.teams.map((t) => ({
          team: t,
          points: ptsMap[t.id] ?? t.seasonPoints ?? 0,
          wins: t.seasonWins ?? 0,
          atr: atrMap[t.id] ?? t.atrMult ?? 1.0
        })).sort((a, b) => b.points - a.points);
      }

      const key = `${season.seasonType || 'mixed'}:${selectedSeasonType}:${roundNum}:${completed}:${rows.map((r) => `${r.team.id}=${r.points}/${Number(r.atr).toFixed(2)}`).join(',')}`;
      if (!force && lastSeasonRenderKey === key) return;
      lastSeasonRenderKey = key;
      const formatLabel = season.seasonTypeName || (calendars[season.seasonType] && calendars[season.seasonType].name) || 'Championship';

      seasonModalBody.innerHTML = `
        <div class="modal-actions-row">
          <div>
            <div style="font-weight:800;font-size:14px">${formatLabel} · Round ${roundNum}/${totalRounds}${completed ? ' · FINAL' : ''}</div>
            <div style="font-size:11.5px;color:var(--text-muted)">${profiles[roundNum - 1] ? profiles[roundNum - 1].name : 'Championship Round'}</div>
          </div>
          <div class="strip-group">
            ${!completed ? `<button id="btnSeasonNextRound" type="button" class="primary">Next Round →</button>` : ''}
            ${renderSeasonTypeSelect(selectedSeasonType)}
            <button id="btnStartSeason" type="button">New Season</button>
          </div>
        </div>
        <div>
          <div class="modal-section-title">Calendar</div>
          <div class="round-pills">
            ${profiles.map((p, idx) => {
              const rIdx = idx + 1;
              const cls = rIdx < roundNum || completed ? 'done' : (rIdx === roundNum ? 'current' : '');
              return `
                <div class="round-pill ${cls}">
                  <strong>R${rIdx} ${rIdx === roundNum && !completed ? '●' : (rIdx < roundNum || completed ? '✓' : '')}</strong>
                  <span>${p.name}</span>
                  <span style="color:var(--text-muted)">${p.weatherBias}</span>
                </div>
              `;
            }).join('')}
          </div>
        </div>
        <div>
          <div class="modal-section-title">Constructor Standings &amp; ATR Handicap</div>
          <div class="standings-table">
            ${rows.map((r, idx) => {
              const atrRaw = Number(r.atr) || 1.0;
              const atrPct = atrRaw > 2 ? Math.round(atrRaw) : Math.round(atrRaw * 100);
              const barWidth = Math.max(10, Math.min(100, ((atrPct - 50) / 80) * 100));
              const barColor = atrPct >= 105 ? '#22c55e' : (atrPct <= 85 ? '#f59e0b' : '#38bdf8');
              return `
                <div class="standing-row">
                  <span style="color:var(--text-muted)">#${idx + 1}</span>
                  <span style="display:flex;align-items:center;gap:6px;font-weight:700">
                    <span class="team-swatch" style="background:${r.team.color}"></span>
                    <span>${r.team.name}</span>
                  </span>
                  <span style="text-align:right;font-weight:800;color:var(--text-strong)">${r.points} pts</span>
                  <div class="atr-wrap" title="ATR Wind-Tunnel &amp; R&amp;D Allocation">
                    <div style="display:flex;justify-content:space-between"><span>ATR</span><span>${atrPct}%</span></div>
                    <div class="atr-track"><div class="atr-fill" style="width:${barWidth.toFixed(0)}%;background:${barColor}"></div></div>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `;
    }

    function updatePitWallLiveStatus() {
      const box = document.getElementById('pitWallLiveStatus');
      if (!box || !pitWallModal || !pitWallModal.open || pointerDownInPitWall) return;
      const tid = pitWallUi.teamId;
      const setHtml = (html) => {
        if (box.lastHtml === html) return;
        box.lastHtml = html;
        box.innerHTML = html;
      };
      if (tid < 0 || !sim.teams[tid]) {
        setHtml('<div style="font-size:11.5px;color:var(--text-muted)">Spectator mode active — select a team above to issue live pit wall orders.</div>');
        return;
      }
      const team = sim.teams[tid];
      setHtml(`
        <div class="modal-grid-2">
          ${team.cars.map((c) => {
            if (!c) return '';
            const tirePct = Math.round((1 - c.tireWear) * 100);
            const fuelPct = Math.round(c.fuel * 100);
            const compName = C.COMPOUNDS[c.tireCompound] ? C.COMPOUNDS[c.tireCompound].short : 'M';
            const pending = c.boxThisLap || c.pitRequested ? ' · BOX NEXT' : '';
            return `
              <div class="modal-car-card">
                <div class="modal-car-head">
                  <span>${c.driverCode} · ${compName}</span>
                  <span>${c.status}${pending}</span>
                </div>
                <div>Tire: ${tirePct}% · Fuel: ${fuelPct}% · L${c.laps}</div>
                <button type="button" class="modal-focus-btn" data-box-car="${c.id}">Box ${c.driverCode} This Lap</button>
              </div>
            `;
          }).join('')}
        </div>
      `);
    }

    function renderPitWallModal() {
      if (!pitWallModal || !pitWallModal.open) return;
      if (typeof sim.playerTeamId === 'number' && sim.playerTeamId >= 0) {
        pitWallUi.teamId = sim.playerTeamId;
      }
      const tid = pitWallUi.teamId;
      const allDrivers = sim.getAllDrivers();
      const compounds = C.COMPOUNDS || [];
      const offered = new Set(sim.offeredDryCompounds || [1, 2, 3]);

      pitWallModalBody.innerHTML = `
        <div class="pitwall-box">
          <div class="pitwall-row">
            <label for="pitWallTeamSelect" style="font-weight:700">Adopted Team</label>
            <select id="pitWallTeamSelect" class="strip-select" style="min-width:210px">
              <option value="-1" ${tid < 0 ? 'selected' : ''}>Spectator / None</option>
              ${C.TEAMS.map((t) => `<option value="${t.id}" ${tid === t.id ? 'selected' : ''}>${t.short} · ${t.name}</option>`).join('')}
            </select>
          </div>
          <div id="pitWallLiveStatus"></div>
        </div>

        <div class="pitwall-box" ${tid < 0 ? 'style="opacity:0.55"' : ''}>
          <div class="modal-section-title" style="margin-bottom:2px">Live Race Strategy &amp; R&amp;D</div>
          <div class="pitwall-row">
            <div class="strip-group">
              <label for="pitWallCompoundSelect" class="strip-label">Next Tire</label>
              <select id="pitWallCompoundSelect" class="strip-select" ${tid < 0 ? 'disabled' : ''}>
                ${compounds.map((c) => {
                  const tag = c.isWet ? ' (Wet)' : (offered.has(c.id) ? ' ★' : '');
                  return `<option value="${c.id}" ${pitWallUi.compoundId === c.id ? 'selected' : ''}>${c.name} (${c.short})${tag}</option>`;
                }).join('')}
              </select>
            </div>
            <button id="btnBoxThisLap" type="button" class="primary" ${tid < 0 ? 'disabled' : ''}>📦 Box This Lap</button>
          </div>
          <div class="pitwall-row">
            <span class="strip-label">Pace Mode</span>
            <div class="pace-group">
              <button type="button" class="strip-btn pace-btn ${pitWallUi.paceMode === 'PUSH' ? 'active' : ''}" data-pace-mode="PUSH" ${tid < 0 ? 'disabled' : ''}>🔥 Push</button>
              <button type="button" class="strip-btn pace-btn ${pitWallUi.paceMode === 'BALANCED' ? 'active' : ''}" data-pace-mode="BALANCED" ${tid < 0 ? 'disabled' : ''}>⚖️ Balanced</button>
              <button type="button" class="strip-btn pace-btn ${pitWallUi.paceMode === 'CONSERVE' ? 'active' : ''}" data-pace-mode="CONSERVE" ${tid < 0 ? 'disabled' : ''}>🌿 Conserve</button>
            </div>
          </div>
          <div class="pitwall-row">
            <label for="pitWallRdSlider" class="strip-label">Team R&amp;D Mutation Mult</label>
            <div class="strip-group">
              <input id="pitWallRdSlider" type="range" min="0.5" max="2.0" step="0.1" value="${pitWallUi.rdMult.toFixed(1)}" ${tid < 0 ? 'disabled' : ''} />
              <span id="pitWallRdVal" style="font-family:var(--font-mono);font-weight:700;min-width:38px">${pitWallUi.rdMult.toFixed(1)}×</span>
            </div>
          </div>
        </div>

        <div class="pitwall-box">
          <div class="modal-section-title" style="margin-bottom:2px">Silly-Season Driver Transfer</div>
          <div class="pitwall-row">
            <select id="transferDriverASelect" class="strip-select" style="flex:1;min-width:150px">
              ${allDrivers.map(({ driver, team }) => `<option value="${driver.id}">${driver.code} · ${driver.name} (${team.short})</option>`).join('')}
            </select>
            <span style="color:var(--text-muted)">⇄</span>
            <select id="transferDriverBSelect" class="strip-select" style="flex:1;min-width:150px">
              ${allDrivers.map(({ driver, team }, i) => `<option value="${driver.id}" ${i === 2 ? 'selected' : ''}>${driver.code} · ${driver.name} (${team.short})</option>`).join('')}
            </select>
            <button id="btnExecuteTransfer" type="button">🔄 Silly-Season Driver Transfer</button>
          </div>
        </div>
      `;
      updatePitWallLiveStatus();
    }

    function getHofEntries() {
      const res = callSimMethod(sim, ['getHallOfFame']);
      if (res.called && Array.isArray(res.value)) return res.value;
      if (Array.isArray(sim.hallOfFame)) return sim.hallOfFame;
      try {
        const raw = localStorage.getItem(C.HOF_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
      } catch (_) {
        return [];
      }
    }

    let lastHoFRenderKey = '';
    function renderHoFModal(force = false) {
      if (!hofModal || !hofModal.open || (pointerDownInHoF && !force)) return;
      const entries = getHofEntries();
      const key = `${entries.length}:${hofStatusMsg}`;
      if (!force && lastHoFRenderKey === key) return;
      lastHoFRenderKey = key;

      const canArchive = typeof sim.archiveChampionToHoF === 'function' ||
        typeof sim.saveCurrentToHallOfFame === 'function' ||
        typeof sim.archiveLeaderToHoF === 'function';

      hofModalBody.innerHTML = `
        <div class="modal-actions-row">
          <div style="font-size:12px;color:var(--text-muted)">
            ${entries.length} archived champion genome${entries.length === 1 ? '' : 's'}
            ${hofStatusMsg ? `<span style="color:var(--status-run-text);margin-left:8px">${hofStatusMsg}</span>` : ''}
          </div>
          <div class="strip-group">
            ${canArchive ? '<button id="btnHofArchive" type="button">+ Archive Leader</button>' : ''}
            <button id="btnHofExport" type="button">Export JSON</button>
            <label class="file-btn" for="hofImportInput">
              Import JSON
              <input id="hofImportInput" class="sr-only" type="file" accept=".json,application/json" />
            </label>
          </div>
        </div>
        <div class="hof-list">
          ${entries.length === 0 ? `
            <div class="hof-card" style="justify-content:center;color:var(--text-muted);padding:18px">
              No champion genomes archived yet. Finish a 100-lap race or import a Hall of Fame JSON file.
            </div>
          ` : entries.map((entry, idx) => {
            const teamName = entry.teamName || (C.TEAMS[entry.teamId] ? C.TEAMS[entry.teamId].name : 'Champion');
            const color = entry.teamColor || (C.TEAMS[entry.teamId] ? C.TEAMS[entry.teamId].color : '#38bdf8');
            const driver = entry.driverName || entry.driverCode || '';
            const lapStr = typeof entry.bestLapSec === 'number' ? `Best Lap ${entry.bestLapSec.toFixed(2)}s` : '';
            const entryLaps = entry.targetCarLaps || entry.targetTeamLaps || C.TARGET_CAR_LAPS;
            const r100Str = typeof entry.finishSec === 'number' ? `${entryLaps}L ${entry.finishSec.toFixed(2)}s` : '';
            const trackStr = entry.trackLabel || (entry.trackSeed ? `Seed ${entry.trackSeed}` : '');
            const metaParts = [driver, lapStr, r100Str, trackStr].filter(Boolean).join(' · ');
            const entryId = entry.id !== undefined ? entry.id : idx;
            return `
              <div class="hof-card">
                <div class="hof-info">
                  <div style="display:flex;align-items:center;gap:6px;font-weight:700">
                    <span class="team-swatch" style="background:${color}"></span>
                    <span>${teamName}</span>
                  </div>
                  <div class="hof-meta">${metaParts || 'Champion Genome'}</div>
                </div>
                <div class="hof-clone-wrap">
                  <select class="strip-select hof-team-select" aria-label="Clone target team">
                    ${C.TEAMS.map((t) => `<option value="${t.id}" ${t.id === entry.teamId ? 'selected' : ''}>${t.short} · ${t.name}</option>`).join('')}
                  </select>
                  <button type="button" data-hof-clone="${idx}" data-hof-id="${entryId}">Clone to Team</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    }

    function renderActiveChart(force = false) {
      if (!evoCanvas) return;
      if (activeChartTab === 'evo') {
        if (force || lastEvoLen !== sim.evoHistory.length) {
          lastEvoLen = sim.evoHistory.length;
          if (typeof renderEvolutionGraph === 'function') {
            renderEvolutionGraph(evoCanvas, sim);
          }
        }
      } else if (activeChartTab === 'trace') {
        if (force || (sim.phase === 'RACE' && sim.simTick !== lastTraceRenderTick)) {
          lastTraceRenderTick = sim.simTick;
          const fn = typeof renderRaceTrace === 'function'
            ? renderRaceTrace
            : (global.NeuroRenderer && global.NeuroRenderer.renderRaceTrace);
          if (typeof fn === 'function') {
            fn(evoCanvas, sim);
          } else {
            drawChartPlaceholder(evoCanvas, 'Race Trace (live gap chart during Race)');
          }
        }
      } else if (activeChartTab === 'stream') {
        if (force || lastEvoLen !== sim.evoHistory.length) {
          lastEvoLen = sim.evoHistory.length;
          const fn = typeof renderLineageStreamgraph === 'function'
            ? renderLineageStreamgraph
            : (global.NeuroRenderer && global.NeuroRenderer.renderLineageStreamgraph);
          if (typeof fn === 'function') {
            fn(evoCanvas, sim);
          } else {
            drawChartPlaceholder(evoCanvas, 'Lineage Streamgraph (generations view)');
          }
        }
      }
    }

    function renderTeamModal(standings) {
      if (selectedModalTeamId === null || !teamDetailModal.open || pointerDownInModal) return;
      const rankIdx = standings.findIndex((r) => r.team.id === selectedModalTeamId);
      const row = rankIdx >= 0 ? standings[rankIdx] : null;
      if (!row) return;
      const t = row.team;
      const champ = t.pool[0];
      const sg = champ ? champ.setupGenes : null;

      const targetLaps = sim.targetCarLaps || C.TARGET_CAR_LAPS;
      modalTeamSwatch.style.background = t.color;
      modalTeamName.textContent = `#${rankIdx + 1} ${t.name} (${row.totalLaps} Laps)`;

      const renderCarDetail = (c) => {
        if (!c) return '';
        const csg = c.genome.setupGenes;
        const tirePct = Math.round((1 - c.tireWear) * 100);
        const fuelPct = Math.round(c.fuel * 100);
        const rawSt = c.status === 'FIN' ? 'FIN' : c.status;
        const stLabel = c.status === 'PIT'
          ? (c.pitIsPenalty ? `PEN ${c.pitRemainingSec.toFixed(1)}s` : `PIT ${c.pitRemainingSec.toFixed(0)}s`)
          : (c.driveThroughPending ? `${rawSt} (PEN)` : rawSt);
        const bestStr = c.bestLapSec !== null ? `${c.bestLapSec.toFixed(2)}s` : '—';
        const compObj = C.COMPOUNDS[c.tireCompound] || C.COMPOUNDS[2];
        const dryUsedNames = Array.from(c.dryCompoundsUsed || []).map((id) => C.COMPOUNDS[id].short).join(', ') || '—';
        const dLabel = c.driver ? `${c.driver.name} (${c.driver.personality})` : `Car #${c.carIdx + 1}`;
        return `
          <div class="modal-car-card">
            <div class="modal-car-head">
              <span>${c.driverCode} · ${compObj.name}</span>
              <span>${stLabel}</span>
            </div>
            <div style="color:var(--text-muted);font-size:10.5px">${dLabel}</div>
            <div>Laps: ${c.laps} · Best: ${bestStr}</div>
            <div>Tire: ${tirePct}% · Fuel: ${fuelPct}% · Dry Used: ${dryUsedNames}</div>
            <div>Setup: W${Math.round(csg.wingTrim * 100)} · M${Math.round(csg.engineMap * 100)} · PitT ${Math.round(csg.pitTireThreshold * 100)}% · PitF ${Math.round(csg.pitFuelThreshold * 100)}%</div>
            <div>Collisions: ${c.carCollisions} · Penalties: ${c.penaltiesServed}</div>
            <button type="button" class="modal-focus-btn" data-focus-car="${c.id}">Focus ${c.driverCode} Telemetry</button>
          </div>
        `;
      };

      const bestLapStr = t.bestSingleLapSec !== null ? `${t.bestSingleLapSec.toFixed(2)}s` : '—';
      const best100Str = t.best100LapSec !== null ? `${t.best100LapSec.toFixed(1)}s` : '—';

      const gaStat = sim.gaStats && sim.gaStats[t.id] ? sim.gaStats[t.id] : null;
      let gaDiagHtml = '';
      if (gaStat) {
        const hist = Array.isArray(gaStat.history) ? gaStat.history : [];
        const buildSpark = (vals, color, maxVal) => {
          if (vals.length < 2) return '';
          const w = 160;
          const h = 28;
          const pts = vals.map((v, i) => {
            const x = (i / Math.max(1, vals.length - 1)) * w;
            const y = h - 2 - Math.max(0, Math.min(1, v / maxVal)) * (h - 4);
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          }).join(' ');
          return `<polyline fill="none" stroke="${color}" stroke-width="1.6" points="${pts}" />`;
        };
        const crashLine = buildSpark(hist.map((p) => p.crashRate), '#f87171', 1.0);
        const divLine = buildSpark(hist.map((p) => p.diversity), '#38bdf8', 0.5);
        gaDiagHtml = `
        <div>
          <div class="modal-section-title">GA Diagnostics (Crash Rate &amp; Pool Diversity)</div>
          <div class="modal-grid">
            <div class="modal-stat"><span class="modal-stat-label">Evaluations</span><span class="modal-stat-val">${gaStat.evals}</span></div>
            <div class="modal-stat"><span class="modal-stat-label">Crash Rate</span><span class="modal-stat-val" style="color:#f87171">${Math.round(gaStat.crashRate * 100)}%</span></div>
            <div class="modal-stat"><span class="modal-stat-label">Diversity</span><span class="modal-stat-val" style="color:#38bdf8">${gaStat.diversity.toFixed(3)}</span></div>
          </div>
          ${hist.length >= 2 ? `<svg viewBox="0 0 160 28" style="width:100%;height:32px;margin-top:6px;background:rgba(15,23,42,0.45);border-radius:4px">${crashLine}${divLine}</svg>` : ''}
        </div>`;
      }

      modalTeamBody.innerHTML = `
        <div>
          <div class="modal-section-title">Performance &amp; Inherent Team Traits</div>
          <div class="modal-grid">
            <div class="modal-stat"><span class="modal-stat-label">Best Single Lap</span><span class="modal-stat-val">${bestLapStr}</span></div>
            <div class="modal-stat"><span class="modal-stat-label">Best ${targetLaps}L</span><span class="modal-stat-val">${best100Str}</span></div>
            <div class="modal-stat"><span class="modal-stat-label">Gene Pool</span><span class="modal-stat-val">${t.pool.length} genomes</span></div>
            <div class="modal-stat"><span class="modal-stat-label">Engine Trait</span><span class="modal-stat-val">×${t.traits.engine.toFixed(3)}</span></div>
            <div class="modal-stat"><span class="modal-stat-label">Aero Trait</span><span class="modal-stat-val">×${t.traits.aero.toFixed(3)}</span></div>
            <div class="modal-stat"><span class="modal-stat-label">Tire Sens.</span><span class="modal-stat-val">×${t.traits.tireSens.toFixed(3)}</span></div>
          </div>
        </div>
        ${gaDiagHtml}
        ${sg ? `
        <div>
          <div class="modal-section-title">Champion Evolved Setup &amp; Pit Strategy</div>
          <div class="modal-grid">
            <div class="modal-stat"><span class="modal-stat-label">Tire Compound</span><span class="modal-stat-val">${C.COMPOUNDS[sg.tireCompound].name}</span></div>
            <div class="modal-stat"><span class="modal-stat-label">Wing Trim</span><span class="modal-stat-val">${Math.round(sg.wingTrim * 100)}%</span></div>
            <div class="modal-stat"><span class="modal-stat-label">Engine Map</span><span class="modal-stat-val">${Math.round(sg.engineMap * 100)}%</span></div>
            <div class="modal-stat"><span class="modal-stat-label">Start / Refuel</span><span class="modal-stat-val">${Math.round(sg.startFuelRatio * 100)}% / ${Math.round(sg.refuelTarget * 100)}%</span></div>
            <div class="modal-stat"><span class="modal-stat-label">Pit Tire Wear</span><span class="modal-stat-val">${Math.round(sg.pitTireThreshold * 100)}%</span></div>
            <div class="modal-stat"><span class="modal-stat-label">Pit Fuel Floor</span><span class="modal-stat-val">${Math.round(sg.pitFuelThreshold * 100)}%</span></div>
          </div>
        </div>` : ''}
        <div>
          <div class="modal-section-title">Live Cars &amp; Penalties</div>
          <div class="modal-grid-2">
            ${renderCarDetail(t.cars[0])}
            ${renderCarDetail(t.cars[1])}
          </div>
        </div>
      `;
    }

    function updateUI() {
      const targetLaps = sim.targetCarLaps || C.TARGET_CAR_LAPS;
      if (dirLapsInput && document.activeElement !== dirLapsInput) {
        dirLapsInput.value = targetLaps;
      }
      const standings = sim.getTeamStandings();
      let maxCarLaps = 0;
      for (const c of sim.cars) {
        if (c.laps > maxCarLaps) maxCarLaps = c.laps;
      }
      const leaderLaps = Math.min(targetLaps, maxCarLaps);
      const lapsRemaining = Math.max(0, targetLaps - leaderLaps);

      if (targetLapsHeader) {
        targetLapsHeader.textContent = sim.phase === 'RACE'
          ? `${leaderLaps}/${targetLaps} Laps (${lapsRemaining} Left)`
          : `${targetLaps}-Lap Target`;
      }
      if (raceLapCountdown) {
        const isRace = sim.phase === 'RACE';
        raceLapCountdown.classList.toggle('visible', isRace);
        if (isRace) {
          const pct = Math.max(0, Math.min(100, Math.round((leaderLaps / Math.max(1, targetLaps)) * 100)));
          raceLapCountdown.classList.toggle('warning', lapsRemaining > 3 && lapsRemaining <= 10 && !sim.raceEnded);
          raceLapCountdown.classList.toggle('final', lapsRemaining <= 3 && !sim.raceEnded);
          if (raceLapProgress) raceLapProgress.textContent = `LAP ${leaderLaps} / ${targetLaps}`;
          if (raceLapPct) raceLapPct.textContent = `${pct}%`;
          if (raceLapRemaining) {
            if (sim.raceEnded || lapsRemaining === 0) {
              raceLapRemaining.textContent = 'CHECKERED FLAG';
            } else if (lapsRemaining === 1) {
              raceLapRemaining.textContent = 'FINAL LAP!';
            } else {
              raceLapRemaining.textContent = `${lapsRemaining} TO GO`;
            }
          }
          if (raceLapFill) raceLapFill.style.width = `${pct}%`;
        }
      }
      if (trackPresetSelect && document.activeElement !== trackPresetSelect && sim.track && sim.track.presetId) {
        if (trackPresetSelect.value !== sim.track.presetId) {
          trackPresetSelect.value = sim.track.presetId;
        }
      }

      // Sync transport button if simulation auto-paused (e.g. race winner declared)
      const nextLabel = sim.season && sim.season.active && !sim.season.completed ? 'Next Round' : 'Next Race';
      btnStartPause.textContent = sim.running ? 'Pause' : (sim.raceEnded ? nextLabel : 'Start');
      liveDot.classList.toggle('live', sim.running);

      // Top broadcast bar
      if (sim.phase === 'PRACTICE_1') {
        phasePill.className = 'phase-pill qualifying';
        phasePill.textContent = `PRACTICE 1 ${formatMMSS(sim.sessionRemainingSec)}`;
        genLabel.textContent = `P1 Gen ${sim.practiceGen}`;
        btnSkipQuali.style.display = '';
        btnSkipQuali.textContent = 'Skip to P2';
      } else if (sim.phase === 'PRACTICE_2') {
        phasePill.className = 'phase-pill qualifying';
        phasePill.textContent = `PRACTICE 2 ${formatMMSS(sim.sessionRemainingSec)}`;
        genLabel.textContent = `P2 Gen ${sim.practiceGen}`;
        btnSkipQuali.style.display = '';
        btnSkipQuali.textContent = 'Skip to Quali';
      } else if (sim.phase === 'QUALI_Q1') {
        phasePill.className = 'phase-pill qualifying';
        phasePill.textContent = `Q1 ${formatMMSS(sim.sessionRemainingSec)}`;
        genLabel.textContent = 'Q1 (12→8)';
        btnSkipQuali.style.display = '';
        btnSkipQuali.textContent = 'Skip to Q2';
      } else if (sim.phase === 'QUALI_Q2') {
        phasePill.className = 'phase-pill qualifying';
        phasePill.textContent = `Q2 ${formatMMSS(sim.sessionRemainingSec)}`;
        genLabel.textContent = 'Q2 (8→4)';
        btnSkipQuali.style.display = '';
        btnSkipQuali.textContent = 'Skip to Q3';
      } else if (sim.phase === 'QUALI_Q3') {
        phasePill.className = 'phase-pill qualifying';
        phasePill.textContent = `Q3 ${formatMMSS(sim.sessionRemainingSec)}`;
        genLabel.textContent = 'Q3 (Pole)';
        btnSkipQuali.style.display = '';
        btnSkipQuali.textContent = 'Skip to Race';
      } else if (sim.phase === 'QUALIFYING') {
        phasePill.className = 'phase-pill qualifying';
        phasePill.textContent = `QUALIFYING ${formatMMSS(sim.sessionRemainingSec)}`;
        genLabel.textContent = 'Quali Race';
        btnSkipQuali.style.display = '';
        btnSkipQuali.textContent = 'Skip to Race';
      } else {
        phasePill.className = 'phase-pill race';
        if (sim.raceEnded || lapsRemaining === 0) {
          phasePill.textContent = `${targetLaps}-LAP RACE · FINISHED`;
        } else if (lapsRemaining === 1) {
          phasePill.textContent = 'RACE · FINAL LAP!';
        } else {
          phasePill.textContent = `RACE · ${lapsRemaining} LAPS LEFT`;
        }
        genLabel.textContent = `Race ${sim.raceGen}`;
        btnSkipQuali.style.display = 'none';
      }

      if (btnGhostToggle && typeof renderer.showGhost === 'boolean') {
        showGhost = renderer.showGhost;
        btnGhostToggle.textContent = showGhost ? 'Ghost: On' : 'Ghost: Off';
        btnGhostToggle.classList.toggle('active-speed', showGhost);
      }
      if (btnPitWall) {
        const adopted = typeof sim.playerTeamId === 'number' && sim.playerTeamId >= 0
          ? sim.playerTeamId
          : pitWallUi.teamId;
        btnPitWall.classList.toggle('active-speed', adopted >= 0);
      }
      if (btnDirDecree) {
        const activeDecree = sim.activeDecree || sim.raceDecree || null;
        if (activeDecree && activeDecree !== 'RESET') {
          btnDirDecree.textContent = `📜 ${activeDecree}`;
          btnDirDecree.classList.add('active-decree');
        } else {
          btnDirDecree.textContent = '📜 Decree';
          btnDirDecree.classList.remove('active-decree');
        }
      }
      if (predStreakLabel) {
        const streak = sim.predictionStreak ?? sim.predStreak ?? (sim.prediction && sim.prediction.streak) ?? 0;
        predStreakLabel.textContent = `Streak: ${streak}`;
      }
      if (predTeamSelect && document.activeElement !== predTeamSelect) {
        const predId = sim.predictedTeamId ?? (sim.prediction && sim.prediction.teamId);
        const want = predId === null || predId === undefined ? '' : String(predId);
        if (predTeamSelect.value !== want) predTeamSelect.value = want;
      }
      if (btnAutoDirector) {
        const on = Boolean(sim.autoDirector);
        btnAutoDirector.classList.toggle('active-speed', on);
        btnAutoDirector.textContent = on ? 'Director: On' : 'Director: Off';
      }
      if (parcFermeChip) {
        if (sim.parcFermeLocked) {
          parcFermeChip.style.display = '';
          parcFermeChip.textContent = '🔒 Parc Fermé';
        } else {
          parcFermeChip.style.display = 'none';
        }
      }
      if (battleForecastPill) {
        const bf = sim.battleForecast;
        if (bf) {
          let text;
          if (typeof bf === 'string') {
            text = bf;
          } else if (bf.text) {
            text = bf.text;
          } else {
            const codeA = bf.attackerCode || bf.attacker || bf.chaserCode || bf.carA || bf.a || '—';
            const codeB = bf.defenderCode || bf.defender || bf.leaderCode || bf.carB || bf.b || '—';
            const gap = typeof bf.gapSec === 'number' ? bf.gapSec : (typeof bf.gap === 'number' ? bf.gap : 0);
            const rawProb = typeof bf.overtakeProb === 'number' ? bf.overtakeProb
              : (typeof bf.prob === 'number' ? bf.prob
              : (typeof bf.overtakePct === 'number' ? bf.overtakePct : 0));
            const pct = rawProb <= 1 ? Math.round(rawProb * 100) : Math.round(rawProb);
            text = `⚔️ ${codeA} vs ${codeB} · ${gap.toFixed(2)}s · Overtake ${pct}%`;
          }
          battleForecastPill.style.display = '';
          battleForecastPill.textContent = text;
        } else {
          battleForecastPill.style.display = 'none';
        }
      }

      const w = sim.getWeatherObj();
      const wetPct = Math.round(sim.wetness * 100);
      weatherLabel.textContent = wetPct > 5 ? `${w.icon} ${w.label} ${w.tempC}°C (${wetPct}%)` : `${w.icon} ${w.label} ${w.tempC}°C`;
      if (radarChip && radarLabel) {
        if (sim.weatherForecast && C.WEATHER_TYPES[sim.weatherForecast.nextWeather]) {
          const nw = C.WEATHER_TYPES[sim.weatherForecast.nextWeather];
          radarChip.style.display = '';
          radarLabel.textContent = `${nw.icon} ${nw.label} in ${Math.ceil(sim.weatherForecast.etaSec)}s`;
        } else {
          radarChip.style.display = 'none';
        }
      }
      if (scChip && scLabel) {
        if (sim.safetyCarState && sim.safetyCarState !== 'NONE') {
          scChip.style.display = '';
          scLabel.textContent = sim.safetyCarState === 'SC' ? '⚠️ SAFETY CAR' : '⚠️ VSC';
        } else {
          scChip.style.display = 'none';
        }
      }
      const gripBonusPct = Math.round((sim.getTrackGripMult() - 1) * 100);
      trackGripLabel.textContent = `${gripBonusPct >= 0 ? '+' : ''}${gripBonusPct}%`;
      tireAllocLabel.textContent = sim.offeredDryCompounds.map((id) => C.COMPOUNDS[id].short).join('·');

      const activeCount = sim.cars.filter((c) => c.status === 'RUN' || c.status === 'PIT').length;
      aliveLabel.textContent = `${activeCount}/12`;
      simTimeLabel.textContent = `${(sim.simTick / 60).toFixed(1)}s`;
      const trackDesc = `${sim.track.presetName || sim.track.label} (${sim.track.direction}${sim.track.maxBankingDeg > 0 ? `, ${Math.round(sim.track.maxBankingDeg)}°` : ''})`;
      trackMetaLabel.textContent = trackDesc;
      trackMetaLabel.title = trackDesc;

      leaderLabel.textContent = standings[0] ? standings[0].team.short : '—';

      if (sim.bannerText) {
        winnerBanner.textContent = sim.bannerText;
        winnerBanner.classList.add('visible');
      } else {
        winnerBanner.classList.remove('visible');
      }

      const lapRec = sim.allTimeBestLap ? `Best Lap: ${sim.allTimeBestLap.teamName} (${sim.allTimeBestLap.sec.toFixed(2)}s)` : 'Best Lap: —';
      const r100Rec = sim.allTimeBest100 ? ` · Best ${targetLaps}L: ${sim.allTimeBest100.teamName} (${sim.allTimeBest100.sec.toFixed(2)}s)` : '';
      bestRecordLabel.textContent = `${lapRec}${r100Rec}`;

      // Ticker
      tickerList.innerHTML = sim.tickerEvents.slice(0, 6).map((ev) => `
        <div class="ticker-item">
          <span class="ticker-time">${ev.timeStr}</span>
          <span class="ticker-dot" style="background:${ev.color}"></span>
          <span>${ev.text}</span>
        </div>
      `).join('');

      // Team Strategy & Leaderboard (skip DOM replacement while pointer is pressed so clicks never drop)
      const focused = sim.getFocusedCar();
      const topRivalry = typeof sim.getTopRivalry === 'function' ? sim.getTopRivalry() : null;
      if (!pointerDownInList) {
        teamList.innerHTML = standings.map((row, idx) => {
        const t = row.team;
        const isRival = topRivalry && (topRivalry.teamA === t.id || topRivalry.teamB === t.id);
        const rivalBadge = isRival ? '<span class="rival-badge" title="Active Team Rivalry">🔥 RIVAL</span>' : '';
        const c0 = t.cars[0];
        const c1 = t.cars[1];
        const champSetup = t.pool[0] ? formatSetupBadge(t.pool[0].setupGenes) : '—';
        const bestLapStr = t.bestSingleLapSec !== null ? `${t.bestSingleLapSec.toFixed(2)}s` : '—';
        const best100Str = t.best100LapSec !== null ? `${t.best100LapSec.toFixed(1)}s` : '—';

        const renderCarMini = (c) => {
          if (!c) return '';
          const tirePct = Math.round((1 - c.tireWear) * 100);
          const fuelPct = Math.round(c.fuel * 100);
          const isOut = c.status === 'OUT';
          const isPenStatus = (c.status === 'PIT' && c.pitIsPenalty) || c.driveThroughPending;
          const stClass = isPenStatus ? 'status-PEN' : (c.status === 'FIN' ? 'status-FIN' : (isOut ? 'status-OUT status-MECH' : `status-${c.status}`));
          const stText = c.status === 'PIT'
            ? (c.pitIsPenalty ? `PEN ${c.pitRemainingSec.toFixed(0)}s` : `PIT ${c.pitRemainingSec.toFixed(0)}s`)
            : (c.driveThroughPending ? 'PEN' : (c.status === 'FIN' ? 'FIN' : (c.lapsDown > 0 ? `+${c.lapsDown}L` : c.status)));
          const isFoc = focused && focused.id === c.id;
          const lapInfo = c.bestLapSec !== null ? `L${c.laps} (${c.bestLapSec.toFixed(1)}s)` : `L${c.laps}`;
          const tCamDot = c.carIdx === 1
            ? '<span title="Driver #2 (F1 Yellow T-Cam)" style="display:inline-block;width:7px;height:7px;border-radius:2px;background:#facc15;border:1px solid #0b0f17;vertical-align:middle;margin-right:3px"></span>'
            : '<span title="Driver #1 (F1 Black T-Cam)" style="display:inline-block;width:7px;height:7px;border-radius:2px;background:#0b0f17;border:1px solid #e2e8f0;vertical-align:middle;margin-right:3px"></span>';
          const compShort = C.COMPOUNDS[c.tireCompound] ? C.COMPOUNDS[c.tireCompound].short : 'M';
          return `
            <div class="car-mini ${isFoc ? 'focused' : ''}${isOut ? ' car-out' : ''}" data-car-id="${c.id}"${isOut ? ' style="opacity:0.42;filter:grayscale(0.6)"' : ''}>
              <div class="car-mini-head">
                <span class="car-mini-info" title="${c.driverCode} ${compShort} · ${lapInfo}">${tCamDot}${c.driverCode} ${compShort} · ${lapInfo}</span>
                <span class="status-tag ${stClass}">${stText}</span>
              </div>
              <div class="mini-bars">
                <div class="bar-track" title="Tire ${tirePct}%"><div class="bar-fill-tire" style="width:${tirePct}%;background:${tirePct > 35 ? '#22c55e' : '#ef4444'}"></div></div>
                <div class="bar-track" title="Fuel ${fuelPct}%"><div class="bar-fill-fuel" style="width:${fuelPct}%"></div></div>
              </div>
            </div>
          `;
        };

        return `
          <div class="team-card" data-team-id="${t.id}" title="Click to focus ${t.name} telemetry">
            <div class="team-card-top">
              <div class="team-id">
                <span class="team-rank">${idx + 1}</span>
                <span class="team-swatch" style="background:${t.color}"></span>
                <span class="team-name">${t.name}${rivalBadge}</span>
                <button type="button" class="team-detail-btn" data-detail-team="${t.id}" title="View ${t.name} setup &amp; strategy">Details</button>
              </div>
              <span class="team-laps">${row.totalLaps}/${targetLaps}</span>
            </div>
            <div class="team-meta">
              <span class="team-meta-laps" title="Lap ${bestLapStr} · ${targetLaps}L ${best100Str}">Lap ${bestLapStr} · ${targetLaps}L ${best100Str}</span>
              ${renderTeamTrend(sim.evoHistory, sim.phase, t.id, t.color)}
              <span class="setup-badge">${champSetup}</span>
            </div>
            <div class="team-cars">
              ${renderCarMini(c0)}
              ${renderCarMini(c1)}
            </div>
          </div>
        `;
      }).join('');
      }

      renderTeamModal(standings);
      renderDriversModal();
      renderSeasonModal(false);
      updatePitWallLiveStatus();
      renderHoFModal(false);
      renderPodium();

      // Live Brain & Telemetry
      if (focused) {
        const mode = sim.focusedCarId === null ? 'Auto' : 'Locked';
        const dName = focused.driver ? `${focused.driver.name} (${focused.driver.personality})` : `${focused.teamName} #${focused.carIdx + 1}`;
        focusedCarLabel.textContent = `${dName} · ${mode}`;
        focusedCarLabel.title = focusedCarLabel.textContent;
        const sg = focused.genome.setupGenes;
        const compObj = C.COMPOUNDS[focused.tireCompound] || C.COMPOUNDS[2];
        teleSetup.textContent = `${compObj.short} W${Math.round(sg.wingTrim * 100)} M${Math.round(sg.engineMap * 100)}`;
        teleSetup.title = `${compObj.name} · Wing ${Math.round(sg.wingTrim * 100)}% · Map ${Math.round(sg.engineMap * 100)}%`;
        teleSpeed.textContent = `${Math.round(focused.speed)} px/s`;
        teleSteerVal.textContent = focused.steer.toFixed(2);
        teleSteerBar.style.width = `${((focused.steer + 1) * 50).toFixed(0)}%`;
        teleThrottleVal.textContent = focused.throttle.toFixed(2);
        teleThrottleBar.style.width = `${((focused.throttle + 1) * 50).toFixed(0)}%`;
        const tirePct = Math.round((1 - focused.tireWear) * 100);
        const fuelPct = Math.round(focused.fuel * 100);
        const tempStr = typeof focused.tireTempC === 'number' ? ` · ${Math.round(focused.tireTempC)}°C` : '';
        const grainFlag = (focused.graining || 0) > 0.25;
        const blistFlag = (focused.blistering || 0) > 0.25;
        const grainTag = grainFlag ? ' ❄️' : '';
        const blistTag = blistFlag ? ' 🔥' : '';
        teleTireVal.textContent = `${tirePct}%${tempStr}${grainTag}${blistTag}`;
        teleTireVal.title = `${tirePct}%${tempStr}${grainFlag ? ' · Graining' : ''}${blistFlag ? ' · Blistering' : ''}`;
        teleTireBar.style.width = `${tirePct}%`;
        teleFuelVal.textContent = `${fuelPct}%`;
        teleFuelBar.style.width = `${fuelPct}%`;
        teleSlipVal.textContent = `${Math.round(focused.slipRatio * 100)}%`;
        if (teleDmgVal) {
          teleDmgVal.textContent = `${Math.round((focused.damage || 0) * 100)}%`;
        }
        if (teleBankRow && teleBankVal) {
          if (sim.track && sim.track.maxBankingDeg > 0) {
            teleBankRow.style.display = '';
            teleBankVal.textContent = `${Math.round(focused.currentBankDeg || 0)}°`;
          } else {
            teleBankRow.style.display = 'none';
          }
        }
        if (teleConfidenceVal) {
          teleConfidenceVal.textContent = typeof focused.confidence === 'number'
            ? `${Math.round(focused.confidence * 100)}%`
            : '—';
        }
        if (teleErsVal && teleErsBar) {
          const ersPct = Math.round((focused.ersEnergy || 0) * 100);
          const aeroShort = focused.aeroMode === 'X' ? 'X' : 'Z';
          const aeroLong = focused.aeroMode === 'X' ? 'X-MODE' : 'Z-MODE';
          teleErsVal.textContent = `${ersPct}% · ${aeroShort}${focused.boostActive ? ' ⚡' : ''}`;
          teleErsVal.title = `ERS ${ersPct}% · ${aeroLong}${focused.boostActive ? ' (Boost Active)' : ''}`;
          teleErsBar.style.width = `${ersPct}%`;
          teleErsBar.style.background = focused.boostActive ? '#22d3ee' : '#38bdf8';
        }
        renderNNDiagram(nnCanvas, focused);
      }

      renderActiveChart(false);
    }

    // Main 60 Hz fixed-timestep loop
    let lastTime = performance.now();
    let accumulator = 0;

    function frame(now) {
      const dtWall = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;

      if (sim.running) {
        sim.stepWallClock(dtWall);
        accumulator += dtWall * sim.speedMult;
        // Cap steps per frame to avoid spiral of death at 16x
        let steps = 0;
        const maxSteps = 20;
        while (accumulator >= C.DT && steps < maxSteps) {
          sim.stepTick();
          accumulator -= C.DT;
          steps++;
        }
        if (steps >= maxSteps) accumulator = 0;
      }

      renderer.render(sim);
      engineAudio.update(sim, sim.getFocusedCar());

      uiFrameCounter++;
      if (sim.running && uiFrameCounter % 4 === 0) {
        updateUI();
      } else if (sim.raceEnded && btnStartPause.textContent !== 'Next Race' && btnStartPause.textContent !== 'Next Round') {
        updateUI();
      }

      requestAnimationFrame(frame);
    }

    updateUI();
    requestAnimationFrame(frame);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
})(typeof window !== 'undefined' ? window : globalThis);
