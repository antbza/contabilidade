import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dailySeries, inMonth, monthKey, monthLabel } from '../../src/utils/currentMonth.ts';

const tx = (data: string, tipo: 'receita' | 'despesa' = 'receita', valor = 10) => ({
  data,
  tipo,
  valor,
});

describe('mês vigente do dashboard', () => {
  it('usa a data local, inclusive nas bordas do mês', () => {
    assert.equal(monthKey(new Date(2026, 11, 31, 23, 59)), '2026-12');
    assert.equal(monthKey(new Date(2027, 0, 1, 0, 0)), '2027-01');
    assert.equal(monthLabel('2026-12'), 'dezembro de 2026');
  });

  it('inclui o primeiro e o último dia e exclui os outros meses e anos', () => {
    const items = ['2026-11-30', '2026-12-01', '2026-12-31', '2027-01-01', '2025-12-10'].map(
      (data) => tx(data)
    );
    assert.deepEqual(
      inMonth(items, '2026-12').map((item) => item.data),
      ['2026-12-01', '2026-12-31']
    );
  });

  it('soma receitas e despesas por dia', () => {
    const series = dailySeries(
      [
        tx('2026-02-01'),
        tx('2026-02-01', 'despesa', 4),
        tx('2026-02-28', 'receita', 7),
        tx('2026-03-01'),
      ],
      '2026-02'
    );
    assert.equal(series.length, 28);
    assert.deepEqual(series[0], { dia: '01', receitas: 10, despesas: 4 });
    assert.deepEqual(series[27], { dia: '28', receitas: 7, despesas: 0 });
  });
});
