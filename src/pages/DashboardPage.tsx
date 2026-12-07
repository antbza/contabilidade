import { useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  FileUp,
  Landmark,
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
import { useAccounting } from '../context/AccountingContext';
import { TRANSACTION_STATUS_LABELS } from '../types/accounting';
import {
  MONTH_SHORT_NAMES,
  formatCurrency,
  formatDate,
} from '../utils/formatters';

type PeriodScope = 'diario' | 'mensal' | 'trimestral' | 'anual';

const CHART_PALETTE = ['#0B1F3A', '#1E40AF', '#3B82F6', '#64748B', '#94A3B8', '#CBD5E1'];

export function DashboardPage() {
  const {
    transactions,
    categories,
    accounts,
    preferences,
    setActiveRoute,
    openCreateTransactionModal,
  } = useAccounting();

  const currentYear = preferences.anoFiscalPadrao || new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [periodScope, setPeriodScope] = useState<PeriodScope>('anual');
  const [selectedMonth, setSelectedMonth] = useState<number>(new Date().getMonth());
  const [selectedDate, setSelectedDate] = useState<string>(() =>
    new Date().toISOString().slice(0, 10)
  );

  const yearOptions = useMemo(() => {
    const years = new Set<number>([currentYear - 1, currentYear, currentYear + 1]);
    transactions.forEach((tx) => {
      const y = Number(tx.data.slice(0, 4));
      if (!Number.isNaN(y)) years.add(y);
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [currentYear, transactions]);

  const filteredTransactions = useMemo(() => {
    return transactions.filter((tx) => {
      if (periodScope === 'diario') {
        return tx.data.slice(0, 10) === selectedDate;
      }
      const y = Number(tx.data.slice(0, 4));
      const m = Number(tx.data.slice(5, 7)) - 1;
      if (y !== selectedYear) return false;
      if (periodScope === 'mensal') return m === selectedMonth;
      if (periodScope === 'trimestral') {
        const currentQuarter = Math.floor(selectedMonth / 3);
        return Math.floor(m / 3) === currentQuarter;
      }
      return true;
    });
  }, [transactions, selectedDate, selectedYear, periodScope, selectedMonth]);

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

  const consolidatedBalance = useMemo(() => {
    const initialSum = accounts
      .filter((a) => a.ativa)
      .reduce((acc, item) => acc + item.saldoInicial, 0);
    const txNet = transactions.reduce(
      (acc, tx) => acc + (tx.tipo === 'receita' ? tx.valor : -tx.valor),
      0
    );
    return initialSum + txNet;
  }, [accounts, transactions]);

  const monthlySeries = useMemo(() => {
    if (periodScope === 'diario') {
      const [y, m, d] = selectedDate.split('-').map(Number);
      const anchor = new Date(y || currentYear, (m || 1) - 1, d || 1);
      const days: Array<{ mes: string; receitas: number; despesas: number }> = [];

      for (let offset = 6; offset >= 0; offset -= 1) {
        const current = new Date(anchor);
        current.setDate(anchor.getDate() - offset);
        const iso = `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(
          2,
          '0'
        )}-${String(current.getDate()).padStart(2, '0')}`;
        const label = `${String(current.getDate()).padStart(2, '0')}/${String(
          current.getMonth() + 1
        ).padStart(2, '0')}`;
        let receitas = 0;
        let despesas = 0;
        transactions.forEach((tx) => {
          if (tx.data.slice(0, 10) === iso) {
            if (tx.tipo === 'receita') receitas += tx.valor;
            else despesas += tx.valor;
          }
        });
        days.push({ mes: label, receitas, despesas });
      }
      return days;
    }

    const buckets = MONTH_SHORT_NAMES.map((label, index) => ({
      mes: label,
      monthIndex: index,
      receitas: 0,
      despesas: 0,
    }));

    transactions.forEach((tx) => {
      const y = Number(tx.data.slice(0, 4));
      const m = Number(tx.data.slice(5, 7)) - 1;
      if (y !== selectedYear || m < 0 || m > 11) return;
      if (tx.tipo === 'receita') {
        buckets[m].receitas += tx.valor;
      } else {
        buckets[m].despesas += tx.valor;
      }
    });

    if (periodScope === 'trimestral') {
      const qStart = Math.floor(selectedMonth / 3) * 3;
      return buckets.slice(qStart, qStart + 3);
    }

    if (periodScope === 'mensal') {
      return [buckets[selectedMonth]];
    }

    return buckets;
  }, [transactions, selectedDate, currentYear, selectedYear, periodScope, selectedMonth]);

  const categoryBreakdown = useMemo(() => {
    const map = new Map<string, number>();
    const categoryNames = new Map(categories.map((c) => [c.id, c.nome]));

    for (const tx of filteredTransactions) {
      const label = tx.categoriaId
        ? categoryNames.get(tx.categoriaId) || 'Sem categoria'
        : 'Sem categoria';
      map.set(label, (map.get(label) || 0) + tx.valor);
    }

    return Array.from(map.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 6);
  }, [filteredTransactions, categories]);

  const recentTransactions = useMemo(() => {
    return [...transactions]
      .sort((a, b) => b.data.localeCompare(a.data) || b.criadoEm.localeCompare(a.criadoEm))
      .slice(0, 6);
  }, [transactions]);

  const hasPeriodData = filteredTransactions.length > 0;

  return (
    <div className="space-y-6">
      {/* Page heading, primary CTA & period controls */}
      <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
            Dashboard Contábil
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Visão consolidada de receitas, despesas, saldo financeiro e movimentações manuais ou importadas.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div
            role="tablist"
            aria-label="Período de visualização"
            className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-1"
          >
            {(
              [
                { id: 'diario', label: 'Diário' },
                { id: 'mensal', label: 'Mensal' },
                { id: 'trimestral', label: 'Trimestral' },
                { id: 'anual', label: 'Anual' },
              ] as const
            ).map((option) => (
              <button
                key={option.id}
                type="button"
                role="tab"
                aria-selected={periodScope === option.id}
                onClick={() => setPeriodScope(option.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  periodScope === option.id
                    ? 'bg-[#0B1F3A] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>

          {periodScope === 'diario' ? (
            <input
              type="date"
              aria-label="Selecionar data de referência"
              value={selectedDate}
              onChange={(e) => {
                if (e.target.value) setSelectedDate(e.target.value);
              }}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 tabular-nums-mono focus:border-[#0B1F3A] focus:outline-none"
            />
          ) : (
            <>
              {periodScope !== 'anual' && (
                <select
                  aria-label="Selecionar mês de referência"
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(Number(e.target.value))}
                  className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 focus:border-[#0B1F3A] focus:outline-none"
                >
                  {MONTH_SHORT_NAMES.map((label, index) => (
                    <option key={label} value={index}>
                      {label}
                    </option>
                  ))}
                </select>
              )}

              <select
                aria-label="Selecionar ano fiscal"
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 tabular-nums-mono focus:border-[#0B1F3A] focus:outline-none"
              >
                {yearOptions.map((year) => (
                  <option key={year} value={year}>
                    {year}
                  </option>
                ))}
              </select>
            </>
          )}

          <button
            type="button"
            onClick={openCreateTransactionModal}
            className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#0B1F3A] px-4 text-xs font-medium text-white transition-colors hover:bg-[#163156] whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" strokeWidth={1.75} />
            Adicionar lançamento
          </button>
        </div>
      </div>

      {/* 4-column KPI strip */}
      <section
        aria-label="Indicadores financeiros principais"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Receitas</span>
            <ArrowUpRight className="h-4 w-4 text-emerald-700" strokeWidth={1.75} />
          </div>
          <p className="mt-3 text-2xl font-semibold tracking-tight text-slate-900 tabular-nums-mono">
            {formatCurrency(totals.receitas)}
          </p>
          <p className="mt-2 text-xs text-slate-500">
            {totals.countReceitas}{' '}
            {totals.countReceitas === 1 ? 'lançamento de entrada' : 'lançamentos de entrada'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Despesas</span>
            <ArrowDownRight className="h-4 w-4 text-red-700" strokeWidth={1.75} />
          </div>
          <p className="mt-3 text-2xl font-semibold tracking-tight text-slate-900 tabular-nums-mono">
            {formatCurrency(totals.despesas)}
          </p>
          <p className="mt-2 text-xs text-slate-500">
            {totals.countDespesas}{' '}
            {totals.countDespesas === 1 ? 'lançamento de saída' : 'lançamentos de saída'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Saldo do Período</span>
            <Scale className="h-4 w-4 text-[#0B1F3A]" strokeWidth={1.75} />
          </div>
          <p
            className={`mt-3 text-2xl font-semibold tracking-tight tabular-nums-mono ${
              totals.saldo > 0
                ? 'text-emerald-700'
                : totals.saldo < 0
                  ? 'text-red-700'
                  : 'text-slate-900'
            }`}
          >
            {formatCurrency(totals.saldo)}
          </p>
          <p className="mt-2 text-xs text-slate-500">
            <span>{totals.manuais} manuais</span>
            <span className="mx-1.5 text-slate-300" aria-hidden="true">
              ·
            </span>
            <span>{totals.importados} importados</span>
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Saldo Total Consolidado</span>
            <Landmark className="h-4 w-4 text-slate-500" strokeWidth={1.75} />
          </div>
          <p
            className={`mt-3 text-2xl font-semibold tracking-tight tabular-nums-mono ${
              consolidatedBalance > 0
                ? 'text-slate-900'
                : consolidatedBalance < 0
                  ? 'text-red-700'
                  : 'text-slate-900'
            }`}
          >
            {formatCurrency(consolidatedBalance)}
          </p>
          <p className="mt-2 text-xs text-slate-500">
            <span>
              {accounts.filter((a) => a.ativa).length}{' '}
              {accounts.filter((a) => a.ativa).length === 1 ? 'conta ativa' : 'contas ativas'}
            </span>
            <span className="mx-1.5 text-slate-300" aria-hidden="true">
              ·
            </span>
            <span>
              {categories.length} {categories.length === 1 ? 'categoria' : 'categorias'}
            </span>
          </p>
        </div>
      </section>

      {/* Main charts row */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-8">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                {periodScope === 'diario'
                  ? `Fluxo de Caixa Diário (até ${formatDate(selectedDate)})`
                  : `Fluxo de Caixa (${selectedYear})`}
              </h2>
              <p className="text-xs text-slate-500">
                {periodScope === 'diario'
                  ? 'Entradas e saídas dos últimos 7 dias até a data selecionada'
                  : 'Comparativo entre entradas e saídas (manuais e importadas) no período'}
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-600">
              <span className="inline-flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-xs bg-[#0B1F3A]" aria-hidden="true" />
                Receitas
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-xs bg-[#94A3B8]" aria-hidden="true" />
                Despesas
              </span>
            </div>
          </div>

          <div className="relative mt-6 h-[290px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={monthlySeries}
                margin={{ top: 8, right: 8, left: 4, bottom: 0 }}
                barGap={6}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                <XAxis
                  dataKey="mes"
                  axisLine={{ stroke: '#E2E8F0' }}
                  tickLine={false}
                  tick={{ fill: '#64748B', fontSize: 12 }}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  width={74}
                  tick={{ fill: '#64748B', fontSize: 11 }}
                  tickFormatter={(value: number) =>
                    value === 0 ? 'R$ 0' : `R$ ${value.toLocaleString('pt-BR')}`
                  }
                />
                <Tooltip
                  cursor={{ fill: '#F1F5F9' }}
                  formatter={(value: unknown, name: unknown) => [
                    formatCurrency(Number(value) || 0),
                    name === 'receitas' ? 'Receitas' : 'Despesas',
                  ]}
                  contentStyle={{
                    borderRadius: '8px',
                    border: '1px solid #E2E8F0',
                    backgroundColor: '#FFFFFF',
                    fontSize: '12px',
                    boxShadow: '0 4px 12px rgba(15, 23, 42, 0.08)',
                  }}
                />
                <Bar dataKey="receitas" fill="#0B1F3A" radius={[4, 4, 0, 0]} maxBarSize={28} />
                <Bar dataKey="despesas" fill="#94A3B8" radius={[4, 4, 0, 0]} maxBarSize={28} />
              </BarChart>
            </ResponsiveContainer>

            {!hasPeriodData && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/85 px-6 text-center">
                <BarChart3 className="h-8 w-8 text-slate-300" strokeWidth={1.5} />
                <p className="mt-3 text-sm font-medium text-slate-800">
                  Aguardando movimentações reais para compor o gráfico
                </p>
                <p className="mt-1 max-w-md text-xs text-slate-500">
                  Adicione um lançamento manual ou importe um extrato bancário para visualizar os indicadores atualizados em tempo real.
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={openCreateTransactionModal}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#0B1F3A] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#163156] whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Adicionar lançamento
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveRoute('importacao')}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap"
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
        <div className="flex flex-col rounded-xl border border-slate-200 bg-white p-6 lg:col-span-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Distribuição por Categoria
            </h2>
            <p className="text-xs text-slate-500">
              Participação financeira por classificação contábil
            </p>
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
                      contentStyle={{
                        borderRadius: '8px',
                        border: '1px solid #E2E8F0',
                        fontSize: '12px',
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <ul className="mt-4 space-y-2 border-t border-slate-100 pt-4">
                {categoryBreakdown.map((item, idx) => (
                  <li
                    key={item.name}
                    className="flex items-center justify-between gap-3 text-xs"
                  >
                    <span className="flex min-w-0 items-center gap-2 text-slate-700">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-xs"
                        style={{
                          backgroundColor: CHART_PALETTE[idx % CHART_PALETTE.length],
                        }}
                      />
                      <span className="truncate">{item.name}</span>
                    </span>
                    <span className="shrink-0 font-medium text-slate-900 tabular-nums-mono">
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
                className="text-slate-200"
              >
                <circle cx="62" cy="62" r="48" stroke="currentColor" strokeWidth="14" />
                <circle
                  cx="62"
                  cy="62"
                  r="48"
                  stroke="#CBD5E1"
                  strokeWidth="14"
                  strokeDasharray="60 242"
                  strokeLinecap="butt"
                />
              </svg>
              <p className="mt-4 text-sm font-medium text-slate-800">
                Sem categorias movimentadas
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Estruture seu plano de categorias e contas para classificar os lançamentos.
              </p>
              <button
                type="button"
                onClick={() => setActiveRoute('categorias')}
                className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-[#0B1F3A] hover:underline"
              >
                <Tags className="h-3.5 w-3.5" strokeWidth={1.75} />
                Gerenciar categorias e contas
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Bottom row: Recent movements + Operational quick navigation */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200 bg-white lg:col-span-7">
          <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Últimas Movimentações
              </h2>
              <p className="text-xs text-slate-500">
                Lançamentos manuais e importados salvos na base contábil
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveRoute('movimentacoes')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#0B1F3A] hover:underline whitespace-nowrap shrink-0"
            >
              Ver tabela completa
              <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          </div>

          {recentTransactions.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                    <th className="px-6 py-3">Data</th>
                    <th className="px-4 py-3">Descrição</th>
                    <th className="px-4 py-3">Origem / Status</th>
                    <th className="px-6 py-3 text-right">Valor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentTransactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50/70">
                      <td className="px-6 py-3 text-xs text-slate-600 tabular-nums-mono whitespace-nowrap">
                        {formatDate(tx.data)}
                      </td>
                      <td className="px-4 py-3">
                        <span className="block max-w-[230px] truncate text-sm font-medium text-slate-900">
                          {tx.descricao}
                        </span>
                        {tx.vulgo && (
                          <span className="block max-w-[230px] truncate text-[11px] text-slate-500">
                            {tx.vulgo}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs whitespace-nowrap">
                        <span className="font-medium text-slate-700">
                          {tx.origem === 'manual' ? 'Manual' : 'Importação'}
                        </span>
                        <span className="mx-1.5 text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span
                          className={
                            tx.status === 'pendente'
                              ? 'font-medium text-amber-700'
                              : 'text-slate-500'
                          }
                        >
                          {TRANSACTION_STATUS_LABELS[tx.status] || 'Confirmado'}
                        </span>
                      </td>
                      <td
                        className={`px-6 py-3 text-right text-sm font-medium tabular-nums-mono whitespace-nowrap ${
                          tx.tipo === 'receita' ? 'text-emerald-700' : 'text-slate-900'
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
              <p className="text-sm font-medium text-slate-800">
                Nenhuma movimentação cadastrada até o momento
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Nenhuma transação fictícia foi inserida. Cadastre seu primeiro lançamento manual ou importe um extrato bancário.
              </p>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white lg:col-span-5">
          <div className="border-b border-slate-200 px-6 py-4">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Fluxo Operacional do Sistema
            </h2>
            <p className="text-xs text-slate-500">
              Acesso rápido aos módulos operacionais integrados
            </p>
          </div>
          <div className="divide-y divide-slate-100">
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
                className="flex items-start justify-between gap-4 px-6 py-3.5"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900">
                    <span className="mr-2 text-xs font-semibold text-[#0B1F3A] tabular-nums-mono">
                      {item.step}.
                    </span>
                    {item.title}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">{item.desc}</p>
                </div>
                <button
                  type="button"
                  onClick={item.onClick}
                  className="shrink-0 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-[#0B1F3A] hover:text-[#0B1F3A] whitespace-nowrap"
                >
                  {item.action}
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
