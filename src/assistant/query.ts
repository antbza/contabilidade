// Interpretação e execução das consultas do Assistente. Módulo puro: a resposta da IA é
// tratada como dado não confiável e só vira consulta depois de validada campo a campo.
import { nomeExibido } from '../domain/contrapartes';
import { fatias } from '../domain/rateio';
import {
  PAYMENT_METHOD_LABELS,
  type Category,
  type Contraparte,
  type PaymentMethod,
  type Transaction,
} from '../types/accounting';
import { formatCurrency, formatDate, isValidCalendarDate } from '../utils/formatters';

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
  'semana',
  'dia_semana',
  'forma_pagamento',
] as const;
export const METRICAS = ['soma', 'contagem', 'media', 'saldo_liquido', 'maior', 'menor'] as const;
export const EXIBICOES = ['total', 'tabela', 'barras', 'pizza', 'linha'] as const;
export const ORDENS = ['data', 'valor', 'valor_crescente'] as const;
export const FORMAS = Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[];
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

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
  /** Valores exatos aceitos (qualquer um deles). */
  valores: number[];
  valorMin: number | null;
  valorMax: number | null;
  /** Termos alternativos: basta um (somado a `texto`). */
  textos: string[];
  excluirTextos: string[];
  excluirCategorias: string[];
  formasPagamento: PaymentMethod[];
  documentos: string[];
  diasSemana: number[];
  /** Ação proposta: classificar o resultado; só é aplicada com confirmação na tela. */
  definirCategoria: string | null;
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

// Ausentes valem "sem filtro": o histórico guardado antes continua abrindo.
const EXTRA_KEYS = [
  'valores',
  'valorMin',
  'valorMax',
  'textos',
  'excluirTextos',
  'excluirCategorias',
  'formasPagamento',
  'documentos',
  'diasSemana',
  'definirCategoria',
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
    valores: { type: 'array', items: { type: 'number' } },
    valorMin: { type: ['number', 'null'] },
    valorMax: { type: ['number', 'null'] },
    textos: { type: 'array', items: { type: 'string' } },
    excluirTextos: { type: 'array', items: { type: 'string' } },
    excluirCategorias: { type: 'array', items: { type: 'string' } },
    formasPagamento: { type: 'array', items: { type: 'string', enum: [...FORMAS] } },
    documentos: { type: 'array', items: { type: 'string' } },
    diasSemana: { type: 'array', items: { type: 'integer' } },
    definirCategoria: nullableString,
  },
  required: [...QUERY_KEYS, ...EXTRA_KEYS],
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
    (key) => !([...QUERY_KEYS, ...EXTRA_KEYS] as readonly string[]).includes(key)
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

  const lista = <T,>(value: unknown, ok: (item: unknown) => boolean): T[] | null => {
    if (value === undefined || value === null) return [];
    return Array.isArray(value) && value.length <= 50 && value.every(ok) ? (value as T[]) : null;
  };
  const quantia = (v: unknown) => typeof v === 'number' && v >= 0 && v <= 1e12;
  const termo = (v: unknown) => typeof v === 'string' && v.length <= 100;
  const valores = lista<number>(obj.valores, quantia);
  const textos = lista<string>(obj.textos, termo);
  const excluirTextos = lista<string>(obj.excluirTextos, termo);
  const documentos = lista<string>(obj.documentos, termo);
  const formasPagamento = lista<PaymentMethod>(obj.formasPagamento, (v) => oneOf(FORMAS, v));
  const diasSemana = lista<number>(
    obj.diasSemana,
    (v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 6
  );
  const excluidas = lista<string>(obj.excluirCategorias, (v) => known.has(normalizeText(String(v))));
  if (!valores || !textos || !excluirTextos || !documentos || !formasPagamento || !diasSemana) {
    return invalid('filtro inválido');
  }
  if (!excluidas) return invalid('categoria desconhecida');
  const valorMin = obj.valorMin ?? null;
  const valorMax = obj.valorMax ?? null;
  if ((valorMin !== null && !quantia(valorMin)) || (valorMax !== null && !quantia(valorMax))) {
    return invalid('faixa de valor inválida');
  }
  let definirCategoria: string | null = null;
  if (obj.definirCategoria) {
    const nome = known.get(normalizeText(String(obj.definirCategoria)));
    if (!nome || nome === SEM_CATEGORIA) return invalid('categoria desconhecida');
    definirCategoria = nome;
  }
  const limpos = (items: string[]) => items.map((i) => i.trim()).filter(Boolean);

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

  // Classificar exige ver exatamente o que será alterado.
  if (definirCategoria) {
    finalGroup = 'nenhum';
    finalDisplay = 'tabela';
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
      limite: definirCategoria ? null : limite,
      titulo: titulo.trim() || 'Resultado',
      valores,
      // Com valores exatos, uma faixa repetida pela IA só confundiria.
      valorMin: valores.length ? null : (valorMin as number | null),
      valorMax: valores.length ? null : (valorMax as number | null),
      textos: [...new Set(limpos(textos).map((t) => t.toLowerCase()))].filter(
        (t) => normalizeText(t) !== normalizeText(texto ?? '')
      ),
      excluirTextos: limpos(excluirTextos),
      excluirCategorias: excluidas.map((n) => known.get(normalizeText(n)) as string),
      formasPagamento,
      documentos: limpos(documentos),
      diasSemana,
      definirCategoria,
    },
  };
}

