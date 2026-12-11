import { ChevronLeft, ChevronRight, History, Menu } from 'lucide-react';
import { useAccounting } from '../../context/AccountingContext';
import type { NavigationRoute } from '../../types/accounting';
import { SyncMenu } from '../sync/SyncMenu';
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
  const { dashboardMonth, isCurrentMonth, setDashboardMonth } = useAccounting();
  const mover = (delta: number) => {
    const [ano, mes] = dashboardMonth.split('-').map(Number);
    const data = new Date(ano, mes - 1 + delta, 1);
    setDashboardMonth(`${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}`);
  };
  const seta =
    'flex h-9 w-8 items-center justify-center text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800/50';

  return (
    <header className="sticky top-0 z-20 flex min-h-16 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-2 sm:flex-nowrap sm:px-6 sm:py-0 lg:px-8">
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

      {activeRoute === 'dashboard' && (
        <div
          role="group"
          aria-label="Período do dashboard"
          className="order-last flex w-full items-center gap-1.5 sm:order-none sm:w-auto"
        >
          <div className="inline-flex min-w-0 flex-1 items-center overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700 sm:flex-none">
            <button type="button" className={seta} aria-label="Mês anterior" onClick={() => mover(-1)}>
              <ChevronLeft className="h-4 w-4" strokeWidth={1.75} />
            </button>
            <input
              type="month"
              aria-label="Mês do dashboard"
              value={dashboardMonth}
              onChange={(e) => e.target.value && setDashboardMonth(e.target.value)}
              className="h-9 min-w-0 flex-1 border-x border-slate-200 bg-transparent px-2 text-xs text-slate-800 focus:outline-none sm:w-[10.5rem] sm:flex-none dark:border-slate-700 dark:text-slate-200"
            />
            <button type="button" className={seta} aria-label="Próximo mês" onClick={() => mover(1)}>
              <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
          {!isCurrentMonth && (
            <button
              type="button"
              onClick={() => setDashboardMonth(null)}
              className="h-9 shrink-0 rounded-lg px-2 text-xs font-medium text-brand hover:underline"
            >
              Mês atual
            </button>
          )}
        </div>
      )}
      <div className="flex shrink-0 items-center gap-2 sm:gap-3">
        {activeRoute === 'movimentacoes' && (
          <div id="acoes-topo" className="flex items-center gap-2" />
        )}
        <ThemeToggle />
        <SyncMenu />
        {activeRoute === 'importacao' && (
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
