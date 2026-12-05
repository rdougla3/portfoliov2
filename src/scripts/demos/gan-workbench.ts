interface RawGanWeights {
  latent_dim: number;
  layers: Record<string, number[][] | number[]>;
}

interface CompiledGanNet {
  latentDim: number;
  w0: Float32Array;
  s0: Float32Array;
  b0: Float32Array;
  w3: Float32Array;
  s3: Float32Array;
  b3: Float32Array;
  w6: Float32Array;
  s6: Float32Array;
  b6: Float32Array;
  w9: Float32Array;
  b9: Float32Array;
  h1: Float32Array;
  h2: Float32Array;
  h3: Float32Array;
  out: Float32Array;
}

type PaletteMode = 'phosphor' | 'mono' | 'thermal';

function randn(): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

function randomLatent(dim: number): Float32Array {
  const arr = new Float32Array(dim);
  for (let i = 0; i < dim; i++) arr[i] = randn();
  return arr;
}

function slerpLatent(out: Float32Array, a: Float32Array, b: Float32Array, t: number): void {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < out.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na * nb) || 1;
  const cosOmega = Math.max(-0.9995, Math.min(0.9995, dot / denom));
  const omega = Math.acos(cosOmega);
  const sinOmega = Math.sin(omega);

  if (sinOmega < 1e-4) {
    for (let i = 0; i < out.length; i++) out[i] = a[i] * (1 - t) + b[i] * t;
    return;
  }

  const wA = Math.sin((1 - t) * omega) / sinOmega;
  const wB = Math.sin(t * omega) / sinOmega;
  for (let i = 0; i < out.length; i++) {
    out[i] = a[i] * wA + b[i] * wB;
  }
}

function packMatrix(rows: number[][]): Float32Array {
  const rCount = rows.length;
  const cCount = rows[0].length;
  const flat = new Float32Array(rCount * cCount);
  let offset = 0;
  for (let r = 0; r < rCount; r++) {
    const row = rows[r];
    for (let c = 0; c < cCount; c++) {
      flat[offset++] = row[c];
    }
  }
  return flat;
}

/**
 * Pre-fuses Linear bias + BatchNorm into: y = LeakyReLU((W·x + linearBias - mean) * gamma/sqrt(var+eps) + beta)
 *   => y = LeakyReLU((W·x) * scale + fusedShift)
 */
function fuseLinearBatchNorm(
  linearBias: number[],
  gamma: number[],
  beta: number[],
  mean: number[],
  variance: number[],
): { scale: Float32Array; shift: Float32Array } {
  const n = linearBias.length;
  const scale = new Float32Array(n);
  const shift = new Float32Array(n);
  const eps = 1e-5;
  for (let i = 0; i < n; i++) {
    const s = gamma[i] / Math.sqrt(variance[i] + eps);
    scale[i] = s;
    shift[i] = (linearBias[i] - mean[i]) * s + beta[i];
  }
  return { scale, shift };
}

function compileWeights(raw: RawGanWeights): CompiledGanNet {
  const L = raw.layers;
  if (!L['net.0.weight']) throw new Error('Unsupported generator architecture');

  const f0 = fuseLinearBatchNorm(
    L['net.0.bias'] as number[],
    L['net.1.weight'] as number[],
    L['net.1.bias'] as number[],
    L['net.1.running_mean'] as number[],
    L['net.1.running_var'] as number[],
  );
  const f3 = fuseLinearBatchNorm(
    L['net.3.bias'] as number[],
    L['net.4.weight'] as number[],
    L['net.4.bias'] as number[],
    L['net.4.running_mean'] as number[],
    L['net.4.running_var'] as number[],
  );
  const f6 = fuseLinearBatchNorm(
    L['net.6.bias'] as number[],
    L['net.7.weight'] as number[],
    L['net.7.bias'] as number[],
    L['net.7.running_mean'] as number[],
    L['net.7.running_var'] as number[],
  );

  return {
    latentDim: raw.latent_dim || 128,
    w0: packMatrix(L['net.0.weight'] as number[][]),
    s0: f0.scale,
    b0: f0.shift,
    w3: packMatrix(L['net.3.weight'] as number[][]),
    s3: f3.scale,
    b3: f3.shift,
    w6: packMatrix(L['net.6.weight'] as number[][]),
    s6: f6.scale,
    b6: f6.shift,
    w9: packMatrix(L['net.9.weight'] as number[][]),
    b9: new Float32Array(L['net.9.bias'] as number[]),
    h1: new Float32Array(512),
    h2: new Float32Array(1024),
    h3: new Float32Array(1024),
    out: new Float32Array(784),
  };
}