export type SeriesKey = 'valor' | 'receitas' | 'despesas';

export interface ResultRow {
  rotulo: string;
  valor?: number;
  receitas?: number;
  despesas?: number;
  /** Os lançamentos do grupo (mais recentes primeiro). */
  itens?: Transaction[];
}

export interface QueryResult {
  series: Array<{ chave: SeriesKey; nome: string }>;
  /** true: os valores são contagens, não dinheiro. */
  contagem: boolean;
  total: ResultRow;
  /** Uma linha por grupo; vazio quando não há agrupamento. */
  linhas: ResultRow[];
  /** Todos os lançamentos que passaram nos filtros (para ações em lote). */
  ids: string[];
  /** Lançamentos listados (somente sem agrupamento), já ordenados e limitados. */
  lancamentos: Transaction[];
  quantidade: number;
}

const MAX_LIST = 200;
const MAX_FILLED_BUCKETS = 400;

const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();

/** Segunda-feira da semana do dia. */
function weekStart(day: string): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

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
    // Filtros de valor olham o lançamento inteiro, antes de qualquer rateio.
    const centavos = Math.round(tx.valor * 100);
    if (query.valores.length && !query.valores.some((v) => Math.round(v * 100) === centavos)) {
      return false;
    }
    if (query.valorMin !== null && centavos < Math.round(query.valorMin * 100)) return false;
    if (query.valorMax !== null && centavos > Math.round(query.valorMax * 100)) return false;
    if (query.formasPagamento.length && !query.formasPagamento.includes(tx.formaPagamento)) {
      return false;
    }
    const semZeros = (d: string) => d.replace(/^0+/, '');
    if (
      query.documentos.length &&
      !query.documentos.some((d) => semZeros(d) === semZeros(tx.numeroDocumento ?? '') && d !== '')
    ) {
      return false;
    }
    if (query.diasSemana.length && !query.diasSemana.includes(weekday(day))) return false;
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
  const exibido = (id: string | null | undefined) => {
    const c = id ? porId.get(id) : undefined;
    return c ? nomeExibido(c) : undefined;
  };
  const nomes = (id: string | null | undefined) => {
    const c = id ? porId.get(id) : undefined;
    return c ? [c.nome, ...c.nomesAlternativos, ...(c.vulgo ? [c.vulgo] : [])] : [];
  };
  const wanted = new Set(query.categorias);
  const needles = [query.texto ?? '', ...query.textos].map(normalizeText).filter(Boolean);
  const excluded = query.excluirTextos.map(normalizeText).filter(Boolean);
  const matches = (fields: Array<string | undefined>, terms: string[]) =>
    fields.some((field) => {
      const text = field ? normalizeText(field) : '';
      return text !== '' && terms.some((term) => text.includes(term));
    });
  const unwanted = new Set(query.excluirCategorias);
  const needle = needles.length > 0;
  const found = (fields: Array<string | undefined>) => matches(fields, needles);
  const split =
    wanted.size > 0 ||
    needle ||
    excluded.length > 0 ||
    unwanted.size > 0 ||
    query.agrupamento === 'categoria' ||
    query.agrupamento === 'estabelecimento';
  if (!split) return transactions;

  return transactions.flatMap((tx) => {
    const fields = [
      tx.descricao,
      tx.descricaoOriginal,
      tx.estabelecimento,
      tx.vulgo,
      tx.observacao,
      tx.numeroDocumento,
      ...nomes(tx.contraparteId),
    ];
    if (matches(fields, excluded)) return [];
    const whole = needle && found(fields);
    return fatias(tx)
      .filter(
        (f) =>
          !needle ||
          whole ||
          found([f.parte?.descricao, f.parte?.observacao, ...nomes(f.parte?.contraparteId)])
      )
      .filter(
        (f) =>
          !matches(
            [f.parte?.descricao, f.parte?.observacao, ...nomes(f.parte?.contraparteId)],
            excluded
          )
      )
      .map((f) => ({
        ...tx,
        valor: f.centavos / 100,
        categoriaId: f.categoriaId,
        estabelecimento: exibido(f.contraparteId) ?? f.destino,
      }))
      .filter((unit) => wanted.size === 0 || wanted.has(categoryNameOf(unit)))
      .filter((unit) => !unwanted.has(categoryNameOf(unit)));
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
    if (query.metrica === 'maior' || query.metrica === 'menor') {
      const values = merge(list).map((tx) => tx.valor);
      return values.length ? Math[query.metrica === 'maior' ? 'max' : 'min'](...values) : 0;
    }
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
    ['soma', 'media', 'maior', 'menor'].includes(query.metrica);
  const metricName = {
    soma: 'Total',
    contagem: 'Quantidade',
    media: 'Média',
    saldo_liquido: 'Saldo líquido',
    maior: 'Maior valor',
    menor: 'Menor valor',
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
    ids: [...new Set(filtered.map((tx) => tx.id))],
    lancamentos: [],
    quantidade: countOf(filtered),
  };

  if (query.agrupamento === 'nenhum') {
    // Mesmo quando a pergunta é "quanto" ou "houve?", mostrar quais foram.
    {
      result.lancamentos = merge(filtered)
        .sort((a, b) =>
          query.ordem === 'valor_crescente'
            ? a.valor - b.valor || b.data.localeCompare(a.data)
            : query.ordem === 'valor'
            ? b.valor - a.valor || b.data.localeCompare(a.data)
            : b.data.localeCompare(a.data) || b.valor - a.valor
        )
        .slice(0, query.limite ?? MAX_LIST);
    }
    return result;
  }

  // Todo grupo leva os seus lançamentos: o resumo nunca esconde quais foram.
  const group = (rotulo: string, txs: Transaction[]): ResultRow => ({
    ...measure(query, series, rotulo, txs),
    itens: merge(txs).sort((a, b) => b.data.localeCompare(a.data) || b.valor - a.valor),
  });

  const keyOf: Record<Exclude<AssistantQuery['agrupamento'], 'nenhum'>, (tx: Transaction) => string> =
    {
      categoria: categoryNameOf,
      mes: (tx) => tx.data.slice(0, 7),
      dia: (tx) => tx.data.slice(0, 10),
      tipo: (tx) => (tx.tipo === 'receita' ? 'Receitas' : 'Despesas'),
      estabelecimento: (tx) =>
        (tx.estabelecimento || tx.vulgo || tx.descricao).trim() || 'Sem descrição',
      semana: (tx) => `Semana de ${formatDate(weekStart(tx.data.slice(0, 10)))}`,
      dia_semana: (tx) => DIAS[weekday(tx.data.slice(0, 10))],
      forma_pagamento: (tx) => PAYMENT_METHOD_LABELS[tx.formaPagamento] ?? 'Outros',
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
    result.linhas = keys.map((key) => group(timeLabel(key), groups.get(key) ?? []));
    return result;
  }

  const size = (row: ResultRow) =>
    series.reduce((acc, { chave }) => acc + Math.abs(row[chave] ?? 0), 0);
  let ranked = [...groups]
    .map(([key, txs]) => ({ txs, row: group(key, txs) }))
    .sort((a, b) => size(b.row) - size(a.row) || a.row.rotulo.localeCompare(b.row.rotulo, 'pt-BR'));
  // Semanas e dias da semana seguem o calendário, não o valor.
  if (query.agrupamento === 'semana' || query.agrupamento === 'dia_semana') {
    const order = (key: string) =>
      query.agrupamento === 'dia_semana'
        ? String(DIAS.indexOf(key))
        : key.slice(-10).split('/').reverse().join('');
    ranked.sort((a, b) => order(a.row.rotulo).localeCompare(order(b.row.rotulo)));
  }
  if (query.limite) ranked = ranked.slice(0, query.limite);
  result.linhas = ranked.map((item) => item.row);

  const maxSlices = query.exibicao === 'pizza' ? 8 : query.exibicao === 'barras' ? 15 : Infinity;
  if (ranked.length > maxSlices) {
    const rest = ranked.slice(maxSlices - 1).flatMap((item) => item.txs);
    result.linhas = [
      ...result.linhas.slice(0, maxSlices - 1),
      group('Outros', rest),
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
    semana: 'Por semana',
    dia_semana: 'Por dia da semana',
    forma_pagamento: 'Por forma de pagamento',
  },
  metrica: {
    soma: 'Soma',
    contagem: 'Contagem',
    media: 'Média',
    saldo_liquido: 'Saldo líquido',
    maior: 'Maior valor',
    menor: 'Menor valor',
  },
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
  const termos = [query.texto ?? '', ...query.textos].filter(Boolean);
  if (termos.length) parts.push(['Busca', termos.map((t) => `"${t}"`).join(' ou ')]);
  if (query.valores.length) parts.push(['Valores', query.valores.map(formatCurrency).join(' ou ')]);
  if (query.valorMin !== null) parts.push(['A partir de', formatCurrency(query.valorMin)]);
  if (query.valorMax !== null) parts.push(['Até', formatCurrency(query.valorMax)]);
  if (query.excluirTextos.length) parts.push(['Sem os termos', query.excluirTextos.join(', ')]);
  if (query.excluirCategorias.length) {
    parts.push(['Sem as categorias', query.excluirCategorias.join(', ')]);
  }
  if (query.formasPagamento.length) {
    parts.push(['Pagamento', query.formasPagamento.map((f) => PAYMENT_METHOD_LABELS[f]).join(', ')]);
  }
  if (query.documentos.length) parts.push(['Documento', query.documentos.join(', ')]);
  if (query.diasSemana.length) {
    parts.push(['Dias', query.diasSemana.map((d) => DIAS[d]).join(', ')]);
  }
  parts.push(
    ['Agrupamento', LABELS.agrupamento[query.agrupamento]],
    ['Métrica', LABELS.metrica[query.metrica]],
    ['Exibição', LABELS.exibicao[query.exibicao]]
  );
  if (query.agrupamento === 'nenhum') {
    const ordens = { data: 'Mais recentes', valor: 'Maior valor', valor_crescente: 'Menor valor' };
    parts.push(['Ordem', ordens[query.ordem]]);
  }
  if (query.limite) parts.push(['Limite', String(query.limite)]);
  return parts;
}

/** O dia de hoje é parcial: avisar quando o pedido o envolve. */
export function involvesToday(
  question: string,
  query: AssistantQuery,
  today: string
): boolean {
  if (/\bhoje\b/.test(normalizeText(question))) return true;
  const { dataInicio, dataFim } = query;
  return Boolean(dataInicio && dataInicio <= today && (!dataFim || dataFim >= today));
}
