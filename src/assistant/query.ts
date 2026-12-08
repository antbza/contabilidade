// Interpretação e execução das consultas do Assistente. Módulo puro: a resposta da IA é
// tratada como dado não confiável e só vira consulta depois de validada campo a campo.
import { fatias } from '../domain/rateio';
import type { Category, Contraparte, Transaction } from '../types/accounting';
import { formatDate, isValidCalendarDate } from '../utils/formatters';

export const SEM_CATEGORIA = 'Sem categoria';

export const TIPOS = ['receita', 'despesa', 'todos'] as const;
export const STATUS = ['confirmado', 'pendente', 'todos'] as const;
export const AGRUPAMENTOS = [
  'nenhum',
  'categoria',
  'mes',
  'dia',
  'tipo',
  'estabelecimento',
] as const;
export const METRICAS = ['soma', 'contagem', 'media', 'saldo_liquido'] as const;
export const EXIBICOES = ['total', 'tabela', 'barras', 'pizza', 'linha'] as const;
export const ORDENS = ['data', 'valor'] as const;

export interface AssistantQuery {
  dataInicio: string | null;
  dataFim: string | null;
  tipo: (typeof TIPOS)[number];
  categorias: string[];
  texto: string | null;
  status: (typeof STATUS)[number];
  agrupamento: (typeof AGRUPAMENTOS)[number];
  metrica: (typeof METRICAS)[number];
  exibicao: (typeof EXIBICOES)[number];
  ordem: (typeof ORDENS)[number];
  limite: number | null;
  titulo: string;
}

export type Interpretation =
  | { kind: 'consulta'; query: AssistantQuery }
  | { kind: 'fora_do_alcance'; mensagem: string }
  | { kind: 'invalida'; motivo: string };

const QUERY_KEYS = [
  'atendivel',
  'mensagem',
  'dataInicio',
  'dataFim',
  'tipo',
  'categorias',
  'texto',
  'status',
  'agrupamento',
  'metrica',
  'exibicao',
  'ordem',
  'limite',
  'titulo',
] as const;

const nullableString = { type: ['string', 'null'] };

/** JSON Schema enviado ao Gemini. A validação local abaixo não depende dele. */
export const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    atendivel: { type: 'boolean' },
    mensagem: { type: 'string' },
    dataInicio: nullableString,
    dataFim: nullableString,
    tipo: { type: 'string', enum: [...TIPOS] },
    categorias: { type: 'array', items: { type: 'string' } },
    texto: nullableString,
    status: { type: 'string', enum: [...STATUS] },
    agrupamento: { type: 'string', enum: [...AGRUPAMENTOS] },
    metrica: { type: 'string', enum: [...METRICAS] },
    exibicao: { type: 'string', enum: [...EXIBICOES] },
    ordem: { type: 'string', enum: [...ORDENS] },
    limite: { type: ['integer', 'null'] },
    titulo: { type: 'string' },
  },
  required: [...QUERY_KEYS],
  additionalProperties: false,
};

export function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const invalid = (motivo: string): Interpretation => ({ kind: 'invalida', motivo });

function oneOf<T extends string>(options: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (options as readonly string[]).includes(value);
}

function isDateOrNull(value: unknown): value is string | null {
  return value === null || (typeof value === 'string' && isValidCalendarDate(value));
}

