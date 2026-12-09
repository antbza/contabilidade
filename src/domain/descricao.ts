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

/**
 * O banco agrupa o fim de semana no dia útil e deixa a data real no fim do nome ("FULANA 05/12").
 * Mesma regra de split_real_date do agente. Só aceita datas até 10 dias antes da data do banco.
 */
export function splitRealDate(text: string, bankDay: string): { nome: string; data: string } {
  const same = { nome: text, data: bankDay };
  const match = /\s+(\d{2})\/(\d{2})\s*$/.exec(text);
  if (!match || !text.slice(0, match.index).trim()) return same;
  const posted = Date.parse(`${bankDay}T00:00:00Z`);
  const year = Number(bankDay.slice(0, 4));
  for (const candidate of [year, year - 1]) {
    const data = `${candidate}-${match[2]}-${match[1]}`;
    const time = Date.parse(`${data}T00:00:00Z`);
    if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== data) continue;
    const days = (posted - time) / 86_400_000;
    if (days >= 0 && days <= 10) return { nome: text.slice(0, match.index).trim(), data };
  }
  return same;
}

/** Lançamentos da integração já gravados com a data no nome. Idempotente; respeita edições. */
export function datasParaCorrigir(
  transactions: Transaction[]
): Array<{ id: string; descricao: string; data: string; dataBanco: string; descricaoOriginal: string }> {
  return transactions.flatMap((tx) => {
    if (!tx.id.startsWith('brd_') || tx.dataBanco) return [];
    if (tx.historicoAlteracoes?.some((entry) => /Descrição|Data/.test(entry.resumo))) return [];
    const { nome, data } = splitRealDate(tx.descricao, tx.data);
    return nome === tx.descricao
      ? []
      : [
          {
            id: tx.id,
            descricao: nome,
            data,
            dataBanco: tx.data,
            descricaoOriginal: tx.descricaoOriginal || tx.descricao,
          },
        ];
  });
}

/**
 * Vaivém do Invest Fácil (aplicação e resgate): dinheiro da própria conta, que o
 * usuário não considera movimentação da empresa. Fica fora das listas e dos totais, sem apagar.
 * A rentabilidade é receita de verdade e continua aparecendo.
 */
export const ehInvestFacil = (tx: {
  origem?: string;
  descricao: string;
  descricaoOriginal?: string;
}) =>
  tx.origem !== 'manual' &&
  /^\s*(RESGATE|RESG\.?\s*AUTOM\.?|APLIC\.?)\s*INVEST\s*FACIL/i.test(
    tx.descricaoOriginal || tx.descricao
  );
