import { useSyncExternalStore } from 'react';

export type ThemePreference = 'light' | 'dark' | 'system';

const KEY = 'tema';
const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

function read(): ThemePreference {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // armazenamento bloqueado: segue o sistema
  }
  return 'system';
}

let preference = read();

function apply() {
  const dark = preference === 'dark' || (preference === 'system' && systemDark.matches);
  document.documentElement.classList.toggle('dark', dark);
  listeners.forEach((listener) => listener());
}

export function setTheme(next: ThemePreference) {
  preference = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // vale apenas para esta sessão
  }
  apply();
}

systemDark.addEventListener('change', apply);
window.addEventListener('storage', (event) => {
  if (event.key !== KEY) return;
  preference = read();
  apply();
});
apply();

export function useThemePreference() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => preference
  );
}
