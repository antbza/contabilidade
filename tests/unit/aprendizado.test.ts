import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planejarCategorias } from '../../src/domain/aprendizado';
import type { Category, Transaction } from '../../src/types/accounting';

const categorias = [
  { id: 'forn', nome: 'Fornecedores e Insumos', tipo: 'despesa', ativa: true },
  { id: 'saq', nome: 'Saques', tipo: 'despesa', ativa: true },
  { id: 'rend', nome: 'Rendimentos Financeiros', tipo: 'receita', ativa: true },
] as unknown as Category[];

const tx = (id: string, extra: Partial<Transaction> = {}) =>
  ({ id, tipo: 'despesa', descricao: 'Fulano', contraparteId: 'cp1', categoriaId: null, ...extra }) as Transaction;

test('repete a categoria do mesmo destino quando o histórico é unânime', () => {
  const plano = planejarCategorias([tx('a', { categoriaId: 'forn' }), tx('b')], categorias);
  assert.deepEqual(plano, [{ id: 'b', patch: { categoriaId: 'forn' } }]);
});

test('destino com categorias diferentes não é adivinhado', () => {
  const lista = [tx('a', { categoriaId: 'forn' }), tx('b', { categoriaId: 'saq' }), tx('c')];
  assert.deepEqual(planejarCategorias(lista, categorias), []);
});

test('respeita rateio, categoria removida à mão e o tipo', () => {
  const lista = [
    tx('a', { categoriaId: 'forn' }),
    tx('b', { rateio: [{ id: 'p', descricao: 'x', valor: 1 }] as Transaction['rateio'] }),
    tx('c', { historicoAlteracoes: [{ resumo: 'Categoria alterada' }] as Transaction['historicoAlteracoes'] }),
    tx('d', { tipo: 'receita' }),
  ];
  assert.deepEqual(planejarCategorias(lista, categorias), []);
});

test('regras do extrato valem sem histórico', () => {
  const plano = planejarCategorias(
    [tx('a', { tipo: 'receita', contraparteId: undefined, descricao: 'RENT.INV.FACIL' })],
    categorias
  );
  assert.deepEqual(plano, [{ id: 'a', patch: { categoriaId: 'rend' } }]);
});
