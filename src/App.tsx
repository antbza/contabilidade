import { useState } from 'react';
import { LoginScreen } from './components/auth/LoginScreen';
import { Sidebar } from './components/layout/Sidebar';
import { TopHeader } from './components/layout/TopHeader';
import { TransactionModal } from './components/transactions/TransactionModal';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { ToastStack } from './components/ui/ToastStack';
import { SyncPanel } from './components/sync/SyncPanel';
import { AccountingProvider, useAccounting } from './context/AccountingContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AssistentePage } from './pages/AssistentePage';
import { CategoriasPage } from './pages/CategoriasPage';
import { ConfiguracoesPage } from './pages/ConfiguracoesPage';
import { DashboardPage } from './pages/DashboardPage';
import { HistoricoPage } from './pages/HistoricoPage';
import { ImportacaoPage } from './pages/ImportacaoPage';
import { MovimentacoesPage } from './pages/MovimentacoesPage';
import { RelatoriosPage } from './pages/RelatoriosPage';

function AppShell() {
  const { user, signOutUser } = useAuth();
  const {
    activeRoute,
    setActiveRoute,
    preferences,
    toasts,
    dismissToast,
    isLoading,
  } = useAccounting();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const renderActivePage = () => {
    if (isLoading) {
      return (
        <div className="space-y-6" aria-busy="true" aria-label="Carregando dados">
          <div className="h-8 w-64 animate-pulse rounded-lg bg-slate-200" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, index) => (
              <div
                key={index}
                className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white"
              />
            ))}
          </div>
          <div className="h-80 animate-pulse rounded-xl border border-slate-200 bg-white" />
        </div>
      );
    }

    switch (activeRoute) {
      case 'dashboard':
        return <DashboardPage />;
      case 'assistente':
        return <AssistentePage />;
      case 'importacao':
        return <ImportacaoPage />;
      case 'movimentacoes':
        return <MovimentacoesPage />;
      case 'categorias':
        return <CategoriasPage />;
      case 'relatorios':
        return <RelatoriosPage />;
      case 'historico':
        return <HistoricoPage />;
      case 'configuracoes':
        return <ConfiguracoesPage />;
      default:
        return <DashboardPage />;
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F6F9] text-slate-900">
      <Sidebar
        activeRoute={activeRoute}
        onNavigate={setActiveRoute}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        organizationName={preferences.nomeOrganizacao}
        userEmail={user?.email || ''}
        onSignOut={signOutUser}
      />

      <div className="flex min-h-screen flex-col lg:pl-[264px]">
        <TopHeader
          activeRoute={activeRoute}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onNavigate={setActiveRoute}
        />

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <div className="mx-auto w-full max-w-[1360px] space-y-6">
            {(activeRoute === 'dashboard' || activeRoute === 'movimentacoes') && <SyncPanel />}
            {renderActivePage()}
          </div>
        </main>
      </div>

      <TransactionModal />
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

function AuthenticatedApp() {
  const { user, role, authReady, signOutUser } = useAuth();

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F4F6F9]">
        <div className="text-center">
          <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-slate-300 border-t-[#0B1F3A]" />
          <p className="mt-3 text-xs font-medium text-slate-600">
            Verificando sessão segura...
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginScreen />;
  }

  if (!role) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F4F6F9] px-4">
        <div className="max-w-md rounded-xl border border-slate-200 bg-white p-8 text-center">
          <h1 className="font-display text-lg font-semibold text-slate-900">
            Acesso não liberado
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            A conta {user.email} não está cadastrada. Peça acesso a um administrador.
          </p>
          <button
            type="button"
            onClick={signOutUser}
            className="mt-6 rounded-lg bg-[#0B1F3A] px-4 py-2 text-xs font-medium text-white"
          >
            Sair
          </button>
        </div>
      </div>
    );
  }

  return (
    <AccountingProvider>
      <AppShell />
    </AccountingProvider>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AuthenticatedApp />
      </AuthProvider>
    </ErrorBoundary>
  );
}
