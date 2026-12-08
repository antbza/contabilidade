import { FileUp, History, Menu } from 'lucide-react';
import type { NavigationRoute } from '../../types/accounting';
import { ThemeToggle } from '../ui/ThemeToggle';

const ROUTE_TITLES: Record<NavigationRoute, string> = {
  dashboard: 'Dashboard',
  assistente: 'Assistente',
  importacao: 'Importação de Extratos',
  movimentacoes: 'Movimentações',
  categorias: 'Categorias e Contas',
  contrapartes: 'Remetentes e destinos',
  relatorios: 'Relatórios',
  historico: 'Histórico',
  configuracoes: 'Configurações',
};

interface TopHeaderProps {
  activeRoute: NavigationRoute;
  onOpenMobileMenu: () => void;
  onNavigate: (route: NavigationRoute) => void;
}

export function TopHeader({
  activeRoute,
  onOpenMobileMenu,
  onNavigate,
}: TopHeaderProps) {
  const currentTitle = ROUTE_TITLES[activeRoute];

  return (
    <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 sm:px-6 lg:px-8">
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Abrir menu lateral"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand lg:hidden"
        >
          <Menu className="h-5 w-5" strokeWidth={1.75} />
        </button>

        <nav aria-label="Localização" className="flex min-w-0 items-center gap-2 text-sm">
          <span className="hidden truncate text-slate-500 dark:text-slate-400 xl:inline">
            Sistema Inteligente de Gestão Contábil
          </span>
          <span className="hidden text-slate-300 dark:text-slate-600 xl:inline" aria-hidden="true">
            /
          </span>
          <span className="truncate font-display font-semibold text-slate-900 dark:text-slate-100">
            {currentTitle}
          </span>
        </nav>
      </div>

      <div className="flex shrink-0 items-center gap-2 sm:gap-3">
        <ThemeToggle />
        {activeRoute !== 'importacao' ? (
          <button
            type="button"
            onClick={() => onNavigate('importacao')}
            className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-xs font-medium text-on-brand transition-colors duration-150 hover:bg-brand-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 whitespace-nowrap shrink-0"
          >
            <FileUp className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span className="sr-only sm:not-sr-only">Importar extrato</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onNavigate('historico')}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 transition-colors duration-150 hover:bg-slate-50 dark:hover:bg-slate-800/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 whitespace-nowrap shrink-0"
          >
            <History className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span className="sr-only sm:not-sr-only">Ver histórico</span>
          </button>
        )}
      </div>
    </header>
  );
}
