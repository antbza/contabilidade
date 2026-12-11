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
const nomes = { destino: () => '' };
const centavos = (t: Transaction) => Math.round(t.valor * 100);
const larguraOk = (linhas: { t: string; s?: string }[]) =>
  linhas.every((l) => l.t.length <= (l.s === 'x' ? 16 : 24));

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

test('recibo: tarja do tipo, valor gigante e nome longo sem estourar', () => {
  const linhas = reciboImpresso(tx({ descricao: 'Fornecedor '.repeat(12) }), nomes);
  assert.ok(larguraOk(linhas));
  assert.deepEqual(linhas[0], { t: 'SAÍDA', i: true });
  assert.deepEqual(linhas[1], { t: 'R$ 45,90', c: true, s: 'x' });
  assert.ok(linhas.some((l) => l.t === 'Para'));
  assert.ok(linhas.every((l) => !/[\u00a0\u2212]/.test(l.t)));
});

test('valor que não cabe em letra gigante usa a letra alta', () => {
  const linhas = reciboImpresso(tx({ valor: 123456789.01 }), nomes);
  assert.equal(linhas[1].s, 'a');
  assert.ok(larguraOk(linhas));
});

test('bobina separa entradas e saídas, e as somas batem com o resultado', () => {
  const itens = [
    tx(),
    tx({ id: 'b', tipo: 'receita', valor: 150, descricao: 'Venda' }),
    tx({ id: 'c', valor: 999, descricao: 'Conciliado' }),
  ];
  const linhas = bobinaImpressa({ data: '2026-12-11', itens, resultado: 10410 }, nomes, (t) =>
    t.id === 'c' ? 0 : centavos(t)
  );
  const ordem = linhas.map((l) => l.t).filter(Boolean);
  assert.ok(larguraOk(linhas));
  assert.ok(ordem.indexOf('ENTRADAS') < ordem.indexOf('Venda'));
  assert.ok(ordem.indexOf('Venda') < ordem.indexOf('SAÍDAS'));
  assert.ok(ordem.indexOf('SAÍDAS') < ordem.indexOf('Mercado'));
  assert.ok(!ordem.includes('Conciliado'));
  assert.equal(ordem.at(-1), 'R$ 104,10');
});
