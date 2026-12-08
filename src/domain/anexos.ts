// Regras de uso dos comprovantes entre lançamentos e partes de rateio.
import type { DetalhesPagamento, Transaction } from '../types/accounting';
import { idPixNormalizado } from './comprovante';

export interface ComAnexo {
  comprovanteId?: string | null;
  detalhes?: DetalhesPagamento;
}

const itensDe = (tx: Transaction): ComAnexo[] => [tx, ...(tx.rateio ?? [])];

export const comprovantesDe = (tx: Transaction): string[] =>
  itensDe(tx).flatMap((item) => (item.comprovanteId ? [item.comprovanteId] : []));

/**
 * Recusa comprovante repetido (mesmo arquivo ou mesma identificação Pix), dentro do formulário
 * ou em outro lançamento. `ignorar` são o próprio lançamento e o par conciliado.
 */
export function comprovanteRepetido(
  itens: ComAnexo[],
  transactions: Transaction[],
  ignorar: Set<string>
): string | null {
  const arquivos = new Set<string>();
  const ids = new Set<string>();
  for (const tx of transactions) {
    if (ignorar.has(tx.id)) continue;
    for (const item of itensDe(tx)) {
      if (item.comprovanteId) arquivos.add(item.comprovanteId);
      const id = idPixNormalizado(item.detalhes?.identificacao);
      if (id) ids.add(id);
    }
  }
  for (const item of itens) {
    const id = idPixNormalizado(item.detalhes?.identificacao);
    if (item.comprovanteId && arquivos.has(item.comprovanteId)) {
      return 'Este arquivo de comprovante já foi anexado.';
    }
    if (id && ids.has(id)) return `Já existe um comprovante com a identificação ${id}.`;
    if (item.comprovanteId) arquivos.add(item.comprovanteId);
    if (id) ids.add(id);
  }
  return null;
}
