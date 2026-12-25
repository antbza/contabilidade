import assert from 'node:assert/strict';
import { test } from 'node:test';
import { comVulgos, preencherLado } from '../../src/domain/contrapartes';
import { ehInvestFacil } from '../../src/domain/descricao';
import { inicioDaSemana, porDia, porSemana } from '../../src/domain/porDia';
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

test('cadastro sem vulgo herda o mais usado; o do cadastro prevalece', () => {
  const lista = [{ id: 'p', nome: 'N' }, { id: 'q', nome: 'M', vulgo: 'Meu' }] as Contraparte[];
  const txs = ['Posto', 'Outro', 'Posto'].map(
    (vulgo, i) => ({ id: String(i), data: '2026-01-0' + (i + 1), contraparteId: 'p', vulgo }) as Transaction
  );
  txs.push({ id: 'x', data: '2026-01-01', contraparteId: 'q', vulgo: 'Dele' } as Transaction);
  assert.deepEqual(comVulgos(lista, txs).map((c) => c.vulgo), ['Posto', 'Meu']);
});

test('movimentos do Invest Fácil ficam fora; o resto continua', () => {
  const de = (descricao: string, origem = 'extrato') => ehInvestFacil({ descricao, origem });
  assert.equal(de('RESGATE INVEST FACIL'), true);
  assert.equal(de('RESG.AUTOM.INVEST FACIL* 12/11'), true);
  assert.equal(de('APLIC.INVEST FACIL'), true);
  assert.equal(de('RENTAB.INVEST FACILCRED* 30/11'), false);
  assert.equal(de('PIX ENVIADO - DES: FACIL INVEST'), false);
  assert.equal(de('RESGATE INVEST FACIL', 'manual'), false);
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

test('busca por valor: número, moeda brasileira e faixa', async () => {
  const { lerFiltroValor, valorBate } = await import('../../src/domain/buscaValor');
  assert.deepEqual(lerFiltroValor('500'), { min: 50000, max: 50000 });
  assert.deepEqual(lerFiltroValor('R$ 1.234,56'), { min: 123456, max: 123456 });
  assert.deepEqual(lerFiltroValor('1.500'), { min: 150000, max: 150000 });
  assert.deepEqual(lerFiltroValor('100 a 200,50'), { min: 10000, max: 20050 });
  assert.deepEqual(lerFiltroValor('100-200'), { min: 10000, max: 20000 });
  assert.equal(lerFiltroValor('abc'), null);
  assert.equal(valorBate(lerFiltroValor('500'), [60000, 50000]), true);
  assert.equal(valorBate(lerFiltroValor('500'), [60000]), false);
  assert.equal(valorBate(null, []), true);
});

test('endereço: rota e filtros de ida e volta, ignorando valores inválidos', async () => {
  const r = await import('../../src/utils/rotas');
  assert.equal(r.rotaDoCaminho('/movimentacoes/'), 'movimentacoes');
  assert.equal(r.rotaDoCaminho('/'), 'dashboard');
  assert.equal(r.rotaDoCaminho('/qualquer'), 'dashboard');
  assert.equal(r.caminhoDaRota('dashboard'), '/');
  assert.equal(r.caminhoDaRota('relatorios'), '/relatorios');
  const filtros = r.lerFiltros('?busca=posto&tipo=despesa&valor=100%20a%20200&de=2026-12-01&visao=tabela');
  assert.deepEqual(
    [filtros.busca, filtros.tipo, filtros.valor, filtros.de, filtros.visao],
    ['posto', 'despesa', '100 a 200', '2026-12-01', 'tabela']
  );
  assert.equal(r.lerFiltros('?tipo=x&de=ontem&visao=y').tipo, 'todos');
  assert.equal(r.lerFiltros('?de=ontem').de, '');
  assert.equal(r.escreverFiltros(r.lerFiltros('')), '');
  assert.equal(r.escreverFiltros(r.lerFiltros(r.escreverFiltros(filtros))).length > 0, true);
  assert.deepEqual(r.lerFiltros(r.escreverFiltros(filtros)), filtros);
});

test('semana vai de segunda a domingo e o resultado considera a semana inteira', () => {
  assert.equal(inicioDaSemana('2026-12-14'), '2026-12-14'); // segunda
  assert.equal(inicioDaSemana('2026-12-20'), '2026-12-14'); // domingo
  assert.equal(inicioDaSemana('2026-12-21'), '2026-12-21');
  assert.equal(inicioDaSemana('2026-12-01'), '2026-11-30'); // atravessa o mês
  const lista = [
    tx('a', '2026-12-21', 'receita', 100),
    tx('b', '2026-12-20', 'despesa', 30),
    tx('c', '2026-12-15', 'despesa', 10),
  ];
  const semanas = porSemana(lista, 2, (t) => Math.round(t.valor * 100));
  assert.deepEqual(semanas.map((s) => [s.inicio, s.fim]), [
    ['2026-12-21', '2026-12-27'],
    ['2026-12-14', '2026-12-20'],
  ]);
  assert.equal(semanas[1].dias.length, 1); // 'c' ainda não apareceu na tela
  assert.equal(semanas[1].resultado, -4000); // mas a semana conta com ele
  assert.equal(semanas[1].completa.length, 2);
  assert.deepEqual([semanas[1].entradas, semanas[1].saidas, semanas[1].quantidade], [0, 4000, 2]);
});
