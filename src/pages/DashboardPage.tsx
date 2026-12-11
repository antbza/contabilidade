import { useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  FileUp,
  Plus,
  Scale,
  Tags,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { SaldoBancario } from '../components/dashboard/SaldoBancario';
import { useAccounting } from '../context/AccountingContext';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { ReceiptViews, type Visao } from '../components/transactions/ReceiptViews';
import { SeletorVisao, lerVisaoSalva, salvarVisao } from '../components/transactions/SeletorVisao';
import { indexar, estaConciliado } from '../domain/conciliacao';
import { nomeExibido } from '../domain/contrapartes';
import { agrupar, centavos } from '../domain/rateio';
import { TRANSACTION_STATUS_LABELS, type Transaction } from '../types/accounting';
import { dailySeries, inMonth, monthLabel } from '../utils/currentMonth';
import { formatCurrency, formatDate } from '../utils/formatters';

const CHART_PALETTE = [1, 2, 3, 4, 5, 6].map((n) => `var(--chart-${n})`);

export function DashboardPage() {
  const {
    transactions,
    categories,
    accounts,
    contrapartes,
    setActiveRoute,
    openCreateTransactionModal,
    openEditTransactionModal,
    deleteTransaction,
  } = useAccounting();

  const vulgoDe = (tx: Transaction) =>
    tx.contraparteId ? contrapartes.find((c) => c.id === tx.contraparteId)?.vulgo : undefined;

  // O período é escolhido no cabeçalho; o padrão é o mês atual, que acompanha o relógio.
  const { dashboardMonth: month, isCurrentMonth } = useAccounting();
  const currentMonthLabel = monthLabel(month);

  const filteredTransactions = useMemo(
    () => inMonth(transactions, month),
    [transactions, month]
  );

  const totals = useMemo(() => {
    let receitas = 0;
    let despesas = 0;
    let countReceitas = 0;
    let countDespesas = 0;
    let manuais = 0;
    let importados = 0;

    for (const tx of filteredTransactions) {
      if (tx.tipo === 'receita') {
        receitas += tx.valor;
        countReceitas += 1;
      } else {
        despesas += tx.valor;
        countDespesas += 1;
      }
      if (tx.origem === 'manual') manuais += 1;
      else importados += 1;
    }

    return {
      receitas,
      despesas,
      saldo: receitas - despesas,
      countReceitas,
      countDespesas,
      manuais,
      importados,
    };
  }, [filteredTransactions]);

  const series = useMemo(() => dailySeries(transactions, month), [transactions, month]);

  const [distribuicao, setDistribuicao] = useState<'despesa' | 'receita'>('despesa');
  const categoryBreakdown = useMemo(() => {
    const map = new Map<string, number>();
    const categoryNames = new Map(categories.map((c) => [c.id, c.nome]));

    for (const grupo of agrupar(filteredTransactions, (f) => f.categoriaId ?? '')) {
      if (grupo.tipo !== distribuicao) continue;
      const label = categoryNames.get(grupo.chave) || 'Sem categoria';
      map.set(label, Math.round(((map.get(label) || 0) + grupo.total) * 100) / 100);
    }

    return Array.from(map.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 6);
  }, [filteredTransactions, categories, distribuicao]);

  const recentTransactions = useMemo(() => {
    return [...filteredTransactions]
      .sort((a, b) => b.data.localeCompare(a.data) || b.criadoEm.localeCompare(a.criadoEm))
      .slice(0, 12);
  }, [filteredTransactions]);

  const [visao, setVisao] = useState<Visao>(lerVisaoSalva);
  const escolherVisao = (nova: Visao) => {
    salvarVisao(nova);
    setVisao(nova);
  };
  const nomesPartes = useMemo(
    () => new Map(contrapartes.map((c) => [c.id, nomeExibido(c)])),
    [contrapartes]
  );
  const porId = useMemo(() => indexar(transactions), [transactions]);
  const [pendingDelete, setPendingDelete] = useState<Transaction | null>(null);
  const [excluindo, setExcluindo] = useState(false);
  const confirmarExclusao = async () => {
    if (!pendingDelete) return;
    setExcluindo(true);
    try {
      await deleteTransaction(pendingDelete.id);
      setPendingDelete(null);
    } finally {
      setExcluindo(false);
    }
  };

  const hasPeriodData = filteredTransactions.length > 0;

  return (
    <div className="space-y-6">
      {/* Page heading, primary CTA & period controls */}
      <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Dashboard Contábil
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            Receitas e despesas de <strong className="font-semibold">{currentMonthLabel}</strong>
            {isCurrentMonth ? ', o mês vigente.' : '.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={openCreateTransactionModal}
            className="inline-flex h-9 items-center gap-2 rounded-lg bg-brand px-4 text-xs font-medium text-on-brand transition-colors hover:bg-brand-hover whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" strokeWidth={1.75} />
            Adicionar lançamento
          </button>
        </div>
      </div>

      {/* Últimas movimentações em primeiro lugar */}
      <section aria-label="Últimas movimentações">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-6 py-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Últimas Movimentações
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Lançamentos de {currentMonthLabel}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <SeletorVisao visao={visao} onChange={escolherVisao} />
              <button
                type="button"
                onClick={() => setActiveRoute('movimentacoes')}
                aria-label="Ver todas as movimentações"
                title="Ver todas as movimentações"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:border-brand hover:text-brand dark:border-slate-700 dark:text-slate-300"
              >
                <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
          </div>

          {recentTransactions.length > 0 && visao !== 'tabela' ? (
            <ReceiptViews
              key={visao}
              visao={visao}
              lista={recentTransactions}
              centavos={(tx) => (estaConciliado(tx, porId) ? 0 : centavos(tx.valor))}
              categoria={(tx) =>
                (tx.categoriaId && categories.find((c) => c.id === tx.categoriaId)?.nome) ||
                'Não classificada'
              }
              destino={(id) => (id ? (nomesPartes.get(id) ?? '') : '')}
              onEditar={openEditTransactionModal}
              onExcluir={setPendingDelete}
            />
          ) : recentTransactions.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="px-4 py-3 sm:px-5">Data</th>
                    <th className="px-4 py-3">Descrição</th>
                    <th className="px-4 py-3">Origem / Status</th>
                    <th className="px-4 py-3 sm:px-5 text-right">Valor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {recentTransactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3 sm:px-5 text-xs text-slate-600 dark:text-slate-300 tabular-nums-mono whitespace-nowrap">
                        {formatDate(tx.data)}
                      </td>
                      <td className="px-4 py-3">
                        <span className="block max-w-[150px] sm:max-w-[180px] truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                          {vulgoDe(tx)
                            ? nomeExibido(contrapartes.find((c) => c.id === tx.contraparteId)!)
                            : tx.descricao}
                        </span>
                        {tx.vulgo && !vulgoDe(tx) && (
                          <span className="block max-w-[150px] sm:max-w-[180px] truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {tx.vulgo}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs whitespace-nowrap">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          {tx.origem === 'manual' ? 'Manual' : 'Importação'}
                        </span>
                        <span className="mx-1.5 text-slate-300 dark:text-slate-600" aria-hidden="true">
                          ·
                        </span>
                        <span
                          className={
                            tx.status === 'pendente'
                              ? 'font-medium text-amber-700 dark:text-amber-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }
                        >
                          {TRANSACTION_STATUS_LABELS[tx.status] || 'Confirmado'}
                        </span>
                      </td>
                      <td
                        className={`px-4 py-3 sm:px-5 text-right text-sm font-medium tabular-nums-mono whitespace-nowrap ${
                          tx.tipo === 'receita' ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {tx.tipo === 'despesa' ? '- ' : '+ '}
                        {formatCurrency(tx.valor)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="px-6 py-12 text-center">
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                {transactions.length === 0
                  ? 'Nenhuma movimentação cadastrada até o momento'
                  : `Nenhuma movimentação em ${currentMonthLabel}`}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {transactions.length === 0
                  ? 'Nenhuma transação fictícia foi inserida. Cadastre seu primeiro lançamento manual ou importe um extrato bancário.'
                  : 'Os meses anteriores continuam em Movimentações e Relatórios.'}
              </p>
            </div>
          )}
        </div>

      </section>

      {/* 4-column KPI strip */}
      <section
        aria-label="Indicadores financeiros principais"
        className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-200 dark:bg-slate-800 sm:grid-cols-2 xl:grid-cols-4"
      >
        <div className="bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Receitas do mês</span>
            <ArrowUpRight className="h-4 w-4 text-emerald-700 dark:text-emerald-400" strokeWidth={1.75} />
          </div>
          <p className="mt-3 text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums-mono">
            {formatCurrency(totals.receitas)}
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            {totals.countReceitas}{' '}
            {totals.countReceitas === 1 ? 'lançamento de entrada' : 'lançamentos de entrada'}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Despesas do mês</span>
            <ArrowDownRight className="h-4 w-4 text-red-700 dark:text-red-400" strokeWidth={1.75} />
          </div>
          <p className="mt-3 text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums-mono">
            {formatCurrency(totals.despesas)}
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            {totals.countDespesas}{' '}
            {totals.countDespesas === 1 ? 'lançamento de saída' : 'lançamentos de saída'}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Resultado do mês</span>
            <Scale className="h-4 w-4 text-brand" strokeWidth={1.75} />
          </div>
          <p
            className={`mt-3 text-2xl font-semibold tracking-tight tabular-nums-mono ${
              totals.saldo > 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : totals.saldo < 0
                  ? 'text-red-700 dark:text-red-400'
                  : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {formatCurrency(totals.saldo)}
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            <span>{totals.manuais} manuais</span>
            <span className="mx-1.5 text-slate-300 dark:text-slate-600" aria-hidden="true">
              ·
            </span>
            <span>{totals.importados} importados</span>
          </p>
        </div>

        <SaldoBancario />
      </section>

      {/* Main charts row */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 lg:col-span-8">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Fluxo de Caixa Diário ({currentMonthLabel})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Entradas e saídas (manuais e importadas) por dia do mês
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
              <span className="inline-flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-xs bg-brand" aria-hidden="true" />
                Receitas
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-xs bg-(--chart-expense)" aria-hidden="true" />
                Despesas
              </span>
            </div>
          </div>

          <div className="relative mt-6 h-[290px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={series}
                margin={{ top: 8, right: 8, left: 4, bottom: 0 }}
                barGap={2}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--chart-grid)" />
                <XAxis
                  dataKey="dia"
                  axisLine={{ stroke: 'var(--chart-grid)' }}
                  tickLine={false}
                  tick={{ fill: 'var(--chart-axis)', fontSize: 12 }}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  width={74}
                  tick={{ fill: 'var(--chart-axis)', fontSize: 11 }}
                  tickFormatter={(value: number) =>
                    value === 0 ? 'R$ 0' : `R$ ${value.toLocaleString('pt-BR')}`
                  }
                />
                <Tooltip
                  cursor={{ fill: 'var(--chart-cursor)' }}
                  formatter={(value: unknown, name: unknown) => [
                    formatCurrency(Number(value) || 0),
                    name === 'receitas' ? 'Receitas' : 'Despesas',
                  ]}
                />
                <Bar dataKey="receitas" fill="var(--chart-1)" radius={[4, 4, 0, 0]} maxBarSize={28} />
                <Bar dataKey="despesas" fill="var(--chart-expense)" radius={[4, 4, 0, 0]} maxBarSize={28} />
              </BarChart>
            </ResponsiveContainer>

            {!hasPeriodData && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/85 dark:bg-slate-900/85 px-6 text-center">
                <BarChart3 className="h-8 w-8 text-slate-300 dark:text-slate-600" strokeWidth={1.5} />
                <p className="mt-3 text-sm font-medium text-slate-800 dark:text-slate-200">
                  Aguardando movimentações reais para compor o gráfico
                </p>
                <p className="mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
                  Adicione um lançamento manual ou importe um extrato bancário para visualizar os indicadores atualizados em tempo real.
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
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
                    Importar extrato
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Category breakdown chart */}
        <div className="flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 lg:col-span-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Distribuição por Categoria
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {distribuicao === 'despesa' ? 'Despesas' : 'Receitas'} por categoria em{' '}
                {currentMonthLabel}
              </p>
            </div>
            <div
              role="group"
              aria-label="Tipo de lançamento da distribuição"
              className="inline-flex shrink-0 items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-800/50"
            >
              {(
                [
                  { id: 'despesa', label: 'Despesas' },
                  { id: 'receita', label: 'Receitas' },
                ] as const
              ).map((opcao) => (
                <button
                  key={opcao.id}
                  type="button"
                  aria-pressed={distribuicao === opcao.id}
                  onClick={() => setDistribuicao(opcao.id)}
                  className={`rounded-md px-2 py-1 text-xs font-medium ${
                    distribuicao === opcao.id
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100'
                  }`}
                >
                  {opcao.label}
                </button>
              ))}
            </div>
          </div>

          {categoryBreakdown.length > 0 ? (
            <div className="mt-4 flex flex-1 flex-col justify-between">
              <div className="h-[190px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={categoryBreakdown}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={52}
                      outerRadius={78}
                      paddingAngle={2}
                    >
                      {categoryBreakdown.map((entry, idx) => (
                        <Cell
                          key={entry.name}
                          fill={CHART_PALETTE[idx % CHART_PALETTE.length]}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(value: unknown) => formatCurrency(Number(value) || 0)}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <ul className="mt-4 space-y-2 border-t border-slate-100 dark:border-slate-800 pt-4">
                {categoryBreakdown.map((item, idx) => (
                  <li
                    key={item.name}
                    className="flex items-center justify-between gap-3 text-xs"
                  >
                    <span className="flex min-w-0 items-center gap-2 text-slate-700 dark:text-slate-300">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-xs"
                        style={{
                          backgroundColor: CHART_PALETTE[idx % CHART_PALETTE.length],
                        }}
                      />
                      <span className="truncate">{item.name}</span>
                    </span>
                    <span className="shrink-0 font-medium text-slate-900 dark:text-slate-100 tabular-nums-mono">
                      {formatCurrency(item.value)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="mt-6 flex flex-1 flex-col items-center justify-center text-center">
              <svg
                width="124"
                height="124"
                viewBox="0 0 124 124"
                fill="none"
                aria-hidden="true"
                className="text-slate-200 dark:text-slate-700"
              >
                <circle cx="62" cy="62" r="48" stroke="currentColor" strokeWidth="14" />
                <circle
                  cx="62"
                  cy="62"
                  r="48"
                  stroke="var(--chart-5)"
                  strokeWidth="14"
                  strokeDasharray="60 242"
                  strokeLinecap="butt"
                />
              </svg>
              <p className="mt-4 text-sm font-medium text-slate-800 dark:text-slate-200">
                Sem categorias movimentadas
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Estruture seu plano de categorias e contas para classificar os lançamentos.
              </p>
              <button
                type="button"
                onClick={() => setActiveRoute('categorias')}
                className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-brand hover:underline"
              >
                <Tags className="h-3.5 w-3.5" strokeWidth={1.75} />
                Gerenciar categorias e contas
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Operational quick navigation */}
      <section>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="border-b border-slate-200 dark:border-slate-800 px-6 py-4">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Fluxo Operacional do Sistema
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Acesso rápido aos módulos operacionais integrados
            </p>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {[
              {
                step: '01',
                title: 'Lançamento manual completo',
                desc: 'Cadastre receitas e despesas com forma de pagamento, conta e status.',
                action: 'Adicionar lançamento',
                onClick: openCreateTransactionModal,
              },
              {
                step: '02',
                title: 'Importação de extratos com IA',
                desc: 'Leitura automática de PDF, OFX e CSV com classificação e revisão.',
                action: 'Abrir importação',
                onClick: () => setActiveRoute('importacao'),
              },
              {
                step: '03',
                title: 'Categorias e contas financeiras',
                desc: 'Estruture plano de contas separado por receita/despesa e bancos.',
                action: 'Gerenciar',
                onClick: () => setActiveRoute('categorias'),
              },
              {
                step: '04',
                title: 'Relatórios com Excel e PDF',
                desc: 'Fechamentos diários, mensais e anuais exportáveis em XLSX e PDF.',
                action: 'Acessar relatórios',
                onClick: () => setActiveRoute('relatorios'),
              },
            ].map((item) => (
              <div
                key={item.step}
                className="flex items-start justify-between gap-4 px-4 py-3 sm:px-5.5"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    <span className="mr-2 text-xs font-semibold text-brand tabular-nums-mono">
                      {item.step}.
                    </span>
                    {item.title}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{item.desc}</p>
                </div>
                <button
                  type="button"
                  onClick={item.onClick}
                  className="shrink-0 rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors hover:border-brand hover:text-brand whitespace-nowrap"
                >
                  {item.action}
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>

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
        isLoading={excluindo}
        onCancel={() => setPendingDelete(null)}
        onConfirm={confirmarExclusao}
      />
    </div>
  );
}
