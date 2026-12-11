// O agente monta o recibo automático com as mesmas linhas do app: o arquivo é comparado nos dois lados.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { reciboImpresso } from '../../src/domain/impressao';

test('recibo automático igual ao do app', () => {
  for (const caso of JSON.parse(readFileSync('tests/unit/fixtures/recibo.json', 'utf8'))) {
    assert.deepEqual(reciboImpresso(caso.tx, { destino: () => '' }), caso.linhas);
  }
});
