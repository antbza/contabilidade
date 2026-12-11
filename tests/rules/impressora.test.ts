import { readFileSync } from 'node:fs';
import { after, before, beforeEach, describe, it } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';

let env: RulesTestEnvironment;
const raiz = 'empresa/principal';

const aparelho = (uid = 'box', provedor = 'password') =>
  env
    .authenticatedContext(uid, { firebase: { sign_in_provider: provedor } } as never)
    .firestore();

const fila = (db = aparelho()) =>
  getDocs(query(collection(db, `${raiz}/impressoes`), where('estado', '==', 'pendente')));

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-contabil',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});
after(() => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, `${raiz}/dispositivos/box`), { ativo: true });
    await setDoc(doc(db, `${raiz}/dispositivos/revogado`), { ativo: false });
    await setDoc(doc(db, `${raiz}/sincronizacao/pedido`), { estado: 'pendente' });
    await setDoc(doc(db, `${raiz}/sincronizacao/saldo`), { valor: 1 });
    await setDoc(doc(db, `${raiz}/impressoes/p1`), { estado: 'pendente', conteudo: '[]', mensagem: '' });
    await setDoc(doc(db, `${raiz}/transactions/t1`), { valor: 1 });
    await setDoc(doc(db, `${raiz}/membros/a@exemplo.test`), { papel: 'administrador', ativo: true });
  });
});

describe('aparelho de impressão', () => {
  const mudar = (estado: string, extra: Record<string, unknown> = {}) =>
    updateDoc(doc(aparelho(), `${raiz}/impressoes/p1`), {
      estado,
      mensagem: '',
      atualizadoEm: serverTimestamp(),
      ...extra,
    });

  it('lê o pedido e atende a fila', async () => {
    await assertSucceeds(getDoc(doc(aparelho(), `${raiz}/sincronizacao/pedido`)));
    await assertSucceeds(fila());
    await assertSucceeds(mudar('imprimindo'));
    await assertSucceeds(mudar('impresso', { conteudo: '' }));
    await assertFails(mudar('pendente'));
  });

  it('não alcança mais nada', async () => {
    const db = aparelho();
    for (const caminho of ['transactions/t1', 'sincronizacao/saldo', 'membros/a@exemplo.test']) {
      await assertFails(getDoc(doc(db, `${raiz}/${caminho}`)));
    }
    await assertFails(setDoc(doc(db, `${raiz}/sincronizacao/pedido`), { estado: 'pendente' }));
    await assertFails(setDoc(doc(db, `${raiz}/impressoes/p2`), { estado: 'pendente' }));
    await assertFails(setDoc(doc(db, `${raiz}/dispositivos/box`), { ativo: true }));
  });

  it('sem autorização, revogado ou com outro provedor, não lê nada', async () => {
    await assertFails(fila(aparelho('intruso')));
    await assertFails(fila(aparelho('revogado')));
    await assertFails(fila(aparelho('box', 'anonymous')));
  });
});
