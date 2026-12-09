import React, { useEffect, useState } from 'react';
import { Select } from '../components/ui/Select';
import {
  Database,
  FileScan,
  Pencil,
  Save,
  Sparkles,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import { useAccounting } from '../context/AccountingContext';
import { useAuth } from '../context/AuthContext';
import type {
  AccountingPreferences,
  SystemUser,
  TaxRegime,
  UserRole,
} from '../types/accounting';
import { formatDateTime } from '../utils/formatters';

type SettingsTab = 'preferencias' | 'usuarios' | 'arquitetura';

const ROLE_LABELS: Record<UserRole, string> = {
  administrador: 'Administrador',
  operador: 'Operador (lança e sincroniza)',
  leitor: 'Leitor (somente consulta)',
};

const TAX_REGIME_LABELS: Record<TaxRegime, string> = {
  nao_definido: 'Não definido',
  simples_nacional: 'Simples Nacional',
  lucro_presumido: 'Lucro Presumido',
  lucro_real: 'Lucro Real',
  mei: 'Microempreendedor Individual (MEI)',
};

interface UserFormState {
  nome: string;
  email: string;
  perfil: UserRole;
  ativo: boolean;
}

function getEmptyUserForm(): UserFormState {
  return {
    nome: '',
    email: '',
    perfil: 'leitor',
    ativo: true,
  };
}

export function ConfiguracoesPage() {
  const {
    preferences,
    users,
    savePreferences,
    createUser,
    updateUser,
    deleteUser,
    notify,
  } = useAccounting();
  const { user: sessionUser, role } = useAuth();
  const isAdmin = role === 'administrador';
  const myEmail = sessionUser?.email?.toLowerCase();
  const report = (error: unknown) =>
    notify(error instanceof Error ? error.message : 'Não foi possível concluir.', 'error');

  const [activeTab, setActiveTab] = useState<SettingsTab>('preferencias');
  const [prefForm, setPrefForm] = useState<AccountingPreferences>(preferences);
  const [savingPrefs, setSavingPrefs] = useState(false);

  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [userForm, setUserForm] = useState<UserFormState>(getEmptyUserForm);
  const [userError, setUserError] = useState<string | null>(null);

  useEffect(() => {
    setPrefForm(preferences);
  }, [preferences]);

  const handleSavePreferences = async (event: React.FormEvent) => {
    event.preventDefault();
    setSavingPrefs(true);
    try {
      await savePreferences(prefForm);
    } finally {
      setSavingPrefs(false);
    }
  };

  const openCreateUser = () => {
    setEditingUserId(null);
    setUserForm(getEmptyUserForm());
    setUserError(null);
    setUserModalOpen(true);
  };

  const openEditUser = (user: SystemUser) => {
    setEditingUserId(user.id);
    setUserForm({
      nome: user.nome,
      email: user.email,
      perfil: user.perfil,
      ativo: user.ativo,
    });
    setUserError(null);
    setUserModalOpen(true);
  };

  const handleSaveUser = async (event: React.FormEvent) => {
    event.preventDefault();
    setUserError(null);

    if (!userForm.nome.trim()) {
      setUserError('Informe o nome completo do usuário.');
      return;
    }
    if (!userForm.email.trim() || !userForm.email.includes('@')) {
      setUserError('Informe um endereço de e-mail válido.');
      return;
    }

    const payload = {
      nome: userForm.nome.trim(),
      email: userForm.email.trim().toLowerCase(),
      perfil: userForm.perfil,
      ativo: userForm.ativo,
    };

    try {
      if (editingUserId) {
        await updateUser(editingUserId, payload);
      } else {
        await createUser(payload);
      }
      setUserModalOpen(false);
    } catch (error) {
      setUserError(error instanceof Error ? error.message : 'Não foi possível salvar.');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Configurações
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          Preferências fiscais e contábeis da organização, gerenciamento de usuários e preparação de módulos.
        </p>
      </div>

      {/* Section tabs */}
      <div
        role="tablist"
        aria-label="Seções de configuração"
        className="flex flex-wrap items-center gap-1 border-b border-slate-200 dark:border-slate-800"
      >
        {(
          [
            { id: 'preferencias', label: 'Preferências Gerais' },
            { id: 'usuarios', label: `Usuários (${users.length})` },
            { id: 'arquitetura', label: 'Banco de Dados e Módulos Futuros' },
          ] as const
        ).map((tab) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActiveTab(tab.id)}
              className={`border-b-2 px-4 py-3 text-xs font-medium transition-colors whitespace-nowrap ${
                selected
                  ? 'border-brand text-brand'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: General Preferences */}
      {activeTab === 'preferencias' && (
        <form
          onSubmit={handleSavePreferences}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
        >
          <div className="border-b border-slate-200 dark:border-slate-800 px-6 py-4">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Identificação e Parâmetros Contábeis
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Configure os dados institucionais exibidos nos relatórios e no painel lateral.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-5 p-6 md:grid-cols-2">
            <div>
              <label
                htmlFor="pref-org"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Razão social ou nome do escritório
              </label>
              <input
                id="pref-org"
                type="text"
                value={prefForm.nomeOrganizacao}
                onChange={(e) =>
                  setPrefForm((prev) => ({ ...prev, nomeOrganizacao: e.target.value }))
                }
                placeholder="Ex.: Escritório Contábil Exemplo Ltda"
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:border-brand focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="pref-cnpj"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                CNPJ
              </label>
              <input
                id="pref-cnpj"
                type="text"
                value={prefForm.cnpj}
                onChange={(e) =>
                  setPrefForm((prev) => ({ ...prev, cnpj: e.target.value }))
                }
                placeholder="00.000.000/0000-00"
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 text-sm text-slate-900 dark:text-slate-100 tabular-nums-mono placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:border-brand focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="pref-regime"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Regime tributário
              </label>
              <Select
                id="pref-regime"
                value={prefForm.regimeTributario}
                onChange={(e) =>
                  setPrefForm((prev) => ({
                    ...prev,
                    regimeTributario: e.target.value as TaxRegime,
                  }))
                }
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-brand focus:outline-none"
              >
                {Object.entries(TAX_REGIME_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label
                htmlFor="pref-ano"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Exercício fiscal padrão
              </label>
              <input
                id="pref-ano"
                type="number"
                min={2000}
                max={2100}
                value={prefForm.anoFiscalPadrao}
                onChange={(e) =>
                  setPrefForm((prev) => ({
                    ...prev,
                    anoFiscalPadrao: Number(e.target.value) || new Date().getFullYear(),
                  }))
                }
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 text-sm text-slate-900 dark:text-slate-100 tabular-nums-mono focus:border-brand focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="pref-moeda"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Moeda padrão
              </label>
              <input
                id="pref-moeda"
                type="text"
                disabled
                value="Real Brasileiro (BRL — R$)"
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 px-3 text-sm text-slate-600 dark:text-slate-300"
              />
            </div>

            <div>
              <label
                htmlFor="pref-formato-data"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Formato de exibição de datas
              </label>
              <Select
                id="pref-formato-data"
                value={prefForm.formatoData}
                onChange={(e) =>
                  setPrefForm((prev) => ({
                    ...prev,
                    formatoData: e.target.value as AccountingPreferences['formatoData'],
                  }))
                }
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-brand focus:outline-none"
              >
                <option value="DD/MM/AAAA">DD/MM/AAAA (Padrão Brasil)</option>
                <option value="AAAA-MM-DD">AAAA-MM-DD (ISO)</option>
              </Select>
            </div>
          </div>

          <div className="flex items-center justify-end border-t border-slate-200 dark:border-slate-800 px-6 py-4">
            <button
              type="submit"
              disabled={savingPrefs}
              className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-xs font-medium text-on-brand transition-colors hover:bg-brand-hover disabled:opacity-60 whitespace-nowrap"
            >
              <Save className="h-4 w-4" strokeWidth={1.75} />
              {savingPrefs ? 'Salvando...' : 'Salvar preferências'}
            </button>
          </div>
        </form>
      )}

      {/* Tab 2: Users Management */}
      {activeTab === 'usuarios' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="flex flex-col gap-3 border-b border-slate-200 dark:border-slate-800 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Gerenciamento de Usuários
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Cadastre responsáveis contábeis, analistas e perfis de acesso ao sistema.
              </p>
            </div>
            <button
              type="button"
              onClick={openCreateUser}
              className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-xs font-medium text-on-brand transition-colors hover:bg-brand-hover whitespace-nowrap shrink-0"
            >
              <UserPlus className="h-4 w-4" strokeWidth={1.75} />
              Adicionar usuário
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="px-6 py-3">Nome</th>
                  <th className="px-4 py-3">E-mail</th>
                  <th className="px-4 py-3">Perfil de Acesso</th>
                  <th className="px-4 py-3">Cadastro</th>
                  <th className="px-4 py-3">Situação</th>
                  <th className="px-6 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {users.length > 0 ? (
                  users.map((user) => (
                    <tr key={user.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-6 py-3.5 text-sm font-medium text-slate-900 dark:text-slate-100">
                        {user.nome}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-600 dark:text-slate-300">{user.email}</td>
                      <td className="px-4 py-3.5 text-xs font-medium text-brand">
                        {ROLE_LABELS[user.perfil]}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums-mono whitespace-nowrap">
                        {formatDateTime(user.criadoEm)}
                      </td>
                      <td className="px-4 py-3.5 text-xs">
                        <button
                          type="button"
                          disabled={!isAdmin || user.id === myEmail}
                          onClick={() => updateUser(user.id, { ativo: !user.ativo }).catch(report)}
                          className={`font-medium underline-offset-2 hover:underline ${
                            user.ativo ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {user.ativo ? 'Ativo' : 'Inativo'}
                        </button>
                      </td>
                      <td className="px-6 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={!isAdmin || user.id === myEmail}
                            onClick={() => openEditUser(user)}
                            aria-label={`Editar ${user.nome}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
                          >
                            <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
                          </button>
                          <button
                            type="button"
                            disabled={!isAdmin || user.id === myEmail}
                            onClick={() => deleteUser(user.id).catch(report)}
                            aria-label={`Remover ${user.nome}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 transition-colors hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-700 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={6} className="px-6 py-14 text-center">
                      <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                        Nenhum usuário cadastrado
                      </p>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        Adicione os membros da equipe contábil para gerenciar perfis e permissões.
                      </p>
                      <button
                        type="button"
                        onClick={openCreateUser}
                        className="mt-4 inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-xs font-medium text-on-brand hover:bg-brand-hover whitespace-nowrap"
                      >
                        <UserPlus className="h-3.5 w-3.5" strokeWidth={1.75} />
                        Cadastrar primeiro usuário
                      </button>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 3: Architecture & Active Modules */}
      {activeTab === 'arquitetura' && (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
            <Database className="h-5 w-5 text-brand" strokeWidth={1.75} />
            <h3 className="mt-4 font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Banco de Dados em Nuvem
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              Lançamentos manuais e importados, categorias, contas financeiras, histórico de extratos, usuários e preferências são persistidos no Firebase Firestore com acesso restrito aos usuários cadastrados.
            </p>
            <p className="mt-4 border-t border-slate-100 dark:border-slate-800 pt-3 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              Estado: Firebase Firestore ativo
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
            <FileScan className="h-5 w-5 text-brand" strokeWidth={1.75} />
            <h3 className="mt-4 font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Leitura Automática de Extratos
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              Motor backend integrado para leitura real de arquivos PDF, OFX e CSV, com extração de data, descrição, valor, tipo de movimentação, saldo e prevenção de duplicidade.
            </p>
            <p className="mt-4 border-t border-slate-100 dark:border-slate-800 pt-3 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              Estado: Ativo no servidor
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
            <Sparkles className="h-5 w-5 text-brand" strokeWidth={1.75} />
            <h3 className="mt-4 font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Classificação por Inteligência Artificial
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              Integração via Gemini API executada exclusivamente no servidor para identificar natureza contábil, sugerir categorias, apontar duplicidades e sinalizar itens para revisão.
            </p>
            <p className="mt-4 border-t border-slate-100 dark:border-slate-800 pt-3 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              Estado: Ativo no servidor
            </p>
          </div>
        </div>
      )}

      {/* User Modal */}
      <Modal
        open={userModalOpen}
        onClose={() => setUserModalOpen(false)}
        title={editingUserId ? 'Editar Usuário' : 'Adicionar Usuário'}
        description="Defina os dados e o nível de permissão do integrante da equipe."
      >
        <form onSubmit={handleSaveUser} className="space-y-4">
          <div>
            <label htmlFor="usr-nome" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Nome completo
            </label>
            <input
              id="usr-nome"
              type="text"
              required
              value={userForm.nome}
              onChange={(e) => setUserForm((prev) => ({ ...prev, nome: e.target.value }))}
              placeholder="Ex.: Mariana Alves"
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:border-brand focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="usr-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              E-mail corporativo
            </label>
            <input
              id="usr-email"
              type="email"
              required
              value={userForm.email}
              onChange={(e) => setUserForm((prev) => ({ ...prev, email: e.target.value }))}
              placeholder="nome@empresa.com.br"
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:border-brand focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="usr-perfil" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Perfil de acesso
            </label>
            <Select
              id="usr-perfil"
              value={userForm.perfil}
              onChange={(e) =>
                setUserForm((prev) => ({ ...prev, perfil: e.target.value as UserRole }))
              }
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-brand focus:outline-none"
            >
              {Object.entries(ROLE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={userForm.ativo}
              onChange={(e) =>
                setUserForm((prev) => ({ ...prev, ativo: e.target.checked }))
              }
              className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-brand focus:ring-brand"
            />
            Usuário ativo no sistema
          </label>

          {userError && <p className="text-xs font-medium text-red-700 dark:text-red-400">{userError}</p>}

          <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 dark:border-slate-800 pt-4">
            <button
              type="button"
              onClick={() => setUserModalOpen(false)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="rounded-lg bg-brand px-4 py-2 text-xs font-medium text-on-brand hover:bg-brand-hover"
            >
              {editingUserId ? 'Salvar usuário' : 'Cadastrar usuário'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
