// Layout de impressão em bobina de 80 mm. Módulo puro: serve à impressora local
// (o agente converte em ESC/POS) e à impressão pelo sistema.
// Letras grandes e em negrito, para quem tem baixa visão.
import { PAYMENT_METHOD_LABELS, type Transaction } from '../types/accounting';
import { formatCurrency, formatDate } from '../utils/formatters';
import type { Dia } from './porDia';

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

/**
 * Entradas e saídas em grupos. `centavos` é o quanto cada lançamento conta na tela: assim as somas
 * dos grupos sempre batem com o resultado do dia.
 */
export function bobinaImpressa(
  dia: Dia,
  nomes: Nomes,
  centavos: (tx: Transaction) => number
): LinhaImpressa[] {
  let resultado = 0;
  const grupos = (
    [
      ['ENTRADAS', 'receita'],
      ['SAÍDAS', 'despesa'],
    ] as const
  ).flatMap(([titulo, tipo]) => {
    const itens = dia.itens.filter((tx) => tx.tipo === tipo && centavos(tx) !== 0);
    if (!itens.length) return [];
    const soma = itens.reduce((total, tx) => total + centavos(tx), 0);
    resultado += tipo === 'receita' ? soma : -soma;
    return [
      BRANCO,
      { t: titulo, i: true },
      ...itens.flatMap((tx) => [
        ...texto(nomes.destino(tx.contraparteId) || tx.descricao, { s: 'a' }),
        { t: formatCurrency(centavos(tx) / 100).replace(/\s/g, ' '), d: true, s: 'a' as const },
        ...rateio(tx, nomes),
      ]),
      TRACO,
      { t: 'Soma', d: true },
      { t: formatCurrency(soma / 100).replace(/\s/g, ' '), d: true, s: 'a' as const },
    ];
  });
  return [
    { t: 'BOBINA DO DIA', c: true },
    { t: formatDate(dia.data), c: true },
    ...grupos,
    { t: '='.repeat(COLUNAS) },
    { t: 'RESULTADO DO DIA', c: true },
    gigante(formatCurrency(resultado / 100), { c: true }),
  ];
}
