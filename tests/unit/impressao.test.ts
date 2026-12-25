import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bobinaGeralImpressa, bobinaImpressa, dividirImpressao, duasColunas, quebrar, reciboImpresso } from '../../src/domain/impressao';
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

test('bobina do filtro: dias em ordem e somatório geral no final', () => {
  const dia = (data: string, ...itens: Transaction[]) => ({ data, itens, resultado: 0 });
  const blocos = bobinaGeralImpressa(
    [
      dia('2026-12-11', tx({ id: 'a', tipo: 'receita', valor: 100 }), tx({ id: 'b', valor: 30 })),
      dia('2026-12-10', tx({ id: 'c', tipo: 'receita', valor: 50 })),
    ],
    nomes,
    (t) => Math.round(t.valor * 100)
  );
  const linhas = blocos.flat();
  const textos = linhas.map((l) => l.t);
  assert.ok(textos.indexOf('10/12/2026') < textos.indexOf('11/12/2026'));
  const total = textos.slice(textos.indexOf('TOTAL GERAL'));
  assert.deepEqual(total.filter((t) => t !== '-'.repeat(24)), [
    'TOTAL GERAL', '3 lançamentos', 'Entradas', 'R$ 150,00', 'Saídas', 'R$ 30,00', 'RESULTADO', 'R$ 120,00',
  ]);
  assert.ok(larguraOk(linhas));
});

test('bobina por semana: só totais por semana, sem lançamentos individuais, e total geral igual', () => {
  const dia = (data: string, ...itens: Transaction[]) => ({ data, itens, resultado: 0 });
  const dias = [
    dia('2026-12-21', tx({ id: 'a', tipo: 'receita', valor: 100 })),
    dia('2026-12-20', tx({ id: 'b', valor: 30 })),
    dia('2026-12-15', tx({ id: 'c', valor: 10 })),
  ];
  const c = (t: Transaction) => Math.round(t.valor * 100);
  const agrupada = bobinaGeralImpressa(dias, nomes, c, true).flat();
  const textos = agrupada.map((l) => l.t);
  assert.equal(textos.filter((t) => t === 'SEMANA').length, 2);
  assert.ok(textos.indexOf('14/12/2026 a 20/12/2026') < textos.indexOf('21/12/2026 a 27/12/2026'));
  assert.equal(textos.filter((t) => t === 'RESULTADO DA SEMANA').length, 2);
  assert.ok(textos.includes('R$ 40,00')); // 1ª semana: 30 + 10 de saída
  assert.ok(!textos.includes('Mercado') && !textos.includes('Venda') && !textos.includes('11/12/2026'));
  assert.ok(larguraOk(agrupada));
  const geral = (l: typeof agrupada) => l.slice(l.findIndex((x) => x.t === 'TOTAL GERAL')).map((x) => x.t);
  assert.deepEqual(geral(agrupada), geral(bobinaGeralImpressa(dias, nomes, c).flat()));
});

test('filtro só de receitas: bobina por semana não tem Saídas', () => {
  const dias = [{ data: '2026-12-21', itens: [tx({ id: 'a', tipo: 'receita', valor: 100 })], resultado: 0 }];
  const textos = bobinaGeralImpressa(dias, nomes, (t) => Math.round(t.valor * 100), true).flat().map((l) => l.t);
  assert.ok(textos.includes('Entradas'));
  assert.ok(!textos.includes('Saídas'));
});

test('bobina grande é dividida sem cortar um dia e sem perder linhas', () => {
  const bloco = (n: number) => Array.from({ length: n }, (_, i) => ({ t: `linha ${i}` }));
  const blocos = [bloco(600), bloco(600), bloco(600), bloco(3000)];
  const partes = dividirImpressao(blocos);
  assert.equal(partes.flat().length, 4800);
  assert.equal(partes[0].length, 1200);
  assert.ok(partes.every((p) => p.length <= 1400 && JSON.stringify(p).length <= 55_000));
});
