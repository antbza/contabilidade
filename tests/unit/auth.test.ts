import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { createApiRouter } from '../../server.ts';
import type { AuthDeps } from '../../server/auth.ts';

const deps: AuthDeps = {
  async verificarToken(token) {
    if (token === 'ruim') throw new Error('inválido');
    return { uid: token, email: `${token}@exemplo.test` };
  },
  async papelDoMembro({ uid }) {
    if (uid === 'falha') throw new Error('fora do ar');
    return ({ op: 'operador', leitor: 'leitor', muito: 'operador' } as Record<string, string>)[uid] ?? null;
  },
};

let base = '';
let fechar: () => void;

before(async () => {
  const app = express();
  app.use('/api', createApiRouter(deps, { limitePorMinuto: 3 }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  fechar = () => server.close();
});
after(() => fechar());

const classificar = (token?: string) =>
  fetch(`${base}/statements/classify`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ transactions: [] }),
  });

describe('rotas /api', () => {
  it('sem token ou com token inválido: 401', async () => {
    assert.equal((await classificar()).status, 401);
    assert.equal((await classificar('ruim')).status, 401);
    const envio = await fetch(`${base}/statements/extract`, { method: 'POST' });
    assert.equal(envio.status, 401);
  });

  it('não membro e leitor: 403; falha de consulta: 503', async () => {
    assert.equal((await classificar('estranho')).status, 403);
    assert.equal((await classificar('leitor')).status, 403);
    assert.equal((await classificar('falha')).status, 503);
  });

  it('operador chega à rota (400 pela lista vazia)', async () => {
    assert.equal((await classificar('op')).status, 400);
  });

  it('limita requisições por usuário', async () => {
    const codigos = [];
    for (let i = 0; i < 4; i += 1) codigos.push((await classificar('muito')).status);
    assert.deepEqual(codigos, [400, 400, 400, 429]);
  });

  it('health continua público e não revela configuração', async () => {
    const corpo = await (await fetch(`${base}/health`)).json();
    assert.deepEqual(corpo, { ok: true });
  });
});
