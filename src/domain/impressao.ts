// Layout de impressão em bobina de 80 mm. Módulo puro: serve à impressora local
// (o agente converte em ESC/POS) e à impressão pelo sistema.
// Letras grandes e em negrito, para quem tem baixa visão.
import { PAYMENT_METHOD_LABELS, type Transaction } from '../types/accounting';
import { formatCurrency, formatDate } from '../utils/formatters';
import { agruparSemanas, type Dia } from './porDia';

/** Cabem 24 caracteres de letra dupla na largura do papel. */
export const COLUNAS = 24;

/** Colunas da letra gigante. */
export const COLUNAS_GIGANTE = 16;

export interface LinhaImpressa {
  t: string;
  /** Centralizada. */
  c?: boolean;
  /** Alinhada à direita. */
  d?: boolean;
  /** Tarja preta de ponta a ponta. */
  i?: boolean;
  /** Tamanho: sem ele, letra dupla; 'a' mais alta; 'x' gigante. */
  s?: 'a' | 'x';
}

/** Troca o que a impressora não tem (espaço não separável, travessões, aspas curvas). */
const limpar = (texto: string) =>
  texto
    .replace(/\s+/g, ' ')
    .replace(/[−–—]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .trim();

export function quebrar(texto: string, largura: number = COLUNAS): string[] {
  const linhas: string[] = [];
  let atual = '';
  for (const palavra of limpar(texto).split(' ')) {
    let resto = palavra;
    if (atual && atual.length + 1 + resto.length <= largura) {
      atual += ` ${resto}`;
      continue;
    }
    if (atual) linhas.push(atual);
    while (resto.length > largura) {
      linhas.push(resto.slice(0, largura));
      resto = resto.slice(largura);
    }
    atual = resto;
  }
  if (atual) linhas.push(atual);
  return linhas;
}

/** Texto à esquerda e valor à direita; se não couberem juntos, o valor desce para a linha de baixo. */
export function duasColunas(esquerda: string, direita: string): string[] {
  const nome = limpar(esquerda);
  const valor = limpar(direita);
  if (nome.length + valor.length < COLUNAS) return [nome.padEnd(COLUNAS - valor.length) + valor];
  return [...quebrar(nome), ...quebrar(valor).map((linha) => linha.padStart(COLUNAS))];
}

type Estilo = Omit<LinhaImpressa, 't'>;

const TRACO: LinhaImpressa = { t: '-'.repeat(COLUNAS) };
const BRANCO: LinhaImpressa = { t: '' };
const texto = (t: string, estilo: Estilo = {}): LinhaImpressa[] =>
  quebrar(t).map((linha) => ({ t: linha, ...estilo }));
/** Valor em letra gigante; se não couber nas 16 colunas, sai na letra alta. */
const gigante = (valor: string, estilo: Estilo = {}): LinhaImpressa => {
  const t = limpar(valor);
  return { t, ...estilo, s: t.length <= COLUNAS_GIGANTE ? 'x' : 'a' };
};
const rateio = (tx: Transaction, nomes: Nomes): LinhaImpressa[] =>
  (tx.rateio ?? []).flatMap((p) =>
    duasColunas(
      `> ${nomes.destino(p.contraparteId) || p.descricao || 'Parte'}`,
      formatCurrency(p.valor)
    ).map((t) => ({ t }))
  );

interface Nomes {
  destino: (id: string | null | undefined) => string;
}

export function reciboImpresso(tx: Transaction, nomes: Nomes): LinhaImpressa[] {
  const entrada = tx.tipo === 'receita';
  const observacao = tx.observacao === 'Sincronizado do Bradesco.' ? '' : (tx.observacao ?? '');
  const horario = tx.detalhes?.horario;
  return [
    { t: entrada ? 'ENTRADA' : 'SAÍDA', i: true },
    gigante(formatCurrency(tx.valor), { c: true }),
    TRACO,
    { t: entrada ? 'De' : 'Para' },
    ...texto(nomes.destino(tx.contraparteId) || tx.descricao, { s: 'a' }),
    ...(tx.rateio?.length ? [TRACO, ...rateio(tx, nomes)] : []),
    BRANCO,
    { t: `${formatDate(tx.data)}${horario ? ` às ${horario}` : ''}`.slice(0, COLUNAS), c: true },
    ...texto(PAYMENT_METHOD_LABELS[tx.formaPagamento] ?? 'Outros', { c: true }),
    ...(tx.status === 'pendente' ? texto('PENDENTE', { c: true }) : []),
    ...(observacao ? texto(observacao) : []),
  ];
}

const dinheiro = (cents: number) => formatCurrency(cents / 100).replace(/\s/g, ' ');

/**
 * Entradas e saídas do dia em grupos. `centavos` é o quanto cada lançamento conta na tela: assim as
 * somas dos grupos sempre batem com o resultado.
 */
function gruposDoDia(dia: Dia, nomes: Nomes, centavos: (tx: Transaction) => number) {
  let entradas = 0;
  let saidas = 0;
  let quantidade = 0;
  const linhas = (
    [
      ['ENTRADAS', 'receita'],
      ['SAÍDAS', 'despesa'],
    ] as const
  ).flatMap(([titulo, tipo]) => {
    const itens = dia.itens.filter((tx) => tx.tipo === tipo && centavos(tx) !== 0);
    if (!itens.length) return [];
    const soma = itens.reduce((total, tx) => total + centavos(tx), 0);
    if (tipo === 'receita') entradas += soma;
    else saidas += soma;
    quantidade += itens.length;
    return [
      BRANCO,
      { t: titulo, i: true },
      ...itens.flatMap((tx) => [
        ...texto(nomes.destino(tx.contraparteId) || tx.descricao, { s: 'a' }),
        { t: dinheiro(centavos(tx)), d: true, s: 'a' as const },
        ...rateio(tx, nomes),
      ]),
      TRACO,
      { t: 'Soma', d: true },
      { t: dinheiro(soma), d: true, s: 'a' as const },
    ];
  });
  return { linhas, entradas, saidas, quantidade };
}

export function bobinaImpressa(
  dia: Dia,
  nomes: Nomes,
  centavos: (tx: Transaction) => number
): LinhaImpressa[] {
  const grupos = gruposDoDia(dia, nomes, centavos);
  return [
    { t: 'BOBINA DO DIA', c: true },
    { t: formatDate(dia.data), c: true },
    ...grupos.linhas,
    { t: '='.repeat(COLUNAS) },
    { t: 'RESULTADO DO DIA', c: true },
    gigante(dinheiro(grupos.entradas - grupos.saidas), { c: true }),
  ];
}

/** Linhas de entradas e saídas; a que não tem valor (filtro só de receitas ou só de despesas) some. */
const totais = (entradas: number, saidas: number): LinhaImpressa[] => [
  ...(entradas ? [{ t: 'Entradas' }, { t: dinheiro(entradas), d: true, s: 'a' as const }] : []),
  ...(saidas ? [{ t: 'Saídas' }, { t: dinheiro(saidas), d: true, s: 'a' as const }] : []),
];

/**
 * Todos os dias do filtro, do mais antigo ao mais novo, com o somatório no final. Devolve um bloco
 * por dia (mais o cabeçalho e o total), para que uma bobina grande possa ser dividida entre eles.
 * Com `porSemana`, os dias vêm agrupados de segunda a domingo, cada semana com o seu resultado.
 */
export function bobinaGeralImpressa(
  dias: Dia[],
  nomes: Nomes,
  centavos: (tx: Transaction) => number,
  porSemana = false
): LinhaImpressa[][] {
  let entradas = 0;
  let saidas = 0;
  let quantidade = 0;
  const ordenados = [...dias].sort((a, b) => a.data.localeCompare(b.data));

  const blocosDosDias = (lista: Dia[]) => {
    const soma = { entradas: 0, saidas: 0, quantidade: 0 };
    const blocos = lista.flatMap((dia) => {
      const grupos = gruposDoDia(dia, nomes, centavos);
      if (!grupos.quantidade) return [];
      soma.entradas += grupos.entradas;
      soma.saidas += grupos.saidas;
      soma.quantidade += grupos.quantidade;
      return [
        [
          BRANCO,
          { t: '='.repeat(COLUNAS) },
          { t: formatDate(dia.data), c: true },
          ...grupos.linhas,
          { t: 'Resultado do dia', d: true },
          { t: dinheiro(grupos.entradas - grupos.saidas), d: true, s: 'a' as const },
        ],
      ];
    });
    entradas += soma.entradas;
    saidas += soma.saidas;
    quantidade += soma.quantidade;
    return { blocos, ...soma };
  };

  const blocos: LinhaImpressa[][] = porSemana
    ? agruparSemanas(ordenados).flatMap((semana) => {
        const { blocos: dosDias, ...soma } = blocosDosDias(semana.dias);
        if (!dosDias.length) return [];
        const cabecalho: LinhaImpressa[] = [
          BRANCO,
          { t: 'SEMANA', i: true },
          ...texto(`${formatDate(semana.inicio)} a ${formatDate(semana.fim)}`, { c: true }),
        ];
        // Agrupado por semana, só os totais: nenhum lançamento individual.
        return [
          [
            ...cabecalho,
            { t: `${soma.quantidade} lançamentos`, c: true },
            ...totais(soma.entradas, soma.saidas),
            TRACO,
            { t: 'RESULTADO DA SEMANA', c: true },
            gigante(dinheiro(soma.entradas - soma.saidas), { c: true }),
          ],
        ];
      })
    : blocosDosDias(ordenados).blocos;

  const primeiro = ordenados[0]?.data;
  const ultimo = ordenados[ordenados.length - 1]?.data;
  return [
    [
      { t: 'BOBINA', c: true },
      ...(primeiro
        ? texto(
            primeiro === ultimo ? formatDate(primeiro) : `${formatDate(primeiro)} a ${formatDate(ultimo)}`,
            { c: true }
          )
        : []),
    ],
    ...blocos,
    [
      BRANCO,
      { t: '='.repeat(COLUNAS) },
      { t: 'TOTAL GERAL', i: true },
      { t: `${quantidade} lançamentos`, c: true },
      ...totais(entradas, saidas),
      TRACO,
      { t: 'RESULTADO', c: true },
      gigante(dinheiro(entradas - saidas), { c: true }),
    ],
  ];
}

/** Limites de um pedido de impressão (linhas no aparelho, caracteres nas regras), com folga. */
const MAX_LINHAS = 1400;
const MAX_CARACTERES = 55_000;

/** Junta os blocos em quantas partes forem precisas, sem cortar um dia se ele couber inteiro. */
export function dividirImpressao(blocos: LinhaImpressa[][]): LinhaImpressa[][] {
  const tamanho = (linhas: LinhaImpressa[]) => JSON.stringify(linhas).length;
  const cabe = (linhas: LinhaImpressa[]) =>
    linhas.length <= MAX_LINHAS && tamanho(linhas) <= MAX_CARACTERES;
  const partes: LinhaImpressa[][] = [];
  let atual: LinhaImpressa[] = [];
  const fechar = () => {
    if (atual.length) partes.push(atual);
    atual = [];
  };
  for (const bloco of blocos) {
    if (cabe([...atual, ...bloco])) {
      atual = [...atual, ...bloco];
      continue;
    }
    fechar();
    if (cabe(bloco)) {
      atual = bloco;
      continue;
    }
    for (const linha of bloco) {
      if (!cabe([...atual, linha])) fechar();
      atual.push(linha);
    }
  }
  fechar();
  return partes;
}
