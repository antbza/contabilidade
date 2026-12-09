import assert from 'node:assert/strict';
import { test } from 'node:test';
import { preencherLado } from '../../src/domain/contrapartes';
import { porDia } from '../../src/domain/porDia';
import type { Contraparte, Transaction } from '../../src/types/accounting';

const tx = (id: string, data: string, tipo: 'receita' | 'despesa', valor: number) =>
  ({ id, data, tipo, valor }) as Transaction;

test('preencher o lado não mistura o documento de pessoas diferentes', () => {
  const novo = { nome: 'Beta', documento: '', instituicao: 'Banco B', nomesAlternativos: [] } as unknown as Contraparte;
  const antes = { recebedorNome: 'Alfa', recebedorDocumento: '111', pagadorNome: 'Eu' };
  assert.deepEqual(preencherLado(antes, 'recebedor', novo), {
    recebedorNome: 'Beta',
    recebedorDocumento: '',
    recebedorInstituicao: 'Banco B',
    pagadorNome: 'Eu',
  });
  assert.equal(preencherLado({ recebedorDocumento: '222' }, 'recebedor', novo).recebedorDocumento, '222');
});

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
