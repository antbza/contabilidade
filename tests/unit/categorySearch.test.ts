import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { categoryNameKey, searchCategories } from '../../src/utils/categorySearch.ts';
import type { Category } from '../../src/types/accounting.ts';

const category = (nome: string, extra: Partial<Category> = {}): Category => ({
  id: nome,
  nome,
  tipo: 'despesa',
  codigoContabil: '',
  descricao: '',
  ativa: true,
  criadoEm: '2026-12-01',
  ...extra,
});

const list = [
  category('Alimentação'),
  category('Tarifas Bancárias'),
  category('Antiga', { ativa: false }),
  category('Vendas', { tipo: 'receita' }),
];

describe('busca de categorias', () => {
  it('ignora maiúsculas, acentos e espaços', () => {
    assert.equal(categoryNameKey('  Tarifas  BANCÁRIAS '), 'tarifasbancarias');
    const result = searchCategories(list, 'despesa', 'ALIMENTACAO ');
    assert.equal(result.exact?.nome, 'Alimentação');
    assert.equal(result.newName, null);
  });

  it('oferece criar quando não há nome igual, mesmo com resultados parciais', () => {
    const result = searchCategories(list, 'despesa', '  tarifas ');
    assert.deepEqual(
      result.matches.map((item) => item.nome),
      ['Tarifas Bancárias']
    );
    assert.equal(result.newName, 'tarifas');
  });

  it('separa por tipo e não duplica categoria inativa', () => {
    assert.equal(searchCategories(list, 'despesa', 'Vendas').newName, 'Vendas');
    const inactive = searchCategories(list, 'despesa', 'antiga');
    assert.equal(inactive.newName, null);
    assert.equal(inactive.exact?.ativa, false);
    assert.equal(inactive.matches.length, 0);
  });

  it('texto vazio não cria e sugestões já cadastradas somem', () => {
    const result = searchCategories(list, 'despesa', '   ', ['alimentacao', 'Aluguel', 'ALUGUEL']);
    assert.equal(result.newName, null);
    assert.deepEqual(result.suggestions, ['Aluguel']);
  });
});
