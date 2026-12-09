import { Fragment, useMemo, useState } from 'react';
import { nomeExibido } from '../../domain/contrapartes';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  type AssistantQuery,
  type QueryResult,
  type SeriesKey,
  describeQuery,
  involvesToday,
  runQuery,
} from '../../assistant/query';
import { useAccounting } from '../../context/AccountingContext';
import { useAuth } from '../../context/AuthContext';
import type { Category, Transaction } from '../../types/accounting';
import { formatCurrency, formatDate } from '../../utils/formatters';

// Cores definidas como variáveis para trocar junto com o tema.
const PALETTE_CLASSES =
  '[--c1:#257de0] [--c2:#f47230] [--c3:#00b894] [--c4:#f2a600] [--c5:#ee7fac] [--c6:#008a17] [--c7:#6a4ce2] [--c8:#64748b] dark:[--c1:#338ced] dark:[--c2:#e76624] dark:[--c3:#00a888] dark:[--c4:#d28e05] dark:[--c5:#e24d8b] dark:[--c6:#0aac23] dark:[--c7:#9887ef] dark:[--c8:#94a3b8]';
const SERIES_COLOR: Record<SeriesKey, string> = {
  valor: 'var(--c1)',
  receitas: 'var(--c1)',
  despesas: 'var(--c2)',
};

const TOOLTIP_STYLE = {
  contentStyle: {
    background: '#0f172a',
    border: 'none',
    borderRadius: 8,
    fontSize: 12,
  },
  labelStyle: { color: '#f8fafc' },
  itemStyle: { color: '#f8fafc' },
};

const TH = 'px-3 py-2 font-medium';
const TD = 'px-3 py-2';

interface Props {
  question: string;
  today: string;
  query: AssistantQuery;
  transactions: Transaction[];
  categories: Category[];
}

export function AssistantResult({ question, today, query, transactions, categories }: Props) {
  const { contrapartes } = useAccounting();
  const result = useMemo(
    () => runQuery(query, transactions, categories, today, contrapartes),
    [query, transactions, categories, today, contrapartes]
  );
  const format = (value: number) =>
    result.contagem ? value.toLocaleString('pt-BR') : formatCurrency(value);

  return (
    <section
      className={`space-y-4 rounded-xl border border-slate-200 bg-white p-4 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 ${PALETTE_CLASSES}`}
    >
      <div>
        <h2 className="font-display text-base font-semibold">{query.titulo}</h2>
        <ul aria-label="Como o pedido foi interpretado" className="mt-2 flex flex-wrap gap-1.5">
          {describeQuery(query).map(([label, value]) => (
            <li
              key={label}
              className="rounded-md bg-slate-100 px-2 py-1 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
            >
              <strong className="font-semibold">{label}:</strong> {value}
            </li>
          ))}
        </ul>
      </div>

      {involvesToday(question, query, today) && (
        <p className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200">
          Os lançamentos de hoje são parciais: entram apenas os que já existiam na última
          sincronização.
        </p>
      )}

      {result.quantidade === 0 ? (
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Nenhum lançamento encontrado com esses filtros.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap gap-6">
            {result.series.map(({ chave, nome }) => (
              <div key={chave}>
                <p className="text-xs text-slate-500 dark:text-slate-400">{nome}</p>
                <p className="text-2xl font-semibold">{format(result.total[chave] ?? 0)}</p>
              </div>
            ))}
            {!result.contagem && (
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Lançamentos</p>
                <p className="text-2xl font-semibold">{result.quantidade}</p>
              </div>
            )}
          </div>

          {query.definirCategoria && (
            <Classificar
              nome={query.definirCategoria}
              ids={result.ids}
              transactions={transactions}
              categories={categories}
            />
          )}

          <Chart query={query} result={result} format={format} />

          {result.linhas.length > 0 && (
            <GroupTable result={result} format={format} categories={categories} />
          )}
          {result.lancamentos.length > 0 && (
            <TransactionTable result={result} categories={categories} />
          )}
        </>
      )}
    </section>
  );
}

