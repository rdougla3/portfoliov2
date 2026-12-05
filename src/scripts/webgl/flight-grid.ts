import { getFpvStore } from '../state/vtx-store';
import { FLIGHT_FRAGMENT_SHADER, FLIGHT_VERTEX_SHADER } from './shaders';

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Unable to allocate WebGL shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader compile error: ${info}`);
  }
  return shader;
}

export class FlightGridRenderer {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private ctx2d: CanvasRenderingContext2D | null = null;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};

  private rafId = 0;
  private running = false;
  private lastTime = 0;
  private travel = 0;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private lastHudPush = 0;

  private pointerTargetX = 0;
  private pointerTargetY = 0;
  private smoothRoll = 0;
  private smoothPitch = 0;
  private smoothYaw = 0;
  private scrollVelocity = 0;
  private lastScrollY = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.initContext();
    this.bindInputListeners();
    this.resize();
  }

  private initContext(): void {
    const gl = this.canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    });

    if (!gl) {
      this.ctx2d = this.canvas.getContext('2d');
      return;
    }

    try {
      const vs = compileShader(gl, gl.VERTEX_SHADER, FLIGHT_VERTEX_SHADER);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FLIGHT_FRAGMENT_SHADER);
      const prog = gl.createProgram();
      if (!prog) throw new Error('Unable to create program');
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        throw new Error(`Program link failed: ${gl.getProgramInfoLog(prog)}`);
      }
      gl.deleteShader(vs);
      gl.deleteShader(fs);

      this.gl = gl;
      this.program = prog;
      this.vao = gl.createVertexArray();

      const names = [
        'u_res',
        'u_time',
        'u_travel',
        'u_roll',
        'u_pitch',
        'u_yaw',
        'u_mode',
        'u_alert',
        'u_burst',
        'u_load',
        'u_gateGlow',
        'u_hdzeroSparkle',
        'u_analogBarrel',
        'u_analogMultipath',
        'u_analogChroma',
      ];
      for (const name of names) {
        this.uniforms[name] = gl.getUniformLocation(prog, name);
      }
    } catch (err) {
      console.warn('WebGL2 flight shader fallback to 2D canvas:', err);
      this.gl = null;
      this.ctx2d = this.canvas.getContext('2d');
    }
  }

  private bindInputListeners(): void {
    window.addEventListener(
      'pointermove',
      (e) => {
        const nx = (e.clientX / Math.max(window.innerWidth, 1)) * 2 - 1;
        const ny = (e.clientY / Math.max(window.innerHeight, 1)) * 2 - 1;
        this.pointerTargetX = Math.max(-1, Math.min(1, nx));
        this.pointerTargetY = Math.max(-1, Math.min(1, ny));
      },
      { passive: true },
    );

    this.lastScrollY = window.scrollY;
    window.addEventListener(
      'scroll',
      () => {
        const dy = window.scrollY - this.lastScrollY;
        this.lastScrollY = window.scrollY;
        this.scrollVelocity = Math.max(-60, Math.min(60, this.scrollVelocity + dy * 0.08));
      },
      { passive: true },
    );

    window.addEventListener('resize', () => this.resize(), { passive: true });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.stop();
      } else {
        this.start();
      }
    });
  }

  resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.floor(window.innerWidth * dpr));
    const height = Math.max(1, Math.floor(window.innerHeight * dpr));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.rafId = window.requestAnimationFrame((t) => this.tick(t));
  }

  stop(): void {
    this.running = false;
    window.cancelAnimationFrame(this.rafId);
  }

  private tick(now: number): void {
    if (!this.running) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    const store = getFpvStore();
    const s = store.state;
    const p = s.params;
    const reduced = s.vtxMode === 'bench';

    // Damped flight dynamics
    const auth = reduced ? 0 : p.tiltAuthority;
    const targetRoll = -this.pointerTargetX * 0.16 * auth;
    const targetPitch = -this.pointerTargetY * 0.11 * auth - Math.max(-0.14, Math.min(0.14, this.scrollVelocity * 0.004));
    const targetYaw = this.pointerTargetX * 0.45 * auth;

    const spring = 1 - Math.exp(-7.5 * dt);
    this.smoothRoll += (targetRoll - this.smoothRoll) * spring;
    this.smoothPitch += (targetPitch - this.smoothPitch) * spring;
    this.smoothYaw += (targetYaw - this.smoothYaw) * spring;

    this.scrollVelocity *= Math.exp(-5.2 * dt);
    s.burst *= Math.exp(-4.6 * dt);
    if (s.burst < 0.004) s.burst = 0;

    // Decay transient CPU/amp load toward ambient hover
    const scrollLoad = Math.min(0.65, Math.abs(this.scrollVelocity) * 0.025);
    const targetLoad = Math.max(0.07 + scrollLoad, s.cpuLoad * Math.exp(-1.5 * dt));
    s.cpuLoad = targetLoad;

    const forwardSpeed = reduced
      ? 0
      : p.baseSpeed + Math.abs(this.scrollVelocity) * p.scrollBoost * 0.08 + s.cpuLoad * 14.0;
    this.travel += forwardSpeed * dt;

    // Compute simulated 4S LiPo telemetry (amps, sagged cell voltage, LQ)
    s.throttlePct = Math.min(100, Math.round(18 + (forwardSpeed / 28) * 72));
    s.amps = +(4.8 + s.cpuLoad * 122.0 + Math.abs(this.smoothRoll) * 18.0).toFixed(1);
    const restingCell = 4.18;
    const sag = s.cpuLoad * 0.86 + (s.burst > 0.2 ? 0.12 : 0);
    s.cellVoltage = +Math.max(3.18, restingCell - sag).toFixed(2);
    s.packVoltage = +(s.cellVoltage * 4).toFixed(1);
    s.lq = s.vtxMode === 'bench' ? 100 : Math.max(64, Math.round(100 - s.burst * 28 - s.cpuLoad * 8));

    s.rollDeg = Math.round((this.smoothRoll * 180) / Math.PI);
    s.pitchDeg = Math.round((this.smoothPitch * 180) / Math.PI);
    s.headingDeg = (Math.round(342 + ((this.smoothYaw * 180) / Math.PI) * 0.8) + 360) % 360;

    // FPS tracking
    this.fpsAccum += dt;
    this.fpsFrames += 1;
    if (this.fpsAccum >= 0.4) {
      s.fps = Math.min(240, Math.round(this.fpsFrames / this.fpsAccum));
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    // Push OSD DOM telemetry updates at ~20Hz so DOM work stays feather-light
    if (now - this.lastHudPush > 50) {
      this.lastHudPush = now;
      store.emit();
    }

    if (this.gl && this.program) {
      this.renderWebGL(now * 0.001);
    } else if (this.ctx2d) {
      this.renderCanvasFallback();
    }

    this.rafId = window.requestAnimationFrame((t) => this.tick(t));
  }

  private renderWebGL(timeSec: number): void {
    const gl = this.gl!;
    const s = getFpvStore().state;
    const p = s.params;

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);

    const modeInt = s.vtxMode === 'bench' ? 0 : s.vtxMode === 'hdzero' ? 1 : 2;
    const alertInt =
      s.alertLevel === 'crit'
        ? 2
        : s.alertLevel === 'warn' || s.cellVoltage < 3.5
          ? 1
          : 0;

    gl.uniform2f(this.uniforms.u_res, this.canvas.width, this.canvas.height);
    gl.uniform1f(this.uniforms.u_time, timeSec);
    gl.uniform1f(this.uniforms.u_travel, this.travel);
    gl.uniform1f(this.uniforms.u_roll, this.smoothRoll);
    gl.uniform1f(this.uniforms.u_pitch, this.smoothPitch);
    gl.uniform1f(this.uniforms.u_yaw, this.smoothYaw);
    gl.uniform1i(this.uniforms.u_mode, modeInt);
    gl.uniform1i(this.uniforms.u_alert, alertInt);
    gl.uniform1f(this.uniforms.u_burst, s.burst);
    gl.uniform1f(this.uniforms.u_load, s.cpuLoad);
    gl.uniform1f(this.uniforms.u_gateGlow, p.gateGlow);
    gl.uniform1f(this.uniforms.u_hdzeroSparkle, p.hdzeroSparkle);
    gl.uniform1f(this.uniforms.u_analogBarrel, p.analogBarrel);
    gl.uniform1f(this.uniforms.u_analogMultipath, p.analogMultipath);
    gl.uniform1f(this.uniforms.u_analogChroma, p.analogChroma);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private renderCanvasFallback(): void {
    const ctx = this.ctx2d!;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.fillStyle = '#050907';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(166, 255, 77, 0.22)';
    ctx.lineWidth = 1;
    const horizon = h * 0.45 + this.smoothPitch * h * 0.4;
    for (let i = -8; i <= 8; i++) {
      ctx.beginPath();
      ctx.moveTo(w * 0.5 + i * 24, horizon);
      ctx.lineTo(w * 0.5 + i * 160, h);
      ctx.stroke();
    }
  }
}

declare global {
  interface Window {
    __FPV_RENDERER__?: FlightGridRenderer;
  }
}

export function mountFlightGrid(canvas: HTMLCanvasElement): FlightGridRenderer {
  if (!window.__FPV_RENDERER__) {
    window.__FPV_RENDERER__ = new FlightGridRenderer(canvas);
    window.__FPV_RENDERER__.start();
  }
  return window.__FPV_RENDERER__;
}
