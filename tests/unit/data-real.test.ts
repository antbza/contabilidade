import assert from 'node:assert/strict';
import { test } from 'node:test';
import { datasParaCorrigir, splitRealDate } from '../../src/domain/descricao';
import type { Transaction } from '../../src/types/accounting';

test('usa a data real do nome e tira do nome', () => {
  assert.deepEqual(splitRealDate('FULANA 05/12', '2026-12-07'), { nome: 'FULANA', data: '2026-12-05' });
  assert.equal(splitRealDate('X 30/12', '2027-01-02').data, '2026-12-30');
  assert.equal(splitRealDate('X 31/02', '2026-03-02').nome, 'X 31/02');
  assert.equal(splitRealDate('PARCELA 01/06', '2026-12-07').nome, 'PARCELA 01/06');
});

test('corrige os antigos uma única vez', () => {
  const tx = { id: 'brd_1', descricao: 'FULANA 05/12', data: '2026-12-07' } as Transaction;
  const [patch] = datasParaCorrigir([tx]);
  assert.equal(patch.dataBanco, '2026-12-07');
  assert.deepEqual(datasParaCorrigir([{ ...tx, ...patch }]), []);
});
