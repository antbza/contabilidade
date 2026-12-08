import type { Transaction } from '../../types/accounting';

export interface SyncRequest {
  inicio: string;
  fim: string;
  solicitante: string;
  estado: 'pendente' | 'executando' | 'concluido' | 'erro' | 'recusado';
  mensagem: string;
  quantidade: number;
  expiraEm: { toMillis(): number };
}

export const isOpen = (r: SyncRequest | null, now = Date.now()) =>
  !!r && (r.estado === 'pendente' || r.estado === 'executando') && r.expiraEm.toMillis() > now;

export const localDay = (daysAgo: number, now = new Date()) => {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Lançamentos do banco ainda pendentes que coincidem com um manual ou de arquivo. */
export function possibleDuplicates(transactions: Transaction[]): number {
  const key = (t: Transaction) => `${t.data}|${t.tipo}|${t.valor.toFixed(2)}`;
  const isBank = (t: Transaction) => t.id.startsWith('brd_');
  const others = new Set(transactions.filter((t) => !isBank(t)).map(key));
  return transactions.filter((t) => isBank(t) && t.status === 'pendente' && others.has(key(t)))
    .length;
}