export function parseInterpretation(raw: string, categoryNames: string[]): Interpretation {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return invalid('a resposta não é um JSON válido');
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return invalid('a resposta não é um objeto');
  }
  const obj = data as Record<string, unknown>;
  const unknownKey = Object.keys(obj).find(
    (key) => !(QUERY_KEYS as readonly string[]).includes(key)
  );
  if (unknownKey !== undefined) return invalid('há campos não previstos');
  if (typeof obj.atendivel !== 'boolean') return invalid('campo "atendivel" inválido');

  if (!obj.atendivel) {
    const mensagem = typeof obj.mensagem === 'string' ? obj.mensagem.trim().slice(0, 300) : '';
    return {
      kind: 'fora_do_alcance',
      mensagem: mensagem || 'Não consigo responder a esse pedido.',
    };
  }

  const missing = QUERY_KEYS.find((key) => !(key in obj));
  if (missing) return invalid(`campo "${missing}" ausente`);

  const { dataInicio, dataFim, tipo, categorias, texto, status, agrupamento, metrica } = obj;
  const { exibicao, ordem, limite, titulo } = obj;

  if (!isDateOrNull(dataInicio) || !isDateOrNull(dataFim)) return invalid('data inválida');
  if (dataInicio && dataFim && dataInicio > dataFim) {
    return invalid('o início do período é posterior ao fim');
  }
  if (!oneOf(TIPOS, tipo)) return invalid('tipo inválido');
  if (!oneOf(STATUS, status)) return invalid('status inválido');
  if (!oneOf(AGRUPAMENTOS, agrupamento)) return invalid('agrupamento inválido');
  if (!oneOf(METRICAS, metrica)) return invalid('métrica inválida');
  if (!oneOf(EXIBICOES, exibicao)) return invalid('forma de exibição inválida');
  if (!oneOf(ORDENS, ordem)) return invalid('ordenação inválida');
  if (
    limite !== null &&
    !(typeof limite === 'number' && Number.isInteger(limite) && limite >= 1 && limite <= 500)
  ) {
    return invalid('limite inválido');
  }
  if (texto !== null && (typeof texto !== 'string' || texto.length > 100)) {
    return invalid('texto de busca inválido');
  }
  if (typeof titulo !== 'string' || titulo.length > 120) return invalid('título inválido');
  if (!Array.isArray(categorias) || categorias.length > 50) {
    return invalid('lista de categorias inválida');
  }

  const known = new Map(
    [...categoryNames, SEM_CATEGORIA].map((name) => [normalizeText(name), name])
  );
  const resolved: string[] = [];
  for (const item of categorias) {
    const name = typeof item === 'string' ? known.get(normalizeText(item)) : undefined;
    if (name === undefined) return invalid('categoria desconhecida');
    if (!resolved.includes(name)) resolved.push(name);
  }

  // Ajustes de coerência: o que a tela mostra como interpretação é o que será executado.
  let finalGroup = agrupamento;
  let finalDisplay = exibicao;
  if (finalDisplay === 'linha' && finalGroup !== 'dia') finalGroup = 'mes';
  if ((finalDisplay === 'barras' || finalDisplay === 'pizza') && finalGroup === 'nenhum') {
    finalGroup = 'categoria';
  }
  if (finalDisplay === 'total' && finalGroup !== 'nenhum') finalDisplay = 'tabela';
  const finalType = metrica === 'saldo_liquido' ? 'todos' : tipo;
  // Pizza só representa partes de um todo: uma série, sem negativos e sem médias.
  const twoSeries =
    finalType === 'todos' && finalGroup !== 'tipo' && (metrica === 'soma' || metrica === 'media');
  if (
    finalDisplay === 'pizza' &&
    (twoSeries || metrica === 'media' || metrica === 'saldo_liquido')
  ) {
    finalDisplay = 'barras';
  }

  return {
    kind: 'consulta',
    query: {
      dataInicio,
      dataFim,
      tipo: finalType,
      categorias: resolved,
      texto: texto?.trim() || null,
      status,
      agrupamento: finalGroup,
      metrica,
      exibicao: finalDisplay,
      ordem,
      limite,
      titulo: titulo.trim() || 'Resultado',
    },
  };
}

export type SeriesKey = 'valor' | 'receitas' | 'despesas';

export interface ResultRow {
  rotulo: string;
  valor?: number;
  receitas?: number;
  despesas?: number;
}

export interface QueryResult {
  series: Array<{ chave: SeriesKey; nome: string }>;
  /** true: os valores são contagens, não dinheiro. */
  contagem: boolean;
  total: ResultRow;
  /** Uma linha por grupo; vazio quando não há agrupamento. */
  linhas: ResultRow[];
  /** Lançamentos listados (somente sem agrupamento), já ordenados e limitados. */
  lancamentos: Transaction[];
  quantidade: number;
}