function forwardBlockLeaky(
  x: Float32Array,
  inLen: number,
  w: Float32Array,
  scale: Float32Array,
  shift: Float32Array,
  out: Float32Array,
  outLen: number,
): void {
  let wOff = 0;
  for (let r = 0; r < outLen; r++) {
    let sum = 0;
    for (let c = 0; c < inLen; c++) {
      sum += w[wOff + c] * x[c];
    }
    wOff += inLen;
    const v = sum * scale[r] + shift[r];
    out[r] = v >= 0 ? v : v * 0.2;
  }
}

function forwardGenerator(net: CompiledGanNet, z: Float32Array): number {
  const t0 = performance.now();
  forwardBlockLeaky(z, net.latentDim, net.w0, net.s0, net.b0, net.h1, 512);
  forwardBlockLeaky(net.h1, 512, net.w3, net.s3, net.b3, net.h2, 1024);
  forwardBlockLeaky(net.h2, 1024, net.w6, net.s6, net.b6, net.h3, 1024);

  const w9 = net.w9;
  const b9 = net.b9;
  const h3 = net.h3;
  const out = net.out;
  let wOff = 0;
  for (let r = 0; r < 784; r++) {
    let sum = b9[r];
    for (let c = 0; c < 1024; c++) {
      sum += w9[wOff + c] * h3[c];
    }
    wOff += 1024;
    out[r] = Math.tanh(sum);
  }
  return performance.now() - t0;
}

function colorizeSample(norm01: number, palette: PaletteMode): [number, number, number] {
  const v = Math.max(0, Math.min(1, norm01));
  if (palette === 'mono') {
    const g = Math.round(v * 255);
    return [g, g, g];
  }
  if (palette === 'thermal') {
    if (v < 0.35) {
      const t = v / 0.35;
      return [Math.round(t * 140), Math.round(t * 18), Math.round(t * 110)];
    }
    if (v < 0.75) {
      const t = (v - 0.35) / 0.4;
      return [Math.round(140 + t * 115), Math.round(18 + t * 158), Math.round(110 * (1 - t))];
    }
    const t = (v - 0.75) / 0.25;
    return [255, Math.round(176 + t * 79), Math.round(t * 220)];
  }
  // phosphor
  const glow = Math.pow(v, 0.92);
  return [Math.round(6 + glow * 164), Math.round(11 + glow * 244), Math.round(8 + glow * 74)];
}

