interface FuzzerLevel {
  id: string;
  label: string;
  nativeIterations: number;
  nativeBytes: number;
  minLength: number;
  difficulty: number;
  residue: number;
  salt: number;
}

const LEVELS: FuzzerLevel[] = [
  { id: 'level-1', label: 'Level 1', nativeIterations: 1, nativeBytes: 256, minLength: 1, difficulty: 5, residue: 1, salt: 0x1f },
  { id: 'level-2', label: 'Level 2', nativeIterations: 1, nativeBytes: 256, minLength: 1, difficulty: 7, residue: 4, salt: 0x2d },
  { id: 'level-3', label: 'Level 3', nativeIterations: 13, nativeBytes: 256, minLength: 1, difficulty: 12, residue: 8, salt: 0x39 },
  { id: 'level-4', label: 'Level 4', nativeIterations: 2001, nativeBytes: 296, minLength: 31, difficulty: 11, residue: 3, salt: 0x4b },
  { id: 'level-5', label: 'Level 5', nativeIterations: 1501, nativeBytes: 286, minLength: 21, difficulty: 13, residue: 6, salt: 0x55 },
  { id: 'level-6', label: 'Level 6', nativeIterations: 1501, nativeBytes: 286, minLength: 21, difficulty: 14, residue: 9, salt: 0x63 },
  { id: 'level-7', label: 'Level 7', nativeIterations: 2, nativeBytes: 256, minLength: 1, difficulty: 8, residue: 5, salt: 0x71 },
  { id: 'level-8', label: 'Level 8', nativeIterations: 2, nativeBytes: 256, minLength: 1, difficulty: 9, residue: 7, salt: 0x84 },
  { id: 'level-10', label: 'Level 10', nativeIterations: 1503, nativeBytes: 286, minLength: 21, difficulty: 16, residue: 2, salt: 0x9a },
];

const EPOCH_SIZE = 500;
const MUTATION_RATE = 0.13;

class XorShift32 {
  state: number;
  constructor(seed: number) {
    this.state = seed >>> 0 || 1;
  }
  next(): number {
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    return this.state;
  }
  float(): number {
    return this.next() / 4294967296;
  }
  byte(): number {
    return this.next() & 255;
  }
}

