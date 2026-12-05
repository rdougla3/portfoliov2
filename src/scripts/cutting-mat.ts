import { fpvSynth } from './audio/fpv-synth';
import { getFpvStore } from './state/vtx-store';

export interface MatMediaItem {
  id: string;
  category: string;
  story?: string;
  storyStep?: number;
  storyTotal?: number;
  stepTitle?: string;
  kind: 'image' | 'video';
  src: string;
  videoSrc?: string;
  preview: string;
  alt: string;
  caption: string;
  width: number;
  height: number;
}

export interface MatCategory {
  id: string;
  code: string;
  label: string;
  note: string;
}

export function initCuttingMat(): void {
  const root = document.querySelector<HTMLElement>('[data-cutting-mat]');
  if (!root || root.dataset.bound === 'true') return;
  root.dataset.bound = 'true';

  const dataScript = document.getElementById('cutting-mat-data');
  if (!dataScript?.textContent) return;
  const parsed = JSON.parse(dataScript.textContent) as {
    categories: MatCategory[];
    items: MatMediaItem[];
  };

  const categories = new Map(parsed.categories.map((c) => [c.id, c]));
  const itemsById = new Map(parsed.items.map((item) => [item.id, item]));
  const kbSteps = parsed.items
    .filter((i) => i.story === 'split-keyboard')
    .sort((a, b) => (a.storyStep ?? 0) - (b.storyStep ?? 0));

  const surface = root.querySelector<HTMLElement>('[data-mat-surface]')!;
  const noteText = root.querySelector<HTMLElement>('[data-mat-note]')!;
  const countBadge = root.querySelector<HTMLElement>('[data-mat-count]')!;
  const catButtons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-mat-cat]'));
  const viewButtons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-mat-view]'));
  const reshuffleBtn = root.querySelector<HTMLButtonElement>('[data-mat-reshuffle]');

  // Story deck card in 'all' view
  const kbStackCard = root.querySelector<HTMLElement>('[data-kb-stack]');
  const kbStackImg = kbStackCard?.querySelector<HTMLImageElement>('[data-kb-stack-img]');
  const kbStackStepBadge = kbStackCard?.querySelector<HTMLElement>('[data-kb-stack-badge]');
  const kbStackTitle = kbStackCard?.querySelector<HTMLElement>('[data-kb-stack-title]');
  const kbStackDots = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-kb-dot]'));

  const printCards = Array.from(surface.querySelectorAll<HTMLElement>('[data-mat-card]'));

  let activeCategory = 'all';
  let viewMode: 'scatter' | 'neat' = window.innerWidth < 760 ? 'neat' : 'scatter';
  let zTop = 20;
  let kbActiveIndex = 3; // Default stack cover = Stage 04 (finished desk split keyboard!)
  let seedSalt = 1;

  // --- Deterministic pseudo-random helper per layout pass ---
  function seeded(n: number): number {
    const x = Math.sin(n * 127.1 + seedSalt * 311.7) * 43758.5453;
    return x - Math.floor(x);
  }

  // --- Update Split Keyboard Stack Card preview ---
  function syncKbStackCard(idx: number): void {
    if (!kbSteps.length) return;
    kbActiveIndex = (idx + kbSteps.length) % kbSteps.length;
    const step = kbSteps[kbActiveIndex];
    if (kbStackImg) {
      kbStackImg.src = step.preview;
      kbStackImg.alt = step.alt;
    }
    if (kbStackStepBadge) {
      kbStackStepBadge.textContent = `BUILD LOG · 0${step.storyStep}/0${step.storyTotal}`;
    }
    if (kbStackTitle) {
      kbStackTitle.textContent = step.stepTitle || step.caption;
    }
    for (const dot of kbStackDots) {
      const dIdx = Number(dot.dataset.kbDot || 0);
      dot.classList.toggle('is-active', dIdx === kbActiveIndex);
    }
  }
  syncKbStackCard(kbActiveIndex);

  kbStackCard?.querySelector<HTMLButtonElement>('[data-kb-prev]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    syncKbStackCard(kbActiveIndex - 1);
  });

  kbStackCard?.querySelector<HTMLButtonElement>('[data-kb-next]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    syncKbStackCard(kbActiveIndex + 1);
  });

  for (const dot of kbStackDots) {
    dot.addEventListener('click', (e) => {
      e.stopPropagation();
      syncKbStackCard(Number(dot.dataset.kbDot || 0));
    });
  }

  kbStackCard?.querySelector<HTMLButtonElement>('[data-kb-fan]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    setCategory('keyboard');
  });

  // --- Compute Scatter vs Neat Masonry Layout ---
  function layoutMat(): void {
    const isMobile = window.innerWidth < 760;
    const effectiveMode = isMobile ? 'neat' : viewMode;
    surface.dataset.layout = effectiveMode;
    surface.dataset.activeCat = activeCategory;

    const visibleCards: HTMLElement[] = [];

    for (const card of printCards) {
      const isStack = card.hasAttribute('data-kb-stack');
      const itemCat = card.dataset.category || '';
      const isKbIndividual = card.dataset.story === 'split-keyboard';

      let show = false;
      if (activeCategory === 'all') {
        // In ALL mode, show the unified 5-stage Keyboard Story Stack instead of 5 separate cards
        show = isStack || !isKbIndividual;
      } else if (activeCategory === 'keyboard') {
        show = !isStack && isKbIndividual;
      } else {
        show = !isStack && itemCat === activeCategory;
      }

      card.hidden = !show;
      if (show) visibleCards.push(card);
    }

    // Update active note & count
    const catInfo = categories.get(activeCategory);
    if (catInfo && noteText) noteText.textContent = catInfo.note;
    if (countBadge) {
      const countLabel =
        activeCategory === 'all'
          ? `${parsed.items.length} FRAMES (1 STORY DECK)`
          : activeCategory === 'keyboard'
            ? `5 SEQUENCED STAGES`
            : `${visibleCards.length} FRAMES`;
      countBadge.textContent = countLabel;
    }

    // Keyboard story view uses chronological ordered story grid; Neat mode uses CSS masonry/grid
    if (effectiveMode === 'neat' || activeCategory === 'keyboard') {
      surface.style.height = '';
      for (const card of visibleCards) {
        card.style.transform = '';
        card.style.left = '';
        card.style.top = '';
        card.style.width = '';
        card.style.zIndex = '';
        card.dataset.tx = '0';
        card.dataset.ty = '0';
        card.dataset.rot = '0';
      }
      return;
    }

    // SCATTER MAT MODE: Stratified hobby-mat slots with organic rotation & zero buried cards
    const surfWidth = Math.max(680, surface.clientWidth);
    const cols = surfWidth >= 1040 ? 4 : 3;
    const padX = 26;
    const padY = 34;
    const usableW = surfWidth - padX * 2;
    const cellW = usableW / cols;
    const cardW = Math.min(248, Math.max(196, cellW - 22));
    const rowPitch = 305;

    visibleCards.forEach((card, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const r1 = seeded(idx * 3 + 1);
      const r2 = seeded(idx * 3 + 2);
      const r3 = seeded(idx * 3 + 3);

      const jitterX = (r1 - 0.5) * Math.min(34, (cellW - cardW) * 0.95);
      const jitterY = (r2 - 0.5) * 32;
      const rot = ((r3 - 0.5) * 8.4).toFixed(2);

      const x = Math.round(padX + col * cellW + (cellW - cardW) * 0.5 + jitterX);
      const y = Math.round(padY + row * rowPitch + jitterY);

      card.style.width = `${cardW}px`;
      card.style.left = '0px';
      card.style.top = '0px';
      card.style.zIndex = String(card.hasAttribute('data-kb-stack') ? 18 : 5 + (idx % 8));
      card.dataset.tx = String(x);
      card.dataset.ty = String(y);
      card.dataset.rot = rot;
      card.style.transform = `translate3d(${x}px, ${y}px, 0) rotate(${rot}deg)`;
    });

    const totalRows = Math.ceil(visibleCards.length / cols);
    surface.style.height = `${Math.max(460, padY * 2 + totalRows * rowPitch + 40)}px`;
  }

  function setCategory(catId: string): void {
    activeCategory = catId;
    for (const btn of catButtons) {
      const active = btn.dataset.matCat === catId;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
    layoutMat();
  }

  function setViewMode(mode: 'scatter' | 'neat'): void {
    viewMode = mode;
    for (const btn of viewButtons) {
      const active = btn.dataset.matView === mode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
    layoutMat();
  }

  for (const btn of catButtons) {
    btn.addEventListener('click', () => {
      setCategory(btn.dataset.matCat || 'all');
    });
  }

  for (const btn of viewButtons) {
    btn.addEventListener('click', () => {
      setViewMode((btn.dataset.matView as 'scatter' | 'neat') || 'scatter');
    });
  }

  reshuffleBtn?.addEventListener('click', () => {
    seedSalt += 1;
    if (viewMode !== 'scatter') {
      setViewMode('scatter');
    } else {
      layoutMat();
    }
    const store = getFpvStore();
    if (store.state.audioArmed) fpvSynth.playSwitchClick(true);
  });

  // --- Pointer Drag + Toss Physics on Scatter Cards ---
  for (const card of printCards) {
    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let baseTx = 0;
    let baseTy = 0;
    let lastMoveX = 0;
    let lastMoveY = 0;
    let vx = 0;
    let vy = 0;

    card.addEventListener('pointerdown', (e) => {
      if (surface.dataset.layout !== 'scatter' || activeCategory === 'keyboard') return;
      if ((e.target as HTMLElement).closest('button')) return;
      if (e.button !== 0) return;

      dragging = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      lastMoveX = e.clientX;
      lastMoveY = e.clientY;
      vx = 0;
      vy = 0;
      baseTx = parseFloat(card.dataset.tx || '0');
      baseTy = parseFloat(card.dataset.ty || '0');

      zTop += 1;
      card.style.zIndex = String(zTop);
      card.classList.add('is-dragging');
      card.setPointerCapture(e.pointerId);
    });

    card.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.hypot(dx, dy) > 6) moved = true;
      if (!moved) return;

      vx = e.clientX - lastMoveX;
      vy = e.clientY - lastMoveY;
      lastMoveX = e.clientX;
      lastMoveY = e.clientY;

      const nx = baseTx + dx;
      const ny = baseTy + dy;
      const bank = Math.max(-10, Math.min(10, vx * 0.45));
      card.dataset.tx = String(nx);
      card.dataset.ty = String(ny);
      card.style.transform = `translate3d(${nx}px, ${ny}px, 0) rotate(${bank.toFixed(1)}deg) scale(1.035)`;
    });

    const finishDrag = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      card.classList.remove('is-dragging');
      if (card.hasPointerCapture(e.pointerId)) {
        card.releasePointerCapture(e.pointerId);
      }

      if (moved) {
        // Gentle toss coast clamped within cutting-mat bounds
        const maxW = Math.max(200, surface.clientWidth - card.offsetWidth - 12);
        const maxH = Math.max(200, surface.clientHeight - card.offsetHeight - 12);
        const coastX = Math.max(8, Math.min(maxW, parseFloat(card.dataset.tx || '0') + vx * 3.2));
        const coastY = Math.max(8, Math.min(maxH, parseFloat(card.dataset.ty || '0') + vy * 3.2));
        const settleRot = parseFloat(card.dataset.rot || '0') + Math.max(-4, Math.min(4, vx * 0.2));
        card.dataset.tx = String(Math.round(coastX));
        card.dataset.ty = String(Math.round(coastY));
        card.dataset.rot = settleRot.toFixed(2);
        card.style.transform = `translate3d(${Math.round(coastX)}px, ${Math.round(coastY)}px, 0) rotate(${settleRot.toFixed(2)}deg)`;

        // Suppress click opening lightbox right after a drag
        card.dataset.justDragged = '1';
        window.setTimeout(() => {
          delete card.dataset.justDragged;
        }, 80);
      } else {
        const rot = card.dataset.rot || '0';
        card.style.transform = `translate3d(${baseTx}px, ${baseTy}px, 0) rotate(${rot}deg)`;
      }
    };

    card.addEventListener('pointerup', finishDrag);
    card.addEventListener('pointercancel', finishDrag);
  }

  // --- 2.4x Optical Loupe Lightbox ---
  const modal = document.querySelector<HTMLElement>('[data-loupe-modal]');
  const modalImg = modal?.querySelector<HTMLImageElement>('[data-loupe-img]');
  const modalVid = modal?.querySelector<HTMLVideoElement>('[data-loupe-video]');
  const loupeLens = modal?.querySelector<HTMLElement>('[data-loupe-lens]');
  const loupeStage = modal?.querySelector<HTMLElement>('[data-loupe-stage]');
  const modalTag = modal?.querySelector<HTMLElement>('[data-loupe-tag]');
  const modalCaption = modal?.querySelector<HTMLElement>('[data-loupe-caption]');
  const loupeToggleBtn = modal?.querySelector<HTMLButtonElement>('[data-loupe-toggle]');
  const stripWrap = modal?.querySelector<HTMLElement>('[data-loupe-strip]');

  let currentSequence: MatMediaItem[] = [];
  let currentIndex = 0;
  let loupeEnabled = true;

  function buildActiveSequence(clickedItem: MatMediaItem): MatMediaItem[] {
    if (clickedItem.story === 'split-keyboard') {
      return kbSteps;
    }
    if (activeCategory === 'all') {
      return parsed.items;
    }
    return parsed.items.filter((i) => i.category === activeCategory);
  }

  function renderModalItem(idx: number): void {
    if (!modal || !currentSequence.length) return;
    currentIndex = (idx + currentSequence.length) % currentSequence.length;
    const item = currentSequence[currentIndex];

    if (modalTag) {
      modalTag.textContent = item.story
        ? `SPLIT KEYBOARD STORY · STAGE 0${item.storyStep}/0${item.storyTotal}`
        : `CH:${item.category.toUpperCase()} · ${currentIndex + 1}/${currentSequence.length}`;
    }
    if (modalCaption) modalCaption.textContent = item.caption;

    if (item.kind === 'video' && item.videoSrc) {
      if (modalImg) modalImg.hidden = true;
      if (loupeLens) loupeLens.hidden = true;
      if (loupeToggleBtn) loupeToggleBtn.hidden = true;
      if (modalVid) {
        modalVid.hidden = false;
        modalVid.src = item.videoSrc;
        void modalVid.play().catch(() => {});
      }
    } else {
      if (modalVid) {
        modalVid.pause();
        modalVid.hidden = true;
      }
      if (loupeToggleBtn) loupeToggleBtn.hidden = false;
      if (modalImg) {
        modalImg.hidden = false;
        modalImg.src = item.src;
        modalImg.alt = item.alt;
      }
      if (loupeLens) {
        loupeLens.style.backgroundImage = `url("${item.src}")`;
        loupeLens.hidden = true;
      }
    }

    // Sync filmstrip thumbnails
    if (stripWrap) {
      stripWrap.replaceChildren();
      currentSequence.forEach((entry, sIdx) => {
        const thumbBtn = document.createElement('button');
        thumbBtn.type = 'button';
        thumbBtn.className = 'loupe-thumb' + (sIdx === currentIndex ? ' is-active' : '');
        thumbBtn.setAttribute('aria-label', entry.stepTitle || entry.caption);
        const img = document.createElement('img');
        img.src = entry.preview;
        img.alt = '';
        thumbBtn.appendChild(img);
        thumbBtn.addEventListener('click', () => renderModalItem(sIdx));
        stripWrap.appendChild(thumbBtn);
      });
    }
  }

  function openLoupe(itemId: string): void {
    const item = itemsById.get(itemId);
    if (!item || !modal) return;
    currentSequence = buildActiveSequence(item);
    const idx = Math.max(0, currentSequence.findIndex((x) => x.id === item.id));
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    renderModalItem(idx);
  }

  function closeLoupe(): void {
    if (!modal) return;
    modal.hidden = true;
    document.body.style.overflow = '';
    if (modalVid) modalVid.pause();
  }

  // Open from any card or the Keyboard Story Stack
  for (const card of printCards) {
    card.addEventListener('click', (e) => {
      if (card.dataset.justDragged === '1') {
        e.preventDefault();
        return;
      }
      if ((e.target as HTMLElement).closest('button')) return;
      e.preventDefault();

      if (card.hasAttribute('data-kb-stack')) {
        const activeStep = kbSteps[kbActiveIndex] ?? kbSteps[0];
        if (activeStep) openLoupe(activeStep.id);
      } else if (card.dataset.itemId) {
        openLoupe(card.dataset.itemId);
      }
    });

    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        if ((e.target as HTMLElement).closest('button')) return;
        e.preventDefault();
        card.click();
      }
    });
  }

  // Optical 2.4x Magnifier Lens cursor tracking
  loupeStage?.addEventListener('pointermove', (e) => {
    if (!loupeEnabled || !modalImg || modalImg.hidden || !loupeLens) return;
    const rect = modalImg.getBoundingClientRect();
    if (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    ) {
      loupeLens.hidden = true;
      return;
    }

    const zoom = 2.4;
    const lensSize = 168;
    const relX = e.clientX - rect.left;
    const relY = e.clientY - rect.top;
    const stageRect = loupeStage.getBoundingClientRect();

    loupeLens.hidden = false;
    loupeLens.style.left = `${e.clientX - stageRect.left - lensSize / 2}px`;
    loupeLens.style.top = `${e.clientY - stageRect.top - lensSize / 2}px`;
    loupeLens.style.backgroundSize = `${rect.width * zoom}px ${rect.height * zoom}px`;
    loupeLens.style.backgroundPosition = `${-(relX * zoom - lensSize / 2)}px ${-(relY * zoom - lensSize / 2)}px`;
  });

  loupeStage?.addEventListener('pointerleave', () => {
    if (loupeLens) loupeLens.hidden = true;
  });

  loupeToggleBtn?.addEventListener('click', () => {
    loupeEnabled = !loupeEnabled;
    loupeToggleBtn.classList.toggle('is-active', loupeEnabled);
    loupeToggleBtn.textContent = loupeEnabled ? '2.4× LOUPE: ON' : '2.4× LOUPE: OFF';
    if (!loupeEnabled && loupeLens) loupeLens.hidden = true;
  });

  modal?.querySelector<HTMLButtonElement>('[data-loupe-close]')?.addEventListener('click', closeLoupe);
  modal?.querySelector<HTMLButtonElement>('[data-loupe-prev]')?.addEventListener('click', () => renderModalItem(currentIndex - 1));
  modal?.querySelector<HTMLButtonElement>('[data-loupe-next]')?.addEventListener('click', () => renderModalItem(currentIndex + 1));

  modal?.addEventListener('click', (e) => {
    if (e.target === modal) closeLoupe();
  });

  const onKeyDown = (e: KeyboardEvent) => {
    if (!modal || modal.hidden) return;
    if (e.key === 'Escape') closeLoupe();
    else if (e.key === 'ArrowLeft') renderModalItem(currentIndex - 1);
    else if (e.key === 'ArrowRight') renderModalItem(currentIndex + 1);
  };
  window.addEventListener('keydown', onKeyDown);

  let resizeTimer: number | null = null;
  const onResize = () => {
    if (resizeTimer) window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => layoutMat(), 120);
  };
  window.addEventListener('resize', onResize, { passive: true });

  layoutMat();

  document.addEventListener(
    'astro:before-swap',
    () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
    },
    { once: true },
  );
}
