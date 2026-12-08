import type { Transaction } from '../types/accounting';

// Mesma regra de clean_description do agente (agent/contabil_agent/core.py).
const PREFIXO =
  /^\s*(?:PIX|TRANSF(?:ER[EÊ]NCIA)?|TED|DOC)(?![A-Za-z])[^:]*?[\s-]+(?:REM|REMET|REMETENTE|DES|DEST|DESTINAT[AÁ]RIO)\s*[.:]+\s*/i;

/** Tira "PIX ENVIADO - DES:" e afins; se não sobrar nada, mantém o original. */
export function cleanDescription(text: string): string {
  return text.replace(PREFIXO, '').trim() || text;
}

/**
 * Lançamentos antigos da integração que ainda têm o prefixo. Idempotente: quem já tem o texto
 * original guardado, ou teve a descrição editada à mão, não é tocado.
 */
export function descricoesParaLimpar(
  transactions: Transaction[]
): Array<{ id: string; descricao: string; descricaoOriginal: string }> {
  return transactions.flatMap((tx) => {
    if (!tx.id.startsWith('brd_') || tx.descricaoOriginal) return [];
    if (tx.historicoAlteracoes?.some((entry) => /Descrição/.test(entry.resumo))) return [];
    const descricao = cleanDescription(tx.descricao);
    return descricao === tx.descricao
      ? []
      : [{ id: tx.id, descricao, descricaoOriginal: tx.descricao }];
  });
}
