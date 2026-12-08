import { AlertCircle, Loader2, Lock, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ThemeToggle } from '../ui/ThemeToggle';

export function LoginScreen() {
  const { signInWithGoogle, isSigningIn, authError } = useAuth();

  return (
    <div className="flex min-h-screen flex-col justify-between bg-canvas text-slate-900 dark:text-slate-100">
      <div className="flex justify-end p-4">
        <ThemeToggle />
      </div>

      <div className="flex flex-1 items-center justify-center px-4 py-8">
        <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand">
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
                className="text-white"
              >
                <rect
                  x="3.5"
                  y="3.5"
                  width="17"
                  height="17"
                  rx="2.5"
                  stroke="currentColor"
                  strokeWidth="1.75"
                />
                <path d="M3.5 9.5H20.5" stroke="currentColor" strokeWidth="1.75" />
                <path d="M9.5 9.5V20.5" stroke="currentColor" strokeWidth="1.75" />
                <path
                  d="M13 13.5H17.5"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                />
                <path
                  d="M13 17H16"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                />
              </svg>
            </span>
            <div>
              <h1 className="font-display text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                Sistema Inteligente de Gestão Contábil
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Acesso seguro à sua base contábil em nuvem
              </p>
            </div>
          </div>

          <div className="mt-6 border-t border-slate-100 dark:border-slate-800 pt-6">
            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              Entre com sua conta Google para salvar movimentações manuais, extratos importados, contas bancárias, categorias e relatórios com persistência em banco de dados.
            </p>

            {authError && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs text-red-800 dark:text-red-300"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700 dark:text-red-400" strokeWidth={1.75} />
                <span>{authError}</span>
              </div>
            )}

            <button
              type="button"
              disabled={isSigningIn}
              onClick={signInWithGoogle}
              className="mt-6 flex h-11 w-full items-center justify-center gap-2.5 rounded-lg bg-brand px-4 text-sm font-medium text-on-brand transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-70"
            >
              {isSigningIn ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
                  Autenticando...
                </>
              ) : (
                <>
                  <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="currentColor"
                      d="M21.35 11.1h-9.18v2.98h5.27c-.23 1.48-1.69 4.35-5.27 4.35-3.17 0-5.76-2.62-5.76-5.85s2.59-5.85 5.76-5.85c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 4.21 14.69 3.3 12.17 3.3 7.21 3.3 3.2 7.31 3.2 12.28s4.01 8.98 8.97 8.98c5.18 0 8.62-3.64 8.62-8.77 0-.59-.06-1.04-.14-1.39z"
                    />
                  </svg>
                  Entrar com Google
                </>
              )}
            </button>
          </div>

          <div className="mt-6 space-y-2 border-t border-slate-100 dark:border-slate-800 pt-5 text-xs text-slate-500 dark:text-slate-400">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 shrink-0 text-brand" strokeWidth={1.75} />
              <span>Acesso somente para usuários cadastrados por um administrador</span>
            </div>
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 shrink-0 text-brand" strokeWidth={1.75} />
              <span>Lançamentos manuais e importados preservados entre sessões</span>
            </div>
          </div>
        </div>
      </div>

      <footer className="py-5 text-center text-xs text-slate-500 dark:text-slate-400">
        Sistema Inteligente de Gestão Contábil · Ambiente seguro
      </footer>
    </div>
  );
}
