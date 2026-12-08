import { Monitor, Moon, Sun } from 'lucide-react';
import { setTheme, useThemePreference } from '../../theme';

const OPTIONS = [
  { id: 'light', label: 'Tema claro', icon: Sun },
  { id: 'dark', label: 'Tema escuro', icon: Moon },
  { id: 'system', label: 'Tema do sistema', icon: Monitor },
] as const;

export function ThemeToggle() {
  const preference = useThemePreference();

  return (
    <div
      role="group"
      aria-label="Tema da interface"
      className="inline-flex shrink-0 items-center rounded-lg border border-slate-200 p-0.5 dark:border-slate-800"
    >
      {OPTIONS.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          onClick={() => setTheme(id)}
          aria-label={label}
          aria-pressed={preference === id}
          title={label}
          className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
            preference === id
              ? 'bg-slate-200 text-slate-900 dark:bg-slate-700 dark:text-slate-100'
              : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
          }`}
        >
          <Icon className="h-4 w-4" strokeWidth={1.75} />
        </button>
      ))}
    </div>
  );
}
