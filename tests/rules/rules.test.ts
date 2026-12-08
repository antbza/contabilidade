import { readFileSync } from 'node:fs';
import { after, before, beforeEach, describe, it } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';

let env: RulesTestEnvironment;
const raiz = 'empresa/principal';

const pessoa = (email: string, extra: Record<string, unknown> = {}) =>
  env
    .authenticatedContext(email.split('@')[0], {
      email,
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' },
      ...extra,
    } as never)
    .firestore();

const admin = () => pessoa('Admin@exemplo.test');
const operador = () => pessoa('operador@exemplo.test');
const leitor = () => pessoa('leitor@exemplo.test');
const agente = () =>
  env
    .authenticatedContext('agente1', { firebase: { sign_in_provider: 'anonymous' } } as never)
    .firestore();

const iso = (diasAtras: number) =>
  new Date(Date.now() - diasAtras * 86_400_000).toISOString().slice(0, 10);

const pedido = (extra: Record<string, unknown> = {}) => ({
  inicio: iso(7),
  fim: iso(0),
  solicitante: 'operador@exemplo.test',
  origem: 'manual',
  estado: 'pendente',
  criadoEm: serverTimestamp(),
  expiraEm: Timestamp.fromMillis(Date.now() + 23 * 3_600_000),
  mensagem: '',
  quantidade: 0,
  ...extra,
});

const transacao = (ownerId: string, extra: Record<string, unknown> = {}) => ({
  ownerId,
  data: iso(1),
  descricao: 'PIX RECEBIDO',
  valor: 10.5,
  tipo: 'receita',
  vulgo: '',
  categoriaId: null,
  observacao: '',
  formaPagamento: 'outros',
  contaId: null,
  status: 'pendente',
  origem: 'extrato',
  revisaoPendente: true,
  criadoEm: new Date().toISOString(),
  atualizadoEm: new Date().toISOString(),
  createdAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
  ...extra,
});

const idBanco = 'brd_' + 'a'.repeat(32);

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-contabil',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});
after(() => env.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const [email, papel, ativo] of [
      ['admin@exemplo.test', 'administrador', true],
      ['operador@exemplo.test', 'operador', true],
      ['leitor@exemplo.test', 'leitor', true],
      ['inativo@exemplo.test', 'operador', false],
    ] as const) {
      await setDoc(doc(db, `${raiz}/membros/${email}`), { email, nome: '', papel, ativo });
    }
    await setDoc(doc(db, `${raiz}/agentes/agente1`), { nome: 'PC', ativo: true });
    await setDoc(doc(db, `${raiz}/transactions/existente`), {
      ...transacao('operador'),
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    });
    await setDoc(doc(db, 'users/antigo/transactions/t1'), { ownerId: 'antigo' });
  });
});

describe('acesso de pessoas', () => {
  it('nega quem não é membro, inativo, sem e-mail verificado ou sem Google', async () => {
    const alvo = `${raiz}/transactions/existente`;
    await assertFails(getDoc(doc(pessoa('estranho@exemplo.test'), alvo)));
    await assertFails(getDoc(doc(pessoa('inativo@exemplo.test'), alvo)));
    await assertFails(
      getDoc(doc(pessoa('operador@exemplo.test', { email_verified: false }), alvo))
    );
    await assertFails(
      getDoc(
        doc(
          pessoa('admin@exemplo.test', { firebase: { sign_in_provider: 'password' } }),
          alvo
        )
      )
    );
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), alvo)));
  });

  it('leitor lê e não escreve', async () => {
    await assertSucceeds(getDocs(collection(leitor(), `${raiz}/transactions`)));
    await assertFails(setDoc(doc(leitor(), `${raiz}/transactions/novo`), transacao('leitor')));
    await assertFails(deleteDoc(doc(leitor(), `${raiz}/transactions/existente`)));
    await assertFails(setDoc(doc(leitor(), `${raiz}/sincronizacao/pedido`), pedido()));
  });

  it('operador lança, edita lançamento de outro autor e não gerencia usuários', async () => {
    await assertSucceeds(
      setDoc(doc(operador(), `${raiz}/transactions/novo`), transacao('operador'))
    );
    await assertSucceeds(
      updateDoc(doc(admin(), `${raiz}/transactions/existente`), {
        status: 'confirmado',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(operador(), `${raiz}/membros/novo@exemplo.test`), {
        email: 'novo@exemplo.test',
        nome: '',
        papel: 'administrador',
        ativo: true,
      })
    );
  });

  it('administrador gerencia os outros, nunca a si mesmo', async () => {
    await assertSucceeds(
      setDoc(doc(admin(), `${raiz}/membros/novo@exemplo.test`), {
        email: 'novo@exemplo.test',
        nome: 'Novo',
        papel: 'leitor',
        ativo: true,
      })
    );
    await assertFails(
      updateDoc(doc(admin(), `${raiz}/membros/admin@exemplo.test`), { ativo: false })
    );
    await assertFails(deleteDoc(doc(admin(), `${raiz}/membros/admin@exemplo.test`)));
  });

  it('os dados antigos ficam inacessíveis pelo app', async () => {
    await assertFails(getDoc(doc(admin(), 'users/antigo/transactions/t1')));
  });
});

