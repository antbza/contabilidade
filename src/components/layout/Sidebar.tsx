import React from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  FileUp,
  History,
  LayoutDashboard,
  LogOut,
  Settings,
  Sparkles,
  Tags,
  Users,
  X,
} from 'lucide-react';
import type { NavigationRoute } from '../../types/accounting';

export interface NavItemConfig {
  id: NavigationRoute;
  label: string;
  section: 'operacao' | 'gestao';
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

export const NAV_ITEMS: NavItemConfig[] = [
  { id: 'dashboard', label: 'Dashboard', section: 'operacao', icon: LayoutDashboard },
  { id: 'assistente', label: 'Assistente', section: 'operacao', icon: Sparkles },
  { id: 'importacao', label: 'Importação de Extratos', section: 'operacao', icon: FileUp },
  { id: 'movimentacoes', label: 'Movimentações', section: 'operacao', icon: ArrowLeftRight },
  { id: 'categorias', label: 'Categorias e Contas', section: 'operacao', icon: Tags },
  { id: 'contrapartes', label: 'Remetentes e destinos', section: 'operacao', icon: Users },
  { id: 'relatorios', label: 'Relatórios', section: 'gestao', icon: BarChart3 },
  { id: 'historico', label: 'Histórico', section: 'gestao', icon: History },
  { id: 'configuracoes', label: 'Configurações', section: 'gestao', icon: Settings },
];

interface SidebarProps {
  activeRoute: NavigationRoute;
  onNavigate: (route: NavigationRoute) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  organizationName: string;
  userEmail: string;
  onSignOut: () => void;
}

export function Sidebar({
  activeRoute,
  onNavigate,
  mobileOpen,
  onCloseMobile,
  organizationName,
  userEmail,
  onSignOut,
}: SidebarProps) {
  const operacaoItems = NAV_ITEMS.filter((item) => item.section === 'operacao');
  const gestaoItems = NAV_ITEMS.filter((item) => item.section === 'gestao');

  const handleSelect = (route: NavigationRoute) => {
    onNavigate(route);
    onCloseMobile();
  };

  const renderNavGroup = (title: string, items: NavItemConfig[]) => (
    <div className="space-y-1">
      <p className="px-3 pb-1.5 text-[11px] font-medium tracking-wide text-slate-500 dark:text-slate-400">
        {title}
      </p>
      {items.map((item) => {
        const Icon = item.icon;
        const isActive = activeRoute === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => handleSelect(item.id)}
            aria-current={isActive ? 'page' : undefined}
            className={`group flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
              isActive
                ? 'bg-brand-soft text-brand'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <Icon
              className={`h-[18px] w-[18px] shrink-0 transition-colors duration-150 ${
                isActive ? 'text-brand' : 'text-slate-500 dark:text-slate-400'
              }`}
              strokeWidth={1.75}
            />
            <span className="truncate whitespace-nowrap">{item.label}</span>
          </button>
        );
      })}
    </div>
  );

  const sidebarContent = (
    <div className="flex h-full flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
      {/* Brand identity */}
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-slate-100 dark:border-slate-800 px-5">
        <button
          type="button"
          onClick={() => handleSelect('dashboard')}
          className="flex min-w-0 items-center gap-3 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand text-on-brand">
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="text-on-brand"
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
          <span className="min-w-0">
            <span className="block truncate font-display text-[14px] font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              Gestão Contábil
            </span>
            <span className="block truncate text-[11px] text-slate-500 dark:text-slate-400">
              Sistema Inteligente
            </span>
          </span>
        </button>

        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Fechar menu de navegação"
          className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 lg:hidden"
        >
          <X className="h-5 w-5" strokeWidth={1.75} />
        </button>
      </div>

      {/* Navigation links */}
      <nav
        aria-label="Navegação principal"
        className="flex-1 space-y-6 overflow-y-auto px-3 py-5"
      >
        {renderNavGroup('Operação Contábil', operacaoItems)}
        {renderNavGroup('Análise e Sistema', gestaoItems)}
      </nav>

      {/* Workspace & authenticated user footer */}
      <div className="shrink-0 border-t border-slate-100 dark:border-slate-800 px-4 py-4">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
              {organizationName.trim() || 'Organização não configurada'}
            </p>
            <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
              {userEmail || 'Base sincronizada em nuvem'}
            </p>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            title="Sair da conta"
            aria-label="Sair da conta"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
          >
            <LogOut className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:block lg:w-[264px]">
        {sidebarContent}
      </aside>

      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Menu principal"
        >
          <div
            className="fixed inset-0 bg-slate-950/60 dark:bg-slate-950/75 transition-opacity"
            onClick={onCloseMobile}
          />
          <div className="relative z-10 w-[272px] max-w-[85vw] shadow-xl">
            {sidebarContent}
          </div>
        </div>
      )}
    </>
  );
}
