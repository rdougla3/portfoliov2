import { getFpvStore } from './vtx-store';

const SESSION_PASS_KEY = 'ross_portfolio_access_pass';
const SESSION_REF_KEY = 'ross_portfolio_pass_ref';
const SESSION_OPEN_PREFIX = 'ross_portfolio_ref_opened_';
const SESSION_ROUTES_PREFIX = 'ross_portfolio_ref_routes_';
const REF_PATTERN = /^[a-z0-9]{4,24}$/;

let telemetryBound = false;

const ROUTE_LABELS: Record<string, string> = {
  '/projects': 'Projects Directory',
  '/projects/sysgraph': 'SysGraph',
  '/projects/research-agent': 'Research Verifier Agent',
  '/projects/collision-lab': 'Collision Lab',
  '/projects/gan-mnist': 'GAN MNIST Synthesizer',
  '/projects/binary-fuzzer': 'Mutation Binary Fuzzer',
  '/projects/steganography': 'Steganography & LSB X-Ray',
  '/experience': 'Experience',
  '/resume': 'Resume',
  '/about': 'Makerspace Cutting-Mat',
  '/playground': 'OSD Playground',
};

function sendPassBeacon(payload: { token: string; eventType: 'open' | 'click'; label?: string }): void {
  if (typeof window === 'undefined') return;
  const body = JSON.stringify(payload);
  try {
    if (navigator.sendBeacon) {
      const ok = navigator.sendBeacon('/api/passes/events', new Blob([body], { type: 'application/json' }));
      if (ok) return;
    }
    void fetch('/api/passes/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Ignore telemetry network errors
  }
}

function labelForPathname(pathname: string): string | null {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/') return null;
  if (clean.startsWith('/lab')) return 'Collision Lab Simulator';
  return ROUTE_LABELS[clean] ?? clean;
}

function recordRouteInteraction(token: string, pathname: string): void {
  const label = labelForPathname(pathname);
  if (!label) return;
  try {
    const key = `${SESSION_ROUTES_PREFIX}${token}`;
    const raw = window.sessionStorage.getItem(key);
    const seen = new Set<string>(raw ? (JSON.parse(raw) as string[]) : []);
    if (seen.has(label)) return;
    seen.add(label);
    window.sessionStorage.setItem(key, JSON.stringify([...seen]));
    sendPassBeacon({ token, eventType: 'click', label });
  } catch {
    // Ignore storage issues
  }
}

export function capturePassFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const url = new URL(window.location.href);
    const urlPass = url.searchParams.get('pass');
    const urlRef = (url.searchParams.get('ref') || '').trim().toLowerCase();
    let dirty = false;

    if (urlRef && REF_PATTERN.test(urlRef)) {
      window.sessionStorage.setItem(SESSION_REF_KEY, urlRef);
      url.searchParams.delete('ref');
      dirty = true;
    }

    if (urlPass && urlPass.includes('.')) {
      window.sessionStorage.setItem(SESSION_PASS_KEY, urlPass.trim());
      // Scrub sensitive ?pass= token from visible address bar & history while keeping ?vtx= etc.
      url.searchParams.delete('pass');
      dirty = true;
      getFpvStore().flashAlert('ACCESS PASS CAPTURED // SESSION ARMED', 'none', 2200);
    }

    if (dirty) {
      const nextUrl = url.pathname + (url.search ? url.search : '') + url.hash;
      window.history.replaceState({}, '', nextUrl);
    }

    return window.sessionStorage.getItem(SESSION_PASS_KEY);
  } catch {
    return null;
  }
}

export function getStoredPassRef(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const ref = window.sessionStorage.getItem(SESSION_REF_KEY);
    return ref && REF_PATTERN.test(ref) ? ref : null;
  } catch {
    return null;
  }
}

export function initPassTelemetry(): void {
  if (typeof window === 'undefined') return;
  const token = getStoredPassRef();
  if (!token) return;

  const openKey = `${SESSION_OPEN_PREFIX}${token}`;
  let alreadyOpened = false;
  try {
    alreadyOpened = window.sessionStorage.getItem(openKey) === '1';
  } catch {
    alreadyOpened = false;
  }

  if (!alreadyOpened) {
    let scheduled = false;
    const armOpenCheck = () => {
      if (scheduled || document.visibilityState !== 'visible') return;
      scheduled = true;
      window.setTimeout(() => {
        if (document.visibilityState !== 'visible') return;
        try {
          if (window.sessionStorage.getItem(openKey) === '1') return;
          window.sessionStorage.setItem(openKey, '1');
        } catch {
          // Proceed even if storage write fails
        }
        sendPassBeacon({ token, eventType: 'open' });
        recordRouteInteraction(token, window.location.pathname);
      }, 650);
    };

    if (document.visibilityState === 'visible') {
      armOpenCheck();
    } else {
      document.addEventListener('visibilitychange', armOpenCheck, { once: true });
    }
  } else {
    recordRouteInteraction(token, window.location.pathname);
  }

  if (telemetryBound) return;
  telemetryBound = true;

  document.addEventListener('astro:after-swap', () => {
    const activeToken = getStoredPassRef();
    if (activeToken) {
      recordRouteInteraction(activeToken, window.location.pathname);
    }
  });

  document.addEventListener('click', (event) => {
    const activeToken = getStoredPassRef();
    if (!activeToken) return;
    const target = event.target as HTMLElement | null;
    const anchor = target?.closest<HTMLAnchorElement>('a[href]');
    if (!anchor) return;
    try {
      const resolved = new URL(anchor.href, window.location.origin);
      if (resolved.origin !== window.location.origin) {
        const label = (anchor.textContent || '').trim().slice(0, 80) || resolved.hostname;
        sendPassBeacon({ token: activeToken, eventType: 'click', label: `External: ${label}` });
      } else if (resolved.pathname.startsWith('/lab') || /\.(pdf)$/i.test(resolved.pathname)) {
        const label = resolved.pathname.startsWith('/lab') ? 'Collision Lab Simulator' : 'Resume PDF Download';
        recordRouteInteraction(activeToken, label);
      }
    } catch {
      // Ignore malformed hrefs
    }
  });
}

export function getStoredAccessPass(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage.getItem(SESSION_PASS_KEY);
  } catch {
    return null;
  }
}

export function setStoredAccessPass(token: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(SESSION_PASS_KEY, token.trim());
  } catch {
    // Ignore
  }
}

export function clearStoredAccessPass(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(SESSION_PASS_KEY);
  } catch {
    // Ignore
  }
}
