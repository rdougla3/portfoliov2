export type VtxMode = 'bench' | 'hdzero' | 'analog';
export type VtxChannelId = 'R1' | 'R2' | 'R3' | 'R4' | 'R8';

export interface VtxChannelInfo {
  id: VtxChannelId;
  freqMhz: number;
  label: string;
  href: string;
}

export const VTX_CHANNELS: VtxChannelInfo[] = [
  { id: 'R1', freqMhz: 5658, label: 'HOME', href: '/' },
  { id: 'R2', freqMhz: 5695, label: 'PROJECTS', href: '/projects/' },
  { id: 'R3', freqMhz: 5732, label: 'EXPERIENCE', href: '/experience/' },
  { id: 'R4', freqMhz: 5769, label: 'ABOUT', href: '/about/' },
  { id: 'R8', freqMhz: 5917, label: 'BENCH', href: '/playground/' },
];

export interface ShaderTuningParams {
  baseSpeed: number;
  scrollBoost: number;
  tiltAuthority: number;
  gateGlow: number;
  hdzeroSparkle: number;
  analogBarrel: number;
  analogMultipath: number;
  analogChroma: number;
}

export const DEFAULT_TUNING_PARAMS: ShaderTuningParams = {
  baseSpeed: 6.5,
  scrollBoost: 18.0,
  tiltAuthority: 1.0,
  gateGlow: 1.0,
  hdzeroSparkle: 0.35,
  analogBarrel: 0.16,
  analogMultipath: 0.56,
  analogChroma: 0.58,
};

export interface FpvTelemetryState {
  vtxMode: VtxMode;
  audioArmed: boolean;
  channel: VtxChannelInfo;
  fps: number;
  cpuLoad: number;
  amps: number;
  cellVoltage: number;
  packVoltage: number;
  pitchDeg: number;
  rollDeg: number;
  headingDeg: number;
  throttlePct: number;
  lq: number;
  burst: number;
  alertText: string;
  alertLevel: 'none' | 'warn' | 'crit';
  params: ShaderTuningParams;
}

type Listener = (state: FpvTelemetryState) => void;

const STORAGE_VTX_KEY = 'ross_fpv_vtx_mode';

export function channelForPath(pathname: string): VtxChannelInfo {
  if (pathname.startsWith('/playground')) return VTX_CHANNELS[4];
  if (pathname.startsWith('/projects')) return VTX_CHANNELS[1];
  if (pathname.startsWith('/experience') || pathname.startsWith('/resume')) return VTX_CHANNELS[2];
  if (pathname.startsWith('/about')) return VTX_CHANNELS[3];
  return VTX_CHANNELS[0];
}

class FpvStore {
  state: FpvTelemetryState;
  private listeners = new Set<Listener>();
  private alertClearTimer: number | null = null;

