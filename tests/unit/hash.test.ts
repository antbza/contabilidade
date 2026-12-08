import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildTransactionHash, detectDuplicatesInBatch } from '../../server/parsers/types.ts';
import { isOpen, localDay, possibleDuplicates } from '../../src/components/sync/syncData.ts';

const item = {
  data: '2026-12-05',
  descricao: 'PIX  RECEBIDO - Loja',
  valor: 10,
  tipo: 'receita' as const,
  saldo: null,
};

describe('duplicidade', () => {
  it('usa a mesma fórmula do agente', () => {
    // o mesmo valor está em agent/tests/test_core.py
    assert.equal(buildTransactionHash(item), 'e9a758bf83742c1fc002f842');
  });

  it('itens iguais ficam sinalizados, mas com identificadores distintos', () => {
    const [a, b] = detectDuplicatesInBatch([item, { ...item }], new Set());
    assert.notEqual(a.hashUnico, b.hashUnico);
    assert.deepEqual([a.possivelDuplicata, b.possivelDuplicata], [false, true]);
  });
});

describe('painel de sincronização', () => {
  it('pedido vencido não está aberto e o período usa o calendário local', () => {
    const request = { estado: 'executando', expiraEm: { toMillis: () => 100 } } as never;
    assert.equal(isOpen(request, 101), false);
    assert.equal(isOpen(request, 99), true);
    assert.equal(localDay(1, new Date(2026, 2, 1, 23, 0)), '2026-02-28');
  });

  it('aponta lançamento do banco que coincide com um manual', () => {
    const base = { data: '2026-12-05', tipo: 'receita', valor: 10, status: 'pendente' };
    assert.equal(
      possibleDuplicates([{ ...base, id: 'brd_1' }, { ...base, id: 'mov_1' }] as never),
      1
    );
  });
});
