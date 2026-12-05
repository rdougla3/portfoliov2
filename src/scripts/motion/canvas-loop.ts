import { getFpvStore } from '../state/vtx-store';

export type CanvasFrameCallback = (
  ctx: CanvasRenderingContext2D,
  timeSec: number,
  dtSec: number,
  canvas: HTMLCanvasElement,
) => void;

export interface ManagedCanvasOptions {
  /** Margin around viewport before waking up the canvas loop */
  rootMargin?: string;
  /** Optional status element updated with LIVE / PAUSED (OFFSCREEN) */
  statusBadge?: HTMLElement | null;
}

/**
 * Runs a 2D canvas animation loop that automatically pauses via IntersectionObserver
 * when scrolled offscreen, when the browser tab is hidden, or when VTX mode is BENCH
 * (which auto-engages on first visit if OS prefers-reduced-motion is set, unless the user
 * explicitly flips the HUD switch to HDZERO or ANALOG).
 */
export class ManagedCanvasLoop {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private callback: CanvasFrameCallback;
  private statusBadge: HTMLElement | null;
  private observer: IntersectionObserver | null = null;
  private unsubStore: (() => void) | null = null;

  private isVisible = false;
  private running = false;
  private rafId = 0;
  private lastTime = 0;
  private destroyed = false;
  private lastVtxMode = '';

  private onVisibilityChange = () => {
    this.evaluateRunState();
  };

  constructor(canvas: HTMLCanvasElement, callback: CanvasFrameCallback, options: ManagedCanvasOptions = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.callback = callback;
    this.statusBadge = options.statusBadge ?? null;

    if (this.ctx) {
      this.callback(this.ctx, performance.now() * 0.001, 0.016, this.canvas);
    }

    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.target === this.canvas) {
            this.isVisible = entry.isIntersecting;
            this.evaluateRunState();
          }
        }
      },
      { rootMargin: options.rootMargin ?? '64px' },
    );

    this.observer.observe(this.canvas);
    document.addEventListener('visibilitychange', this.onVisibilityChange);

    const store = getFpvStore();
    this.lastVtxMode = store.state.vtxMode;
    this.unsubStore = store.subscribe((s) => {
      if (s.vtxMode !== this.lastVtxMode) {
        this.lastVtxMode = s.vtxMode;
        this.evaluateRunState();
      }
    });

    document.addEventListener(
      'astro:before-swap',
      () => {
        this.destroy();
      },
      { once: true },
    );
  }

  private evaluateRunState(): void {
    if (this.destroyed) return;
    const isBench = getFpvStore().state.vtxMode === 'bench';
    const shouldRun = this.isVisible && !document.hidden && !isBench;

    if (shouldRun && !this.running) {
      this.running = true;
      this.lastTime = performance.now();
      this.canvas.dataset.rafState = 'running';
      if (this.statusBadge) {
        this.statusBadge.textContent = 'RAF: ACTIVE';
        this.statusBadge.dataset.paused = 'false';
      }
      this.rafId = window.requestAnimationFrame((t) => this.tick(t));
    } else if (!shouldRun && this.running) {
      this.running = false;
      window.cancelAnimationFrame(this.rafId);
      this.canvas.dataset.rafState = 'paused';
      if (this.statusBadge) {
        this.statusBadge.textContent = document.hidden
          ? 'RAF: TAB HIDDEN'
          : isBench
            ? 'RAF: BENCH PAUSED'
            : 'RAF: PAUSED OFFSCREEN';
        this.statusBadge.dataset.paused = 'true';
      }
    } else if (!this.running && this.statusBadge) {
      this.canvas.dataset.rafState = 'paused';
      this.statusBadge.textContent = isBench ? 'RAF: BENCH PAUSED' : 'RAF: PAUSED OFFSCREEN';
      this.statusBadge.dataset.paused = 'true';
    }
  }

  private tick(now: number): void {
    if (!this.running || this.destroyed || !this.ctx) return;
    if (!document.body.contains(this.canvas)) {
      this.destroy();
      return;
    }

    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    this.callback(this.ctx, now * 0.001, dt, this.canvas);
    this.rafId = window.requestAnimationFrame((t) => this.tick(t));
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.running = false;
    window.cancelAnimationFrame(this.rafId);
    this.observer?.disconnect();
    this.observer = null;
    this.unsubStore?.();
    this.unsubStore = null;
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
  }
}