function hashPayload(payload: number[], salt: number): number {
  let hash = (2166136261 ^ salt) >>> 0;
  for (let i = 0; i < payload.length; i++) {
    hash ^= (payload[i] + i + salt) & 255;
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

function crashFound(level: FuzzerLevel, payload: number[]): boolean {
  if (payload.length < level.minLength) return false;
  return hashPayload(payload, level.salt) % level.difficulty === level.residue;
}

function byteToHex(b: number): string {
  return b.toString(16).padStart(2, '0').toUpperCase();
}

export function initFuzzerWorkbench(): void {
  const demo = document.querySelector<HTMLElement>('[data-fuzzer-workbench]');
  if (!demo || demo.dataset.bound === 'true') return;
  demo.dataset.bound = 'true';

  const targetSelect = demo.querySelector<HTMLSelectElement>('[data-fuzzer-target]')!;
  const seedInput = demo.querySelector<HTMLInputElement>('[data-fuzzer-seed]')!;
  const iterationsInput = demo.querySelector<HTMLInputElement>('[data-fuzzer-iterations]')!;
  const runButton = demo.querySelector<HTMLButtonElement>('[data-run-fuzzer]')!;
  const stepButton = demo.querySelector<HTMLButtonElement>('[data-step-fuzzer]')!;
  const resetButton = demo.querySelector<HTMLButtonElement>('[data-reset-fuzzer]')!;
  const speedBtns = Array.from(demo.querySelectorAll<HTMLButtonElement>('[data-fuzz-speed]'));

  const statusEl = demo.querySelector<HTMLElement>('[data-fuzzer-status]')!;
  const stepEl = demo.querySelector<HTMLElement>('[data-fuzzer-step]')!;
  const sizeEl = demo.querySelector<HTMLElement>('[data-fuzzer-size]')!;
  const mutEl = demo.querySelector<HTMLElement>('[data-fuzzer-mutations]')!;
  const progressEl = demo.querySelector<HTMLElement>('[data-fuzzer-progress]')!;
  const byteGrid = demo.querySelector<HTMLElement>('[data-byte-grid]')!;
  const hexDump = demo.querySelector<HTMLElement>('[data-hex-dump]')!;
  const levelBars = demo.querySelector<HTMLElement>('[data-fuzzer-levels]')!;

  const crashCard = demo.querySelector<HTMLElement>('[data-crash-card]')!;
  const crashRip = demo.querySelector<HTMLElement>('[data-crash-rip]')!;
  const crashHash = demo.querySelector<HTMLElement>('[data-crash-hash]')!;
  const crashCmd = demo.querySelector<HTMLElement>('[data-crash-cmd]')!;

  let speedMode: 'slow' | 'tactical' | 'turbo' = 'tactical';
  let running = false;
  let rafId = 0;
  let lastSlowStepTime = 0;

  // Persistent session state for single-stepping or resuming
  let rng = new XorShift32(1337);
  let sessionSeed = 1337;
  let iteration = 0;
  let maxIterations = 5000;
  let mutations = 0;
  let payload: number[] = [0];
  let heat: number[] = [0];
  let crashed = false;

  // Populate select + level bars
  const maxNative = Math.max(...LEVELS.map((l) => l.nativeIterations));
  targetSelect.replaceChildren();
  levelBars.replaceChildren();

  for (const lvl of LEVELS) {
    const opt = document.createElement('option');
    opt.value = lvl.id;
    opt.textContent = `${lvl.label} (min ${lvl.minLength}B)`;
    targetSelect.appendChild(opt);

    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'fuzzer-level';
    row.dataset.levelId = lvl.id;
    const widthPct = Math.max(4, (lvl.nativeIterations / maxNative) * 100);
    row.innerHTML = `<span>${lvl.label}</span><span class="fuzzer-level-bar"><span style="width:${widthPct}%"></span></span><span>${lvl.nativeIterations} iter</span>`;
    levelBars.appendChild(row);
  }
  targetSelect.value = 'level-10';

  function syncActiveLevel(): void {
    levelBars.querySelectorAll<HTMLElement>('.fuzzer-level').forEach((r) => {
      r.classList.toggle('is-active', r.dataset.levelId === targetSelect.value);
    });
  }
  syncActiveLevel();

  function currentLevel(): FuzzerLevel {
    return LEVELS.find((l) => l.id === targetSelect.value) || LEVELS[0];
  }

  function renderByteCells(): void {
    const shown = payload.slice(0, 96);
    byteGrid.replaceChildren();
    shown.forEach((b, idx) => {
      const h = heat[idx] || 0;
      const cell = document.createElement('span');
      if (crashed && h > 0.45) {
        cell.style.background = 'var(--crit)';
        cell.style.boxShadow = '0 0 10px var(--crit)';
      } else if (h > 0.55) {
        cell.style.background = 'var(--warn)';
        cell.style.boxShadow = '0 0 8px rgba(255, 176, 32, 0.55)';
      } else {
        const alpha = (0.14 + (b / 255) * 0.72).toFixed(2);
        cell.style.background = `rgba(166, 255, 77, ${alpha})`;
      }
      cell.title = `Offset +0x${idx.toString(16).padStart(2, '0')} = 0x${byteToHex(b)}`;
      byteGrid.appendChild(cell);
    });
  }

  function renderHexDump(): void {
    const lines: string[] = [];
    for (let rowStart = 0; rowStart < payload.length; rowStart += 16) {
      const slice = payload.slice(rowStart, rowStart + 16);
      const addr = rowStart.toString(16).padStart(4, '0').toUpperCase();
      const hex = slice.map(byteToHex).join(' ').padEnd(47, ' ');
      const ascii = slice.map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.')).join('');
      lines.push(`${addr}  ${hex}  ${ascii}`);
    }
    hexDump.textContent = lines.join('\n') || '0000  00';
  }

  function paintUi(): void {
    stepEl.textContent = iteration.toLocaleString();
    sizeEl.textContent = payload.length === 1 ? '1 byte' : `${payload.length} bytes`;
    mutEl.textContent = mutations.toLocaleString();
    progressEl.style.width = `${Math.min(100, (iteration / maxIterations) * 100)}%`;
    renderByteCells();
    renderHexDump();
  }

  function resetSession(): void {
    running = false;
    window.cancelAnimationFrame(rafId);
    sessionSeed = Math.max(1, parseInt(seedInput.value, 10) || 1337);
    maxIterations = Math.max(100, Math.min(20000, parseInt(iterationsInput.value, 10) || 5000));
    rng = new XorShift32(sessionSeed);
    iteration = 0;
    mutations = 0;
    payload = [0];
    heat = [0];
    crashed = false;
    crashCard.hidden = true;
    runButton.textContent = 'Run Fuzzer ▶';
    statusEl.textContent = 'READY // ARMED';
    statusEl.dataset.state = 'ready';
    paintUi();
  }
  resetSession();

  function stepOnce(level: FuzzerLevel): boolean {
    if (iteration > 0 && iteration % EPOCH_SIZE === 0) {
      for (let i = 0; i < 10; i++) {
        payload.push(rng.byte());
        heat.push(1.0);
      }
    }

    for (let i = 0; i < payload.length; i++) {
      heat[i] = (heat[i] || 0) * 0.78;
      if (rng.float() < MUTATION_RATE) {
        payload[i] = rng.byte();
        heat[i] = 1.0;
        mutations += 1;
      }
    }

    iteration += 1;
    if (crashFound(level, payload)) {
      crashed = true;
      return true;
    }
    return false;
  }

  function revealCrashArtifact(level: FuzzerLevel): void {
    const h = hashPayload(payload, level.salt);
    const ripHex = '0x00007FF8' + h.toString(16).padStart(8, '0').toUpperCase();
    crashRip.textContent = ripHex;
    crashHash.textContent = `0x${h.toString(16).padStart(8, '0').toUpperCase()} (mod ${level.difficulty} == ${level.residue})`;
    crashCmd.textContent = `python fuzzer.py --target ${level.id} --seed ${sessionSeed} --repro-iter ${iteration}`;
    crashCard.hidden = false;

    statusEl.textContent = `SIGSEGV // CRASH @ ITER ${iteration.toLocaleString()}`;
    statusEl.dataset.state = 'crash';
    runButton.textContent = 'Re-Run Fuzzer ↻';
    window.dispatchEvent(new CustomEvent('fpv:segfault'));
  }

  function pauseRun(msg = 'PAUSED'): void {
    running = false;
    window.cancelAnimationFrame(rafId);
    runButton.textContent = 'Resume ▶';
    statusEl.textContent = msg;
  }

  function startRun(): void {
    if (crashed || iteration >= maxIterations || iteration === 0) {
      resetSession();
    }
    const level = currentLevel();
    running = true;
    runButton.textContent = 'Pause ⏸';
    statusEl.textContent = 'FUZZING // MUTATING PAYLOAD';
    statusEl.dataset.state = 'running';
    lastSlowStepTime = performance.now();

    const tick = (now: number) => {
      if (!running || !document.body.contains(demo)) return;

      if (speedMode === 'slow') {
        if (now - lastSlowStepTime >= 75) {
          lastSlowStepTime = now;
          const hit = stepOnce(level);
          paintUi();
          if (hit) {
            running = false;
            revealCrashArtifact(level);
            return;
          }
          if (iteration >= maxIterations) {
            pauseRun('NO CRASH WITHIN BUDGET');
            runButton.textContent = 'Re-Run ↻';
            return;
          }
        }
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      const chunk = speedMode === 'turbo' ? 45 : 7;
      let steps = 0;
      while (steps < chunk && iteration < maxIterations) {
        if (stepOnce(level)) {
          paintUi();
          running = false;
          revealCrashArtifact(level);
          return;
        }
        steps += 1;
      }

      paintUi();
      window.dispatchEvent(new CustomEvent('fpv:load-spike', { detail: { load: speedMode === 'turbo' ? 0.72 : 0.42 } }));

      if (iteration >= maxIterations) {
        running = false;
        statusEl.textContent = 'EXHAUSTED // NO CRASH';
        runButton.textContent = 'Re-Run ↻';
        return;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
  }

  runButton.addEventListener('click', () => {
    if (running) {
      pauseRun('PAUSED BY OPERATOR');
    } else {
      startRun();
    }
  });

  stepButton.addEventListener('click', () => {
    if (running) pauseRun('STEP MODE');
    if (crashed || iteration >= maxIterations) resetSession();
    const level = currentLevel();
    const hit = stepOnce(level);
    paintUi();
    if (hit) {
      revealCrashArtifact(level);
    } else {
      statusEl.textContent = `SINGLE-STEP // ITER ${iteration}`;
    }
  });

  resetButton.addEventListener('click', resetSession);

  targetSelect.addEventListener('change', () => {
    syncActiveLevel();
    resetSession();
  });

  seedInput.addEventListener('change', resetSession);
  iterationsInput.addEventListener('change', resetSession);

  levelBars.addEventListener('click', (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('.fuzzer-level');
    if (!row) return;
    targetSelect.value = row.dataset.levelId!;
    syncActiveLevel();
    resetSession();
  });

  for (const btn of speedBtns) {
    btn.addEventListener('click', () => {
      speedMode = (btn.dataset.fuzzSpeed as 'slow' | 'tactical' | 'turbo') || 'tactical';
      for (const b of speedBtns) b.classList.toggle('is-active', b === btn);
    });
  }

  document.addEventListener(
    'astro:before-swap',
    () => {
      running = false;
      window.cancelAnimationFrame(rafId);
    },
    { once: true },
  );
}
