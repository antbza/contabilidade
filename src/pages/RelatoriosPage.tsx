import { useMemo, useState } from 'react';
import { Select } from '../components/ui/Select';
import { BarChart3, Download, FileSpreadsheet, FileText, Printer } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAccounting } from '../context/AccountingContext';
import { agrupar } from '../domain/rateio';
import { exportAccountingExcel, exportAccountingPdf } from '../utils/exporters';
import {
  MONTH_NAMES,
  MONTH_SHORT_NAMES,
  formatCurrency,
  formatDate,
} from '../utils/formatters';

type ReportGranularity = 'diario' | 'mensal' | 'anual';

export function RelatoriosPage() {
  const { transactions, categories, accounts, preferences, notify, contrapartes } =
    useAccounting();

  const defaultYear = preferences.anoFiscalPadrao || new Date().getFullYear();
  const [granularity, setGranularity] = useState<ReportGranularity>('mensal');
  const [selectedDate, setSelectedDate] = useState<string>(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [selectedYear, setSelectedYear] = useState<number>(defaultYear);
  const [selectedMonth, setSelectedMonth] = useState<number>(new Date().getMonth());

  const yearOptions = useMemo(() => {
    const years = new Set<number>([defaultYear - 1, defaultYear, defaultYear + 1]);
    transactions.forEach((tx) => {
      const y = Number(tx.data.slice(0, 4));
      if (!Number.isNaN(y)) years.add(y);
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [defaultYear, transactions]);

  const periodTransactions = useMemo(() => {
    return transactions.filter((tx) => {
      if (granularity === 'diario') {
        return tx.data.slice(0, 10) === selectedDate;
      }
      const y = Number(tx.data.slice(0, 4));
      const m = Number(tx.data.slice(5, 7)) - 1;
      if (y !== selectedYear) return false;
      if (granularity === 'mensal') return m === selectedMonth;
      return true;
    });
  }, [transactions, selectedDate, selectedYear, selectedMonth, granularity]);

  const summary = useMemo(() => {
    let receitas = 0;
    let despesas = 0;
    let manuais = 0;
    let importados = 0;
    periodTransactions.forEach((tx) => {
      if (tx.tipo === 'receita') receitas += tx.valor;
      else despesas += tx.valor;
      if (tx.origem === 'manual') manuais += 1;
      else importados += 1;
    });
    const resultado = receitas - despesas;
    const margem = receitas > 0 ? (resultado / receitas) * 100 : 0;
    return { receitas, despesas, resultado, margem, manuais, importados };
  }, [periodTransactions]);

  const annualBreakdown = useMemo(() => {
    return MONTH_NAMES.map((monthName, idx) => {
      let receitas = 0;
      let despesas = 0;
      let count = 0;
      transactions.forEach((tx) => {
        const y = Number(tx.data.slice(0, 4));
        const m = Number(tx.data.slice(5, 7)) - 1;
        if (y === selectedYear && m === idx) {
          if (tx.tipo === 'receita') receitas += tx.valor;
          else despesas += tx.valor;
          count += 1;
        }
      });
      return {
        mes: MONTH_SHORT_NAMES[idx],
        mesCompleto: monthName,
        receitas,
        despesas,
        saldo: receitas - despesas,
        lancamentos: count,
      };
    });
  }, [transactions, selectedYear]);

  const dailyMonthBreakdown = useMemo(() => {
    const [yearStr, monthStr] = selectedDate.split('-');
    const year = Number(yearStr) || defaultYear;
    const monthIndex = (Number(monthStr) || 1) - 1;
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    const prefix = `${year}-${String(monthIndex + 1).padStart(2, '0')}`;

    return Array.from({ length: daysInMonth }, (_, idx) => {
      const dayNumber = idx + 1;
      const dayStr = String(dayNumber).padStart(2, '0');
      const fullDate = `${prefix}-${dayStr}`;
      let receitas = 0;
      let despesas = 0;
      let lancamentos = 0;

      transactions.forEach((tx) => {
        if (tx.data.slice(0, 10) === fullDate) {
          if (tx.tipo === 'receita') receitas += tx.valor;
          else despesas += tx.valor;
          lancamentos += 1;
        }
      });

      return {
        label: dayStr,
        fullDate,
        receitas,
        despesas,
        saldo: receitas - despesas,
        lancamentos,
      };
    });
  }, [transactions, selectedDate, defaultYear]);

  const chartSeries = useMemo(() => {
    if (granularity === 'diario') {
      return dailyMonthBreakdown.map((item) => ({
        eixo: item.label,
        saldo: item.saldo,
      }));
    }
    return annualBreakdown.map((item) => ({
      eixo: item.mes,
      saldo: item.saldo,
    }));
  }, [granularity, dailyMonthBreakdown, annualBreakdown]);

  const hasChartData = useMemo(() => {
    if (granularity === 'diario') {
      const monthPrefix = selectedDate.slice(0, 7);
      return transactions.some((tx) => tx.data.slice(0, 7) === monthPrefix);
    }
    return transactions.some((tx) => Number(tx.data.slice(0, 4)) === selectedYear);
  }, [granularity, selectedDate, selectedYear, transactions]);

  const categoryReport = useMemo(() => {
    const categoryLookup = new Map(categories.map((c) => [c.id, c]));
    const rows = new Map<
      string,
      { codigo: string; nome: string; tipo: string; total: number; lancamentos: number }
    >();

    agrupar(periodTransactions, (f) => f.categoriaId ?? '').forEach((grupo) => {
      const cat = categoryLookup.get(grupo.chave);
      const key = cat ? cat.id : `sem_${grupo.tipo}`;
      const existing = rows.get(key) || {
        codigo: cat?.codigoContabil || '—',
        nome: cat?.nome || 'Sem categoria definida',
        tipo: grupo.tipo === 'receita' ? 'Receita' : 'Despesa',
        total: 0,
        lancamentos: 0,
      };
      existing.total = Math.round((existing.total + grupo.total) * 100) / 100;
      existing.lancamentos += grupo.lancamentos;
      rows.set(key, existing);
    });

    return Array.from(rows.values()).sort((a, b) => b.total - a.total);
  }, [periodTransactions, categories]);

  const contraparteReport = useMemo(() => {
    const nomes = new Map(contrapartes.map((c) => [c.id, c.nome]));
    return agrupar(
      periodTransactions,
      (f) => (f.contraparteId && nomes.get(f.contraparteId)) || 'Não identificado'
    );
  }, [periodTransactions, contrapartes]);

  const periodLabel =
    granularity === 'diario'
      ? `Dia ${formatDate(selectedDate)}`
      : granularity === 'mensal'
        ? `${MONTH_NAMES[selectedMonth]} de ${selectedYear}`
        : `Exercício Anual de ${selectedYear}`;

  const dailyMonthLabel = useMemo(() => {
    const [yearStr, monthStr] = selectedDate.split('-');
    const monthIndex = (Number(monthStr) || 1) - 1;
    return `${MONTH_NAMES[monthIndex] || ''} de ${yearStr || defaultYear}`;
  }, [selectedDate, defaultYear]);

  const buildReportFileNameBase = () =>
    granularity === 'diario'
      ? `relatorio-contabil-diario-${selectedDate}`
      : `relatorio-contabil-${granularity}-${selectedYear}${
          granularity === 'mensal' ? `-${String(selectedMonth + 1).padStart(2, '0')}` : ''
        }`;

  const handleExportExcel = async () => {
    if (periodTransactions.length === 0) {
      notify(
        'Não há movimentações no período selecionado para exportar em Excel.',
        'info'
      );
      return;
    }
    await exportAccountingExcel({
      title: `Relatório Contábil (${
        granularity === 'diario' ? 'Diário' : granularity === 'mensal' ? 'Mensal' : 'Anual'
      })`,
      periodLabel,
      fileNameBase: buildReportFileNameBase(),
      transactions: periodTransactions,
      categories,
      accounts,
      preferences,
      contrapartes,
    });
    notify('Relatório exportado em Excel (.xlsx).', 'success');
  };

  const handleExportPdf = () => {
    if (periodTransactions.length === 0) {
      notify(
        'Não há movimentações no período selecionado para exportar em PDF.',
        'info'
      );
      return;
    }
    exportAccountingPdf({
      title: `Relatório Contábil (${
        granularity === 'diario' ? 'Diário' : granularity === 'mensal' ? 'Mensal' : 'Anual'
      })`,
      periodLabel,
      fileNameBase: buildReportFileNameBase(),
      transactions: periodTransactions,
      categories,
      accounts,
      preferences,
      contrapartes,
    });
    notify('Relatório exportado em PDF.', 'success');
  };

  const handleExportCsv = () => {
    if (periodTransactions.length === 0) {
      notify(
        'Não há movimentações no período selecionado para exportar em CSV.',
        'info'
      );
      return;
    }

    const header = ['Data', 'Descrição', 'Tipo', 'Valor', 'Vulgo', 'Origem', 'Status', 'Observação', 'Documento', 'Rateio'];
    const lines = periodTransactions.map((tx) =>
      [
        tx.data,
        `"${tx.descricao.replace(/"/g, '""')}"`,
        tx.tipo,
        tx.valor.toFixed(2).replace('.', ','),
        `"${tx.vulgo.replace(/"/g, '""')}"`,
        tx.origem === 'manual' ? 'Manual' : 'Importação',
        tx.status === 'pendente' ? 'Pendente' : 'Confirmado',
        `"${tx.observacao.replace(/"/g, '""')}"`,
        `"${(tx.numeroDocumento ?? '').replace(/"/g, '""')}"`,
        // Uma linha por lançamento: o rateio vai numa coluna para não duplicar valores.
        `"${(tx.rateio ?? [])
          .map((p) => `${p.descricao}: ${p.valor.toFixed(2).replace('.', ',')}`)
          .join(' | ')
          .replace(/"/g, '""')}"`,
      ].join(';')
    );

    const blob = new Blob([[header.join(';'), ...lines].join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${buildReportFileNameBase()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    notify('Relatório exportado em formato CSV.', 'success');
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Relatórios Contábeis
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            Demonstrativos diários, mensais e anuais consolidados com lançamentos manuais e importados ({summary.manuais} manuais · {summary.importados} importados no período).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-xs font-medium text-on-brand transition-colors hover:bg-brand-hover whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="h-4 w-4" strokeWidth={1.75} />
            Exportar Excel
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50 whitespace-nowrap shrink-0"
          >
            <FileText className="h-4 w-4" strokeWidth={1.75} />
            Exportar PDF
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50 whitespace-nowrap shrink-0"
          >
            <Download className="h-4 w-4" strokeWidth={1.75} />
            CSV
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50 whitespace-nowrap shrink-0"
          >
            <Printer className="h-4 w-4" strokeWidth={1.75} />
            Imprimir
          </button>
        </div>
      </div>

      {/* Period selector toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div
            role="tablist"
            aria-label="Tipo de relatório"
            className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={granularity === 'diario'}
              onClick={() => setGranularity('diario')}
              className={`rounded-md px-2.5 sm:px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                granularity === 'diario'
                  ? 'bg-brand text-on-brand'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Relatório Diário
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={granularity === 'mensal'}
              onClick={() => setGranularity('mensal')}
              className={`rounded-md px-2.5 sm:px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                granularity === 'mensal'
                  ? 'bg-brand text-on-brand'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Relatório Mensal
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={granularity === 'anual'}
              onClick={() => setGranularity('anual')}
              className={`rounded-md px-2.5 sm:px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                granularity === 'anual'
                  ? 'bg-brand text-on-brand'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Relatório Anual
            </button>
          </div>

          {granularity === 'diario' ? (
            <input
              type="date"
              aria-label="Data do relatório diário"
              value={selectedDate}
              onChange={(e) => {
                if (e.target.value) setSelectedDate(e.target.value);
              }}
              className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-medium text-slate-700 dark:text-slate-300 tabular-nums-mono focus:border-brand focus:outline-none"
            />
          ) : (
            <>
              {granularity === 'mensal' && (
                <Select
                  aria-label="Mês do relatório"
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(Number(e.target.value))}
                  className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-medium text-slate-700 dark:text-slate-300 focus:border-brand focus:outline-none"
                >
                  {MONTH_NAMES.map((name, idx) => (
                    <option key={name} value={idx}>
                      {name}
                    </option>
                  ))}
                </Select>
              )}

              <Select
                aria-label="Ano do relatório"
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-medium text-slate-700 dark:text-slate-300 tabular-nums-mono focus:border-brand focus:outline-none"
              >
                {yearOptions.map((year) => (
                  <option key={year} value={year}>
                    {year}
                  </option>
                ))}
              </Select>
            </>
          )}
        </div>

        <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
          Competência selecionada: <span className="text-slate-900 dark:text-slate-100">{periodLabel}</span>
        </p>
      </div>

      {/* Consolidated metrics strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Total de Receitas</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums-mono">
            {formatCurrency(summary.receitas)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Total de Despesas</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums-mono">
            {formatCurrency(summary.despesas)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Resultado Líquido</p>
          <p
            className={`mt-2 text-2xl font-semibold tabular-nums-mono ${
              summary.resultado > 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : summary.resultado < 0
                  ? 'text-red-700 dark:text-red-400'
                  : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {formatCurrency(summary.resultado)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Margem Operacional</p>
          <p className="mt-2 text-2xl font-semibold text-brand tabular-nums-mono">
            {summary.margem.toFixed(1).replace('.', ',')}%
          </p>
        </div>
      </div>

      {/* Evolution chart */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              {granularity === 'diario'
                ? `Evolução Diária do Saldo (${dailyMonthLabel})`
                : `Evolução do Saldo no Exercício (${selectedYear})`}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {granularity === 'diario'
                ? 'Resultado líquido consolidado dia a dia no mês da data selecionada'
                : 'Curva mensal consolidada de resultado líquido ao longo do ano'}
            </p>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums-mono">
            {periodTransactions.length}{' '}
            {periodTransactions.length === 1 ? 'lançamento no período' : 'lançamentos no período'}
          </span>
        </div>

        <div className="relative mt-6 h-[250px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={chartSeries}
              margin={{ top: 8, right: 12, left: 4, bottom: 0 }}
            >
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--chart-grid)" />
              <XAxis
                dataKey="eixo"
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
                formatter={(value: unknown) => [
                  formatCurrency(Number(value) || 0),
                  granularity === 'diario' ? 'Saldo diário' : 'Saldo mensal',
                ]}
                labelFormatter={(label) =>
                  granularity === 'diario' ? `Dia ${label}` : String(label)
                }
              />
              <Area
                type="monotone"
                dataKey="saldo"
                stroke="var(--chart-1)"
                strokeWidth={2}
                fill="var(--chart-area)"
              />
            </AreaChart>
          </ResponsiveContainer>

          {!hasChartData && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/85 dark:bg-slate-900/85 px-4 text-center">
              <BarChart3 className="h-7 w-7 text-slate-300 dark:text-slate-600" strokeWidth={1.5} />
              <p className="mt-2.5 text-sm font-medium text-slate-800 dark:text-slate-200">
                {granularity === 'diario'
                  ? `Sem movimentações registradas em ${dailyMonthLabel}`
                  : `Sem movimentações registradas em ${selectedYear}`}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Os gráficos e demonstrativos serão preenchidos automaticamente com base nos lançamentos reais.
              </p>
            </div>
          )}
        </div>
      </section>

      {/* Dedicated Despesas por Categoria & Receitas por Categoria breakdown */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Despesas por Categoria
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Distribuição das saídas em {periodLabel}
              </p>
            </div>
            <span className="text-xs font-semibold text-red-700 dark:text-red-400 tabular-nums-mono">
              {formatCurrency(summary.despesas)}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 font-medium text-slate-500 dark:text-slate-400">
                  <th className="px-6 py-2.5">Categoria</th>
                  <th className="px-3 py-2.5 text-right">Qtd.</th>
                  <th className="px-3 py-2.5 text-right">Part.</th>
                  <th className="px-6 py-2.5 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {categoryReport.filter((r) => r.tipo === 'Despesa').length > 0 ? (
                  categoryReport
                    .filter((r) => r.tipo === 'Despesa')
                    .map((row) => {
                      const pct =
                        summary.despesas > 0 ? (row.total / summary.despesas) * 100 : 0;
                      return (
                        <tr key={`desp_${row.codigo}_${row.nome}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="px-6 py-3">
                            <p className="font-medium text-slate-900 dark:text-slate-100">{row.nome}</p>
                            <div className="mt-1.5 h-1.5 w-full max-w-[180px] overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                              <div
                                className="h-full bg-brand"
                                style={{ width: `${Math.min(100, pct)}%` }}
                              />
                            </div>
                          </td>
                          <td className="px-3 py-3 text-right text-slate-600 dark:text-slate-300 tabular-nums-mono">
                            {row.lancamentos}
                          </td>
                          <td className="px-3 py-3 text-right text-slate-600 dark:text-slate-300 tabular-nums-mono">
                            {pct.toFixed(1).replace('.', ',')}%
                          </td>
                          <td className="px-6 py-3 text-right font-medium text-slate-900 dark:text-slate-100 tabular-nums-mono whitespace-nowrap">
                            {formatCurrency(row.total)}
                          </td>
                        </tr>
                      );
                    })
                ) : (
                  <tr>
                    <td colSpan={4} className="px-6 py-10 text-center text-slate-500 dark:text-slate-400">
                      Nenhuma despesa registrada para {periodLabel}.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Receitas por Categoria
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Distribuição das entradas em {periodLabel}
              </p>
            </div>
            <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums-mono">
              {formatCurrency(summary.receitas)}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 font-medium text-slate-500 dark:text-slate-400">
                  <th className="px-6 py-2.5">Categoria</th>
                  <th className="px-3 py-2.5 text-right">Qtd.</th>
                  <th className="px-3 py-2.5 text-right">Part.</th>
                  <th className="px-6 py-2.5 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {categoryReport.filter((r) => r.tipo === 'Receita').length > 0 ? (
                  categoryReport
                    .filter((r) => r.tipo === 'Receita')
                    .map((row) => {
                      const pct =
                        summary.receitas > 0 ? (row.total / summary.receitas) * 100 : 0;
                      return (
                        <tr key={`rec_${row.codigo}_${row.nome}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="px-6 py-3">
                            <p className="font-medium text-slate-900 dark:text-slate-100">{row.nome}</p>
                            <div className="mt-1.5 h-1.5 w-full max-w-[180px] overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                              <div
                                className="h-full bg-emerald-700"
                                style={{ width: `${Math.min(100, pct)}%` }}
                              />
                            </div>
                          </td>
                          <td className="px-3 py-3 text-right text-slate-600 dark:text-slate-300 tabular-nums-mono">
                            {row.lancamentos}
                          </td>
                          <td className="px-3 py-3 text-right text-slate-600 dark:text-slate-300 tabular-nums-mono">
                            {pct.toFixed(1).replace('.', ',')}%
                          </td>
                          <td className="px-6 py-3 text-right font-medium text-slate-900 dark:text-slate-100 tabular-nums-mono whitespace-nowrap">
                            {formatCurrency(row.total)}
                          </td>
                        </tr>
                      );
                    })
                ) : (
                  <tr>
                    <td colSpan={4} className="px-6 py-10 text-center text-slate-500 dark:text-slate-400">
                      Nenhuma receita registrada para {periodLabel}.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Detailed tables: Daily / Annual companion panel + Consolidated Category summary */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div
          className={`rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 ${
            granularity === 'anual' || granularity === 'diario'
              ? 'lg:col-span-7'
              : 'lg:col-span-12'
          }`}
        >
          <div className="border-b border-slate-200 dark:border-slate-800 px-6 py-4">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Demonstrativo por Categoria — {periodLabel}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Agrupamento contábil dos lançamentos classificados no período
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="px-6 py-3">Código</th>
                  <th className="px-4 py-3">Categoria</th>
                  <th className="px-4 py-3">Natureza</th>
                  <th className="px-4 py-3 text-right">Lançamentos</th>
                  <th className="px-6 py-3 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {categoryReport.length > 0 ? (
                  categoryReport.map((row) => (
                    <tr key={`${row.codigo}_${row.nome}_${row.tipo}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-6 py-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums-mono">
                        {row.codigo}
                      </td>
                      <td className="px-4 py-3 text-sm font-medium text-slate-900 dark:text-slate-100">
                        {row.nome}
                      </td>
                      <td className="px-4 py-3 text-xs font-medium">
                        <span
                          className={
                            row.tipo === 'Receita' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'
                          }
                        >
                          {row.tipo}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right text-xs text-slate-600 dark:text-slate-300 tabular-nums-mono">
                        {row.lancamentos}
                      </td>
                      <td className="px-6 py-3 text-right text-sm font-medium text-slate-900 dark:text-slate-100 tabular-nums-mono">
                        {formatCurrency(row.total)}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={5} className="px-6 py-12 text-center">
                      <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                        Nenhum dado consolidado para {periodLabel}
                      </p>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        Quando houver movimentações neste período, o demonstrativo por categoria aparecerá aqui.
                      </p>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {granularity === 'diario' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 lg:col-span-5">
            <div className="border-b border-slate-200 dark:border-slate-800 px-6 py-4">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Lançamentos do Dia ({formatDate(selectedDate)})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Movimentações detalhadas registradas na data selecionada
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 font-medium text-slate-500 dark:text-slate-400">
                    <th className="px-5 py-2.5">Descrição</th>
                    <th className="px-3 py-2.5">Vulgo</th>
                    <th className="px-3 py-2.5">Tipo</th>
                    <th className="px-5 py-2.5 text-right">Valor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {periodTransactions.length > 0 ? (
                    periodTransactions.map((tx) => (
                      <tr key={tx.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-5 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                          <span className="block max-w-[160px] truncate">{tx.descricao}</span>
                        </td>
                        <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">
                          <span className="block max-w-[100px] truncate">
                            {tx.vulgo || '—'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-medium">
                          <span
                            className={
                              tx.tipo === 'receita' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'
                            }
                          >
                            {tx.tipo === 'receita' ? 'Receita' : 'Despesa'}
                          </span>
                        </td>
                        <td className="px-5 py-2.5 text-right font-medium text-slate-900 dark:text-slate-100 tabular-nums-mono whitespace-nowrap">
                          {tx.tipo === 'despesa' ? '- ' : '+ '}
                          {formatCurrency(tx.valor)}
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={4} className="px-5 py-12 text-center">
                        <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                          Sem lançamentos em {formatDate(selectedDate)}
                        </p>
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                          Selecione outra data ou registre movimentações para visualizar o fechamento diário.
                        </p>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {granularity === 'anual' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 lg:col-span-5">
            <div className="border-b border-slate-200 dark:border-slate-800 px-6 py-4">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Fechamento Mês a Mês ({selectedYear})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Receitas, despesas e saldo consolidado por competência mensal
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 font-medium text-slate-500 dark:text-slate-400">
                    <th className="px-5 py-2.5">Mês</th>
                    <th className="px-3 py-2.5 text-right">Receitas</th>
                    <th className="px-3 py-2.5 text-right">Despesas</th>
                    <th className="px-5 py-2.5 text-right">Saldo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {annualBreakdown.map((item) => (
                    <tr key={item.mes} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-5 py-2.5 font-medium text-slate-800 dark:text-slate-200">
                        {item.mesCompleto}
                      </td>
                      <td className="px-3 py-2.5 text-right text-slate-700 dark:text-slate-300 tabular-nums-mono">
                        {formatCurrency(item.receitas)}
                      </td>
                      <td className="px-3 py-2.5 text-right text-slate-700 dark:text-slate-300 tabular-nums-mono">
                        {formatCurrency(item.despesas)}
                      </td>
                      <td
                        className={`px-5 py-2.5 text-right font-medium tabular-nums-mono ${
                          item.saldo > 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : item.saldo < 0
                              ? 'text-red-700 dark:text-red-400'
                              : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {formatCurrency(item.saldo)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
      {contraparteReport.length > 0 && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Por remetente / destino ({periodLabel})
          </h2>
          <div className="mt-3 max-h-96 overflow-auto">
            <table className="w-full text-left text-xs text-slate-700 dark:text-slate-300">
              <thead className="text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-2 font-medium">Nome</th>
                  <th className="py-2 font-medium">Natureza</th>
                  <th className="py-2 text-right font-medium">Lançamentos</th>
                  <th className="py-2 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {contraparteReport.map((row) => (
                  <tr
                    key={`${row.tipo} ${row.chave}`}
                    className="border-t border-slate-100 dark:border-slate-800"
                  >
                    <td className="py-2">{row.chave}</td>
                    <td className="py-2">{row.tipo === 'receita' ? 'Recebido' : 'Enviado'}</td>
                    <td className="py-2 text-right tabular-nums-mono">{row.lancamentos}</td>
                    <td className="py-2 text-right tabular-nums-mono">
                      {formatCurrency(row.total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
