import { getFpvStore } from './vtx-store';

const SESSION_PASS_KEY = 'ross_portfolio_access_pass';

export function capturePassFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const url = new URL(window.location.href);
    const urlPass = url.searchParams.get('pass');
    if (urlPass && urlPass.includes('.')) {
      window.sessionStorage.setItem(SESSION_PASS_KEY, urlPass.trim());
      // Scrub sensitive ?pass= token from visible address bar & history while keeping ?vtx= etc.
      url.searchParams.delete('pass');
      const nextUrl = url.pathname + (url.search ? url.search : '') + url.hash;
      window.history.replaceState({}, '', nextUrl);
      getFpvStore().flashAlert('ACCESS PASS CAPTURED // SESSION ARMED', 'none', 2200);
      return urlPass.trim();
    }
    return window.sessionStorage.getItem(SESSION_PASS_KEY);
  } catch {
    return null;
  }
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