const MAX_LIST = 200;
const MAX_FILLED_BUCKETS = 400;

function filterTransactions(
  query: AssistantQuery,
  transactions: Transaction[]
): Transaction[] {
  return transactions.filter((tx) => {
    const day = tx.data.slice(0, 10);
    if (query.dataInicio && day < query.dataInicio) return false;
    if (query.dataFim && day > query.dataFim) return false;
    if (query.tipo !== 'todos' && tx.tipo !== query.tipo) return false;
    if (query.status !== 'todos' && tx.status !== query.status) return false;
    return true;
  });
}

/**
 * Quando a pergunta olha para categoria ou destino, cada lançamento rateado vira suas fatias
 * (mesmo id, valor da parte); a soma das fatias é o valor do lançamento.
 */
function slices(
  query: AssistantQuery,
  transactions: Transaction[],
  categoryNameOf: (tx: Transaction) => string,
  contrapartes: Contraparte[]
): Transaction[] {
  const porId = new Map(contrapartes.map((c) => [c.id, c]));
  const nomes = (id: string | null | undefined) => {
    const c = id ? porId.get(id) : undefined;
    return c ? [c.nome, ...c.nomesAlternativos] : [];
  };
  const wanted = new Set(query.categorias);
  const needle = query.texto ? normalizeText(query.texto) : '';
  const found = (fields: Array<string | undefined>) =>
    fields.some((field) => field && normalizeText(field).includes(needle));
  const split =
    wanted.size > 0 ||
    needle !== '' ||
    query.agrupamento === 'categoria' ||
    query.agrupamento === 'estabelecimento';
  if (!split) return transactions;

  return transactions.flatMap((tx) => {
    const whole =
      needle !== '' &&
      found([
        tx.descricao,
        tx.descricaoOriginal,
        tx.estabelecimento,
        tx.vulgo,
        tx.observacao,
        tx.numeroDocumento,
        ...nomes(tx.contraparteId),
      ]);
    return fatias(tx)
      .filter(
        (f) =>
          !needle ||
          whole ||
          found([f.parte?.descricao, f.parte?.observacao, ...nomes(f.parte?.contraparteId)])
      )
      .map((f) => ({
        ...tx,
        valor: f.centavos / 100,
        categoriaId: f.categoriaId,
        estabelecimento: nomes(f.contraparteId)[0] ?? f.destino,
      }))
      .filter((unit) => wanted.size === 0 || wanted.has(categoryNameOf(unit)));
  });
}

const countOf = (list: Transaction[]) => new Set(list.map((tx) => tx.id)).size;

/** Junta de novo as fatias de um mesmo lançamento, para a listagem. */
function merge(list: Transaction[]): Transaction[] {
  const byId = new Map<string, Transaction>();
  for (const unit of list) {
    const previous = byId.get(unit.id);
    byId.set(
      unit.id,
      previous
        ? { ...previous, valor: Math.round((previous.valor + unit.valor) * 100) / 100 }
        : unit
    );
  }
  return [...byId.values()];
}

function measure(
  query: AssistantQuery,
  series: QueryResult['series'],
  rotulo: string,
  txs: Transaction[]
): ResultRow {
  // Soma em centavos para não acumular erro de ponto flutuante.
  const cents = (list: Transaction[], signed = false) =>
    list.reduce(
      (acc, tx) => acc + Math.round(tx.valor * 100) * (signed && tx.tipo === 'despesa' ? -1 : 1),
      0
    );
  const compute = (list: Transaction[]) => {
    if (query.metrica === 'contagem') return countOf(list);
    if (query.metrica === 'saldo_liquido') return cents(list, true) / 100;
    if (query.metrica === 'media') {
      return list.length ? Math.round(cents(list) / countOf(list)) / 100 : 0;
    }
    return cents(list) / 100;
  };
  const row: ResultRow = { rotulo };
  for (const { chave } of series) {
    row[chave] = compute(
      chave === 'valor'
        ? txs
        : txs.filter((tx) => tx.tipo === (chave === 'receitas' ? 'receita' : 'despesa'))
    );
  }
  return row;
}

