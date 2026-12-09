import { useEffect, useMemo, useState } from 'react';
import {
  FileSpreadsheet,
  FileText,
  FileUp,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { ConciliacaoPanel } from '../components/transactions/ConciliacaoPanel';
import { estaConciliado, indexar } from '../domain/conciliacao';
import { lerFiltroValor, valorBate } from '../domain/buscaValor';
import { chaveNome, nomeExibido } from '../domain/contrapartes';
import { centavos, fatias } from '../domain/rateio';
import { ReceiptViews, type Visao } from '../components/transactions/ReceiptViews';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { useAccounting } from '../context/AccountingContext';
import {
  PAYMENT_METHOD_LABELS,
  TRANSACTION_STATUS_LABELS,
  type Transaction,
  type TransactionSource,
  type TransactionStatus,
  type TransactionType,
} from '../types/accounting';
import { escreverFiltros, lerFiltros } from '../utils/rotas';
import { exportAccountingExcel, exportAccountingPdf } from '../utils/exporters';
import { formatCurrency, formatDate } from '../utils/formatters';

export function MovimentacoesPage() {
  const {
    allTransactions: transactions,
    contrapartes,
    desvincular,
    categories,
    accounts,
    preferences,
    deleteTransaction,
    setActiveRoute,
    openCreateTransactionModal,
    openEditTransactionModal,
    notify,
  } = useAccounting();

  // Os filtros vêm do endereço (?busca=...&tipo=...) e voltam para ele a cada mudança.
  const [inicial] = useState(() => lerFiltros(window.location.search));
  const [searchQuery, setSearchQuery] = useState(inicial.busca);
  const [dateFrom, setDateFrom] = useState(inicial.de);
  const [dateTo, setDateTo] = useState(inicial.ate);
  const [typeFilter, setTypeFilter] = useState<'todos' | TransactionType>(inicial.tipo);
  const [categoryFilter, setCategoryFilter] = useState<string>(inicial.categoria);
  const [accountFilter, setAccountFilter] = useState<string>(inicial.conta);
  const [originFilter, setOriginFilter] = useState<'todas' | TransactionSource>(inicial.origem);
  const [statusFilter, setStatusFilter] = useState<'todos' | TransactionStatus>(inicial.status);

  const [visao, setVisao] = useState<Visao>(() => {
    if (inicial.visao) return inicial.visao;
    const salva = localStorage.getItem('visaoMovimentacoes');
    return salva === 'bobina' || salva === 'tabela' ? salva : 'recibos';
  });
  const escolherVisao = (nova: Visao) => {
    localStorage.setItem('visaoMovimentacoes', nova);
    setVisao(nova);
  };

  const [partyText, setPartyText] = useState(inicial.parte);
  const [valueText, setValueText] = useState(inicial.valor);
  const [showReconciled, setShowReconciled] = useState(inicial.conciliados);

  useEffect(() => {
    const busca = escreverFiltros({
      busca: searchQuery,
      de: dateFrom,
      ate: dateTo,
      tipo: typeFilter,
      categoria: categoryFilter,
      conta: accountFilter,
      origem: originFilter,
      status: statusFilter,
      parte: partyText,
      valor: valueText,
      conciliados: showReconciled,
      visao,
    });
    if (window.location.search !== busca) {
      window.history.replaceState(null, '', window.location.pathname + busca);
    }
  }, [
    searchQuery,
    dateFrom,
    dateTo,
    typeFilter,
    categoryFilter,
    accountFilter,
    originFilter,
    statusFilter,
    partyText,
    valueText,
    showReconciled,
    visao,
  ]);

  const porId = useMemo(() => indexar(transactions), [transactions]);
  const partyMap = useMemo(
    () => new Map(contrapartes.map((c) => [c.id, nomeExibido(c)])),
    [contrapartes]
  );
  const vulgoMap = useMemo(
    () => new Map(contrapartes.map((c) => [c.id, c.vulgo ?? ''])),
    [contrapartes]
  );

  const [pendingDelete, setPendingDelete] = useState<Transaction | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const categoryMap = useMemo(
    () => new Map(categories.map((cat) => [cat.id, cat.nome])),
    [categories]
  );

  const accountMap = useMemo(
    () => new Map(accounts.map((acc) => [acc.id, acc.nome])),
    [accounts]
  );

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
      dateFrom ||
      dateTo ||
      typeFilter !== 'todos' ||
      categoryFilter !== 'todas' ||
      accountFilter !== 'todas' ||
      originFilter !== 'todas' ||
      statusFilter !== 'todos' ||
      partyText.trim() ||
      valueText.trim()
  );

  const resetFilters = () => {
    setSearchQuery('');
    setDateFrom('');
    setDateTo('');
    setTypeFilter('todos');
    setCategoryFilter('todas');
    setAccountFilter('todas');
    setOriginFilter('todas');
    setStatusFilter('todos');
    setPartyText('');
    setValueText('');
  };

  const matchesCategory = (id: string | null) =>
    categoryFilter === 'todas' ||
    (categoryFilter === 'sem_categoria' ? id === null : id === categoryFilter);
  const NAO_IDENTIFICADO = 'Não identificado';
  // Busca por texto: nome, vulgo ou nomes alternativos. "Não identificado" pega os sem cadastro.
  const partyIds = useMemo(() => {
    const needle = chaveNome(partyText);
    if (!needle || needle === chaveNome(NAO_IDENTIFICADO)) return null;
    return new Set(
      contrapartes
        .filter((c) =>
          [c.nome, c.vulgo ?? '', ...c.nomesAlternativos].some((n) => chaveNome(n).includes(needle))
        )
        .map((c) => c.id)
    );
  }, [contrapartes, partyText]);
  const onlyUnidentified = chaveNome(partyText) === chaveNome(NAO_IDENTIFICADO);
  const matchesParty = (id: string | null) =>
    onlyUnidentified ? id === null : !partyText.trim() || (id !== null && !!partyIds?.has(id));
  const valueFilter = useMemo(() => lerFiltroValor(valueText), [valueText]);

  const filteredTransactions = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return transactions
      .filter((tx) => {
        if (dateFrom && tx.data < dateFrom) return false;
        if (dateTo && tx.data > dateTo) return false;
        if (typeFilter !== 'todos' && tx.tipo !== typeFilter) return false;
        if (originFilter !== 'todas' && tx.origem !== originFilter) return false;
        if (statusFilter !== 'todos' && tx.status !== statusFilter) return false;

        if (!showReconciled && estaConciliado(tx, porId)) return false;
        if (!valorBate(valueFilter, [centavos(tx.valor), ...fatias(tx).map((f) => f.centavos)])) {
          return false;
        }
        const partes = fatias(tx);
        if (!partes.some((f) => matchesCategory(f.categoriaId) && matchesParty(f.contraparteId))) {
          return false;
        }

        if (accountFilter === 'sem_conta' && tx.contaId !== null) return false;
        if (
          accountFilter !== 'todas' &&
          accountFilter !== 'sem_conta' &&
          tx.contaId !== accountFilter
        ) {
          return false;
        }

        if (!query) return true;
        return [
          tx.descricao,
          tx.descricaoOriginal,
          tx.vulgo,
          tx.observacao,
          tx.numeroDocumento,
          tx.detalhes?.identificacao,
          tx.contraparteId ? partyMap.get(tx.contraparteId) : '',
          ...(tx.rateio ?? []).map((p) => p.descricao),
        ].some((field) => field?.toLowerCase().includes(query));
      })
      .sort((a, b) => b.data.localeCompare(a.data) || b.criadoEm.localeCompare(a.criadoEm));
  }, [
    transactions,
    searchQuery,
    dateFrom,
    dateTo,
    typeFilter,
    categoryFilter,
    accountFilter,
    originFilter,
    statusFilter,
    partyIds,
    onlyUnidentified,
    valueFilter,
    showReconciled,
    porId,
    partyMap,
  ]);

  const filteredSummary = useMemo(() => {
    let receitas = 0;
    let despesas = 0;
    let manuais = 0;
    let importados = 0;
    filteredTransactions.forEach((tx) => {
      if (estaConciliado(tx, porId)) return;
      // Com filtro de categoria ou destino, soma só as partes que correspondem.
      const cents = fatias(tx)
        .filter((f) => matchesCategory(f.categoriaId) && matchesParty(f.contraparteId))
        .reduce((total, f) => total + f.centavos, 0);
      if (tx.tipo === 'receita') receitas += cents;
      else despesas += cents;
      if (tx.origem === 'manual') manuais += 1;
      else importados += 1;
    });
    return {
      receitas: receitas / 100,
      despesas: despesas / 100,
      saldo: (receitas - despesas) / 100,
      manuais,
      importados,
    };
  }, [filteredTransactions, porId, categoryFilter, partyIds, onlyUnidentified]);

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setIsDeleting(true);
    try {
      await deleteTransaction(pendingDelete.id);
      setPendingDelete(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const buildFilterPeriodLabel = () => {
    if (dateFrom && dateTo) return `${formatDate(dateFrom)} a ${formatDate(dateTo)}`;
    if (dateFrom) return `A partir de ${formatDate(dateFrom)}`;
    if (dateTo) return `Até ${formatDate(dateTo)}`;
    return 'Todos os períodos';
  };

  // Os conciliados exibidos na tela nunca vão para os arquivos: contariam duas vezes.
  const exportable = filteredTransactions.filter((tx) => !estaConciliado(tx, porId));

  const handleExportExcel = async () => {
    if (exportable.length === 0) {
      notify('Não há movimentações filtradas para exportar em Excel.', 'info');
      return;
    }
    await exportAccountingExcel({
      title: 'Extrato de Movimentações Financeiras',
      periodLabel: buildFilterPeriodLabel(),
      fileNameBase: `movimentacoes-contabeis-${new Date().toISOString().slice(0, 10)}`,
      transactions: exportable,
      contrapartes,
      categories,
      accounts,
      preferences,
    });
    notify('Planilha Excel (.xlsx) gerada com sucesso.', 'success');
  };

  const handleExportPdf = () => {
    if (exportable.length === 0) {
      notify('Não há movimentações filtradas para exportar em PDF.', 'info');
      return;
    }
    exportAccountingPdf({
      title: 'Extrato de Movimentações Financeiras',
      periodLabel: buildFilterPeriodLabel(),
      fileNameBase: `movimentacoes-contabeis-${new Date().toISOString().slice(0, 10)}`,
      transactions: exportable,
      contrapartes,
      categories,
      accounts,
      preferences,
    });
    notify('Relatório PDF gerado com sucesso.', 'success');
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Movimentações
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            Controle completo de lançamentos manuais e importados com identificação de origem, conta, forma de pagamento e status.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50 whitespace-nowrap"
          >
            <FileSpreadsheet className="h-4 w-4" strokeWidth={1.75} />
            Excel
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50 whitespace-nowrap"
          >
            <FileText className="h-4 w-4" strokeWidth={1.75} />
            PDF
          </button>
          <button
            type="button"
            onClick={openCreateTransactionModal}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-brand px-4 text-xs font-medium text-on-brand transition-colors hover:bg-brand-hover whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" strokeWidth={1.75} />
            Adicionar lançamento
          </button>
        </div>
      </div>

      <ConciliacaoPanel />

      {/* Filters & summary */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="space-y-3 border-b border-slate-200 dark:border-slate-800 p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-1 flex-wrap items-center gap-2.5">
              <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500 dark:text-slate-400"
                  strokeWidth={1.75}
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Pesquisar por descrição ou vulgo..."
                  aria-label="Pesquisar movimentações"
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pr-3 pl-9 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:border-brand focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  aria-label="Data inicial"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-700 dark:text-slate-300 tabular-nums-mono focus:border-brand focus:outline-none"
                />
                <span className="text-xs text-slate-500 dark:text-slate-400">a</span>
                <input
                  type="date"
                  aria-label="Data final"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-700 dark:text-slate-300 tabular-nums-mono focus:border-brand focus:outline-none"
                />
              </div>

              <div
                role="group"
                aria-label="Filtrar por tipo"
                className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-0.5"
              >
                {(
                  [
                    { id: 'todos', label: 'Todos' },
                    { id: 'receita', label: 'Receitas' },
                    { id: 'despesa', label: 'Despesas' },
                  ] as const
                ).map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setTypeFilter(option.id)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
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

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1.5 self-start text-xs font-medium text-brand hover:underline lg:self-center"
              >
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />
                Limpar filtros
              </button>
            )}
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2.5">
              <select
                aria-label="Filtrar por categoria"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-700 dark:text-slate-300 focus:border-brand focus:outline-none"
              >
                <option value="todas">Todas as categorias</option>
                <option value="sem_categoria">Sem categoria</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.nome}
                  </option>
                ))}
              </select>

              <input
                type="search"
                list="partes-lista"
                aria-label="Buscar remetente ou destinatário"
                placeholder="Remetente ou destinatário"
                value={partyText}
                onChange={(e) => setPartyText(e.target.value)}
                className="h-9 w-48 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-700 dark:text-slate-300 placeholder:text-slate-500 focus:border-brand focus:outline-none"
              />
              <datalist id="partes-lista">
                <option value={NAO_IDENTIFICADO} />
                {[...contrapartes]
                  .sort((a, b) => a.nome.localeCompare(b.nome))
                  .map((c) => (
                    <option key={c.id} value={c.vulgo || c.nome} />
                  ))}
              </datalist>
              <input
                type="search"
                inputMode="decimal"
                aria-label="Buscar por valor"
                title="Um valor (500 ou 1.234,56) ou uma faixa (100 a 200)"
                placeholder="Valor ou faixa: 500 · 100 a 200"
                value={valueText}
                onChange={(e) => setValueText(e.target.value)}
                className="h-9 w-52 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-700 dark:text-slate-300 placeholder:text-slate-500 focus:border-brand focus:outline-none"
              />

              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={showReconciled}
                  onChange={(e) => setShowReconciled(e.target.checked)}
                />
                Mostrar conciliados
              </label>

              <select
                aria-label="Filtrar por conta financeira"
                value={accountFilter}
                onChange={(e) => setAccountFilter(e.target.value)}
                className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-700 dark:text-slate-300 focus:border-brand focus:outline-none"
              >
                <option value="todas">Todas as contas</option>
                <option value="sem_conta">Sem conta vinculada</option>
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.nome}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filtrar por origem"
                value={originFilter}
                onChange={(e) =>
                  setOriginFilter(e.target.value as 'todas' | TransactionSource)
                }
                className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-700 dark:text-slate-300 focus:border-brand focus:outline-none"
              >
                <option value="todas">Todas as origens</option>
                <option value="manual">Origem: Manual</option>
                <option value="extrato">Origem: Importação</option>
              </select>

              <select
                aria-label="Filtrar por status"
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as 'todos' | TransactionStatus)
                }
                className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-700 dark:text-slate-300 focus:border-brand focus:outline-none"
              >
                <option value="todos">Todos os status</option>
                <option value="confirmado">Confirmado</option>
                <option value="pendente">Pendente</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
              <span>
                Registros:{' '}
                <strong className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums-mono">
                  {filteredTransactions.length}
                </strong>
              </span>
              <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
                ·
              </span>
              <span>
                {filteredSummary.manuais} manuais · {filteredSummary.importados} importados
              </span>
              <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
                ·
              </span>
              <span>
                Saldo filtrado:{' '}
                <strong
                  className={`font-semibold tabular-nums-mono ${
                    filteredSummary.saldo > 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : filteredSummary.saldo < 0
                        ? 'text-red-700 dark:text-red-400'
                        : 'text-slate-900 dark:text-slate-100'
                  }`}
                >
                  {formatCurrency(filteredSummary.saldo)}
                </strong>
              </span>
            </div>
          </div>
        </div>

        <div
          role="group"
          aria-label="Tipo de visualização"
          className="flex justify-end gap-1 border-b border-slate-200 px-4 py-2 dark:border-slate-800"
        >
          {(
            [
              { id: 'recibos', label: 'Recibos' },
              { id: 'bobina', label: 'Bobina por dia' },
              { id: 'tabela', label: 'Tabela' },
            ] as const
          ).map((opcao) => (
            <button
              key={opcao.id}
              type="button"
              aria-pressed={visao === opcao.id}
              onClick={() => escolherVisao(opcao.id)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                visao === opcao.id
                  ? 'bg-brand text-on-brand'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {opcao.label}
            </button>
          ))}
        </div>

        {visao !== 'tabela' && filteredTransactions.length > 0 && (
          <ReceiptViews
            key={visao}
            visao={visao}
            lista={filteredTransactions}
            centavos={(tx) =>
              estaConciliado(tx, porId)
                ? 0
                : fatias(tx)
                    .filter((f) => matchesCategory(f.categoriaId) && matchesParty(f.contraparteId))
                    .reduce((total, f) => total + f.centavos, 0)
            }
            categoria={(tx) =>
              (tx.categoriaId && categoryMap.get(tx.categoriaId)) || 'Não classificada'
            }
            destino={(id) => (id ? (partyMap.get(id) ?? '') : '')}
            onEditar={openEditTransactionModal}
            onExcluir={setPendingDelete}
          />
        )}

        {/* Structured financial table */}
        <div
          className={
            visao === 'tabela' || filteredTransactions.length === 0 ? 'overflow-x-auto' : 'hidden'
          }
        >
          <table className="w-full min-w-[1140px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="px-5 py-3 whitespace-nowrap">Data</th>
                <th className="px-4 py-3 whitespace-nowrap">Descrição</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Valor</th>
                <th className="px-4 py-3 whitespace-nowrap">Tipo</th>
                <th className="px-4 py-3 whitespace-nowrap">Vulgo</th>
                <th className="px-4 py-3 whitespace-nowrap">Categoria</th>
                <th className="px-4 py-3 whitespace-nowrap">Conta / Pagamento</th>
                <th className="px-4 py-3 whitespace-nowrap">Origem / Status</th>
                <th className="px-4 py-3 whitespace-nowrap">Observação</th>
                <th className="px-5 py-3 text-right whitespace-nowrap">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredTransactions.length > 0 ? (
                (visao === 'tabela' ? filteredTransactions : []).map((tx) => (
                  <tr key={tx.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-3 text-xs text-slate-600 dark:text-slate-300 tabular-nums-mono whitespace-nowrap">
                      {formatDate(tx.data)}
                    </td>
                    <td className="px-4 py-3 text-sm font-medium text-slate-900 dark:text-slate-100">
                      <span
                        className="block max-w-[220px] truncate"
                        title={tx.descricaoOriginal ?? tx.descricao}
                      >
                        {tx.contraparteId && vulgoMap.get(tx.contraparteId)
                          ? partyMap.get(tx.contraparteId)
                          : tx.descricao}
                      </span>
                      <span className="block max-w-[220px] truncate text-[11px] font-normal text-slate-500 dark:text-slate-400">
                        {[
                          tx.numeroDocumento && `Doc. ${tx.numeroDocumento}`,
                          tx.contraparteId && partyMap.get(tx.contraparteId),
                          tx.rateio?.length && `Rateio: ${tx.rateio.length} parte(s)`,
                          tx.comprovanteId && 'Com comprovante',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </td>
                    <td
                      className={`px-4 py-3 text-right text-sm font-medium tabular-nums-mono whitespace-nowrap ${
                        tx.tipo === 'receita' ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {tx.tipo === 'despesa' ? '- ' : '+ '}
                      {formatCurrency(tx.valor)}
                    </td>
                    <td className="px-4 py-3 text-xs font-medium whitespace-nowrap">
                      <span
                        className={
                          tx.tipo === 'receita' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'
                        }
                      >
                        {tx.tipo === 'receita' ? 'Receita' : 'Despesa'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700 dark:text-slate-300">
                      <span className="block max-w-[130px] truncate">
                        {tx.vulgo || (tx.contraparteId && vulgoMap.get(tx.contraparteId)) || '—'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {tx.categoriaId
                        ? categoryMap.get(tx.categoriaId) || 'Não classificada'
                        : 'Não classificada'}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      <span className="block font-medium text-slate-800 dark:text-slate-200">
                        {tx.contaId ? accountMap.get(tx.contaId) || 'Conta removida' : 'Sem conta'}
                      </span>
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                        {PAYMENT_METHOD_LABELS[tx.formaPagamento] || 'Outros'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs whitespace-nowrap">
                      <span
                        className={`block font-medium ${
                          tx.origem === 'manual' ? 'text-brand' : 'text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {tx.origem === 'manual' ? 'Manual' : 'Importação'}
                      </span>
                      <span
                        className={`block text-[11px] ${
                          tx.status === 'pendente'
                            ? 'font-medium text-amber-700 dark:text-amber-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {TRANSACTION_STATUS_LABELS[tx.status] || 'Confirmado'}
                      </span>
                      {tx.conciliadoCom && porId.get(tx.conciliadoCom)?.conciliadoCom === tx.id && (
                        <button
                          type="button"
                          onClick={() =>
                            void desvincular(tx.id).catch(() =>
                              notify('Não foi possível desfazer a conciliação.', 'error')
                            )
                          }
                          className="block text-[11px] font-medium text-brand hover:underline"
                        >
                          {estaConciliado(tx, porId) ? 'Conciliado (não soma)' : 'Conciliado'} ·
                          desfazer
                        </button>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                      <span className="block max-w-[180px] truncate">
                        {tx.observacao || '—'}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditTransactionModal(tx)}
                          title="Editar lançamento"
                          aria-label={`Editar ${tx.descricao}`}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors hover:border-brand hover:bg-slate-50 dark:hover:bg-slate-800/50 hover:text-brand"
                        >
                          <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
                          Editar
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDelete(tx)}
                          title="Excluir lançamento"
                          aria-label={`Excluir ${tx.descricao}`}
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
                  <td colSpan={10} className="px-6 py-16 text-center">
                    <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                      {transactions.length === 0
                        ? 'Nenhuma movimentação financeira registrada'
                        : 'Nenhuma movimentação encontrada para os filtros aplicados'}
                    </p>
                    <p className="mx-auto mt-1 max-w-lg text-xs text-slate-500 dark:text-slate-400">
                      {transactions.length === 0
                        ? 'Adicione lançamentos manualmente ou importe extratos bancários. Todos os registros são salvos no banco de dados.'
                        : 'Ajuste o período, conta, categoria, origem ou termo de busca para visualizar outros registros.'}
                    </p>
                    {transactions.length === 0 && (
                      <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                        <button
                          type="button"
                          onClick={openCreateTransactionModal}
                          className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-xs font-medium text-on-brand transition-colors hover:bg-brand-hover whitespace-nowrap"
                        >
                          <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
                          Adicionar lançamento
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveRoute('importacao')}
                          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50 whitespace-nowrap"
                        >
                          <FileUp className="h-3.5 w-3.5" strokeWidth={1.75} />
                          Ir para Importação de Extratos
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

      {/* Delete confirmation dialog */}
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Confirmar exclusão de lançamento"
        description={
          pendingDelete
            ? `Tem certeza que deseja excluir permanentemente o lançamento "${pendingDelete.descricao}" (${formatCurrency(
                pendingDelete.valor
              )} em ${formatDate(pendingDelete.data)})? Todos os indicadores, gráficos e relatórios serão recalculados automaticamente.`
            : ''
        }
        confirmLabel="Excluir lançamento"
        isLoading={isDeleting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