/** Classificação em lote: nada é gravado sem o clique e a confirmação. */
function Classificar({
  nome,
  ids,
  transactions,
  categories,
}: {
  nome: string;
  ids: string[];
  transactions: Transaction[];
  categories: Category[];
}) {
  const { updateTransaction } = useAccounting();
  const { role } = useAuth();
  const [estado, setEstado] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const categoria = categories.find((c) => c.nome === nome);
  const selecionados = new Set(ids);
  const alvo = transactions.filter(
    (tx) =>
      selecionados.has(tx.id) &&
      tx.tipo === categoria?.tipo &&
      tx.categoriaId !== categoria.id &&
      !tx.rateio?.length
  );
  const pode = role === 'administrador' || role === 'operador';

  const aplicar = async () => {
    if (!categoria || !window.confirm(`Classificar ${alvo.length} lançamento(s) como "${nome}"?`)) {
      return;
    }
    setOcupado(true);
    let feitos = 0;
    try {
      for (const tx of alvo) {
        await updateTransaction(tx.id, { categoriaId: categoria.id });
        feitos += 1;
        setEstado(`${feitos} de ${alvo.length}...`);
      }
      setEstado(`${feitos} lançamento(s) classificados como "${nome}".`);
    } catch (error) {
      console.error('Falha ao classificar:', error);
      setEstado(`Falhou após ${feitos} lançamento(s). Peça novamente para continuar.`);
    }
    setOcupado(false);
  };

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-300 p-3 text-xs dark:border-slate-600">
      {pode && alvo.length > 0 ? (
        <button
          type="button"
          onClick={() => void aplicar()}
          disabled={ocupado}
          className="rounded-md bg-slate-800 px-3 py-2 font-medium text-white disabled:opacity-50 dark:bg-slate-200 dark:text-slate-900"
        >
          Classificar {alvo.length} como "{nome}"
        </button>
      ) : (
        !estado && (
          <span>
            {pode
              ? 'Não há lançamentos a alterar (já classificados, rateados ou de outro tipo).'
              : 'Seu perfil permite apenas consultar.'}
          </span>
        )
      )}
      <span aria-live="polite">{estado}</span>
    </div>
  );
}

