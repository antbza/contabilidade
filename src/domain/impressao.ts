// Layout de impressão em bobina de 80 mm (48 colunas). Módulo puro: serve à impressora local
// (o agente converte em ESC/POS) e à impressão pelo sistema.
import { PAYMENT_METHOD_LABELS, type Transaction } from '../types/accounting';
import { formatCurrency, formatDate } from '../utils/formatters';
import type { Dia } from './porDia';

export const COLUNAS = 48;

export interface LinhaImpressa {
  t: string;
  /** Centralizada. */
  c?: boolean;
  /** Negrito. */
  b?: boolean;
  /** Letra dupla: cabem só metade das colunas. */
  g?: boolean;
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

/** Texto à esquerda e valor à direita; o texto que não couber desce para as linhas de cima. */
export function duasColunas(esquerda: string, direita: string): string[] {
  const valor = limpar(direita);
  const linhas = quebrar(esquerda, COLUNAS - valor.length - 1);
  const ultima = linhas.pop() ?? '';
  return [...linhas, ultima.padEnd(COLUNAS - valor.length) + valor];
}

const TRACO: LinhaImpressa = { t: '-'.repeat(COLUNAS) };
const texto = (t: string, extra: Omit<LinhaImpressa, 't'> = {}) =>
  quebrar(t, extra.g ? COLUNAS / 2 : COLUNAS).map((linha) => ({ t: linha, ...extra }));
const colunas = (esquerda: string, direita: string, extra: Omit<LinhaImpressa, 't'> = {}) =>
  duasColunas(esquerda, direita).map((t) => ({ t, ...extra }));
const comSinal = (tx: Transaction, valor: number) =>
  `${tx.tipo === 'receita' ? '+' : '-'} ${formatCurrency(valor)}`;
const RODAPE: LinhaImpressa[] = [
  TRACO,
  { t: 'Registro interno - não é comprovante bancário', c: true },
];

interface Nomes {
  destino: (id: string | null | undefined) => string;
  categoria: (tx: Transaction) => string;
}

export function reciboImpresso(tx: Transaction, nomes: Nomes): LinhaImpressa[] {
  const observacao = tx.observacao === 'Sincronizado do Bradesco.' ? '' : (tx.observacao ?? '');
  return [
    ...texto(tx.tipo === 'receita' ? 'RECEBIMENTO' : 'PAGAMENTO', { c: true, b: true, g: true }),
    ...texto(formatCurrency(tx.valor), { c: true, b: true, g: true }),
    TRACO,
    ...texto(nomes.destino(tx.contraparteId) || tx.descricao, { b: true }),
    ...colunas('Data', `${formatDate(tx.data)} ${tx.detalhes?.horario ?? ''}`),
    ...colunas('Forma', PAYMENT_METHOD_LABELS[tx.formaPagamento] ?? 'Outros'),
    ...colunas('Categoria', nomes.categoria(tx)),
    ...(tx.numeroDocumento ? colunas('Documento', tx.numeroDocumento) : []),
    ...(tx.status === 'pendente' ? colunas('Situação', 'Pendente') : []),
    ...(observacao ? texto(observacao) : []),
    ...(tx.rateio?.length
      ? [
          TRACO,
          ...tx.rateio.flatMap((p) =>
            colunas(nomes.destino(p.contraparteId) || p.descricao || 'Parte', formatCurrency(p.valor))
          ),
        ]
      : []),
    ...RODAPE,
  ];
}

export function bobinaImpressa(dia: Dia, nomes: Nomes): LinhaImpressa[] {
  return [
    ...texto('BOBINA DO DIA', { c: true, b: true, g: true }),
    ...texto(formatDate(dia.data), { c: true }),
    TRACO,
    ...dia.itens.flatMap((tx) => [
      ...colunas(nomes.destino(tx.contraparteId) || tx.descricao, comSinal(tx, tx.valor)),
      ...(tx.rateio ?? []).flatMap((p) =>
        colunas(`  > ${nomes.destino(p.contraparteId) || p.descricao || 'Parte'}`, formatCurrency(p.valor))
      ),
    ]),
    TRACO,
    ...colunas('Lançamentos', String(dia.itens.length)),
    ...colunas('RESULTADO DO DIA', formatCurrency(dia.resultado / 100), { b: true }),
    ...RODAPE,
  ];
}