  constructor() {
    const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let urlMode: VtxMode | null = null;
    let savedMode: VtxMode | null = null;
    if (typeof window !== 'undefined') {
      const q = new URLSearchParams(window.location.search);
      const rawUrl = (q.get('vtx') || q.get('mode') || '').toLowerCase();
      if (rawUrl === 'bench' || rawUrl === 'hdzero' || rawUrl === 'analog') {
        urlMode = rawUrl;
      }
      try {
        const raw = window.localStorage.getItem(STORAGE_VTX_KEY);
        if (raw === 'bench' || raw === 'hdzero' || raw === 'analog') savedMode = raw;
      } catch {
        // Ignore storage restrictions
      }
    }

    const initialMode: VtxMode = urlMode ?? savedMode ?? (reduced ? 'bench' : 'hdzero');
    const initialChannel = typeof window !== 'undefined' ? channelForPath(window.location.pathname) : VTX_CHANNELS[0];

    this.state = {
      vtxMode: initialMode,
      audioArmed: false, // Strictly opt-in: always starts SAFE
      channel: initialChannel,
      fps: 60,
      cpuLoad: 0.08,
      amps: 6.4,
      cellVoltage: 4.16,
      packVoltage: 16.64,
      pitchDeg: 0,
      rollDeg: 0,
      headingDeg: 342,
      throttlePct: 24,
      lq: 100,
      burst: 0,
      alertText: '',
      alertLevel: 'none',
      params: { ...DEFAULT_TUNING_PARAMS },
    };

    this.syncDomMode();
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  emit(): void {
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private syncDomMode(): void {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.vtx = this.state.vtxMode;
    }
  }

  setVtxMode(mode: VtxMode): void {
    if (this.state.vtxMode === mode) return;
    this.state.vtxMode = mode;
    this.state.burst = Math.max(this.state.burst, mode === 'bench' ? 0.15 : 0.75);
    try {
      window.localStorage.setItem(STORAGE_VTX_KEY, mode);
    } catch {
      // Ignore
    }
    this.syncDomMode();
    this.emit();
  }

  setAudioArmed(armed: boolean): void {
    if (this.state.audioArmed === armed) return;
    this.state.audioArmed = armed;
    this.flashAlert(armed ? 'AUDIO SYNTH // ARMED' : 'AUDIO SYNTH // SAFE', 'none', 1400);
    this.emit();
  }

  syncChannelFromPath(pathname: string): boolean {
    const next = channelForPath(pathname);
    const changed = next.id !== this.state.channel.id;
    this.state.channel = next;
    if (changed) {
      this.triggerChannelHop();
    } else {
      this.emit();
    }
    return changed;
  }

  updateParam<K extends keyof ShaderTuningParams>(key: K, value: ShaderTuningParams[K]): void {
    this.state.params[key] = value;
    this.emit();
  }

  resetParams(): void {
    this.state.params = { ...DEFAULT_TUNING_PARAMS };
    this.flashAlert('OSD PARAMS // FACTORY RESET', 'none', 1500);
    this.emit();
  }

  spikeLoad(amount: number): void {
    this.state.cpuLoad = Math.min(1, Math.max(this.state.cpuLoad, amount));
  }

  triggerChannelHop(): void {
    this.state.burst = 0.65;
    if (typeof document !== 'undefined' && this.state.vtxMode !== 'bench') {
      const root = document.documentElement;
      root.classList.remove('is-channel-hopping');
      void root.offsetWidth;
      root.classList.add('is-channel-hopping');
      window.setTimeout(() => root.classList.remove('is-channel-hopping'), 230);
    }
    this.emit();
  }

  triggerBootSync(): void {
    this.state.burst = 0.9;
    this.flashAlert(`VTX LOCK // ${this.state.channel.id} ${this.state.channel.freqMhz}MHZ`, 'none', 1600);
    if (typeof document !== 'undefined' && this.state.vtxMode !== 'bench') {
      const root = document.documentElement;
      root.classList.remove('is-boot-syncing');
      void root.offsetWidth;
      root.classList.add('is-boot-syncing');
      window.setTimeout(() => root.classList.remove('is-boot-syncing'), 1150);
    }
    this.emit();
  }

  triggerPunchOut(): void {
    this.state.cpuLoad = 1.0;
    this.state.burst = 0.85;
    this.flashAlert('** 128A PUNCH-OUT // PACK SAG **', 'warn', 2200);
    this.emit();
  }

  triggerSegfault(): void {
    this.state.cpuLoad = 1.0;
    this.state.burst = 1.0;
    this.flashAlert('** SEGFAULT // CORE DUMPED (SIGSEGV) **', 'crit', 2800);
    if (typeof document !== 'undefined' && this.state.vtxMode !== 'bench') {
      const root = document.documentElement;
      root.classList.remove('is-segfaulting');
      void root.offsetWidth;
      root.classList.add('is-segfaulting');
      window.setTimeout(() => root.classList.remove('is-segfaulting'), 500);
    }
    this.emit();
  }

  flashAlert(text: string, level: 'none' | 'warn' | 'crit', durationMs = 2000): void {
    this.state.alertText = text;
    this.state.alertLevel = level;
    if (this.alertClearTimer !== null) {
      window.clearTimeout(this.alertClearTimer);
    }
    this.alertClearTimer = window.setTimeout(() => {
      this.state.alertText = '';
      this.state.alertLevel = 'none';
      this.emit();
    }, durationMs);
    this.emit();
  }
}

declare global {
  interface Window {
    __FPV_STORE__?: FpvStore;
  }
}

export function getFpvStore(): FpvStore {
  if (typeof window === 'undefined') {
    return new FpvStore();
  }
  if (!window.__FPV_STORE__) {
    window.__FPV_STORE__ = new FpvStore();
  }
  return window.__FPV_STORE__;
}