function Chart({
  query,
  result,
  format,
}: {
  query: AssistantQuery;
  result: QueryResult;
  format: (value: number) => string;
}) {
  const { exibicao } = query;
  if (exibicao !== 'barras' && exibicao !== 'pizza' && exibicao !== 'linha') return null;
  const legend = result.series.length > 1 && (
    <Legend
      formatter={(value) => <span className="text-slate-600 dark:text-slate-300">{value}</span>}
    />
  );
  const tooltip = <Tooltip formatter={(value) => format(Number(value))} {...TOOLTIP_STYLE} />;
  const axisProps = { tick: { fill: 'currentColor', fontSize: 11 }, stroke: 'currentColor' };
  const yAxis = (
    <YAxis
      {...axisProps}
      width={70}
      tickFormatter={(v: number) =>
        v.toLocaleString('pt-BR', { notation: 'compact', maximumFractionDigits: 1 })
      }
    />
  );
  const grid = <CartesianGrid stroke="currentColor" strokeOpacity={0.2} vertical={false} />;

  return (
    <div className="h-72 w-full text-slate-500 dark:text-slate-400">
      <ResponsiveContainer width="100%" height="100%">
        {exibicao === 'pizza' ? (
          <PieChart>
            <Pie
              data={result.linhas}
              dataKey="valor"
              nameKey="rotulo"
              outerRadius="80%"
              strokeWidth={2}
              isAnimationActive={false}
            >
              {result.linhas.map((row, index) => (
                <Cell
                  key={row.rotulo}
                  fill={row.rotulo === 'Outros' ? 'var(--c8)' : `var(--c${(index % 8) + 1})`}
                />
              ))}
            </Pie>
            {tooltip}
            <Legend
              formatter={(value) => (
                <span className="text-slate-600 dark:text-slate-300">{value}</span>
              )}
            />
          </PieChart>
        ) : exibicao === 'linha' ? (
          <LineChart data={result.linhas}>
            {grid}
            <XAxis dataKey="rotulo" {...axisProps} />
            {yAxis}
            {tooltip}
            {legend}
            {result.series.map(({ chave, nome }) => (
              <Line
                key={chave}
                dataKey={chave}
                name={nome}
                stroke={SERIES_COLOR[chave]}
                strokeWidth={2}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        ) : (
          <BarChart data={result.linhas}>
            {grid}
            <XAxis dataKey="rotulo" {...axisProps} />
            {yAxis}
            <Tooltip
              formatter={(value) => format(Number(value))}
              cursor={{ fill: 'currentColor', fillOpacity: 0.08 }}
              {...TOOLTIP_STYLE}
            />
            {legend}
            {result.series.map(({ chave, nome }) => (
              <Bar
                key={chave}
                dataKey={chave}
                name={nome}
                fill={SERIES_COLOR[chave]}
                radius={[4, 4, 0, 0]}
                maxBarSize={48}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}

/** Identifica pelo vulgo do remetente/destinatário quando houver. */
function Quem({ tx }: { tx: Transaction }) {
  const { contrapartes } = useAccounting();
  const c = contrapartes.find((item) => item.id === tx.contraparteId);
  return <>{c?.vulgo ? nomeExibido(c) : tx.vulgo || tx.descricao}</>;
}

/** Até esta quantidade, os lançamentos de cada grupo já aparecem abertos. */
const ABRIR_ATE = 60;

function GroupTable({
  result,
  format,
  categories,
}: {
  result: QueryResult;
  format: (value: number) => string;
  categories: Category[];
}) {
  const names = new Map(categories.map((c) => [c.id, c.nome]));
  const inicial = result.quantidade <= ABRIR_ATE;
  // Guarda só as linhas em que o usuário inverteu o estado inicial.
  const [alteradas, setAlteradas] = useState<Set<string>>(new Set());
  const alternar = (rotulo: string) =>
    setAlteradas((atual) => {
      const proximo = new Set(atual);
      if (!proximo.delete(rotulo)) proximo.add(rotulo);
      return proximo;
    });

  return (
    <div className="max-h-[32rem] overflow-auto">
      <table className="w-full text-left text-xs">
        <thead className="text-slate-500 dark:text-slate-400">
          <tr>
            <th className={TH}>Grupo</th>
            {result.series.map(({ chave, nome }) => (
              <th key={chave} className={`${TH} text-right`}>
                {nome}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.linhas.map((row) => {
            const itens = row.itens ?? [];
            const aberta = itens.length > 0 && inicial !== alteradas.has(row.rotulo);
            return (
              <Fragment key={row.rotulo}>
                <tr className="border-t border-slate-200 font-semibold dark:border-slate-700">
                  <td className={TD}>
                    <button
                      type="button"
                      aria-expanded={aberta}
                      disabled={!itens.length}
                      onClick={() => alternar(row.rotulo)}
                      className="text-left font-semibold disabled:cursor-default"
                    >
                      {itens.length ? (aberta ? '▾ ' : '▸ ') : ''}
                      {row.rotulo}
                    </button>
                  </td>
                  {result.series.map(({ chave }) => (
                    <td key={chave} className={`${TD} text-right tabular-nums-mono`}>
                      {format(row[chave] ?? 0)}
                    </td>
                  ))}
                </tr>
                {aberta && (
                  <tr>
                    <td colSpan={result.series.length + 1} className="pr-3 pb-2 pl-7">
                      <ul className="space-y-0.5 text-slate-600 dark:text-slate-300">
                        {itens.map((tx) => (
                          <li key={tx.id} className="flex items-baseline gap-3">
                            <span className="whitespace-nowrap tabular-nums-mono">
                              {formatDate(tx.data)}
                            </span>
                            <span className="min-w-0 flex-1 truncate">
                              <Quem tx={tx} />
                              <span className="text-slate-400 dark:text-slate-500">
                                {' · '}
                                {(tx.categoriaId && names.get(tx.categoriaId)) || 'Sem categoria'}
                              </span>
                            </span>
                            <span className="whitespace-nowrap tabular-nums-mono">
                              {tx.tipo === 'despesa' ? '- ' : '+ '}
                              {formatCurrency(tx.valor)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function TransactionTable({
  result,
  categories,
}: {
  result: QueryResult;
  categories: Category[];
}) {
  const names = new Map(categories.map((c) => [c.id, c.nome]));
  return (
    <div>
      <div className="max-h-96 overflow-auto">
        <table className="w-full text-left text-xs">
          <thead className="text-slate-500 dark:text-slate-400">
            <tr>
              <th className={TH}>Data</th>
              <th className={TH}>Descrição</th>
              <th className={TH}>Categoria</th>
              <th className={`${TH} text-right`}>Valor</th>
            </tr>
          </thead>
          <tbody>
            {result.lancamentos.map((tx) => (
              <tr key={tx.id} className="border-t border-slate-100 dark:border-slate-800">
                <td className={`${TD} whitespace-nowrap`}>{formatDate(tx.data)}</td>
                <td className={TD}><Quem tx={tx} /></td>
                <td className={TD}>
                  {(tx.categoriaId && names.get(tx.categoriaId)) || 'Sem categoria'}
                </td>
                <td className={`${TD} text-right whitespace-nowrap tabular-nums-mono`}>
                  {tx.tipo === 'despesa' ? '- ' : '+ '}
                  {formatCurrency(tx.valor)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {result.lancamentos.length < result.quantidade && (
        <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
          Mostrando {result.lancamentos.length} de {result.quantidade} lançamentos. Os totais acima
          consideram todos.
        </p>
      )}
    </div>
  );
}
