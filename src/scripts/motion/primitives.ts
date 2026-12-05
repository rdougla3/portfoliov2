import { animateMini as animate, press, spring, stagger } from 'motion';
import { getFpvStore } from '../state/vtx-store';

export interface SpringCardConfig {
  stiffness: number;
  damping: number;
  maxTiltDeg: number;
  liftPx: number;
}

export const DEFAULT_SPRING_CONFIG: SpringCardConfig = {
  stiffness: 290,
  damping: 19,
  maxTiltDeg: 10.5,
  liftPx: 7,
};

const liveSpringConfig: SpringCardConfig = { ...DEFAULT_SPRING_CONFIG };

export function getSpringCardConfig(): SpringCardConfig {
  return liveSpringConfig;
}

export function updateSpringCardConfig(partial: Partial<SpringCardConfig>): void {
  Object.assign(liveSpringConfig, partial);
}

/**
 * Attaches a 2D physics spring solver + specular scan-glare + target-lock corner brackets
 * to all [data-tilt-card] elements within the given root (or document).
 * Auto-sleeps at rest so 0 CPU is used when cards aren't actively banking.
 */
export function bindMagneticTiltCards(scope: ParentNode = document): void {
  const cards = Array.from(scope.querySelectorAll<HTMLElement>('[data-tilt-card]'));

  for (const card of cards) {
    if (card.dataset.springBound === 'true') continue;
    card.dataset.springBound = 'true';

    // Inject specular glare + OSD reticle lock corners if not already present
    if (!card.querySelector('.tilt-glare')) {
      const glare = document.createElement('div');
      glare.className = 'tilt-glare';
      glare.setAttribute('aria-hidden', 'true');
      card.appendChild(glare);
    }

    let reticle = card.querySelector<HTMLElement>('.tilt-reticle');
    if (!reticle) {
      reticle = document.createElement('div');
      reticle.className = 'tilt-reticle';
      reticle.setAttribute('aria-hidden', 'true');
      reticle.innerHTML = '<i></i><i></i><i></i><i></i>';
      card.appendChild(reticle);
    }

    let targetRx = 0;
    let targetRy = 0;
    let targetLift = 0;
    let curRx = 0;
    let curRy = 0;
    let curLift = 0;
    let velRx = 0;
    let velRy = 0;
    let velLift = 0;
    let rafId = 0;
    let active = false;
    let lastT = 0;

    const stepSpring = (now: number) => {
      const dt = Math.min(0.032, Math.max(0.001, (now - lastT) / 1000));
      lastT = now;

      const { stiffness: k, damping: d } = liveSpringConfig;

      const ax = (targetRx - curRx) * k - velRx * d;
      const ay = (targetRy - curRy) * k - velRy * d;
      const az = (targetLift - curLift) * k - velLift * d;

      velRx += ax * dt;
      velRy += ay * dt;
      velLift += az * dt;

      curRx += velRx * dt;
      curRy += velRy * dt;
      curLift += velLift * dt;

      card.style.transform = `perspective(820px) translate3d(0, ${(-curLift).toFixed(2)}px, 0) rotateX(${curRx.toFixed(2)}deg) rotateY(${curRy.toFixed(2)}deg)`;

      const settled =
        Math.abs(targetRx - curRx) < 0.03 &&
        Math.abs(targetRy - curRy) < 0.03 &&
        Math.abs(targetLift - curLift) < 0.05 &&
        Math.abs(velRx) < 0.05 &&
        Math.abs(velRy) < 0.05 &&
        Math.abs(velLift) < 0.05;

      if (settled && targetLift === 0) {
        active = false;
        card.style.transform = '';
        return;
      }

      rafId = window.requestAnimationFrame(stepSpring);
    };

    const wake = () => {
      if (active) return;
      if (getFpvStore().state.vtxMode === 'bench') return;
      active = true;
      lastT = performance.now();
      rafId = window.requestAnimationFrame(stepSpring);
    };

    card.addEventListener('pointerenter', () => {
      if (getFpvStore().state.vtxMode === 'bench') return;

      targetLift = liveSpringConfig.liftPx;
      card.classList.add('is-locked');
      if (reticle) {
        animate(
          reticle,
          { opacity: [0, 1], transform: ['scale(1.06)', 'scale(1)'] },
          { type: spring, stiffness: 460, damping: 24 },
        );
      }
      wake();
    });

    card.addEventListener('pointermove', (e) => {
      if (getFpvStore().state.vtxMode === 'bench') return;
      const rect = card.getBoundingClientRect();
      const px = (e.clientX - rect.left) / Math.max(rect.width, 1);
      const py = (e.clientY - rect.top) / Math.max(rect.height, 1);
      const nx = Math.max(-1, Math.min(1, px * 2 - 1));
      const ny = Math.max(-1, Math.min(1, py * 2 - 1));

      targetRx = -ny * liveSpringConfig.maxTiltDeg;
      targetRy = nx * liveSpringConfig.maxTiltDeg;
      targetLift = liveSpringConfig.liftPx;

      card.style.setProperty('--glare-x', `${(px * 100).toFixed(1)}%`);
      card.style.setProperty('--glare-y', `${(py * 100).toFixed(1)}%`);
      wake();
    });

    card.addEventListener('pointerleave', () => {
      targetRx = 0;
      targetRy = 0;
      targetLift = 0;
      card.classList.remove('is-locked');
      if (reticle) {
        animate(reticle, { opacity: 0, transform: 'scale(1.04)' }, { duration: 0.16 });
      }
      wake();
    });

    document.addEventListener(
      'astro:before-swap',
      () => {
        active = false;
        window.cancelAnimationFrame(rafId);
      },
      { once: true },
    );
  }
}