describe('pedido de sincronização', () => {
  const alvo = `${raiz}/sincronizacao/pedido`;

  it('aceita um pedido válido e recusa um segundo enquanto aberto', async () => {
    await assertSucceeds(setDoc(doc(operador(), alvo), pedido()));
    await assertFails(setDoc(doc(operador(), alvo), pedido()));
  });

  it('recusa campo extra, período longo, futuro, invertido e solicitante falso', async () => {
    const tentar = (extra: Record<string, unknown>) =>
      assertFails(setDoc(doc(operador(), alvo), pedido(extra)));
    await tentar({ comando: 'x' });
    await tentar({ inicio: iso(31), fim: iso(0) });
    await tentar({ fim: iso(-3) });
    await tentar({ inicio: iso(0), fim: iso(2) });
    await tentar({ solicitante: 'admin@exemplo.test' });
    await tentar({ estado: 'executando' });
    await tentar({ expiraEm: Timestamp.fromMillis(Date.now() + 72 * 3_600_000) });
  });

  it('agente segue só as transições permitidas', async () => {
    await assertSucceeds(setDoc(doc(operador(), alvo), pedido()));
    await assertFails(updateDoc(doc(agente(), alvo), { estado: 'concluido' }));
    await assertFails(updateDoc(doc(agente(), alvo), { estado: 'executando', fim: iso(1) }));
    await assertSucceeds(updateDoc(doc(agente(), alvo), { estado: 'executando' }));
    await assertSucceeds(
      updateDoc(doc(agente(), alvo), { estado: 'concluido', quantidade: 3 })
    );
    await assertSucceeds(setDoc(doc(operador(), alvo), pedido()));
  });

  it('um pedido vencido pode ser substituído', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), alvo), {
        ...pedido({ estado: 'executando' }),
        criadoEm: Timestamp.now(),
        expiraEm: Timestamp.fromMillis(Date.now() - 1000),
      });
    });
    await assertSucceeds(setDoc(doc(operador(), alvo), pedido()));
  });

  it('agente cria o pedido periódico', async () => {
    await assertSucceeds(
      setDoc(doc(agente(), alvo), pedido({ origem: 'periodica', solicitante: 'rotina' }))
    );
  });
});

describe('computador de sincronização', () => {
  it('só cria lançamento pendente de extrato com identificador próprio', async () => {
    const alvo = `${raiz}/transactions/${idBanco}`;
    await assertFails(
      setDoc(doc(agente(), alvo), transacao('agente1', { status: 'confirmado' }))
    );
    await assertFails(setDoc(doc(agente(), `${raiz}/transactions/livre`), transacao('agente1')));
    await assertSucceeds(setDoc(doc(agente(), alvo), transacao('agente1')));
    await assertFails(setDoc(doc(agente(), alvo), transacao('agente1', { valor: 99 })));
    await assertFails(deleteDoc(doc(agente(), alvo)));
    await assertSucceeds(getDoc(doc(agente(), alvo)));
    await assertFails(getDoc(doc(agente(), `${raiz}/transactions/existente`)));
  });

  it('não lê outras coleções nem se aprova', async () => {
    await assertFails(getDocs(collection(agente(), `${raiz}/membros`)));
    await assertFails(getDocs(collection(agente(), `${raiz}/transactions`)));
    await assertFails(
      setDoc(doc(agente(), `${raiz}/agentes/agente1`), { nome: 'x', ativo: true })
    );
  });

  it('anônimo não aprovado não acessa nada', async () => {
    const db = env
      .authenticatedContext('outro', { firebase: { sign_in_provider: 'anonymous' } } as never)
      .firestore();
    await assertFails(getDoc(doc(db, `${raiz}/sincronizacao/pedido`)));
    await assertFails(setDoc(doc(db, `${raiz}/transactions/${idBanco}`), transacao('outro')));
  });
});
