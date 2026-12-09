// Busca por valor nas movimentações. Módulo puro.

/** "1.234,56", "R$ 500", "500.5" → centavos; null se não for número. */
export function lerCentavos(texto: string): number | null {
  const limpo = texto.replace(/R\$|\s/gi, '');
  if (!/^\d[\d.,]*$/.test(limpo)) return null;
  let normal = limpo;
  if (limpo.includes(',')) normal = limpo.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(limpo)) normal = limpo.replace(/\./g, '');
  const numero = Number(normal);
  return Number.isFinite(numero) ? Math.round(numero * 100) : null;
}

export type FiltroValor = { min: number; max: number } | null;

/** Um valor ("500,00") ou uma faixa ("100-200", "100 a 200"). Texto inválido não filtra. */
export function lerFiltroValor(texto: string): FiltroValor {
  const t = texto.trim();
  if (!t) return null;
  const faixa = t.split(/\s*(?:-|\ba\b|até|\.\.)\s*/i);
  if (faixa.length === 2) {
    const [a, b] = [lerCentavos(faixa[0]), lerCentavos(faixa[1])];
    if (a !== null && b !== null) return { min: Math.min(a, b), max: Math.max(a, b) };
  }
  const unico = lerCentavos(t);
  return unico === null ? null : { min: unico, max: unico };
}

/** Bate se o total ou qualquer parte do rateio está no valor ou na faixa. */
export const valorBate = (filtro: FiltroValor, valores: number[]) =>
  !filtro || valores.some((v) => v >= filtro.min && v <= filtro.max);