function paintOutput28(canvas: HTMLCanvasElement, values: Float32Array, palette: PaletteMode): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const img = ctx.createImageData(28, 28);
  for (let i = 0; i < 784; i++) {
    const norm = (values[i] + 1) * 0.5;
    const [r, g, b] = colorizeSample(norm, palette);
    const o = i * 4;
    img.data[o] = r;
    img.data[o + 1] = g;
    img.data[o + 2] = b;
    img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

function paintFeatureMap(canvas: HTMLCanvasElement, act: Float32Array, cols: number, rows: number, palette: PaletteMode): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < act.length; i++) {
    if (act[i] < min) min = act[i];
    if (act[i] > max) max = act[i];
  }
  const span = max - min || 1;
  const img = ctx.createImageData(cols, rows);
  for (let i = 0; i < cols * rows; i++) {
    const norm = i < act.length ? (act[i] - min) / span : 0;
    const [r, g, b] = colorizeSample(norm, palette);
    const o = i * 4;
    img.data[o] = r;
    img.data[o + 1] = g;
    img.data[o + 2] = b;
    img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

export function initGanWorkbench(): void {
  const demo = document.querySelector<HTMLElement>('[data-gan-workbench]');
  if (!demo || demo.dataset.bound === 'true') return;
  demo.dataset.bound = 'true';

  const weightsUrl = demo.dataset.weightsUrl!;
  const expectedBytes = Number(demo.dataset.expectedBytes || 53462422);

  const mainCanvas = demo.querySelector<HTMLCanvasElement>('[data-gan-main]')!;
  const l1Canvas = demo.querySelector<HTMLCanvasElement>('[data-gan-l1]')!;
  const l2Canvas = demo.querySelector<HTMLCanvasElement>('[data-gan-l2]')!;
  const l3Canvas = demo.querySelector<HTMLCanvasElement>('[data-gan-l3]')!;
  const l4Canvas = demo.querySelector<HTMLCanvasElement>('[data-gan-l4]')!;

  const statusEl = demo.querySelector<HTMLElement>('[data-gan-status]')!;
  const msEl = demo.querySelector<HTMLElement>('[data-gan-ms]')!;
  const dlWrap = demo.querySelector<HTMLElement>('[data-gan-dl-wrap]')!;
  const dlBar = demo.querySelector<HTMLElement>('[data-gan-dl-bar]')!;
  const dlPct = demo.querySelector<HTMLElement>('[data-gan-dl-pct]')!;

  const sampleBtn = demo.querySelector<HTMLButtonElement>('[data-gan-sample]')!;
  const driftBtn = demo.querySelector<HTMLButtonElement>('[data-gan-drift]')!;
  const basisBtn = demo.querySelector<HTMLButtonElement>('[data-gan-reseed]')!;
  const loadBtn = demo.querySelector<HTMLButtonElement>('[data-gan-load]');
  const padEl = demo.querySelector<HTMLElement>('[data-gan-pad]')!;
  const padDot = demo.querySelector<HTMLElement>('[data-gan-pad-dot]')!;
  const padCoords = demo.querySelector<HTMLElement>('[data-gan-pad-coords]')!;
  const paletteBtns = Array.from(demo.querySelectorAll<HTMLButtonElement>('[data-gan-palette]'));

  let net: CompiledGanNet | null = null;
  let palette: PaletteMode = 'phosphor';
  let drifting = false;
  let driftRaf = 0;

  let zCur = new Float32Array(128);
  let anchorA = randomLatent(128);
  let anchorB = randomLatent(128);
  let driftPhase = 0;

  // 2D Latent Explorer basis vectors (orthogonalized-ish random unit directions scaled by sqrt(128))
  let basisX1 = randomLatent(128);
  let basisX2 = randomLatent(128);
  let basisY1 = randomLatent(128);
  let basisY2 = randomLatent(128);

  const renderFromLatent = (z: Float32Array) => {
    if (!net) return;
    const ms = forwardGenerator(net, z);
    paintOutput28(mainCanvas, net.out, palette);
    paintFeatureMap(l1Canvas, net.h1, 32, 16, palette);
    paintFeatureMap(l2Canvas, net.h2, 32, 32, palette);
    paintFeatureMap(l3Canvas, net.h3, 32, 32, palette);
    paintOutput28(l4Canvas, net.out, palette);
    msEl.textContent = `FWD ${ms.toFixed(1)} MS`;
  };

  // Paint attractive idle grid before weights load
  paintFeatureMap(mainCanvas, new Float32Array(784), 28, 28, palette);

  async function downloadAndCompile(): Promise<void> {
    if (loadBtn) loadBtn.disabled = true;
    dlWrap.hidden = false;
    statusEl.textContent = 'Streaming 2.45M-parameter generator weights from edge cache…';

    try {
      const response = await fetch(weightsUrl);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      const total = Number(response.headers.get('content-length')) || expectedBytes;
      let rawJson = '';

      if (response.body) {
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let received = 0;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            received += value.byteLength;
            const pct = Math.min(99, Math.round((received / total) * 100));
            dlBar.style.width = `${pct}%`;
            dlPct.textContent = `${(received / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB (${pct}%)`;
          }
        }

        const merged = new Uint8Array(received);
        let offset = 0;
        for (const chunk of chunks) {
          merged.set(chunk, offset);
          offset += chunk.byteLength;
        }
        rawJson = new TextDecoder().decode(merged);
      } else {
        rawJson = await response.text();
      }

      dlBar.style.width = '100%';
      dlPct.textContent = 'COMPILING FLOAT32 TENSORS…';
      await new Promise((r) => window.setTimeout(r, 16));

      const parsed = JSON.parse(rawJson) as RawGanWeights;
      net = compileWeights(parsed);

      zCur = randomLatent(net.latentDim);
      anchorA = randomLatent(net.latentDim);
      anchorB = randomLatent(net.latentDim);

      sampleBtn.disabled = false;
      driftBtn.disabled = false;
      basisBtn.disabled = false;
      padEl.classList.add('is-ready');
      dlWrap.hidden = true;
      if (loadBtn) loadBtn.hidden = true;

      window.dispatchEvent(new CustomEvent('fpv:load-spike', { detail: { load: 0.72 } }));
      renderFromLatent(zCur);
      statusEl.textContent = 'Generator online — click Sample, toggle 60fps Auto-Drift, or scrub the 128D XY Pad.';
    } catch {
      dlWrap.hidden = true;
      if (loadBtn) loadBtn.disabled = false;
      statusEl.textContent =
        'Model weights endpoint unavailable right now (served via Cloudflare Tunnel / edge cache on portfolio.observalabs.link).';
    }
  }

  loadBtn?.addEventListener('click', () => {
    void downloadAndCompile();
  });

  // Auto-start download immediately when visiting /projects/gan-mnist/
  void downloadAndCompile();

  function stopDrift(): void {
    if (!drifting) return;
    drifting = false;
    window.cancelAnimationFrame(driftRaf);
    driftBtn.classList.remove('primary');
    driftBtn.textContent = 'Auto-Drift (Slerp): OFF';
  }

  sampleBtn.addEventListener('click', () => {
    if (!net) return;
    stopDrift();
    zCur = randomLatent(net.latentDim);
    window.dispatchEvent(new CustomEvent('fpv:load-spike', { detail: { load: 0.55 } }));
    renderFromLatent(zCur);
    statusEl.textContent = 'Sampled new 128D Gaussian vector z ~ N(0, I).';
  });

  driftBtn.addEventListener('click', () => {
    if (!net) return;
    if (drifting) {
      stopDrift();
      statusEl.textContent = 'Auto-drift paused.';
      return;
    }

    drifting = true;
    driftBtn.classList.add('primary');
    driftBtn.textContent = 'Auto-Drift (Slerp): LIVE';
    statusEl.textContent = 'Spherical-linear interpolating (slerp) continuously through 128D latent space…';

    let lastT = performance.now();
    const step = (now: number) => {
      if (!drifting || !net || !document.body.contains(demo)) {
        stopDrift();
        return;
      }
      const dt = Math.min(0.05, (now - lastT) / 1000);
      lastT = now;
      driftPhase += dt * 0.72;
      if (driftPhase >= 1) {
        driftPhase -= 1;
        anchorA = anchorB;
        anchorB = randomLatent(net.latentDim);
      }
      // Smooth cosine ease on slerp parameter
      const smoothT = 0.5 - 0.5 * Math.cos(driftPhase * Math.PI);
      slerpLatent(zCur, anchorA, anchorB, smoothT);
      renderFromLatent(zCur);
      driftRaf = window.requestAnimationFrame(step);
    };
    driftRaf = window.requestAnimationFrame(step);
  });

  basisBtn.addEventListener('click', () => {
    if (!net) return;
    basisX1 = randomLatent(net.latentDim);
    basisX2 = randomLatent(net.latentDim);
    basisY1 = randomLatent(net.latentDim);
    basisY2 = randomLatent(net.latentDim);
    statusEl.textContent = 'Projected XY touchpad onto a new random 128D subspace.';
  });

  // 2D XY Latent Explorer Pad
  let padDown = false;
  const scrubPad = (clientX: number, clientY: number) => {
    if (!net) return;
    stopDrift();
    const rect = padEl.getBoundingClientRect();
    const px = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(rect.width, 1)));
    const py = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(rect.height, 1)));

    padDot.style.left = `${(px * 100).toFixed(1)}%`;
    padDot.style.top = `${(py * 100).toFixed(1)}%`;
    const ux = (px * 2 - 1).toFixed(2);
    const uy = (-(py * 2 - 1)).toFixed(2);
    padCoords.textContent = `U ${ux} · V ${uy}`;

    const ax = px * Math.PI * 1.5;
    const ay = py * Math.PI * 1.5;
    const cx = Math.cos(ax);
    const sx = Math.sin(ax);
    const cy = Math.cos(ay);
    const sy = Math.sin(ay);
    const invSqrt2 = 0.70710678;

    for (let i = 0; i < net.latentDim; i++) {
      zCur[i] = (cx * basisX1[i] + sx * basisX2[i] + cy * basisY1[i] + sy * basisY2[i]) * invSqrt2;
    }
    renderFromLatent(zCur);
  };

  padEl.addEventListener('pointerdown', (e) => {
    if (!net) return;
    padDown = true;
    padEl.setPointerCapture(e.pointerId);
    scrubPad(e.clientX, e.clientY);
  });

  padEl.addEventListener('pointermove', (e) => {
    if (!padDown && e.pointerType === 'touch') return;
    if (padDown || e.buttons === 1 || e.pointerType === 'mouse') {
      if (!net) return;
      if (padDown || padEl.matches(':hover')) {
        scrubPad(e.clientX, e.clientY);
      }
    }
  });

  padEl.addEventListener('pointerup', () => {
    padDown = false;
  });

  // Palette switcher
  for (const btn of paletteBtns) {
    btn.addEventListener('click', () => {
      palette = (btn.dataset.ganPalette as PaletteMode) || 'phosphor';
      for (const b of paletteBtns) b.classList.toggle('is-active', b === btn);
      if (net) renderFromLatent(zCur);
    });
  }

  document.addEventListener(
    'astro:before-swap',
    () => {
      stopDrift();
    },
    { once: true },
  );
}
