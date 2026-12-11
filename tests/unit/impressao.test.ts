import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bobinaImpressa, duasColunas, quebrar, reciboImpresso } from '../../src/domain/impressao';
import type { Transaction } from '../../src/types/accounting';

const tx = (extra: Partial<Transaction> = {}) =>
  ({
    id: 'a',
    tipo: 'despesa',
    data: '2026-12-11',
    valor: 45.9,
    descricao: 'Mercado',
    formaPagamento: 'pix',
    status: 'confirmado',
    ...extra,
  }) as Transaction;
const nomes = { destino: () => '', categoria: () => 'Insumos' };
// Tudo em letra dupla (baixa visão): no máximo 24 colunas.
const larguraOk = (linhas: { t: string; g?: boolean }[]) =>
  linhas.every((l) => l.g && l.t.length <= 24);

test('quebra o texto sem passar da largura, inclusive palavra gigante', () => {
  assert.deepEqual(quebrar('um dois três', 8), ['um dois', 'três']);
  assert.deepEqual(quebrar('a'.repeat(10), 4), ['aaaa', 'aaaa', 'aa']);
});

test('valor fica à direita, na mesma linha ou na de baixo', () => {
  const [linha] = duasColunas('Mercado', 'R$ 45,90');
  assert.equal(linha.length, 24);
  assert.ok(linha.startsWith('Mercado') && linha.endsWith('R$ 45,90'));
  assert.deepEqual(duasColunas('CLIENTE EXEMPLO DA SI', '+ R$ 525,00'), [
    'CLIENTE EXEMPLO DA SI',
    '+ R$ 525,00'.padStart(24),
  ]);
  const longo = duasColunas('Categoria', 'Fornecedores e Insumos Gerais');
  assert.ok(longo.every((l) => l.length <= 24));
});

test('não imprime o aviso de registro interno', () => {
  const linhas = reciboImpresso(tx(), nomes);
  assert.ok(linhas.every((l) => !/Registro interno/.test(l.t)));
});

test('recibo usa o nome longo sem estourar a bobina', () => {
  const linhas = reciboImpresso(tx({ descricao: 'Fornecedor '.repeat(12) }), nomes);
  assert.ok(larguraOk(linhas));
  assert.ok(linhas.some((l) => l.t === 'PAGAMENTO'));
  assert.ok(linhas.every((l) => !/[ −]/.test(l.t)));
});

test('bobina soma o dia e lista todos os lançamentos', () => {
  const itens = [tx(), tx({ id: 'b', tipo: 'receita', valor: 150, descricao: 'Venda' })];
  const linhas = bobinaImpressa({ data: '2026-12-11', itens, resultado: 10410 }, nomes);
  const tudo = linhas.map((l) => l.t).join('\n');
  assert.ok(larguraOk(linhas));
  assert.match(tudo, /Mercado\s+- R\$ 45,90/);
  assert.match(tudo, /Venda\s+\+ R\$ 150,00/);
  assert.match(tudo, /RESULTADO DO DIA\s+R\$ 104,10/);
  assert.ok(!/Registro interno/.test(tudo));
});
