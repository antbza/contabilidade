import assert from 'node:assert/strict';
import { test } from 'node:test';
import { porDia } from '../../src/domain/porDia';
import type { Transaction } from '../../src/types/accounting';

const tx = (id: string, data: string, tipo: 'receita' | 'despesa', valor: number) =>
  ({ id, data, tipo, valor }) as Transaction;

test('o resultado do dia considera o dia inteiro, mesmo com a lista cortada', () => {
  const lista = [
    tx('a', '2026-12-07', 'receita', 100),
    tx('b', '2026-12-07', 'despesa', 30),
    tx('c', '2026-12-05', 'despesa', 10),
  ];
  const dias = porDia(lista, 1, (t) => Math.round(t.valor * 100));
  assert.equal(dias.length, 1);
  assert.equal(dias[0].itens.length, 1);
  assert.equal(dias[0].resultado, 7000);
});
