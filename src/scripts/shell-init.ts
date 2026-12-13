import { fpvSynth } from './audio/fpv-synth';
import { bindMagneticTiltCards, bindMechanicalButtons, runHudPageEntrance } from './motion/primitives';
import { capturePassFromUrl, initPassTelemetry } from './state/access-pass-client';
import { getFpvStore, type VtxMode } from './state/vtx-store';
import { mountFlightGrid } from './webgl/flight-grid';

declare global {
  interface Window {
    __FPV_SHELL_BOUND__?: boolean;
  }
}

export function initFpvShell(): void {
  const store = getFpvStore();
  capturePassFromUrl();
  initPassTelemetry();

  const canvas = document.getElementById('fpv-flight-canvas') as HTMLCanvasElement | null;
  if (canvas) {
    mountFlightGrid(canvas);
  }

  if (window.__FPV_SHELL_BOUND__) {
    store.syncChannelFromPath(window.location.pathname);
    bindMagneticTiltCards();
    bindMechanicalButtons();
    runHudPageEntrance();
    return;
  }
  window.__FPV_SHELL_BOUND__ = true;

  bindMagneticTiltCards();
  bindMechanicalButtons();
  runHudPageEntrance();

  const freqEl = document.querySelector<HTMLElement>('[data-osd-freq]');
  const cellEl = document.querySelector<HTMLElement>('[data-osd-cell]');
  const ampsEl = document.querySelector<HTMLElement>('[data-osd-amps]');
  const fpsEl = document.querySelector<HTMLElement>('[data-osd-fps]');
  const packWrap = document.querySelector<HTMLElement>('.osd-pack-readout');
  const headingEl = document.querySelector<HTMLElement>('[data-osd-heading]');
  const lqEl = document.querySelector<HTMLElement>('[data-osd-lq]');
  const modeReadoutEl = document.querySelector<HTMLElement>('[data-osd-mode-readout]');
  const packBottomEl = document.querySelector<HTMLElement>('[data-osd-pack-bottom]');
  const alertEl = document.querySelector<HTMLElement>('[data-osd-alert]');
  const horizonLeft = document.querySelector<HTMLElement>('[data-osd-horizon-left]');
  const horizonRight = document.querySelector<HTMLElement>('[data-osd-horizon-right]');
  const audioBtn = document.querySelector<HTMLButtonElement>('[data-toggle-audio]');
  const audioLabel = document.querySelector<HTMLElement>('[data-audio-label]');
  const vtxBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-set-vtx]'));
  const chLinks = Array.from(document.querySelectorAll<HTMLAnchorElement>('[data-ch-id]'));

  // Delegated click handlers for VTX Mode switch, Audio SAFE/ARMED toggle, and hardware SFX
  document.addEventListener('click', (e) => {
    const targetEl = e.target as HTMLElement | null;
    if (!targetEl) return;

    const vtxBtn = targetEl.closest<HTMLButtonElement>('[data-set-vtx]');
    if (vtxBtn) {
      const mode = vtxBtn.dataset.setVtx as VtxMode;
      store.setVtxMode(mode);
      if (store.state.audioArmed) {
        fpvSynth.playSwitchClick(mode !== 'bench');
        if (mode !== 'bench') fpvSynth.playChannelHopStatic();
      }
      return;
    }

    const audioToggle = targetEl.closest<HTMLButtonElement>('[data-toggle-audio]');
    if (audioToggle) {
      const nextArmed = !store.state.audioArmed;
      store.setAudioArmed(nextArmed);
      if (nextArmed) {
        fpvSynth.playEscArmChime();
      } else {
        fpvSynth.playDisarmChirp();
      }
      return;
    }

    if (!store.state.audioArmed) return;
    const hwTarget = targetEl.closest('button, a.button, a.hw-btn, a.project-row');
    if (!hwTarget) return;
    fpvSynth.playSwitchClick(true);
  });

  // Custom events from demos & playground stress buttons
  window.addEventListener('fpv:load-spike', ((e: CustomEvent<{ load?: number }>) => {
    store.spikeLoad(e.detail?.load ?? 0.75);
  }) as EventListener);

  window.addEventListener('fpv:segfault', () => {
    store.triggerSegfault();
    if (store.state.audioArmed) fpvSynth.playSegfaultAlarm();
  });

  window.addEventListener('fpv:punchout', () => {
    store.triggerPunchOut();
    if (store.state.audioArmed) fpvSynth.playPunchOutSurge();
  });

  window.addEventListener('fpv:channel-hop', () => {
    store.triggerChannelHop();
    if (store.state.audioArmed) fpvSynth.playChannelHopStatic();
  });

  window.addEventListener('fpv:boot-sync', () => {
    store.triggerBootSync();
    if (store.state.audioArmed) fpvSynth.playChannelHopStatic();
  });

  // Astro View Transitions route sync
  document.addEventListener('astro:after-swap', () => {
    const changed = store.syncChannelFromPath(window.location.pathname);
    if (changed && store.state.audioArmed) {
      fpvSynth.playChannelHopStatic();
    }
  });

  // Subscribe HUD DOM elements to telemetry store
  store.subscribe((s) => {
    if (freqEl) freqEl.textContent = `${s.channel.id}·${s.channel.freqMhz}`;
    if (cellEl) cellEl.textContent = `${s.cellVoltage.toFixed(2)}V`;
    if (ampsEl) ampsEl.textContent = `${s.amps.toFixed(1)}A`;
    if (fpsEl) fpsEl.textContent = `${s.fps}FPS`;

    if (packWrap) {
      packWrap.classList.toggle('is-warn', s.cellVoltage < 3.55 && s.cellVoltage >= 3.38);
      packWrap.classList.toggle('is-crit', s.cellVoltage < 3.38);
    }

    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const dir = dirs[Math.round(s.headingDeg / 45) % 8];
    if (headingEl) headingEl.textContent = `HDG ${String(s.headingDeg).padStart(3, '0')}° ${dir}`;
    if (lqEl) lqEl.textContent = `LQ ${s.vtxMode === 'analog' ? '2' : '9'}:${s.lq}`;

    if (modeReadoutEl) {
      const vtxLabel =
        s.vtxMode === 'bench' ? 'LOS // BENCH 25MW' : s.vtxMode === 'hdzero' ? 'AIRMODE // HDZ 800MW' : 'UNHINGED // CVBS PIT-OFF';
      modeReadoutEl.textContent = vtxLabel;
    }

    if (packBottomEl) {
      const lowVolt = s.cellVoltage < 3.45 ? ' ** LAND NOW **' : '';
      packBottomEl.textContent = `4S ${s.packVoltage.toFixed(1)}V (${s.cellVoltage.toFixed(2)}V/C) · THR ${s.throttlePct}%${lowVolt}`;
    }

    // Horizon pitch/roll transform
    const ty = -50 + s.pitchDeg * 1.8;
    if (horizonLeft) horizonLeft.style.transform = `translateY(${ty}%) rotate(${s.rollDeg}deg)`;
    if (horizonRight) horizonRight.style.transform = `translateY(${ty}%) rotate(${s.rollDeg}deg)`;

    // Center alert banner
    if (alertEl) {
      const autoLowVolt = !s.alertText && s.cellVoltage < 3.4 ? '** LOW BATTERY // VOLTAGE SAG **' : '';
      const activeText = s.alertText || autoLowVolt;
      alertEl.hidden = !activeText;
      if (activeText) {
        alertEl.textContent = activeText;
        alertEl.dataset.level = s.alertText ? s.alertLevel : 'warn';
      }
    }

    // Sync active buttons & links
    for (const btn of vtxBtns) {
      const active = btn.dataset.setVtx === s.vtxMode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', String(active));
    }

    if (audioBtn && audioLabel) {
      audioBtn.classList.toggle('is-armed', s.audioArmed);
      audioBtn.setAttribute('aria-pressed', String(s.audioArmed));
      audioLabel.textContent = s.audioArmed ? 'AUDIO: ARMED' : 'AUDIO: SAFE';
    }

    for (const link of chLinks) {
      const isCurrent = link.dataset.chId === s.channel.id;
      link.classList.toggle('is-active', isCurrent);
      if (isCurrent) {
        link.setAttribute('aria-current', 'page');
      } else {
        link.removeAttribute('aria-current');
      }
    }
  });

  // Non-blocking 1.2s OSD sync-lock reveal once per browser session
  try {
    if (!window.sessionStorage.getItem('ross_fpv_booted')) {
      window.sessionStorage.setItem('ross_fpv_booted', '1');
      store.triggerBootSync();
    }
  } catch {
    store.triggerBootSync();
  }
}
