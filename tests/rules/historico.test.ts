import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';

let env: RulesTestEnvironment;
const email = 'leitora@exemplo.test';
const pessoa = () =>
  env
    .authenticatedContext('u1', {
      email,
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' },
    })
    .firestore();

describe('histórico do assistente', () => {
  before(async () => {
    env = await initializeTestEnvironment({
      projectId: 'demo-historico',
      firestore: { rules: readFileSync('firestore.rules', 'utf8') },
    });
    await env.withSecurityRulesDisabled(async (c) => {
      await setDoc(doc(c.firestore(), `empresa/principal/membros/${email}`), {
        email,
        nome: '',
        papel: 'leitor',
        ativo: true,
      });
    });
  });
  after(() => env.cleanup());

  const valor = () => ({ dados: '[]', atualizadoEm: serverTimestamp() });

  it('cada membro acessa somente o próprio', async () => {
    await assertSucceeds(setDoc(doc(pessoa(), 'empresa/principal/assistente/u1'), valor()));
    await assertSucceeds(getDoc(doc(pessoa(), 'empresa/principal/assistente/u1')));
    await assertFails(getDoc(doc(pessoa(), 'empresa/principal/assistente/u2')));
    await assertFails(setDoc(doc(pessoa(), 'empresa/principal/assistente/u2'), valor()));
    await assertFails(
      setDoc(doc(pessoa(), 'empresa/principal/assistente/u1'), { ...valor(), extra: 1 })
    );
  });
});
