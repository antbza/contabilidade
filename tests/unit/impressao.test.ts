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
const larguraOk = (linhas: { t: string; g?: boolean }[]) =>
  linhas.every((l) => l.t.length <= (l.g ? 24 : 48));

test('quebra o texto sem passar da largura, inclusive palavra gigante', () => {
  assert.deepEqual(quebrar('um dois três', 8), ['um dois', 'três']);
  assert.deepEqual(quebrar('a'.repeat(10), 4), ['aaaa', 'aaaa', 'aa']);
});

test('valor fica alinhado à direita em 48 colunas', () => {
  const [linha] = duasColunas('Mercado', 'R$ 45,90');
  assert.equal(linha.length, 48);
  assert.ok(linha.startsWith('Mercado') && linha.endsWith('R$ 45,90'));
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
});
