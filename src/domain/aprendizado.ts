// Aprende a categoria com o que já foi classificado. Módulo puro.
// Só preenche o que está sem categoria e nunca contraria o usuário.
import type { Category, Transaction } from '../types/accounting';

/** Regras do próprio extrato, que não dependem de histórico. */
const REGRAS: Array<[RegExp, Transaction['tipo'], string]> = [
  [/\b(TARIFA|TAR\.|CESTA|ANUIDADE)\b/i, 'despesa', 'Despesas Administrativas'],
  [/\bRENT(\.|IMENTO)?\s?INV|\bRENDIMENTO/i, 'receita', 'Rendimentos Financeiros'],
  [/\bSAQUE\b/i, 'despesa', 'Saques'],
];

const chave = (tx: Transaction) => (tx.contraparteId ? `${tx.tipo}|${tx.contraparteId}` : '');

const mexeuNaCategoria = (tx: Transaction) =>
  Boolean(tx.historicoAlteracoes?.some((entry) => /Categoria/i.test(entry.resumo)));

export function planejarCategorias(
  transactions: Transaction[],
  categories: Category[]
): Array<{ id: string; patch: { categoriaId: string } }> {
  const validas = new Map(categories.filter((c) => c.ativa !== false).map((c) => [c.id, c]));
  // Remetente/destino com uma única categoria no histórico; com mais de uma, não há como saber.
  const historico = new Map<string, Set<string>>();
  for (const tx of transactions) {
    const key = chave(tx);
    if (!key || !tx.categoriaId || !validas.has(tx.categoriaId)) continue;
    const usadas = historico.get(key) ?? new Set<string>();
    historico.set(key, usadas.add(tx.categoriaId));
  }
  return transactions.flatMap((tx) => {
    if (tx.categoriaId || tx.rateio?.length || mexeuNaCategoria(tx)) return [];
    const usadas = historico.get(chave(tx));
    let categoriaId = usadas?.size === 1 ? [...usadas][0] : undefined;
    if (!usadas) {
      const texto = tx.descricaoOriginal || tx.descricao;
      const regra = REGRAS.find(([padrao, tipo]) => tipo === tx.tipo && padrao.test(texto));
      categoriaId = regra && categories.find((c) => c.nome === regra[2] && validas.has(c.id))?.id;
    }
    return categoriaId && validas.get(categoriaId)?.tipo === tx.tipo
      ? [{ id: tx.id, patch: { categoriaId } }]
      : [];
  });
}
