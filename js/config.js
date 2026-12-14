// ============================================================================
// Configuration: Teams, Calibrated Physics (§9b), NN/GA Defaults
// ============================================================================
(function (global) {
  'use strict';

  const SEASON_CALENDARS = {
    mixed: {
      id: 'mixed',
      name: 'Mixed (Road & Oval)',
      desc: '6-round mix of technical road courses, banked ovals & tri-ovals, and a classic finale.',
      profiles: [
        { name: 'Sierra Corkscrew Technical', weatherBias: 'DRY',  seedSalt: 101, presetId: 'sierra_corkscrew' },
        { name: 'Superspeedway Tri-Oval',     weatherBias: 'DRY',  seedSalt: 202, presetId: 'tri_oval_high' },
        { name: 'Pinecrest Park Fast Flow',   weatherBias: 'WET',  seedSalt: 303, presetId: 'pinecrest_park' },
        { name: 'Asymmetric Tri-Oval',        weatherBias: 'COOL', seedSalt: 404, presetId: 'tri_oval_asymmetric' },
        { name: 'Technical GP S-Circuit',     weatherBias: 'HOT',  seedSalt: 505, presetId: 'technical_gp' },
        { name: 'Classic Finale',             weatherBias: 'WET',  seedSalt: 606, presetId: 'classic' }
      ]
    },
    road: {
      id: 'road',
      name: 'All-Road',
      desc: '6-round road-course championship across technical hairpins, sweeping Esses, and procedural circuits.',
      profiles: [
        { name: 'Sierra Corkscrew Technical', weatherBias: 'DRY',  seedSalt: 101, presetId: 'sierra_corkscrew' },
        { name: 'Pinecrest Park Fast Flow',   weatherBias: 'WET',  seedSalt: 303, presetId: 'pinecrest_park' },
        { name: 'Technical GP S-Circuit',     weatherBias: 'HOT',  seedSalt: 505, presetId: 'technical_gp' },
        { name: 'Redwood Valley Road',        weatherBias: 'COOL', seedSalt: 707, presetId: 'procedural_road' },
        { name: 'Coastal Ridge Road',         weatherBias: 'WET',  seedSalt: 808, presetId: 'procedural_road' },
        { name: 'Grand Finale Road GP',       weatherBias: 'DRY',  seedSalt: 909, presetId: 'procedural_road' }
      ]
    },
    oval: {
      id: 'oval',
      name: 'All-Oval / Tri-Oval',
      desc: '6-round banked oval & tri-oval championship from short bullrings to 32° superspeedways.',
      profiles: [
        { name: 'Short Oval Bullring',        weatherBias: 'DRY',  seedSalt: 111, presetId: 'oval_short' },
        { name: 'Intermediate D-Oval',        weatherBias: 'HOT',  seedSalt: 222, presetId: 'oval_medium' },
        { name: 'Superspeedway Tri-Oval',     weatherBias: 'DRY',  seedSalt: 333, presetId: 'tri_oval_high' },
        { name: 'Asymmetric Tri-Oval',        weatherBias: 'COOL', seedSalt: 444, presetId: 'tri_oval_asymmetric' },
        { name: 'Heartland Procedural Oval',  weatherBias: 'DRY',  seedSalt: 555, presetId: 'procedural_oval' },
        { name: 'Tri-Oval Championship Finale', weatherBias: 'HOT', seedSalt: 666, presetId: 'procedural_oval' }
      ]
    }
  };

  const CONFIG = {
    CANVAS_WIDTH: 960,
    CANVAS_HEIGHT: 640,
    DT: 1 / 60,

    // Easily-editable team definitions (6 teams × 2 cars = 12 cars)
    TEAMS: [
      { id: 0, name: 'Crimson Comets',  color: '#ef4444', accent: '#fca5a5', short: 'COM' },
      { id: 1, name: 'Azure Arrows',    color: '#3b82f6', accent: '#93c5fd', short: 'ARR' },
      { id: 2, name: 'Emerald Engines', color: '#22c55e', accent: '#86efac', short: 'ENG' },
      { id: 3, name: 'Solar Flares',    color: '#eab308', accent: '#fde047', short: 'FLA' },
      { id: 4, name: 'Violet Vipers',   color: '#d946ef', accent: '#f0abfc', short: 'VIP' },
      { id: 5, name: 'Turbo Tide',      color: '#06b6d4', accent: '#67e8f9', short: 'TID' }
    ],

    // Car & Collision geometry
    CAR_RADIUS: 7,
    CAR_LENGTH: 15,
    CAR_WIDTH: 8.5,
    LAUNCH_CONTROL_TICKS: 45, // 0.75s at 60 Hz

    // Calibrated Physics (§9b)
    BASE_MAX_SPEED: 260,      // px/s
    BASE_ACCEL: 220,          // px/s^2
    BRAKE_DECEL: 360,         // px/s^2
    ROLLING_DRAG: 0.25,       // /s
    COAST_RESIST: 18,         // px/s^2
    DRY_COAST_RESIST: 55,     // px/s^2 when fuel === 0
    DRY_MECH_SPEED: 15,       // px/s threshold to retire DRY
    BASE_LAT_GRIP: 345,       // calibrated for ~0.80 * BASE_MAX_SPEED lap times
    MAX_STEER_RATE: 2.9,      // rad/s
    YAW_TAU: 0.06,            // yaw smoothing time constant (s)
    SLIP_SPEED_BLEED: 1.5,    // slip-induced speed bleed (/s)
    MAX_BONUS_STACK: 1.10,    // cap on combined slipstream * X-mode * ERS speed bonus
    TIRE_BASE_LIFE_LAPS: 29.5,
    SKID_SLIP_THRESHOLD: 0.08,
    SKID_BRAKE_THRESHOLD: -0.5,

    // Tire compounds: 0=Super Soft, 1=Soft, 2=Medium, 3=Hard, 4=Wet
    COMPOUNDS: [
      { id: 0, name: 'Super Soft', short: 'SS', color: '#ec4899', gripMult: 1.22, wearMult: 1.85, isWet: false, optMinC: 82, optMaxC: 102 },
      { id: 1, name: 'Soft',       short: 'S',  color: '#ef4444', gripMult: 1.14, wearMult: 1.45, isWet: false, optMinC: 86, optMaxC: 106 },
      { id: 2, name: 'Medium',     short: 'M',  color: '#eab308', gripMult: 1.00, wearMult: 1.00, isWet: false, optMinC: 90, optMaxC: 112 },
      { id: 3, name: 'Hard',       short: 'H',  color: '#f8fafc', gripMult: 0.88, wearMult: 0.75, isWet: false, optMinC: 95, optMaxC: 118 },
      { id: 4, name: 'Wet',        short: 'W',  color: '#3b82f6', gripMult: 0.96, wearMult: 1.05, isWet: true,  optMinC: 55, optMaxC: 82  }
    ],
    WET_COMPOUND_ID: 4,
    // Possible 3-of-4 dry compound allocations nominated per race weekend
    DRY_ALLOCATIONS: [
      [0, 1, 2], // Super Soft / Soft / Medium
      [1, 2, 3], // Soft / Medium / Hard
      [0, 1, 3], // Super Soft / Soft / Hard
      [0, 2, 3]  // Super Soft / Medium / Hard
    ],

    // Driver personality archetypes & physics modifiers
    DRIVER_PERSONALITIES: {
      AGGRESSIVE: {
        label: 'Aggressive',
        desc: 'Pushes hard on throttle & overtakes; higher tire wear.',
        accelMult: 1.04, brakeMult: 1.02, gripMult: 1.00, topSpeedMult: 1.01,
        tireWearMult: 1.09, fuelMult: 1.04, wetGripBonus: 0.00, lineNoise: 0.015, freshTireBonus: 0.01
      },
      LATE_BRAKER: {
        label: 'Late Braker',
        desc: 'Brakes deeper into corners with sharp turn-in.',
        accelMult: 1.00, brakeMult: 1.10, gripMult: 1.02, topSpeedMult: 1.00,
        tireWearMult: 1.05, fuelMult: 1.01, wetGripBonus: 0.00, lineNoise: 0.012, freshTireBonus: 0.02
      },
      SMOOTH: {
        label: 'Smooth Operator',
        desc: 'Gentle on rubber and fuel with clean, repeatable lines.',
        accelMult: 0.99, brakeMult: 0.99, gripMult: 1.02, topSpeedMult: 1.00,
        tireWearMult: 0.90, fuelMult: 0.95, wetGripBonus: 0.03, lineNoise: 0.004, freshTireBonus: 0.00
      },
      RAIN_MASTER: {
        label: 'Rain Master',
        desc: 'Finds extra grip and confidence on damp or wet asphalt.',
        accelMult: 1.00, brakeMult: 1.01, gripMult: 1.00, topSpeedMult: 0.99,
        tireWearMult: 0.98, fuelMult: 1.00, wetGripBonus: 0.12, lineNoise: 0.008, freshTireBonus: 0.00
      },
      LOOSE_LINE: {
        label: 'Loose Apex',
        desc: 'Fast on straights but inconsistent picking corner lines.',
        accelMult: 1.02, brakeMult: 0.96, gripMult: 0.97, topSpeedMult: 1.03,
        tireWearMult: 1.06, fuelMult: 1.02, wetGripBonus: -0.02, lineNoise: 0.045, freshTireBonus: 0.00
      },
      TIRE_WHISPERER: {
        label: 'Tire Whisperer',
        desc: 'Extends stints dramatically with minimal rubber degradation.',
        accelMult: 0.98, brakeMult: 0.98, gripMult: 1.01, topSpeedMult: 0.99,
        tireWearMult: 0.85, fuelMult: 0.97, wetGripBonus: 0.02, lineNoise: 0.006, freshTireBonus: 0.00
      },
      QUALI_ACE: {
        label: 'Quali Ace',
        desc: 'Extracts peak pace on fresh rubber and low fuel.',
        accelMult: 1.02, brakeMult: 1.03, gripMult: 1.01, topSpeedMult: 1.01,
        tireWearMult: 1.04, fuelMult: 1.03, wetGripBonus: 0.00, lineNoise: 0.010, freshTireBonus: 0.05
      },
      VETERAN: {
        label: 'Calculated Veteran',
        desc: 'Ultra-consistent cornering and composed under pressure.',
        accelMult: 0.99, brakeMult: 1.02, gripMult: 1.03, topSpeedMult: 0.99,
        tireWearMult: 0.94, fuelMult: 0.98, wetGripBonus: 0.04, lineNoise: 0.003, freshTireBonus: 0.00
      }
    },

    // 12 named drivers (2 per team, indexed by teamId)
    DRIVERS: [
      [
        { name: 'Marco Bellini',   code: 'BEL', personalityKey: 'AGGRESSIVE' },
        { name: 'Liam Vance',      code: 'VAN', personalityKey: 'TIRE_WHISPERER' }
      ],
      [
        { name: 'Soren Lindqvist', code: 'LIN', personalityKey: 'RAIN_MASTER' },
        { name: 'Chloe Mercer',    code: 'MER', personalityKey: 'LATE_BRAKER' }
      ],
      [
        { name: 'Kenji Sato',      code: 'SAT', personalityKey: 'SMOOTH' },
        { name: 'Diego Morales',   code: 'MOR', personalityKey: 'LOOSE_LINE' }
      ],
      [
        { name: 'Elena Rostova',   code: 'ROS', personalityKey: 'QUALI_ACE' },
        { name: 'Noah Sterling',   code: 'STE', personalityKey: 'VETERAN' }
      ],
      [
        { name: 'Zara Okafor',     code: 'OKA', personalityKey: 'LATE_BRAKER' },
        { name: 'Theo Laurent',    code: 'LAU', personalityKey: 'AGGRESSIVE' }
      ],
      [
        { name: 'Kai Takahashi',   code: 'TAK', personalityKey: 'SMOOTH' },
        { name: 'Mina Kowalski',   code: 'KOW', personalityKey: 'RAIN_MASTER' }
      ]
    ],

    // Weather conditions (never snow)
    WEATHER_TYPES: {
      COOL: { id: 'COOL', label: 'Cool', icon: '☁️', tempC: 19, gripMult: 1.03, wearMult: 0.94, targetWetness: 0.0 },
      DRY:  { id: 'DRY',  label: 'Dry',  icon: '☀️', tempC: 31, gripMult: 1.00, wearMult: 1.00, targetWetness: 0.0 },
      HOT:  { id: 'HOT',  label: 'Hot',  icon: '🔥', tempC: 45, gripMult: 0.97, wearMult: 1.16, targetWetness: 0.0 },
      WET:  { id: 'WET',  label: 'Wet',  icon: '🌧️', tempC: 17, gripMult: 1.00, wearMult: 0.92, targetWetness: 1.0 }
    },

    // Track surface evolution (rubbering-in as laps accumulate)
    TRACK_EVO_MAX_GRIP_BONUS: 0.12, // up to +12% grip on rubbered-in track
    TRACK_EVO_FULL_LAPS: 180,       // total car-laps to reach 100% evolution

    // Pit-stop & penalty mechanics (§4a, §3)
    PIT_BASE_SEC: 10.0,
    PIT_STATIONARY_SEC: 1.6,
    PIT_FUEL_SEC: 1.2,
    PIT_LANE_LOSS_FRAC: 0.20,
    PIT_QUEUE_MAX_SEC: 6.0,
    PIT_EXIT_SPEED_RATIO: 0.30,
    PIT_EXIT_GHOST_SEC: 2.5,
    DRIVE_THROUGH_SEC: 2.0,
    PENALTY_COOLDOWN_SEC: 3.0,

    // Mechanical issue (stagnation) retirement
    MECH_STATIONARY_TICKS: 240,  // 4s stationary
    MECH_NO_PROGRESS_TICKS: 450, // 7.5s zero checkpoint progress

    // Graduated Wall Contact (WP1)
    WALL_FATAL_SPEED_RATIO: 0.55,
    WALL_MAX_HITS: 3,
    WALL_SCRUB: 0.45,
    WALL_DAMAGE_PER_HIT: 0.08,
    WALL_DAMAGE_MAX: 0.32,
    WALL_HIT_COOLDOWN_SEC: 0.6,
    WALL_TIME_PENALTY_SEC: 5,

    // Event-Based Car-Car Contact (WP2)
    CONTACT_MIN_CLOSING: 35,
    CONTACT_SPEED_LOSS: 0.35,
    CONTACT_YAW_NUDGE: 0.06,
    MAX_PENALTIES_PER_RACE: 4,
    RACECRAFT_OVERTAKE_BONUS: 8,
    RACECRAFT_POSITION_BONUS: 12,
    RACECRAFT_BONUS_CAP: 60,
    START_GRACE_TICKS: 720,
    START_LIGHTS_TICKS: 180,

    // Neural Network (§9d — v4: 22 inputs -> 10 hidden (+10 Elman recurrent) -> 4 outputs)
    GENOME_VERSION: 5,
    GUARD_RAIL: true,
    GUARD_RAY_MIN: 0.06,
    GUARD_RAY_MAX: 0.16,
    GUARD_MAX_BRAKE: 0.85,
    REAR_RADAR_DIST: 120,
    SEASON_NN_TRANSFER: true,
    NN_INPUTS: 26,
    NN_HIDDEN: 10,
    NN_OUTPUTS: 4,
    NN_RECURRENT_UNITS: 10,
    RAY_ANGLES: [
      -60 * Math.PI / 180,
      -25 * Math.PI / 180,
      0,
      25 * Math.PI / 180,
      60 * Math.PI / 180,
      -90 * Math.PI / 180,
      90 * Math.PI / 180
    ],
    RAY_MAX_DIST: 200,

    // Genetic Algorithm (§6)
    POOL_SIZE: 12,
    DEFAULT_MUTATION_RATE: 0.08,
    COMPOUND_MUTATION_RATE: 0.10,

    // Practice, Qualifying & Race rules
    PRACTICE_1_WALL_SEC: 210, // 3:30 wall-clock
    PRACTICE_2_WALL_SEC: 210, // 3:30 wall-clock
    QUALI_WALL_SEC: 120,      // 2:00 wall-clock qualifying race (legacy fallback)
    QUALI_Q1_WALL_SEC: 60,    // Q1: 12 -> 8
    QUALI_Q2_WALL_SEC: 50,    // Q2: 8 -> 4
    QUALI_Q3_WALL_SEC: 45,    // Q3: Top 4 pole shootout
    QUALI_STAGGER_TICKS: 72,  // 1.2s stagger per car in time-attack quali
    QUALI_FUEL: 0.30,         // low fuel load for qualifying runs
    TARGET_CAR_LAPS: 50,
    MIN_TARGET_CAR_LAPS: 5,
    MAX_TARGET_CAR_LAPS: 250,
    CHEQUERED_MAX_EXTRA_SEC: 90,
    FASTEST_LAP_POINT: 1,
    NUM_CHECKPOINTS: 28,
    NUM_MINI_SECTORS: 18,
    TRACK_WIDTH: 80,
    TRACK_MARGIN: 24,
    MIN_CORNER_RADIUS: 75,
    MIN_WALL_SEPARATION: 68,
    MIN_SF_STRAIGHT: 220,

    // --- Neuro Racers v2 Contracts ---
    // Wave 1: Slipstream, 2026 Active Aero (X/Z Mode), Overtake/ERS, SC/VSC, Heatmaps
    SLIPSTREAM_MIN_DIST: 12,
    SLIPSTREAM_MAX_DIST: 95,
    SLIPSTREAM_MAX_CONE_RAD: 0.32,
    SLIPSTREAM_SPEED_BONUS: 0.085,   // up to +8.5% top speed in tow
    DIRTY_AIR_GRIP_PENALTY: 0.06,    // up to -6% cornering grip closely behind
    ACTIVE_AERO_X_SPEED_BONUS: 0.065,// +6.5% top speed in X-Mode on dry straights
    ACTIVE_AERO_CURV_THRESH: 0.0028, // centerline curvature threshold for straight zone
    OVERTAKE_GAP_SEC: 1.0,           // < 1.0s gap unlocks Overtake Mode
    OVERTAKE_ERS_BONUS: 0.28,        // +28% ERS energy grant on Overtake unlock
    ERS_BOOST_SPEED_BONUS: 0.08,     // +8% top speed when deploying ERS
    ERS_BOOST_ACCEL_BONUS: 0.16,     // +16% accel when deploying ERS
    ERS_DRAIN_PER_SEC: 0.24,         // full battery lasts ~4.1s continuous boost
    ERS_HARVEST_BRAKE_PER_SEC: 0.22, // recharge under braking
    ERS_HARVEST_PASSIVE_PER_SEC: 0.04,

    // Safety Car / VSC
    SC_TRIGGER_PROB: 0.35,           // chance a WALL crash triggers SC/VSC in Race
    SC_TRIGGER_MECH: 0.50,           // chance a MECH/DRY retirement triggers VSC in Race
    SC_TRIGGER_CRASHCONTACT: 0.15,   // chance a high-closing contact (vc>120) triggers VSC
    SC_DURATION_LAPS: 3,
    VSC_DURATION_LAPS: 2,
    SC_SPEED_CAP_RATIO: 0.56,        // 56% of baseMaxSpeed under SC
    VSC_SPEED_CAP_RATIO: 0.68,       // 68% of baseMaxSpeed under VSC
    SC_CATCHUP_GAP: 70,              // px gap above which SC follower gets 1.25x catch-up cap
    SC_GAP_PX: 26,                   // px target minimum gap behind car ahead under SC
    SC_MAX_ELAPSED_SEC: 60,          // safety timeout for SC/VSC
    SC_COOLDOWN_SEC: 35,
    WEATHER_FORECAST_LEAD_SEC: 25,

    // Heatmap grid resolution (maps 960x640 into 48x32 cells)
    HEATMAP_COLS: 48,
    HEATMAP_ROWS: 32,

    // Wave 2: Thermal Tires, Blue Flags, Confidence/Stress, Lookahead
    TIRE_OUTLAP_TEMP_C: 68,          // fresh tires leave pits slightly cool
    TIRE_AMBIENT_TEMP_BASE: 25,
    TIRE_GRAINING_MAX_PENALTY: 0.14,
    TIRE_BLISTER_MAX_PENALTY: 0.18,
    BLUE_FLAG_GAP_SEC: 1.2,
    LOOKAHEAD_TIMES: [0.5, 1.2, 2.2],

    // Wave 3: Championship Season, ATR, Team Principal, Hall of Fame
    SEASON_ROUNDS: 6,
    // Constructor points = sum of its two cars' SEASON_DRIVER_POINTS
    SEASON_DRIVER_POINTS: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1, 0, 0],
    SEASON_CALENDARS,
    SEASON_PROFILES: SEASON_CALENDARS.mixed.profiles,
    HOF_STORAGE_KEY: 'neuro_racers_hof_v3',

    // --- Neuro Racers v3 Contracts ---
    // Color Themes (VSCode & Antigravity inspired)
    THEME_STORAGE_KEY: 'neuro_racers_theme_v1',
    DEFAULT_THEME_ID: 'antigravity',
    THEMES: {
      antigravity: {
        id: 'antigravity',
        name: 'Midnight Apex',
        scheme: 'dark',
        canvas: {
          bg: '#0c121c', grid: 'rgba(255, 255, 255, 0.025)', runoff: '#141d2b',
          asphalt: '#1e2634', rubber: 'rgba(10, 14, 22, 0.42)', wall: '#94a3b8',
          kerbA: '#ef4444', kerbB: '#f8fafc', cpLine: 'rgba(148, 163, 184, 0.16)',
          arrow: 'rgba(255, 255, 255, 0.16)', chartGrid: 'rgba(255, 255, 255, 0.06)',
          chartText: '#64748b', chartLabel: '#94a3b8',
          bubbleBg: 'rgba(15, 23, 42, 0.94)', bubbleText: '#f8fafc', bankBadgeBg: 'rgba(15, 23, 42, 0.88)'
        }
      },
      'vscode-dark': {
        id: 'vscode-dark',
        name: 'Pitwall Dark+',
        scheme: 'dark',
        canvas: {
          bg: '#1e1e1e', grid: 'rgba(255, 255, 255, 0.03)', runoff: '#252526',
          asphalt: '#303033', rubber: 'rgba(14, 14, 16, 0.42)', wall: '#a0a0a0',
          kerbA: '#f14c4c', kerbB: '#e5e5e5', cpLine: 'rgba(160, 160, 160, 0.16)',
          arrow: 'rgba(255, 255, 255, 0.18)', chartGrid: 'rgba(255, 255, 255, 0.07)',
          chartText: '#858585', chartLabel: '#cccccc',
          bubbleBg: 'rgba(30, 30, 30, 0.95)', bubbleText: '#f3f3f3', bankBadgeBg: 'rgba(30, 30, 30, 0.90)'
        }
      },
      'tokyo-night': {
        id: 'tokyo-night',
        name: 'Shibuya Neon',
        scheme: 'dark',
        canvas: {
          bg: '#16161e', grid: 'rgba(122, 162, 247, 0.04)', runoff: '#1f2335',
          asphalt: '#292e42', rubber: 'rgba(12, 14, 24, 0.45)', wall: '#7aa2f7',
          kerbA: '#f7768e', kerbB: '#c0caf5', cpLine: 'rgba(122, 162, 247, 0.18)',
          arrow: 'rgba(192, 202, 245, 0.18)', chartGrid: 'rgba(122, 162, 247, 0.08)',
          chartText: '#787c99', chartLabel: '#a9b1d6',
          bubbleBg: 'rgba(26, 27, 38, 0.95)', bubbleText: '#c0caf5', bankBadgeBg: 'rgba(26, 27, 38, 0.90)'
        }
      },
      monokai: {
        id: 'monokai',
        name: 'Monokai Turbo',
        scheme: 'dark',
        canvas: {
          bg: '#221f22', grid: 'rgba(252, 252, 250, 0.03)', runoff: '#2d2a2e',
          asphalt: '#3a373c', rubber: 'rgba(18, 16, 18, 0.45)', wall: '#939293',
          kerbA: '#ff6188', kerbB: '#fcfcfa', cpLine: 'rgba(147, 146, 147, 0.18)',
          arrow: 'rgba(252, 252, 250, 0.18)', chartGrid: 'rgba(252, 252, 250, 0.07)',
          chartText: '#939293', chartLabel: '#c1c0c0',
          bubbleBg: 'rgba(34, 31, 34, 0.95)', bubbleText: '#fcfcfa', bankBadgeBg: 'rgba(34, 31, 34, 0.90)'
        }
      },
      catppuccin: {
        id: 'catppuccin',
        name: 'Mocha Chicane',
        scheme: 'dark',
        canvas: {
          bg: '#181825', grid: 'rgba(205, 214, 244, 0.03)', runoff: '#1e1e2e',
          asphalt: '#313244', rubber: 'rgba(17, 17, 27, 0.45)', wall: '#9399b2',
          kerbA: '#f38ba8', kerbB: '#cdd6f4', cpLine: 'rgba(147, 153, 178, 0.18)',
          arrow: 'rgba(205, 214, 244, 0.18)', chartGrid: 'rgba(205, 214, 244, 0.07)',
          chartText: '#7f849c', chartLabel: '#bac2de',
          bubbleBg: 'rgba(24, 24, 37, 0.95)', bubbleText: '#cdd6f4', bankBadgeBg: 'rgba(24, 24, 37, 0.90)'
        }
      },
      'solarized-light': {
        id: 'solarized-light',
        name: 'Desert Mirage',
        scheme: 'light',
        canvas: {
          bg: '#eee8d5', grid: 'rgba(7, 54, 66, 0.05)', runoff: '#e1dac4',
          asphalt: '#586e75', rubber: 'rgba(7, 54, 66, 0.28)', wall: '#073642',
          kerbA: '#dc322f', kerbB: '#fdf6e3', cpLine: 'rgba(253, 246, 227, 0.28)',
          arrow: 'rgba(253, 246, 227, 0.30)', chartGrid: 'rgba(7, 54, 66, 0.12)',
          chartText: '#586e75', chartLabel: '#073642',
          bubbleBg: 'rgba(253, 246, 227, 0.96)', bubbleText: '#073642', bankBadgeBg: 'rgba(253, 246, 227, 0.92)'
        }
      },
      'vscode-light': {
        id: 'vscode-light',
        name: 'Daylight Scrutineer',
        scheme: 'light',
        canvas: {
          bg: '#eceff4', grid: 'rgba(15, 23, 42, 0.05)', runoff: '#dce2ec',
          asphalt: '#475569', rubber: 'rgba(15, 23, 42, 0.28)', wall: '#1e293b',
          kerbA: '#dc2626', kerbB: '#ffffff', cpLine: 'rgba(255, 255, 255, 0.26)',
          arrow: 'rgba(255, 255, 255, 0.30)', chartGrid: 'rgba(15, 23, 42, 0.11)',
          chartText: '#475569', chartLabel: '#1e293b',
          bubbleBg: 'rgba(255, 255, 255, 0.96)', bubbleText: '#0f172a', bankBadgeBg: 'rgba(255, 255, 255, 0.92)'
        }
      },
      'brutal-acid': {
        id: 'brutal-acid',
        name: 'Safety Yellow Riot',
        scheme: 'light',
        canvas: {
          bg: '#f4f1ea', grid: 'rgba(0, 0, 0, 0.09)', runoff: '#e2ddd3',
          asphalt: '#1f2937', rubber: 'rgba(0, 0, 0, 0.36)', wall: '#000000',
          kerbA: '#ff2e93', kerbB: '#ffe600', cpLine: 'rgba(255, 230, 0, 0.35)',
          arrow: 'rgba(255, 255, 255, 0.32)', chartGrid: 'rgba(0, 0, 0, 0.18)',
          chartText: '#000000', chartLabel: '#000000',
          bubbleBg: '#ffe600', bubbleText: '#000000', bankBadgeBg: '#ffffff'
        }
      },
      'brutal-cyber': {
        id: 'brutal-cyber',
        name: 'Radioactive Grid',
        scheme: 'dark',
        canvas: {
          bg: '#0c0c0c', grid: 'rgba(184, 255, 0, 0.08)', runoff: '#181818',
          asphalt: '#282828', rubber: 'rgba(0, 0, 0, 0.55)', wall: '#b8ff00',
          kerbA: '#ff2a6d', kerbB: '#b8ff00', cpLine: 'rgba(184, 255, 0, 0.24)',
          arrow: 'rgba(184, 255, 0, 0.28)', chartGrid: 'rgba(184, 255, 0, 0.14)',
          chartText: '#a3e635', chartLabel: '#ffffff',
          bubbleBg: '#111111', bubbleText: '#b8ff00', bankBadgeBg: '#111111'
        }
      },
      'brutal-gross': {
        id: 'brutal-gross',
        name: 'Swamp Bile Deluxe',
        scheme: 'light',
        canvas: {
          bg: '#687816', grid: 'rgba(46, 16, 40, 0.16)', runoff: '#8a9a28',
          asphalt: '#3d3522', rubber: 'rgba(26, 20, 8, 0.45)', wall: '#d9ff00',
          kerbA: '#ff3b9a', kerbB: '#c4b72b', cpLine: 'rgba(217, 255, 0, 0.30)',
          arrow: 'rgba(255, 59, 154, 0.38)', chartGrid: 'rgba(46, 16, 40, 0.22)',
          chartText: '#2e1028', chartLabel: '#1a1408',
          bubbleBg: '#ff3b9a', bubbleText: '#d9ff00', bankBadgeBg: '#c4b72b'
        }
      },
      gove: {
        id: 'gove',
        name: 'Gove',
        scheme: 'light',
        canvas: {
          bg: '#8b8868', grid: 'rgba(255, 0, 255, 0.14)', runoff: '#737a42',
          asphalt: '#524034', rubber: 'rgba(26, 14, 8, 0.45)', wall: '#ff00ff',
          kerbA: '#39ff14', kerbB: '#ff5500', cpLine: 'rgba(57, 255, 20, 0.35)',
          arrow: 'rgba(255, 85, 0, 0.42)', chartGrid: 'rgba(94, 25, 20, 0.25)',
          chartText: '#0000cc', chartLabel: '#5e1914',
          bubbleBg: '#ff5500', bubbleText: '#39ff14', bankBadgeBg: '#bada55'
        }
      }
    },

    // Track Presets (Classic, Elaborate Road Courses, Banked Ovals & Tri-Ovals)
    TRACK_PRESETS: [
      { id: 'classic',             name: 'Classic Procedural',     category: 'classic',  desc: 'Original procedural racing loop' },
      { id: 'sierra_corkscrew',    name: 'Sierra Corkscrew (Road)', category: 'road',    desc: 'Hairpins, sweeping rights & ridge chicane (7L/4R)' },
      { id: 'pinecrest_park',      name: 'Pinecrest Park (Road)',   category: 'road',    desc: 'Flowing Esses, long backstretch & T10 chicane' },
      { id: 'technical_gp',        name: 'Technical GP (Road)',    category: 'road',     desc: 'Rhythmic S-curves, hairpin & double-apex corners' },
      { id: 'procedural_road',     name: 'Procedural Road Course', category: 'road',     desc: 'Seeded longer circuit with lefts & rights' },
      { id: 'oval_short',          name: 'Short Oval (10°–12°)',   category: 'oval',     desc: 'Low-banked tight turns & heavy braking zones' },
      { id: 'oval_medium',         name: 'Intermediate D-Oval (22°)', category: 'oval',  desc: 'Progressive multi-groove banking (19°–25°)' },
      { id: 'tri_oval_high',       name: 'Superspeedway Tri-Oval (32°)', category: 'tri_oval', desc: 'High-banked flat-out pack racing & 18° dogleg' },
      { id: 'tri_oval_asymmetric', name: 'Asymmetric Tri-Oval (14°/8°/6°)', category: 'tri_oval', desc: 'Three distinct banked turns & huge straights' },
      { id: 'procedural_oval',     name: 'Procedural Oval / Tri-Oval', category: 'oval', desc: 'Seeded oval/tri-oval with variable banking' }
    ],

    // Banking & Straightaway Aero-Drag Physics Constants
    BANKING_MAX_DEG: 35,
    BANKING_CENTRIPETAL_TAN_GAIN: 0.95,
    BANKING_NORMAL_GRIP_SIN_GAIN: 0.55,
    BANKING_AGAINST_PENALTY: 0.18,
    BANKING_PROGRESSIVE_DELTA_DEG: 3.0,
    BANKING_APRON_DRIFT_RATE: 14.0,
    BANKING_WEAR_LOAD_GAIN: 0.65,
    BANKING_HEAT_LOAD_GAIN: 0.55,
    LONG_STRAIGHT_MIN_PX: 220,

    // Audio Mixer Channels & Comical Collision Radio Yells
    AUDIO_STORAGE_KEY: 'neuro_racers_audio_v1',
    AUDIO_DEFAULTS: { engines: true, speech: true, sfx: true },
    COLLISION_YELLS: {
      cooldownSec: 2.4,
      fastCooldownSec: 3.8,
      victim: [
        'Hey! Watch the paint!',
        'Who gave you a license?!',
        'My mirrors are not decorative!',
        'All the time you have to leave the space!',
        'Box, box, he just hit me!',
        'Seriously?! Right in the sidepod!',
        'Did you forget where the brake pedal is?!',
        'That is coming out of your budget!',
        'I am racing here!',
        'You drive like Gove!',
        'Who do you think you are? Booty?',
        'Hey! This is not bumper cars!'
      ],
      aggressor: [
        'You turned in on me!',
        'That was totally my apex!',
        'Rubbing is racing, pal!',
        'I had the inside line!',
        'My neural net said go!',
        'Blame the genetic algorithm!',
        'I saw a gap, I went for it!',
        'Oops, late on the brakes!'
      ]
    }
  };

  global.NeuroConfig = CONFIG;
})(typeof window !== 'undefined' ? window : globalThis);
