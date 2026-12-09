import React, { useMemo, useState } from 'react';
import { Select } from '../components/ui/Select';
import {
  FolderPlus,
  Landmark,
  Loader2,
  Pencil,
  Plus,
  Search,
  Tags,
  Trash2,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { Modal } from '../components/ui/Modal';
import { useAccounting } from '../context/AccountingContext';
import {
  ACCOUNT_TYPE_LABELS,
  type AccountType,
  type Category,
  type FinancialAccount,
  type TransactionType,
} from '../types/accounting';
import { formatCurrency } from '../utils/formatters';

type ActiveTab = 'categorias' | 'contas';

interface CategoryFormState {
  nome: string;
  tipo: TransactionType;
  codigoContabil: string;
  descricao: string;
  ativa: boolean;
}

interface AccountFormState {
  nome: string;
  instituicao: string;
  tipoConta: AccountType;
  saldoInicial: string;
  ativa: boolean;
}

function getEmptyCategoryForm(): CategoryFormState {
  return {
    nome: '',
    tipo: 'despesa',
    codigoContabil: '',
    descricao: '',
    ativa: true,
  };
}

function getEmptyAccountForm(): AccountFormState {
  return {
    nome: '',
    instituicao: '',
    tipoConta: 'corrente',
    saldoInicial: '0,00',
    ativa: true,
  };
}

function parseSignedBrazilianNumber(raw: string): number {
  const cleaned = raw.trim().replace(/^R\$\s*/i, '').replace(/\s+/g, '');
  if (!cleaned) return 0;
  if (cleaned.includes(',')) {
    return Number(cleaned.replace(/\./g, '').replace(',', '.'));
  }
  return Number(cleaned);
}

export function CategoriasPage() {
  const {
    categories,
    accounts,
    transactions,
    createCategory,
    updateCategory,
    deleteCategory,
    loadCategoryTemplate,
    createAccount,
    updateAccount,
    deleteAccount,
  } = useAccounting();

  const [activeTab, setActiveTab] = useState<ActiveTab>('categorias');

  // Category state
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'todas' | TransactionType>('todas');
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [catForm, setCatForm] = useState<CategoryFormState>(getEmptyCategoryForm);
  const [catFormError, setCatFormError] = useState<string | null>(null);
  const [isSavingCat, setIsSavingCat] = useState(false);
  const [pendingDeleteCat, setPendingDeleteCat] = useState<Category | null>(null);

  // Account state
  const [accountSearch, setAccountSearch] = useState('');
  const [accModalOpen, setAccModalOpen] = useState(false);
  const [editingAccId, setEditingAccId] = useState<string | null>(null);
  const [accForm, setAccForm] = useState<AccountFormState>(getEmptyAccountForm);
  const [accFormError, setAccFormError] = useState<string | null>(null);
  const [isSavingAcc, setIsSavingAcc] = useState(false);
  const [pendingDeleteAcc, setPendingDeleteAcc] = useState<FinancialAccount | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const categoryUsageMap = useMemo(() => {
    const counts = new Map<string, number>();
    transactions.forEach((tx) => {
      if (tx.categoriaId) {
        counts.set(tx.categoriaId, (counts.get(tx.categoriaId) || 0) + 1);
      }
    });
    return counts;
  }, [transactions]);

  const accountStatsMap = useMemo(() => {
    const stats = new Map<string, { count: number; netDelta: number }>();
    transactions.forEach((tx) => {
      if (!tx.contaId) return;
      const cur = stats.get(tx.contaId) || { count: 0, netDelta: 0 };
      cur.count += 1;
      cur.netDelta += tx.tipo === 'receita' ? tx.valor : -tx.valor;
      stats.set(tx.contaId, cur);
    });
    return stats;
  }, [transactions]);

  const filteredCategories = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return categories
      .filter((cat) => {
        if (typeFilter !== 'todas' && cat.tipo !== typeFilter) return false;
        if (!query) return true;
        return (
          cat.nome.toLowerCase().includes(query) ||
          cat.codigoContabil.toLowerCase().includes(query) ||
          cat.descricao.toLowerCase().includes(query)
        );
      })
      .sort(
        (a, b) =>
          a.codigoContabil.localeCompare(b.codigoContabil) || a.nome.localeCompare(b.nome)
      );
  }, [categories, searchQuery, typeFilter]);

  const filteredAccounts = useMemo(() => {
    const query = accountSearch.trim().toLowerCase();
    return accounts
      .filter((acc) => {
        if (!query) return true;
        return (
          acc.nome.toLowerCase().includes(query) ||
          acc.instituicao.toLowerCase().includes(query) ||
          ACCOUNT_TYPE_LABELS[acc.tipoConta].toLowerCase().includes(query)
        );
      })
      .sort((a, b) => a.nome.localeCompare(b.nome));
  }, [accounts, accountSearch]);

  const categorySummary = useMemo(() => {
    const receitas = categories.filter((c) => c.tipo === 'receita').length;
    const despesas = categories.filter((c) => c.tipo === 'despesa').length;
    const ativas = categories.filter((c) => c.ativa).length;
    return { total: categories.length, receitas, despesas, ativas };
  }, [categories]);

  const accountSummary = useMemo(() => {
    const ativas = accounts.filter((a) => a.ativa);
    const totalSaldoAtual = ativas.reduce((sum, acc) => {
      const delta = accountStatsMap.get(acc.id)?.netDelta || 0;
      return sum + acc.saldoInicial + delta;
    }, 0);
    return {
      total: accounts.length,
      ativas: ativas.length,
      totalSaldoAtual,
    };
  }, [accounts, accountStatsMap]);

  // Category handlers
  const openCreateCategory = () => {
    setEditingCatId(null);
    setCatForm(getEmptyCategoryForm());
    setCatFormError(null);
    setCatModalOpen(true);
  };

  const openEditCategory = (cat: Category) => {
    setEditingCatId(cat.id);
    setCatForm({
      nome: cat.nome,
      tipo: cat.tipo,
      codigoContabil: cat.codigoContabil,
      descricao: cat.descricao,
      ativa: cat.ativa,
    });
    setCatFormError(null);
    setCatModalOpen(true);
  };

  const handleCategorySubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setCatFormError(null);

    if (!catForm.nome.trim()) {
      setCatFormError('Informe o nome da categoria.');
      return;
    }

    setIsSavingCat(true);
    try {
      const payload = {
        nome: catForm.nome.trim(),
        tipo: catForm.tipo,
        codigoContabil: catForm.codigoContabil.trim(),
        descricao: catForm.descricao.trim(),
        ativa: catForm.ativa,
      };
      if (editingCatId) {
        await updateCategory(editingCatId, payload);
      } else {
        await createCategory(payload);
      }
      setCatModalOpen(false);
    } catch (err) {
      setCatFormError(
        err instanceof Error ? err.message : 'Não foi possível salvar a categoria.'
      );
    } finally {
      setIsSavingCat(false);
    }
  };

  // Account handlers
  const openCreateAccount = () => {
    setEditingAccId(null);
    setAccForm(getEmptyAccountForm());
    setAccFormError(null);
    setAccModalOpen(true);
  };

  const openEditAccount = (acc: FinancialAccount) => {
    setEditingAccId(acc.id);
    setAccForm({
      nome: acc.nome,
      instituicao: acc.instituicao,
      tipoConta: acc.tipoConta,
      saldoInicial: acc.saldoInicial.toFixed(2).replace('.', ','),
      ativa: acc.ativa,
    });
    setAccFormError(null);
    setAccModalOpen(true);
  };

  const handleAccountSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setAccFormError(null);

    if (!accForm.nome.trim()) {
      setAccFormError('Informe o nome da conta financeira.');
      return;
    }

    const parsedSaldo = parseSignedBrazilianNumber(accForm.saldoInicial);
    if (!Number.isFinite(parsedSaldo)) {
      setAccFormError('Informe um saldo inicial numérico válido.');
      return;
    }

    setIsSavingAcc(true);
    try {
      const payload = {
        nome: accForm.nome.trim(),
        instituicao: accForm.instituicao.trim(),
        tipoConta: accForm.tipoConta,
        saldoInicial: Math.round(parsedSaldo * 100) / 100,
        ativa: accForm.ativa,
      };
      if (editingAccId) {
        await updateAccount(editingAccId, payload);
      } else {
        await createAccount(payload);
      }
      setAccModalOpen(false);
    } catch (err) {
      setAccFormError(
        err instanceof Error ? err.message : 'Não foi possível salvar a conta financeira.'
      );
    } finally {
      setIsSavingAcc(false);
    }
  };

  const handleConfirmDeleteCategory = async () => {
    if (!pendingDeleteCat) return;
    setIsDeleting(true);
    try {
      await deleteCategory(pendingDeleteCat.id);
      setPendingDeleteCat(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleConfirmDeleteAccount = async () => {
    if (!pendingDeleteAcc) return;
    setIsDeleting(true);
    try {
      await deleteAccount(pendingDeleteAcc.id);
      setPendingDeleteAcc(null);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Categorias e Contas Financeiras
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            Organize o plano de contas separado entre receitas e despesas e gerencie suas contas bancárias ou caixas.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {activeTab === 'categorias' ? (
            <>
              <button
                type="button"
                onClick={loadCategoryTemplate}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50 whitespace-nowrap shrink-0"
              >
                <FolderPlus className="h-4 w-4" strokeWidth={1.75} />
                Carregar modelo padrão
              </button>
              <button
                type="button"
                onClick={openCreateCategory}
                className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2.5 text-xs font-medium text-on-brand transition-colors hover:bg-brand-hover whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4" strokeWidth={1.75} />
                Nova categoria
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={openCreateAccount}
              className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2.5 text-xs font-medium text-on-brand transition-colors hover:bg-brand-hover whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" strokeWidth={1.75} />
              Nova conta financeira
            </button>
          )}
        </div>
      </div>

      {/* Primary module tabs */}
      <div
        role="tablist"
        aria-label="Seções de plano de contas"
        className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'categorias'}
          onClick={() => setActiveTab('categorias')}
          className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
            activeTab === 'categorias'
              ? 'bg-brand text-on-brand'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          <Tags className="h-3.5 w-3.5" strokeWidth={1.75} />
          Categorias ({categories.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'contas'}
          onClick={() => setActiveTab('contas')}
          className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
            activeTab === 'contas'
              ? 'bg-brand text-on-brand'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          <Landmark className="h-3.5 w-3.5" strokeWidth={1.75} />
          Contas Bancárias e Caixas ({accounts.length})
        </button>
      </div>

      {activeTab === 'categorias' ? (
        <>
          {/* Compact counters strip */}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Total cadastradas</p>
              <p className="mt-1.5 text-xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums-mono">
                {categorySummary.total}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Categorias de receita</p>
              <p className="mt-1.5 text-xl font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums-mono">
                {categorySummary.receitas}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Categorias de despesa</p>
              <p className="mt-1.5 text-xl font-semibold text-red-700 dark:text-red-400 tabular-nums-mono">
                {categorySummary.despesas}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Ativas para classificação</p>
              <p className="mt-1.5 text-xl font-semibold text-brand tabular-nums-mono">
                {categorySummary.ativas}
              </p>
            </div>
          </div>

          {/* Categories filter & table */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="flex flex-col gap-3 border-b border-slate-200 dark:border-slate-800 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative flex-1 sm:max-w-xs">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500 dark:text-slate-400"
                  strokeWidth={1.75}
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar por nome ou código contábil..."
                  aria-label="Buscar categorias"
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pr-3 pl-9 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:border-brand focus:outline-none"
                />
              </div>

              <div
                role="group"
                aria-label="Filtrar categorias por tipo"
                className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-0.5"
              >
                {(
                  [
                    { id: 'todas', label: 'Todas' },
                    { id: 'receita', label: 'Receitas' },
                    { id: 'despesa', label: 'Despesas' },
                  ] as const
                ).map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setTypeFilter(option.id)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      typeFilter === option.id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="px-5 py-3">Código</th>
                    <th className="px-4 py-3">Categoria</th>
                    <th className="px-4 py-3">Tipo</th>
                    <th className="px-4 py-3">Descrição</th>
                    <th className="px-4 py-3 text-right">Lançamentos</th>
                    <th className="px-4 py-3">Situação</th>
                    <th className="px-5 py-3 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredCategories.length > 0 ? (
                    filteredCategories.map((cat) => (
                      <tr key={cat.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-5 py-3 text-xs font-medium text-slate-600 dark:text-slate-300 tabular-nums-mono whitespace-nowrap">
                          {cat.codigoContabil || '—'}
                        </td>
                        <td className="px-4 py-3 text-sm font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {cat.nome}
                        </td>
                        <td className="px-4 py-3 text-xs font-medium whitespace-nowrap">
                          <span
                            className={
                              cat.tipo === 'receita' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'
                            }
                          >
                            {cat.tipo === 'receita' ? 'Receita' : 'Despesa'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                          <span className="block max-w-[280px] truncate">
                            {cat.descricao || '—'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right text-xs text-slate-700 dark:text-slate-300 tabular-nums-mono">
                          {categoryUsageMap.get(cat.id) || 0}
                        </td>
                        <td className="px-4 py-3 text-xs whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => updateCategory(cat.id, { ativa: !cat.ativa })}
                            className={`font-medium underline-offset-2 hover:underline ${
                              cat.ativa ? 'text-slate-800 dark:text-slate-200' : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {cat.ativa ? 'Ativa' : 'Inativa'}
                          </button>
                        </td>
                        <td className="px-5 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditCategory(cat)}
                              aria-label={`Editar ${cat.nome}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
                            >
                              <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingDeleteCat(cat)}
                              aria-label={`Excluir ${cat.nome}`}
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
                      <td colSpan={7} className="px-6 py-16 text-center">
                        <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                          {categories.length === 0
                            ? 'Nenhuma categoria cadastrada'
                            : 'Nenhuma categoria corresponde aos filtros'}
                        </p>
                        <p className="mx-auto mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
                          {categories.length === 0
                            ? 'Cadastre categorias separadas entre Receita e Despesa ou carregue o modelo padrão para iniciar.'
                            : 'Limpe a busca ou altere o filtro de tipo para visualizar todas as categorias.'}
                        </p>
                        {categories.length === 0 && (
                          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                            <button
                              type="button"
                              onClick={openCreateCategory}
                              className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-xs font-medium text-on-brand hover:bg-brand-hover whitespace-nowrap"
                            >
                              <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
                              Criar primeira categoria
                            </button>
                            <button
                              type="button"
                              onClick={loadCategoryTemplate}
                              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50 whitespace-nowrap"
                            >
                              <FolderPlus className="h-3.5 w-3.5" strokeWidth={1.75} />
                              Carregar modelo padrão
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        <>
          {/* Accounts counters strip */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Contas cadastradas</p>
              <p className="mt-1.5 text-xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums-mono">
                {accountSummary.total}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Contas ativas</p>
              <p className="mt-1.5 text-xl font-semibold text-brand tabular-nums-mono">
                {accountSummary.ativas}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Saldo consolidado em contas ativas</p>
              <p
                className={`mt-1.5 text-xl font-semibold tabular-nums-mono ${
                  accountSummary.totalSaldoAtual < 0 ? 'text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {formatCurrency(accountSummary.totalSaldoAtual)}
              </p>
            </div>
          </div>

          {/* Accounts table */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="flex flex-col gap-3 border-b border-slate-200 dark:border-slate-800 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative flex-1 sm:max-w-xs">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500 dark:text-slate-400"
                  strokeWidth={1.75}
                />
                <input
                  type="search"
                  value={accountSearch}
                  onChange={(e) => setAccountSearch(e.target.value)}
                  placeholder="Buscar por conta ou instituição..."
                  aria-label="Buscar contas financeiras"
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pr-3 pl-9 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:border-brand focus:outline-none"
                />
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Saldo atual calculado automaticamente a partir do saldo inicial e dos lançamentos vinculados.
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="px-5 py-3">Conta</th>
                    <th className="px-4 py-3">Instituição</th>
                    <th className="px-4 py-3">Tipo</th>
                    <th className="px-4 py-3 text-right">Saldo Inicial</th>
                    <th className="px-4 py-3 text-right">Lançamentos</th>
                    <th className="px-4 py-3 text-right">Saldo Atual</th>
                    <th className="px-4 py-3">Situação</th>
                    <th className="px-5 py-3 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredAccounts.length > 0 ? (
                    filteredAccounts.map((acc) => {
                      const stats = accountStatsMap.get(acc.id) || { count: 0, netDelta: 0 };
                      const currentBalance = acc.saldoInicial + stats.netDelta;
                      return (
                        <tr key={acc.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="px-5 py-3 text-sm font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {acc.nome}
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {acc.instituicao || '—'}
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {ACCOUNT_TYPE_LABELS[acc.tipoConta]}
                          </td>
                          <td className="px-4 py-3 text-right text-xs text-slate-600 dark:text-slate-300 tabular-nums-mono whitespace-nowrap">
                            {formatCurrency(acc.saldoInicial)}
                          </td>
                          <td className="px-4 py-3 text-right text-xs text-slate-700 dark:text-slate-300 tabular-nums-mono">
                            {stats.count}
                          </td>
                          <td
                            className={`px-4 py-3 text-right text-sm font-medium tabular-nums-mono whitespace-nowrap ${
                              currentBalance < 0 ? 'text-red-700 dark:text-red-400' : 'text-slate-900 dark:text-slate-100'
                            }`}
                          >
                            {formatCurrency(currentBalance)}
                          </td>
                          <td className="px-4 py-3 text-xs whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => updateAccount(acc.id, { ativa: !acc.ativa })}
                              className={`font-medium underline-offset-2 hover:underline ${
                                acc.ativa ? 'text-slate-800 dark:text-slate-200' : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {acc.ativa ? 'Ativa' : 'Inativa'}
                            </button>
                          </td>
                          <td className="px-5 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEditAccount(acc)}
                                aria-label={`Editar conta ${acc.nome}`}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
                              >
                                <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
                              </button>
                              <button
                                type="button"
                                onClick={() => setPendingDeleteAcc(acc)}
                                aria-label={`Excluir conta ${acc.nome}`}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 transition-colors hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-700 dark:hover:text-red-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={8} className="px-6 py-16 text-center">
                        <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                          {accounts.length === 0
                            ? 'Nenhuma conta financeira cadastrada'
                            : 'Nenhuma conta corresponde à busca'}
                        </p>
                        <p className="mx-auto mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
                          {accounts.length === 0
                            ? 'Cadastre contas correntes, poupanças, cartões ou caixa físico para vincular aos lançamentos manuais e extratos.'
                            : 'Altere o termo de pesquisa para localizar outras contas.'}
                        </p>
                        {accounts.length === 0 && (
                          <button
                            type="button"
                            onClick={openCreateAccount}
                            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-xs font-medium text-on-brand hover:bg-brand-hover whitespace-nowrap"
                          >
                            <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
                            Cadastrar primeira conta
                          </button>
                        )}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Category Modal */}
      <Modal
        open={catModalOpen}
        onClose={() => setCatModalOpen(false)}
        title={editingCatId ? 'Editar Categoria' : 'Nova Categoria Financeira'}
        description="Classifique a categoria como Receita ou Despesa para garantir integridade nos lançamentos."
      >
        <form onSubmit={handleCategorySubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="cat-nome" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Nome da categoria <span className="text-red-700 dark:text-red-400">*</span>
              </label>
              <input
                id="cat-nome"
                type="text"
                required
                maxLength={120}
                value={catForm.nome}
                onChange={(e) => setCatForm((prev) => ({ ...prev, nome: e.target.value }))}
                placeholder="Ex.: Despesas Administrativas"
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:border-brand focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="cat-tipo" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Natureza contábil <span className="text-red-700 dark:text-red-400">*</span>
              </label>
              <Select
                id="cat-tipo"
                value={catForm.tipo}
                onChange={(e) =>
                  setCatForm((prev) => ({
                    ...prev,
                    tipo: e.target.value as TransactionType,
                  }))
                }
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-brand focus:outline-none"
              >
                <option value="receita">Receita</option>
                <option value="despesa">Despesa</option>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="cat-codigo" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Código contábil (opcional)
              </label>
              <input
                id="cat-codigo"
                type="text"
                maxLength={40}
                value={catForm.codigoContabil}
                onChange={(e) =>
                  setCatForm((prev) => ({ ...prev, codigoContabil: e.target.value }))
                }
                placeholder="Ex.: 4.1.01"
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 text-sm text-slate-900 dark:text-slate-100 tabular-nums-mono placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:border-brand focus:outline-none"
              />
            </div>

            <div className="flex items-end pb-2">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={catForm.ativa}
                  onChange={(e) =>
                    setCatForm((prev) => ({ ...prev, ativa: e.target.checked }))
                  }
                  className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-brand focus:ring-brand"
                />
                Categoria ativa para novos lançamentos
              </label>
            </div>
          </div>

          <div>
            <label htmlFor="cat-desc" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Descrição / Regra de uso
            </label>
            <textarea
              id="cat-desc"
              rows={2}
              maxLength={400}
              value={catForm.descricao}
              onChange={(e) =>
                setCatForm((prev) => ({ ...prev, descricao: e.target.value }))
              }
              placeholder="Descreva quais tipos de movimentação pertencem a esta categoria"
              className="mt-1.5 w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:border-brand focus:outline-none"
            />
          </div>

          {catFormError && <p className="text-xs font-medium text-red-700 dark:text-red-400">{catFormError}</p>}

          <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 dark:border-slate-800 pt-4">
            <button
              type="button"
              disabled={isSavingCat}
              onClick={() => setCatModalOpen(false)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSavingCat}
              className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-xs font-medium text-on-brand hover:bg-brand-hover disabled:opacity-60"
            >
              {isSavingCat && <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />}
              {editingCatId ? 'Salvar alterações' : 'Cadastrar categoria'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Account Modal */}
      <Modal
        open={accModalOpen}
        onClose={() => setAccModalOpen(false)}
        title={editingAccId ? 'Editar Conta Financeira' : 'Nova Conta Financeira'}
        description="Cadastre contas bancárias, cartões corporativos ou caixas para controlar saldos e conciliações."
      >
        <form onSubmit={handleAccountSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="acc-nome" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Nome da conta <span className="text-red-700 dark:text-red-400">*</span>
              </label>
              <input
                id="acc-nome"
                type="text"
                required
                maxLength={120}
                value={accForm.nome}
                onChange={(e) => setAccForm((prev) => ({ ...prev, nome: e.target.value }))}
                placeholder="Ex.: Conta Corrente PJ Principal"
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:border-brand focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="acc-inst" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Instituição financeira
              </label>
              <input
                id="acc-inst"
                type="text"
                maxLength={120}
                value={accForm.instituicao}
                onChange={(e) =>
                  setAccForm((prev) => ({ ...prev, instituicao: e.target.value }))
                }
                placeholder="Ex.: Itaú, Banco do Brasil, Caixa interno"
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:border-brand focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="acc-tipo" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Tipo de conta <span className="text-red-700 dark:text-red-400">*</span>
              </label>
              <Select
                id="acc-tipo"
                value={accForm.tipoConta}
                onChange={(e) =>
                  setAccForm((prev) => ({
                    ...prev,
                    tipoConta: e.target.value as AccountType,
                  }))
                }
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-brand focus:outline-none"
              >
                {(Object.entries(ACCOUNT_TYPE_LABELS) as Array<[AccountType, string]>).map(
                  ([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  )
                )}
              </Select>
            </div>

            <div>
              <label htmlFor="acc-saldo" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Saldo inicial (R$)
              </label>
              <input
                id="acc-saldo"
                type="text"
                inputMode="decimal"
                value={accForm.saldoInicial}
                onChange={(e) =>
                  setAccForm((prev) => ({ ...prev, saldoInicial: e.target.value }))
                }
                placeholder="0,00"
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 text-sm text-slate-900 dark:text-slate-100 tabular-nums-mono placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:border-brand focus:outline-none"
              />
            </div>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={accForm.ativa}
              onChange={(e) => setAccForm((prev) => ({ ...prev, ativa: e.target.checked }))}
              className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-brand focus:ring-brand"
            />
            Conta ativa para seleção em lançamentos e saldo consolidado
          </label>

          {accFormError && <p className="text-xs font-medium text-red-700 dark:text-red-400">{accFormError}</p>}

          <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 dark:border-slate-800 pt-4">
            <button
              type="button"
              disabled={isSavingAcc}
              onClick={() => setAccModalOpen(false)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSavingAcc}
              className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-xs font-medium text-on-brand hover:bg-brand-hover disabled:opacity-60"
            >
              {isSavingAcc && <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />}
              {editingAccId ? 'Salvar alterações' : 'Cadastrar conta'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete confirmation modals */}
      <ConfirmDialog
        open={Boolean(pendingDeleteCat)}
        title="Confirmar exclusão de categoria"
        description={
          pendingDeleteCat
            ? `Deseja excluir a categoria "${pendingDeleteCat.nome}"? Os lançamentos associados permanecerão salvos sem categoria vinculada.`
            : ''
        }
        confirmLabel="Excluir categoria"
        isLoading={isDeleting}
        onCancel={() => setPendingDeleteCat(null)}
        onConfirm={handleConfirmDeleteCategory}
      />

      <ConfirmDialog
        open={Boolean(pendingDeleteAcc)}
        title="Confirmar exclusão de conta financeira"
        description={
          pendingDeleteAcc
            ? `Deseja excluir a conta "${pendingDeleteAcc.nome}"? Os lançamentos vinculados permanecerão salvos no sistema sem conta associada.`
            : ''
        }
        confirmLabel="Excluir conta"
        isLoading={isDeleting}
        onCancel={() => setPendingDeleteAcc(null)}
        onConfirm={handleConfirmDeleteAccount}
      />
    </div>
  );
}
