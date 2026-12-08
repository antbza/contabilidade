import { FileUp, History, Menu } from 'lucide-react';
import type { NavigationRoute } from '../../types/accounting';

const ROUTE_TITLES: Record<NavigationRoute, string> = {
  dashboard: 'Dashboard',
  assistente: 'Assistente',
  importacao: 'Importação de Extratos',
  movimentacoes: 'Movimentações',
  categorias: 'Categorias e Contas',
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
    <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between gap-6 border-b border-slate-200 bg-white px-4 sm:px-6 lg:px-8">
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Abrir menu lateral"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B1F3A] lg:hidden"
        >
          <Menu className="h-5 w-5" strokeWidth={1.75} />
        </button>

        <nav aria-label="Localização" className="flex min-w-0 items-center gap-2 text-sm">
          <span className="hidden truncate text-slate-500 sm:inline">
            Sistema Inteligente de Gestão Contábil
          </span>
          <span className="hidden text-slate-300 sm:inline" aria-hidden="true">
            /
          </span>
          <span className="truncate font-display font-semibold text-slate-900">
            {currentTitle}
          </span>
        </nav>
      </div>

      <div className="flex shrink-0 items-center">
        {activeRoute !== 'importacao' ? (
          <button
            type="button"
            onClick={() => onNavigate('importacao')}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0B1F3A] px-4 py-2 text-xs font-medium text-white transition-colors duration-150 hover:bg-[#163156] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B1F3A] focus-visible:ring-offset-2 whitespace-nowrap shrink-0"
          >
            <FileUp className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>Importar extrato</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onNavigate('historico')}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 transition-colors duration-150 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B1F3A] focus-visible:ring-offset-2 whitespace-nowrap shrink-0"
          >
            <History className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>Ver histórico</span>
          </button>
        )}
      </div>
    </header>
  );
}
