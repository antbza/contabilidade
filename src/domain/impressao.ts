// Layout de impressão em bobina de 80 mm. Módulo puro: serve à impressora local
// (o agente converte em ESC/POS) e à impressão pelo sistema.
// Tudo sai em letra dupla e negrito, para quem tem baixa visão.
import { PAYMENT_METHOD_LABELS, type Transaction } from '../types/accounting';
import { formatCurrency, formatDate } from '../utils/formatters';
import type { Dia } from './porDia';

/** Cabem 24 caracteres de letra dupla na largura do papel. */
export const COLUNAS = 24;

export interface LinhaImpressa {
  t: string;
  /** Centralizada. */
  c?: boolean;
  /** Negrito. */
  b?: boolean;
  /** Letra dupla na largura e na altura. */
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

/** Texto à esquerda e valor à direita; se não couberem juntos, o valor desce para a linha de baixo. */
export function duasColunas(esquerda: string, direita: string): string[] {
  const nome = limpar(esquerda);
  const valor = limpar(direita);
  if (nome.length + valor.length < COLUNAS) return [nome.padEnd(COLUNAS - valor.length) + valor];
  return [...quebrar(nome), ...quebrar(valor).map((linha) => linha.padStart(COLUNAS))];
}

const TRACO: LinhaImpressa = { t: '-'.repeat(COLUNAS) };
const texto = (t: string, extra: Omit<LinhaImpressa, 't'> = {}) =>
  quebrar(t).map((linha) => ({ t: linha, ...extra }));
const colunas = (esquerda: string, direita: string) =>
  duasColunas(esquerda, direita).map((t) => ({ t }));
const ampliar = (linhas: LinhaImpressa[]): LinhaImpressa[] =>
  linhas.map((linha) => ({ ...linha, b: true, g: true }));
const comSinal = (tx: Transaction, valor: number) =>
  `${tx.tipo === 'receita' ? '+' : '-'} ${formatCurrency(valor)}`;

interface Nomes {
  destino: (id: string | null | undefined) => string;
  categoria: (tx: Transaction) => string;
}

export function reciboImpresso(tx: Transaction, nomes: Nomes): LinhaImpressa[] {
  const observacao = tx.observacao === 'Sincronizado do Bradesco.' ? '' : (tx.observacao ?? '');
  return ampliar([
    ...texto(tx.tipo === 'receita' ? 'RECEBIMENTO' : 'PAGAMENTO', { c: true }),
    ...texto(formatCurrency(tx.valor), { c: true }),
    TRACO,
    ...texto(nomes.destino(tx.contraparteId) || tx.descricao),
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
  ]);
}

export function bobinaImpressa(dia: Dia, nomes: Nomes): LinhaImpressa[] {
  return ampliar([
    ...texto('BOBINA DO DIA', { c: true }),
    ...texto(formatDate(dia.data), { c: true }),
    TRACO,
    ...dia.itens.flatMap((tx, i) => [
      ...(i ? [{ t: '' }] : []),
      ...colunas(nomes.destino(tx.contraparteId) || tx.descricao, comSinal(tx, tx.valor)),
      ...(tx.rateio ?? []).flatMap((p) =>
        colunas(`  > ${nomes.destino(p.contraparteId) || p.descricao || 'Parte'}`, formatCurrency(p.valor))
      ),
    ]),
    TRACO,
    ...colunas('Lançamentos', String(dia.itens.length)),
    ...colunas('RESULTADO DO DIA', formatCurrency(dia.resultado / 100)),
  ]);
}
