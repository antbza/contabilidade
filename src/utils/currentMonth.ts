import { MONTH_NAMES } from './formatters';

/** Mês de `now` no fuso do navegador, no formato AAAA-MM. */
export function monthKey(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/** Ex.: "dezembro de 2026". */
export function monthLabel(key: string): string {
  const [year, month] = key.split('-').map(Number);
  return `${MONTH_NAMES[month - 1].toLowerCase()} de ${year}`;
}

/** Compara o texto AAAA-MM-DD, sem converter para Date (evita troca de dia por fuso). */
export function inMonth<T extends { data: string }>(items: T[], key: string): T[] {
  return items.filter((item) => item.data.startsWith(`${key}-`));
}

/** Um ponto por dia do mês, com receitas e despesas somadas. */
export function dailySeries(
  items: Array<{ data: string; tipo: 'receita' | 'despesa'; valor: number }>,
  key: string
) {
  const [year, month] = key.split('-').map(Number);
  const days = Array.from({ length: new Date(year, month, 0).getDate() }, (_, index) => ({
    dia: String(index + 1).padStart(2, '0'),
    receitas: 0,
    despesas: 0,
  }));
  for (const item of inMonth(items, key)) {
    const bucket = days[Number(item.data.slice(8, 10)) - 1];
    if (bucket) bucket[item.tipo === 'receita' ? 'receitas' : 'despesas'] += item.valor;
  }
  return days;
}
