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

export interface Semana {
  /** Segunda-feira da semana (AAAA-MM-DD). */
  inicio: string;
  /** Domingo da semana (AAAA-MM-DD). */
  fim: string;
  /** Dias com o que a tela já mostrou. */
  dias: Dia[];
  /** Todos os dias da semana no filtro, para imprimir a semana inteira. */
  completa: Dia[];
  /** Receitas menos despesas da semana inteira, em centavos. */
  resultado: number;
  /** Entradas e saídas da semana inteira, em centavos, e quantos lançamentos contam. */
  entradas: number;
  saidas: number;
  quantidade: number;
}

const somarDias = (data: string, dias: number) => {
  const d = new Date(`${data}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
};

/** Segunda-feira da semana que contém a data. */
export function inicioDaSemana(data: string): string {
  const diaDaSemana = new Date(`${data}T00:00:00Z`).getUTCDay(); // 0 = domingo
  return somarDias(data, -((diaDaSemana + 6) % 7));
}

/** Junta dias seguidos da mesma semana (segunda a domingo), mantendo a ordem recebida. */
export function agruparSemanas(dias: Dia[]): { inicio: string; fim: string; dias: Dia[] }[] {
  const semanas = new Map<string, Dia[]>();
  for (const dia of dias) {
    const inicio = inicioDaSemana(dia.data);
    semanas.set(inicio, [...(semanas.get(inicio) ?? []), dia]);
  }
  return [...semanas].map(([inicio, lista]) => ({ inicio, fim: somarDias(inicio, 6), dias: lista }));
}

/** Como `porDia`, mas em semanas. Só os `visiveis` primeiros lançamentos aparecem em `dias`. */
export function porSemana(
  lista: Transaction[],
  visiveis: number,
  centavos: (tx: Transaction) => number
): Semana[] {
  const mostrados = new Set(lista.slice(0, visiveis).map((tx) => tx.id));
  return agruparSemanas(porDia(lista, lista.length, centavos)).flatMap((semana) => {
    const dias = semana.dias
      .map((dia) => ({ ...dia, itens: dia.itens.filter((tx) => mostrados.has(tx.id)) }))
      .filter((dia) => dia.itens.length);
    if (!dias.length) return [];
    const contados = semana.dias.flatMap((dia) => dia.itens).filter((tx) => centavos(tx) !== 0);
    const soma = (tipo: Transaction['tipo']) =>
      contados.filter((tx) => tx.tipo === tipo).reduce((total, tx) => total + centavos(tx), 0);
    const entradas = soma('receita');
    const saidas = soma('despesa');
    return [
      {
        ...semana,
        dias,
        completa: semana.dias,
        resultado: entradas - saidas,
        entradas,
        saidas,
        quantidade: contados.length,
      },
    ];
  });
}