/**
 * Tactile spring depression on mechanical hardware buttons using Motion's press() gesture.
 */
export function bindMechanicalButtons(scope: ParentNode = document): void {
  const buttons = Array.from(scope.querySelectorAll<HTMLElement>('.hw-btn, .button'));
  for (const btn of buttons) {
    if (btn.dataset.pressBound === 'true') continue;
    btn.dataset.pressBound = 'true';

    press(btn, () => {
      if ((btn as HTMLButtonElement).disabled || getFpvStore().state.vtxMode === 'bench') return;
      animate(btn, { transform: 'translateY(2px) scale(0.968)' }, { type: spring, stiffness: 700, damping: 28 });
      return () => {
        animate(btn, { transform: 'translateY(0px) scale(1)' }, { type: spring, stiffness: 520, damping: 20 });
      };
    });
  }
}

const OSD_HEX_CHARS = '0123456789ABCDEF//:#·[]_';

/**
 * Rapid MAX7456 OSD character-ROM decode effect on eyebrows or badges.
 */
export function scrambleOsdText(el: HTMLElement, durationMs = 320): void {
  if (getFpvStore().state.vtxMode === 'bench') return;

  const finalStr = el.dataset.origText ?? el.textContent ?? '';
  el.dataset.origText = finalStr;
  if (!finalStr.trim()) return;

  const start = performance.now();
  const tick = (now: number) => {
    const progress = Math.min(1, (now - start) / durationMs);
    const lockedCount = Math.floor(progress * finalStr.length);
    let out = finalStr.slice(0, lockedCount);
    for (let i = lockedCount; i < finalStr.length; i++) {
      const ch = finalStr[i];
      out += ch === ' ' ? ' ' : OSD_HEX_CHARS[Math.floor(Math.random() * OSD_HEX_CHARS.length)];
    }
    el.textContent = out;
    if (progress < 1) {
      window.requestAnimationFrame(tick);
    } else {
      el.textContent = finalStr;
    }
  };
  window.requestAnimationFrame(tick);
}

/**
 * Staggered spring entrance choreography for [data-hud-reveal] panels & headers on page mount.
 */
export function runHudPageEntrance(scope: ParentNode = document): void {
  const vtx = getFpvStore().state.vtxMode;

  const items = Array.from(scope.querySelectorAll<HTMLElement>('[data-hud-reveal]'));
  if (!items.length) return;

  if (vtx === 'bench') {
    for (const item of items) {
      item.style.opacity = '1';
      item.style.transform = 'none';
    }
    return;
  }

  animate(
    items,
    {
      opacity: [0, 1],
      transform: ['translateY(16px) scale(0.988)', 'translateY(0px) scale(1)'],
    },
    {
      delay: stagger(0.055),
      type: spring,
      stiffness: 360,
      damping: 26,
    },
  );

  const eyebrows = Array.from(scope.querySelectorAll<HTMLElement>('.page-heading .eyebrow, .hero .eyebrow'));
  for (const eb of eyebrows) {
    scrambleOsdText(eb, 340);
  }
}
