// Divisão de um lançamento em vários destinos. Contas em centavos inteiros.
import type { RateioParte, Transaction } from '../types/accounting';

export const MAX_PARTES = 50;

export const centavos = (valor: number) => Math.round(valor * 100);

export const somaCentavos = (partes: Array<{ valor: number }> = []) =>
  partes.reduce((total, parte) => total + centavos(parte.valor || 0), 0);

/** Valor ainda não detalhado, em centavos (negativo quando as partes excedem o total). */
export const restanteCentavos = (valor: number, partes?: Array<{ valor: number }>) =>
  centavos(valor) - somaCentavos(partes);

export function validarRateio(valor: number, partes: RateioParte[] = []): string | null {
  if (partes.length > MAX_PARTES) return `O rateio aceita no máximo ${MAX_PARTES} partes.`;
  if (partes.some((p) => !Number.isFinite(p.valor) || centavos(p.valor) <= 0)) {
    return 'Cada parte do rateio precisa de um valor maior que R$ 0,00.';
  }
  if (partes.some((p) => !p.descricao.trim())) {
    return 'Informe o destino (descrição) de cada parte do rateio.';
  }
  const excesso = -restanteCentavos(valor, partes);
  if (excesso > 0) {
    return `As partes do rateio excedem o valor do lançamento em R$ ${(excesso / 100)
      .toFixed(2)
      .replace('.', ',')}.`;
  }
  return null;
}

export interface Fatia {
  categoriaId: string | null;
  contraparteId: string | null;
  centavos: number;
  /** Texto do destino quando não há contraparte cadastrada. */
  destino: string;
  /** null: restante não detalhado (ou lançamento sem rateio). */
  parte: RateioParte | null;
}

/**
 * Como o valor se distribui por categoria/destino. A soma é sempre o valor do lançamento:
 * um rateio inconsistente (partes acima do total) é ignorado.
 */
export function fatias(tx: Transaction): Fatia[] {
  const inteiro: Fatia = {
    categoriaId: tx.categoriaId,
    contraparteId: tx.contraparteId ?? null,
    centavos: centavos(tx.valor),
    destino: (tx.estabelecimento || tx.vulgo || tx.descricao || '').trim() || 'Sem descrição',
    parte: null,
  };
  const partes = tx.rateio ?? [];
  const resto = restanteCentavos(tx.valor, partes);
  if (partes.length === 0 || resto < 0) return [inteiro];
  const detalhadas: Fatia[] = partes.map((parte) => ({
    categoriaId: parte.categoriaId,
    contraparteId: parte.contraparteId ?? null,
    centavos: centavos(parte.valor),
    destino: parte.descricao.trim() || 'Sem descrição',
    parte,
  }));
  return resto > 0 ? [...detalhadas, { ...inteiro, centavos: resto }] : detalhadas;
}

export interface LinhaGrupo<T> {
  chave: T;
  tipo: Transaction['tipo'];
  total: number;
  lancamentos: number;
}

/** Soma por grupo e por tipo, usando as fatias; cada lançamento conta uma vez por grupo. */
export function agrupar(
  transactions: Transaction[],
  chaveDe: (fatia: Fatia, tx: Transaction) => string
): LinhaGrupo<string>[] {
  const grupos = new Map<string, { chave: string; tipo: Transaction['tipo']; cents: number; ids: Set<string> }>();
  for (const tx of transactions) {
    for (const fatia of fatias(tx)) {
      const chave = chaveDe(fatia, tx);
      const id = `${tx.tipo} ${chave}`;
      const grupo = grupos.get(id) ?? { chave, tipo: tx.tipo, cents: 0, ids: new Set<string>() };
      grupo.cents += fatia.centavos;
      grupo.ids.add(tx.id);
      grupos.set(id, grupo);
    }
  }
  return [...grupos.values()]
    .map(({ chave, tipo, cents, ids }) => ({ chave, tipo, total: cents / 100, lancamentos: ids.size }))
    .sort((a, b) => b.total - a.total);
}
