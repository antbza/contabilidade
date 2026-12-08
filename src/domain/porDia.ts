// Agrupamento da visualização "bobina por dia". Módulo puro.
import type { Transaction } from '../types/accounting';

export interface Dia {
  data: string;
  itens: Transaction[];
  /** Receitas menos despesas, em centavos, de TODOS os lançamentos do dia. */
  resultado: number;
}

/**
 * Recebe a lista já ordenada por data. `visiveis` limita o que é desenhado, mas o resultado de
 * cada dia considera o dia inteiro.
 */
export function porDia(
  lista: Transaction[],
  visiveis: number,
  centavos: (tx: Transaction) => number
): Dia[] {
  const resultado = new Map<string, number>();
  for (const tx of lista) {
    const sinal = tx.tipo === 'receita' ? 1 : -1;
    resultado.set(tx.data, (resultado.get(tx.data) ?? 0) + sinal * centavos(tx));
  }
  const dias = new Map<string, Dia>();
  for (const tx of lista.slice(0, visiveis)) {
    const dia = dias.get(tx.data) ?? { data: tx.data, itens: [], resultado: resultado.get(tx.data) ?? 0 };
    dia.itens.push(tx);
    dias.set(tx.data, dia);
  }
  return [...dias.values()];
}