function fillTimeKeys(first: string, last: string, byMonth: boolean): string[] {
  const keys: string[] = [];
  const [y, m, d] = first.split('-').map(Number);
  const cursor = new Date(Date.UTC(y, m - 1, byMonth ? 1 : d));
  for (;;) {
    const key = cursor.toISOString().slice(0, byMonth ? 7 : 10);
    if (key > last) return keys;
    keys.push(key);
    if (keys.length > MAX_FILLED_BUCKETS) return [];
    if (byMonth) cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    else cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
}

const timeLabel = (key: string) =>
  key.length === 7 ? `${key.slice(5)}/${key.slice(0, 4)}` : formatDate(key);

export function runQuery(
  query: AssistantQuery,
  transactions: Transaction[],
  categories: Category[],
  today: string,
  contrapartes: Contraparte[] = []
): QueryResult {
  const names = new Map(categories.map((c) => [c.id, c.nome]));
  const categoryNameOf = (tx: Transaction) =>
    (tx.categoriaId && names.get(tx.categoriaId)) || SEM_CATEGORIA;
  const filtered = slices(
    query,
    filterTransactions(query, transactions),
    categoryNameOf,
    contrapartes
  );

  const contagem = query.metrica === 'contagem';
  const byType =
    query.tipo === 'todos' &&
    query.agrupamento !== 'tipo' &&
    (query.metrica === 'soma' || query.metrica === 'media');
  const metricName = {
    soma: 'Total',
    contagem: 'Quantidade',
    media: 'Média',
    saldo_liquido: 'Saldo líquido',
  }[query.metrica];
  const series: QueryResult['series'] = byType
    ? [
        { chave: 'receitas', nome: 'Receitas' },
        { chave: 'despesas', nome: 'Despesas' },
      ]
    : [{ chave: 'valor', nome: metricName }];

  const result: QueryResult = {
    series,
    contagem,
    total: measure(query, series, 'Total', filtered),
    linhas: [],
    lancamentos: [],
    quantidade: countOf(filtered),
  };

  if (query.agrupamento === 'nenhum') {
    if (query.exibicao === 'tabela') {
      result.lancamentos = merge(filtered)
        .sort((a, b) =>
          query.ordem === 'valor'
            ? b.valor - a.valor || b.data.localeCompare(a.data)
            : b.data.localeCompare(a.data) || b.valor - a.valor
        )
        .slice(0, query.limite ?? MAX_LIST);
    }
    return result;
  }

  const keyOf: Record<Exclude<AssistantQuery['agrupamento'], 'nenhum'>, (tx: Transaction) => string> =
    {
      categoria: categoryNameOf,
      mes: (tx) => tx.data.slice(0, 7),
      dia: (tx) => tx.data.slice(0, 10),
      tipo: (tx) => (tx.tipo === 'receita' ? 'Receitas' : 'Despesas'),
      estabelecimento: (tx) =>
        (tx.estabelecimento || tx.vulgo || tx.descricao).trim() || 'Sem descrição',
    };
  const groups = new Map<string, Transaction[]>();
  for (const tx of filtered) {
    const key = keyOf[query.agrupamento](tx);
    const list = groups.get(key);
    if (list) list.push(tx);
    else groups.set(key, [tx]);
  }

  if (query.agrupamento === 'mes' || query.agrupamento === 'dia') {
    const byMonth = query.agrupamento === 'mes';
    let keys = [...groups.keys()].sort();
    if (keys.length > 0) {
      // Meses/dias sem movimento aparecem com zero, sem avançar além de hoje.
      const size = byMonth ? 7 : 10;
      const lastData = keys[keys.length - 1];
      const first = query.dataInicio?.slice(0, size) ?? keys[0];
      let last = query.dataFim?.slice(0, size) ?? lastData;
      if (last > today.slice(0, size)) last = today.slice(0, size);
      if (last < lastData) last = lastData;
      const filled = fillTimeKeys(byMonth ? `${first}-01` : first, last, byMonth);
      if (filled.length > 0) keys = filled;
    }
    if (query.limite) keys = keys.slice(-query.limite);
    result.linhas = keys.map((key) =>
      measure(query, series, timeLabel(key), groups.get(key) ?? [])
    );
    return result;
  }

  const size = (row: ResultRow) =>
    series.reduce((acc, { chave }) => acc + Math.abs(row[chave] ?? 0), 0);
  let ranked = [...groups]
    .map(([key, txs]) => ({ txs, row: measure(query, series, key, txs) }))
    .sort((a, b) => size(b.row) - size(a.row) || a.row.rotulo.localeCompare(b.row.rotulo, 'pt-BR'));
  if (query.limite) ranked = ranked.slice(0, query.limite);
  result.linhas = ranked.map((item) => item.row);

  const maxSlices = query.exibicao === 'pizza' ? 8 : query.exibicao === 'barras' ? 15 : Infinity;
  if (ranked.length > maxSlices) {
    const rest = ranked.slice(maxSlices - 1).flatMap((item) => item.txs);
    result.linhas = [
      ...result.linhas.slice(0, maxSlices - 1),
      measure(query, series, 'Outros', rest),
    ];
  }
  return result;
}

const LABELS = {
  tipo: { receita: 'Receitas', despesa: 'Despesas', todos: 'Receitas e despesas' },
  status: { confirmado: 'Confirmados', pendente: 'Pendentes', todos: 'Todos' },
  agrupamento: {
    nenhum: 'Sem agrupamento',
    categoria: 'Por categoria',
    mes: 'Por mês',
    dia: 'Por dia',
    tipo: 'Por tipo',
    estabelecimento: 'Por remetente/destino',
  },
  metrica: { soma: 'Soma', contagem: 'Contagem', media: 'Média', saldo_liquido: 'Saldo líquido' },
  exibicao: {
    total: 'Total',
    tabela: 'Tabela',
    barras: 'Gráfico de barras',
    pizza: 'Gráfico de pizza',
    linha: 'Gráfico de linha',
  },
};

export function describePeriod(query: AssistantQuery): string {
  const { dataInicio: start, dataFim: end } = query;
  if (start && end) {
    return start === end ? formatDate(start) : `${formatDate(start)} a ${formatDate(end)}`;
  }
  if (start) return `a partir de ${formatDate(start)}`;
  if (end) return `até ${formatDate(end)}`;
  return 'todo o histórico';
}

/** Como a pergunta foi entendida, para exibir junto do resultado. */
export function describeQuery(query: AssistantQuery): Array<[string, string]> {
  const parts: Array<[string, string]> = [
    ['Período', describePeriod(query)],
    ['Tipo', LABELS.tipo[query.tipo]],
    ['Categorias', query.categorias.join(', ') || 'Todas'],
    ['Status', LABELS.status[query.status]],
  ];
  if (query.texto) parts.push(['Busca', `"${query.texto}"`]);
  parts.push(
    ['Agrupamento', LABELS.agrupamento[query.agrupamento]],
    ['Métrica', LABELS.metrica[query.metrica]],
    ['Exibição', LABELS.exibicao[query.exibicao]]
  );
  if (query.agrupamento === 'nenhum' && query.exibicao === 'tabela') {
    parts.push(['Ordem', query.ordem === 'valor' ? 'Maior valor' : 'Mais recentes']);
  }
  if (query.limite) parts.push(['Limite', String(query.limite)]);
  return parts;
}

/** A sincronização bancária só traz dias encerrados: avisar quando o pedido envolve hoje. */
export function involvesToday(
  question: string,
  query: AssistantQuery,
  today: string
): boolean {
  if (/\bhoje\b/.test(normalizeText(question))) return true;
  const { dataInicio, dataFim } = query;
  return Boolean(dataInicio && dataInicio <= today && (!dataFim || dataFim >= today));
}
