import { fpvSynth } from './audio/fpv-synth';
import { ManagedCanvasLoop } from './motion/canvas-loop';
import {
  DEFAULT_SPRING_CONFIG,
  getSpringCardConfig,
  runHudPageEntrance,
  scrambleOsdText,
  updateSpringCardConfig,
  type SpringCardConfig,
} from './motion/primitives';
import { getFpvStore, type ShaderTuningParams } from './state/vtx-store';

export function initPlaygroundBench(): void {
  const root = document.querySelector<HTMLElement>('[data-playground-bench]');
  if (!root || root.dataset.bound === 'true') return;
  root.dataset.bound = 'true';

  const store = getFpvStore();

  // Telemetry live cards inside playground
  const modeVal = root.querySelector<HTMLElement>('[data-pg-mode]');
  const voltVal = root.querySelector<HTMLElement>('[data-pg-volt]');
  const voltBar = root.querySelector<HTMLElement>('[data-pg-volt-bar]');
  const ampVal = root.querySelector<HTMLElement>('[data-pg-amps]');
  const ampBar = root.querySelector<HTMLElement>('[data-pg-amp-bar]');
  const attitudeVal = root.querySelector<HTMLElement>('[data-pg-attitude]');
  const jsonOut = root.querySelector<HTMLPreElement>('[data-pg-json]');

  const refreshJsonReadout = () => {
    if (jsonOut) {
      jsonOut.textContent = JSON.stringify(
        {
          vtxMode: store.state.vtxMode,
          params: store.state.params,
          spring: getSpringCardConfig(),
        },
        null,
        2,
      );
    }
  };

  // Shader parameter sliders
  const sliders = Array.from(root.querySelectorAll<HTMLInputElement>('[data-param-key]'));
  const syncSlidersFromState = (params: ShaderTuningParams) => {
    for (const input of sliders) {
      const key = input.dataset.paramKey as keyof ShaderTuningParams;
      if (key in params) {
        input.value = String(params[key]);
        const valSpan = root.querySelector<HTMLElement>(`[data-param-val="${key}"]`);
        if (valSpan) valSpan.textContent = params[key].toFixed(2);
      }
    }
    refreshJsonReadout();
  };

  for (const input of sliders) {
    input.addEventListener('input', () => {
      const key = input.dataset.paramKey as keyof ShaderTuningParams;
      const num = parseFloat(input.value);
      if (!Number.isNaN(num)) {
        store.updateParam(key, num);
        const valSpan = root.querySelector<HTMLElement>(`[data-param-val="${key}"]`);
        if (valSpan) valSpan.textContent = num.toFixed(2);
      }
    });
  }

  // Spring physics sliders
  const springSliders = Array.from(root.querySelectorAll<HTMLInputElement>('[data-spring-key]'));
  const syncSpringSliders = () => {
    const cfg = getSpringCardConfig();
    for (const input of springSliders) {
      const key = input.dataset.springKey as keyof SpringCardConfig;
      input.value = String(cfg[key]);
      const span = root.querySelector<HTMLElement>(`[data-spring-val="${key}"]`);
      if (span) span.textContent = cfg[key].toFixed(key === 'maxTiltDeg' ? 1 : 0);
    }
    refreshJsonReadout();
  };
  syncSpringSliders();

  for (const input of springSliders) {
    input.addEventListener('input', () => {
      const key = input.dataset.springKey as keyof SpringCardConfig;
      const num = parseFloat(input.value);
      if (!Number.isNaN(num)) {
        updateSpringCardConfig({ [key]: num });
        syncSpringSliders();
      }
    });
  }

  // Spring presets
  root.querySelectorAll<HTMLButtonElement>('[data-spring-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = btn.dataset.springPreset;
      if (p === 'bouncy') updateSpringCardConfig({ stiffness: 260, damping: 11, maxTiltDeg: 11.5, liftPx: 9 });
      else if (p === 'locked') updateSpringCardConfig({ stiffness: 460, damping: 32, maxTiltDeg: 7.0, liftPx: 5 });
      else updateSpringCardConfig({ ...DEFAULT_SPRING_CONFIG });
      syncSpringSliders();
      store.flashAlert(`SPRING TUNING // ${(p ?? 'DEFAULT').toUpperCase()}`, 'none', 1400);
    });
  });

  // Replay staggered HUD entrance + OSD glyph decode
  root.querySelector<HTMLButtonElement>('[data-replay-entrance]')?.addEventListener('click', () => {
    runHudPageEntrance(root);
    root.querySelectorAll<HTMLElement>('[data-scramble-sample]').forEach((el) => scrambleOsdText(el, 420));
  });

  // Shader presets
  const presets: Record<string, { mode: 'bench' | 'hdzero' | 'analog'; params: Partial<ShaderTuningParams> }> = {
    'clean-hdzero': {
      mode: 'hdzero',
      params: { baseSpeed: 5.0, scrollBoost: 14, tiltAuthority: 0.8, gateGlow: 0.9, hdzeroSparkle: 0.0 },
    },
    'acro-race': {
      mode: 'hdzero',
      params: { baseSpeed: 13.5, scrollBoost: 28, tiltAuthority: 1.65, gateGlow: 1.45, hdzeroSparkle: 0.5 },
    },
    'bando-analog': {
      mode: 'analog',
      params: {
        baseSpeed: 10.5,
        scrollBoost: 24,
        tiltAuthority: 1.35,
        gateGlow: 1.3,
        analogBarrel: 0.24,
        analogMultipath: 0.95,
        analogChroma: 0.92,
      },
    },
  };

  root.querySelectorAll<HTMLButtonElement>('[data-pg-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const name = btn.dataset.pgPreset!;
      const preset = presets[name];
      if (!preset) return;
      store.setVtxMode(preset.mode);
      for (const [k, v] of Object.entries(preset.params)) {
        store.updateParam(k as keyof ShaderTuningParams, v as number);
      }
      store.flashAlert(`PRESET LOADED // ${name.toUpperCase()}`, 'none', 1500);
    });
  });

  root.querySelector<HTMLButtonElement>('[data-pg-reset]')?.addEventListener('click', () => {
    store.resetParams();
    updateSpringCardConfig({ ...DEFAULT_SPRING_CONFIG });
    syncSpringSliders();
  });

  root.querySelector<HTMLButtonElement>('[data-pg-copy]')?.addEventListener('click', async () => {
    const payload = JSON.stringify(
      { vtxMode: store.state.vtxMode, params: store.state.params, spring: getSpringCardConfig() },
      null,
      2,
    );
    try {
      await navigator.clipboard.writeText(payload);
      store.flashAlert('COPIED TUNING JSON TO CLIPBOARD', 'none', 1800);
    } catch {
      store.flashAlert('SELECT JSON BELOW TO COPY', 'warn', 1800);
    }
  });

  // Stress rig triggers
  root.querySelector<HTMLButtonElement>('[data-stress-punchout]')?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('fpv:punchout'));
  });

  root.querySelector<HTMLButtonElement>('[data-stress-segfault]')?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('fpv:segfault'));
  });

  root.querySelector<HTMLButtonElement>('[data-stress-hop]')?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('fpv:channel-hop'));
  });

  root.querySelector<HTMLButtonElement>('[data-stress-boot]')?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('fpv:boot-sync'));
  });

  // Direct Soundboard pads
  root.querySelectorAll<HTMLButtonElement>('[data-sfx-pad]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const kind = btn.dataset.sfxPad;
      if (!store.state.audioArmed) {
        store.setAudioArmed(true);
      }
      if (kind === 'esc') fpvSynth.playEscArmChime();
      else if (kind === 'click') fpvSynth.playSwitchClick(true);
      else if (kind === 'static') fpvSynth.playChannelHopStatic();
      else if (kind === 'surge') fpvSynth.playPunchOutSurge();
      else if (kind === 'alarm') fpvSynth.playSegfaultAlarm();
    });
  });

  // --- 4 IntersectionObserver-Managed Live Project Monitor Feeds ---
  const loops: ManagedCanvasLoop[] = [];

  // 1. Collision Lab Mini Feed (autonomous raycast robot navigating arena obstacles)
  const colCanvas = root.querySelector<HTMLCanvasElement>('[data-mini-collision]');
  const colBadge = root.querySelector<HTMLElement>('[data-raf-badge="collision"]');
  if (colCanvas) {
    const obstacles = [
      { x: 48, y: 28, r: 11 },
      { x: 108, y: 56, r: 14 },
      { x: 152, y: 24, r: 10 },
    ];
    loops.push(
      new ManagedCanvasLoop(
        colCanvas,
        (ctx, sec, _dt, c) => {
          ctx.fillStyle = '#030705';
          ctx.fillRect(0, 0, c.width, c.height);

          // Grid lines
          ctx.strokeStyle = 'rgba(166, 255, 77, 0.08)';
          ctx.lineWidth = 1;
          for (let gx = 0; gx < c.width; gx += 20) {
            ctx.beginPath();
            ctx.moveTo(gx, 0);
            ctx.lineTo(gx, c.height);
            ctx.stroke();
          }

          // Obstacles
          for (const ob of obstacles) {
            ctx.strokeStyle = 'rgba(255, 176, 32, 0.65)';
            ctx.fillStyle = 'rgba(255, 176, 32, 0.12)';
            ctx.beginPath();
            ctx.arc(ob.x, ob.y, ob.r, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }

          // Robot path figure-8 + LiDAR fan rays
          const rx = c.width * 0.5 + Math.sin(sec * 1.15) * 66;
          const ry = c.height * 0.5 + Math.sin(sec * 2.3) * 24;
          const heading = Math.atan2(Math.cos(sec * 2.3) * 2.3 * 24, Math.cos(sec * 1.15) * 1.15 * 66);

          for (let a = -0.7; a <= 0.7; a += 0.28) {
            const ang = heading + a;
            let dist = 46;
            const ex = rx + Math.cos(ang) * dist;
            const ey = ry + Math.sin(ang) * dist;
            for (const ob of obstacles) {
              const d = Math.hypot(ex - ob.x, ey - ob.y);
              if (d < ob.r + 12) dist = Math.max(12, dist * 0.52);
            }
            ctx.strokeStyle = dist < 35 ? 'rgba(255, 42, 75, 0.75)' : 'rgba(0, 255, 136, 0.36)';
            ctx.beginPath();
            ctx.moveTo(rx, ry);
            ctx.lineTo(rx + Math.cos(ang) * dist, ry + Math.sin(ang) * dist);
            ctx.stroke();
          }

          ctx.fillStyle = '#a6ff4d';
          ctx.beginPath();
          ctx.arc(rx, ry, 4.5, 0, Math.PI * 2);
          ctx.fill();
        },
        { statusBadge: colBadge },
      ),
    );
  }

  // 2. GAN MNIST Mini Feed (continuous phosphor latent-glyph morph)
  const ganCanvas = root.querySelector<HTMLCanvasElement>('[data-mini-gan]');
  const ganBadge = root.querySelector<HTMLElement>('[data-raf-badge="gan"]');
  if (ganCanvas) {
    loops.push(
      new ManagedCanvasLoop(
        ganCanvas,
        (ctx, sec) => {
          const img = ctx.createImageData(28, 28);
          for (let y = 0; y < 28; y++) {
            for (let x = 0; x < 28; x++) {
              const dx = (x - 14) / 9.2;
              const dy = (y - 14) / 9.2;
              const ring = Math.sin(Math.hypot(dx + Math.sin(sec * 1.6) * 0.28, dy) * 4.4 - sec * 2.9);
              const diag = Math.cos(dx * 2.9 - dy * 2.1 + sec * 2.1);
              const v = Math.max(0, Math.min(1, (ring * 0.55 + diag * 0.45) * Math.exp(-(dx * dx + dy * dy) * 0.55) + 0.14));
              const o = (y * 28 + x) * 4;
              img.data[o] = Math.round(v * 166);
              img.data[o + 1] = Math.round(v * 255);
              img.data[o + 2] = Math.round(v * 77);
              img.data[o + 3] = 255;
            }
          }
          ctx.putImageData(img, 0, 0);
        },
        { statusBadge: ganBadge },
      ),
    );
  }

  // 3. Binary Fuzzer Mini Feed (mutating heat-mapped payload bytes)
  const fuzzCanvas = root.querySelector<HTMLCanvasElement>('[data-mini-fuzz]');
  const fuzzBadge = root.querySelector<HTMLElement>('[data-raf-badge="fuzz"]');
  if (fuzzCanvas) {
    loops.push(
      new ManagedCanvasLoop(
        fuzzCanvas,
        (ctx, sec, _dt, c) => {
          ctx.fillStyle = '#030604';
          ctx.fillRect(0, 0, c.width, c.height);
          const tick = Math.floor(sec * 20);
          for (let r = 0; r < 5; r++) {
            for (let col = 0; col < 10; col++) {
              const seed = ((r * 31 + col * 17 + tick * 13) ^ (tick * 7)) & 255;
              ctx.fillStyle =
                seed > 240
                  ? '#ff2a4b'
                  : seed > 200
                    ? '#ffb020'
                    : `rgba(166, 255, 77, ${(0.12 + (seed / 255) * 0.65).toFixed(2)})`;
              ctx.fillRect(col * 16 + 2, r * 16 + 2, 12, 12);
            }
          }
        },
        { statusBadge: fuzzBadge },
      ),
    );
  }

  // 4. Steganography Mini Feed (scanning LSB neon X-Ray sweep bar)
  const stegCanvas = root.querySelector<HTMLCanvasElement>('[data-mini-steg]');
  const stegBadge = root.querySelector<HTMLElement>('[data-raf-badge="steg"]');
  if (stegCanvas) {
    loops.push(
      new ManagedCanvasLoop(
        stegCanvas,
        (ctx, sec, _dt, c) => {
          const splitX = ((Math.sin(sec * 1.4) * 0.42 + 0.5) * c.width) | 0;

          // Left side: calm normal carrier gradients
          const grad = ctx.createLinearGradient(0, 0, c.width, c.height);
          grad.addColorStop(0, '#0d1f16');
          grad.addColorStop(1, '#183526');
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, c.width, c.height);

          // Right side of scanner bar: glowing 2-bit LSB payload matrix!
          ctx.fillStyle = '#040806';
          ctx.fillRect(splitX, 0, c.width - splitX, c.height);
          for (let y = 4; y < c.height - 4; y += 6) {
            for (let x = Math.max(4, splitX + 2); x < c.width - 4; x += 6) {
              const bit = ((x * 7 + y * 13) ^ 0x5a) & 3;
              if (bit > 1) {
                ctx.fillStyle = bit === 3 ? '#00ff88' : 'rgba(166, 255, 77, 0.55)';
                ctx.fillRect(x, y, 4, 4);
              }
            }
          }

          // Glowing X-Ray laser divider
          ctx.fillStyle = '#a6ff4d';
          ctx.fillRect(splitX - 1, 0, 2, c.height);
        },
        { statusBadge: stegBadge },
      ),
    );
  }

  const unsub = store.subscribe((s) => {
    if (modeVal) modeVal.textContent = s.vtxMode.toUpperCase();
    if (voltVal) voltVal.textContent = `${s.cellVoltage.toFixed(2)}V / CELL (${s.packVoltage.toFixed(1)}V)`;
    if (voltBar) {
      const pct = Math.max(5, Math.min(100, ((s.cellVoltage - 3.2) / 1.0) * 100));
      voltBar.style.width = `${pct}%`;
      voltBar.style.background = s.cellVoltage < 3.4 ? 'var(--crit)' : s.cellVoltage < 3.55 ? 'var(--warn)' : 'var(--phosphor)';
    }
    if (ampVal) ampVal.textContent = `${s.amps.toFixed(1)} A`;
    if (ampBar) {
      ampBar.style.width = `${Math.min(100, (s.amps / 135) * 100)}%`;
    }
    if (attitudeVal) {
      attitudeVal.textContent = `R ${s.rollDeg >= 0 ? '+' : ''}${s.rollDeg}° · P ${s.pitchDeg >= 0 ? '+' : ''}${s.pitchDeg}° · ${s.fps}FPS`;
    }
    syncSlidersFromState(s.params);
  });

  document.addEventListener(
    'astro:before-swap',
    () => {
      unsub();
      for (const l of loops) l.destroy();
    },
    { once: true },
  );
}
