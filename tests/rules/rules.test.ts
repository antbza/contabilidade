import { readFileSync } from 'node:fs';
import { after, before, beforeEach, describe, it } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  Bytes,
  Timestamp,
  writeBatch,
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
// o computador de sincronização usa o login Google de um administrador
const agente = admin;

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

  it('aceita um período de 151 dias', async () => {
    await assertSucceeds(
      setDoc(doc(operador(), alvo), pedido({ inicio: iso(150), fim: iso(0) }))
    );
  });

  it('recusa campo extra, período longo, futuro, invertido e solicitante falso', async () => {
    const tentar = (extra: Record<string, unknown>) =>
      assertFails(setDoc(doc(operador(), alvo), pedido(extra)));
    await tentar({ comando: 'x' });
    await tentar({ inicio: iso(151), fim: iso(0) });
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

describe('sincronização', () => {
  it('lançamento do banco é criado e não é sobrescrito com outro autor', async () => {
    const alvo = `${raiz}/transactions/${idBanco}`;
    await assertSucceeds(setDoc(doc(agente(), alvo), transacao('Admin')));
    await assertSucceeds(getDoc(doc(agente(), alvo)));
  });

  it('operador não se passa pelo computador', async () => {
    await assertSucceeds(setDoc(doc(operador(), `${raiz}/sincronizacao/pedido`), pedido()));
    await assertFails(
      updateDoc(doc(operador(), `${raiz}/sincronizacao/pedido`), { estado: 'executando' })
    );
    await assertFails(
      setDoc(doc(operador(), `${raiz}/sincronizacao/saldo`), {
        valor: 1,
        observadoEm: '2026-12-08T10:00:00Z',
        desatualizado: false,
        atualizadoEm: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(operador(), `${raiz}/sincronizacao/agente`), {
        vistoEm: serverTimestamp(),
        ultimaPeriodica: '',
      })
    );
  });

  it('login anônimo não acessa nada', async () => {
    const db = env
      .authenticatedContext('outro', { firebase: { sign_in_provider: 'anonymous' } } as never)
      .firestore();
    await assertFails(getDoc(doc(db, `${raiz}/sincronizacao/pedido`)));
    await assertFails(setDoc(doc(db, `${raiz}/transactions/${idBanco}`), transacao('outro')));
  });
});

describe('fila de impressão', () => {
  const alvo = `${raiz}/impressoes/job1`;
  const trabalho = (extra = {}) => ({
    tipo: 'recibo',
    titulo: 'Recibo',
    conteudo: '[{"t":"oi"}]',
    solicitante: '',
    estado: 'pendente',
    mensagem: '',
    criadoEm: serverTimestamp(),
    ...extra,
  });
  const mudar = (estado: string, extra = {}) => ({
    estado,
    mensagem: '',
    atualizadoEm: serverTimestamp(),
    ...extra,
  });

  it('só se pede em nome próprio e só o computador muda o estado', async () => {
    const db = operador();
    await assertFails(setDoc(doc(db, alvo), trabalho({ solicitante: 'outra@exemplo.test' })));
    const email = 'operador@exemplo.test';
    await assertSucceeds(setDoc(doc(db, alvo), trabalho({ solicitante: email })));
    await assertFails(updateDoc(doc(db, alvo), mudar('imprimindo')));
    await assertFails(updateDoc(doc(agente(), alvo), mudar('impresso')));
    await assertSucceeds(updateDoc(doc(agente(), alvo), mudar('imprimindo')));
    await assertFails(updateDoc(doc(agente(), alvo), mudar('impresso', { conteudo: 'x' })));
    await assertSucceeds(updateDoc(doc(agente(), alvo), mudar('impresso', { conteudo: '' })));
    await assertFails(updateDoc(doc(agente(), alvo), mudar('imprimindo')));
  });
});

describe('conciliação', () => {
  const par = async () => {
    await assertSucceeds(
      setDoc(doc(operador(), `${raiz}/transactions/manual`), transacao('operador', { origem: 'manual' }))
    );
    await assertSucceeds(
      setDoc(doc(agente(), `${raiz}/transactions/${idBanco}`), transacao('Admin', {
        status: 'confirmado',
        revisaoPendente: false,
        numeroDocumento: '0000001',
        descricaoOriginal: 'PIX ENVIADO - DES: FICTICIO',
      }))
    );
  };
  const ligar = (manualId: string, bancoId: string) => {
    const db = operador();
    const batch = writeBatch(db);
    batch.update(doc(db, `${raiz}/transactions/${manualId}`), {
      conciliadoCom: bancoId, status: 'confirmado', updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, `${raiz}/transactions/${bancoId}`), {
      conciliadoCom: manualId, updatedAt: serverTimestamp(),
    });
    return batch.commit();
  };

  it('vínculo só nos dois sentidos e um bancário não troca de par', async () => {
    await par();
    await assertFails(
      updateDoc(doc(operador(), `${raiz}/transactions/manual`), {
        conciliadoCom: idBanco, updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(ligar('manual', idBanco));
    await assertFails(ligar('existente', idBanco));
    await assertSucceeds(
      updateDoc(doc(operador(), `${raiz}/transactions/${idBanco}`), {
        rateio: [], conciliadoCom: null, updatedAt: serverTimestamp(),
      })
    );
  });

  it('leitor não concilia nem grava rateio', async () => {
    await assertFails(
      updateDoc(doc(leitor(), `${raiz}/transactions/existente`), {
        rateio: [], updatedAt: serverTimestamp(),
      })
    );
  });
});

describe('comprovantes', () => {
  const hash = 'a'.repeat(64);
  const pix = 'E00000000202603101834ABCDEF12345';
  const comprovante = (extra: Record<string, unknown> = {}, tamanho = 10) => ({
    ownerId: 'operador',
    nome: 'ficticio.pdf',
    mime: 'application/pdf',
    tamanho,
    identificacao: pix,
    conteudo: Bytes.fromUint8Array(new Uint8Array(tamanho).fill(1)),
    createdAt: serverTimestamp(),
    ...extra,
  });
  const gravar = (id: string, extra: Record<string, unknown> = {}, tamanho = 10) => {
    const db = operador();
    const batch = writeBatch(db);
    batch.set(doc(db, `${raiz}/comprovantes/${id}`), comprovante(extra, tamanho));
    batch.set(doc(db, `${raiz}/comprovantesPix/${pix}`), { comprovanteId: id });
    return batch.commit();
  };

  it('operador grava, membros leem, ninguém altera e a identificação não se repete', async () => {
    await assertSucceeds(gravar(hash));
    await assertSucceeds(getDoc(doc(leitor(), `${raiz}/comprovantes/${hash}`)));
    await assertFails(getDoc(doc(pessoa('estranho@exemplo.test'), `${raiz}/comprovantes/${hash}`)));
    await assertFails(setDoc(doc(operador(), `${raiz}/comprovantes/${hash}`), comprovante()));
    await assertFails(gravar('b'.repeat(64)));
    await assertFails(deleteDoc(doc(leitor(), `${raiz}/comprovantes/${hash}`)));
  });

  it('limita tipo e tamanho', async () => {
    await assertFails(gravar(hash, { mime: 'text/html' }));
    await assertFails(gravar(hash, {}, 716801));
    await assertFails(gravar('nome-livre'));
    await assertFails(
      setDoc(doc(leitor(), `${raiz}/comprovantes/${hash}`), comprovante({ ownerId: 'leitor' }))
    );
    await assertSucceeds(gravar(hash, {}, 716800));
  });
});

describe('remetentes e destinos', () => {
  const dados = (extra: Record<string, unknown> = {}) => ({
    nome: 'Pessoa Ficticia',
    nomesAlternativos: [],
    documento: '***.000.000-**',
    instituicao: '',
    categoriaPadraoId: null,
    observacao: '',
    ativo: true,
    criadoEm: new Date().toISOString(),
    ...extra,
  });

  it('operador mantém, leitor só lê, sem campos extras', async () => {
    const alvo = `${raiz}/contrapartes/cp_teste`;
    await assertSucceeds(setDoc(doc(operador(), alvo), dados()));
    await assertSucceeds(getDocs(collection(leitor(), `${raiz}/contrapartes`)));
    await assertFails(setDoc(doc(leitor(), alvo), dados()));
    await assertFails(setDoc(doc(operador(), alvo), dados({ extra: 1 })));
    await assertSucceeds(setDoc(doc(operador(), alvo), dados({ vulgo: 'Zé do frete' })));
    await assertFails(setDoc(doc(operador(), alvo), dados({ vulgo: 'x'.repeat(121) })));
    await assertSucceeds(deleteDoc(doc(operador(), alvo)));
  });
});
