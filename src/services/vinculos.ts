// Gravações atômicas de conciliação, comprovantes e contrapartes.
import {
  Bytes,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  runTransaction,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import type { ComprovanteMime } from '../domain/comprovante';
import { idPixNormalizado } from '../domain/comprovante';
import {
  aplicarVinculo,
  compativeis,
  desfazerVinculo,
} from '../domain/conciliacao';
import type { Contraparte, Transaction } from '../types/accounting';
import { buildTransactionUpdate, mapTransactionDoc } from './database';

const RAIZ = 'empresa/principal';
const txRef = (id: string) => doc(db, `${RAIZ}/transactions`, id);

export interface Alteracao {
  id: string;
  patch: Partial<Transaction>;
}

function comHistorico(tx: Transaction, patch: Partial<Transaction>, resumo: string, email?: string) {
  return {
    ...patch,
    historicoAlteracoes: [
      ...(tx.historicoAlteracoes ?? []),
      {
        alteradoEm: new Date().toISOString(),
        acao: 'edicao' as const,
        resumo,
        ...(email ? { usuarioEmail: email } : {}),
      },
    ].slice(-30),
  };
}

/** Relê os dois lados na transação: um bancário nunca fica com dois manuais. */
export async function vincular(
  manualId: string,
  bancoId: string,
  automatico: boolean,
  email?: string
): Promise<Alteracao[]> {
  return runTransaction(db, async (t) => {
    const [m, b] = [await t.get(txRef(manualId)), await t.get(txRef(bancoId))];
    if (!m.exists() || !b.exists()) throw new Error('Lançamento não encontrado.');
    const manual = mapTransactionDoc(m.id, m.data());
    const banco = mapTransactionDoc(b.id, b.data());
    for (const [lado, outro] of [[manual, banco], [banco, manual]]) {
      if (!lado.conciliadoCom || lado.conciliadoCom === outro.id) continue;
      const par = await t.get(txRef(lado.conciliadoCom));
      if (par.exists() && par.data().conciliadoCom === lado.id) {
        throw new Error('Um dos lançamentos já está conciliado com outro.');
      }
    }
    if (
      automatico &&
      (manual.status !== 'pendente' || manual.conciliacaoDesfeita || !compativeis(manual, banco))
    ) {
      throw new Error('O lançamento mudou e não pode mais ser conciliado sozinho.');
    }
    const patches = aplicarVinculo(manual, banco);
    const alteracoes = [
      {
        id: manualId,
        patch: comHistorico(
          manual,
          patches.manual,
          automatico ? 'Conciliado automaticamente com o banco.' : 'Conciliado com o banco.',
          email
        ),
      },
      {
        id: bancoId,
        patch: comHistorico(banco, patches.banco, 'Conciliado com lançamento manual.', email),
      },
    ];
    for (const { id, patch } of alteracoes) t.update(txRef(id), buildTransactionUpdate(patch));
    return alteracoes;
  });
}

/**
 * Desfaz o vínculo de `id` (qualquer lado); com `excluir`, também apaga o lançamento, na mesma
 * gravação. Devolve o que mudou no que permaneceu.
 */
export async function desvincular(id: string, excluir: boolean, email?: string): Promise<Alteracao[]> {
  return runTransaction(db, async (t) => {
    const snap = await t.get(txRef(id));
    if (!snap.exists()) return [];
    const tx = mapTransactionDoc(snap.id, snap.data());
    let par: Transaction | undefined;
    if (tx.conciliadoCom) {
      const other = await t.get(txRef(tx.conciliadoCom));
      if (other.exists() && other.data().conciliadoCom === id) {
        par = mapTransactionDoc(other.id, other.data());
      }
    }
    const manual = tx.origem === 'manual' ? tx : par;
    const banco = tx.origem === 'manual' ? par : tx;
    // Excluir o bancário não é "desfazer": o manual pode se conciliar de novo.
    const patches = desfazerVinculo(manual, banco, !(excluir && tx.origem !== 'manual'));
    const alteracoes: Alteracao[] = [];
    for (const [lado, patch] of [[manual, patches.manual], [banco, patches.banco]] as const) {
      if (!lado || !patch || (excluir && lado.id === id)) continue;
      alteracoes.push({
        id: lado.id,
        patch: comHistorico(lado, patch, 'Conciliação desfeita.', email),
      });
    }
    for (const a of alteracoes) t.update(txRef(a.id), buildTransactionUpdate(a.patch));
    if (excluir) t.delete(txRef(id));
    return alteracoes;
  });
}

export async function aplicarAlteracoes(alteracoes: Alteracao[]): Promise<void> {
  for (let i = 0; i < alteracoes.length; i += 400) {
    const batch = writeBatch(db);
    for (const { id, patch } of alteracoes.slice(i, i + 400)) {
      batch.update(txRef(id), buildTransactionUpdate(patch));
    }
    await batch.commit();
  }
}

// ---- Comprovantes ----

export interface Anexo {
  hash: string;
  nome: string;
  mime: ComprovanteMime;
  bytes: Uint8Array;
}

const comprovanteRef = (id: string) => doc(db, `${RAIZ}/comprovantes`, id);
const pixRef = (id: string) => doc(db, `${RAIZ}/comprovantesPix`, id);

/** `emUso` são os comprovantes citados por algum lançamento; o que sobrou pode ser refeito. */
export async function salvarComprovante(
  anexo: Anexo,
  identificacao: string | undefined,
  uid: string,
  emUso: Set<string>
): Promise<void> {
  if ((await getDoc(comprovanteRef(anexo.hash))).exists()) return;
  const idPix = idPixNormalizado(identificacao);
  const chave = idPix.length >= 10 ? idPix : '';
  if (chave) {
    const indice = await getDoc(pixRef(chave));
    if (indice.exists()) {
      const anterior = String(indice.data().comprovanteId);
      if (emUso.has(anterior)) {
        throw new Error(`Já existe um comprovante com a identificação ${chave}.`);
      }
      await apagarComprovante(anterior);
      await deleteDoc(pixRef(chave));
    }
  }
  const batch = writeBatch(db);
  batch.set(comprovanteRef(anexo.hash), {
    ownerId: uid,
    nome: anexo.nome.slice(0, 160) || 'comprovante',
    mime: anexo.mime,
    tamanho: anexo.bytes.length,
    identificacao: chave,
    conteudo: Bytes.fromUint8Array(anexo.bytes),
    createdAt: serverTimestamp(),
  });
  if (chave) batch.set(pixRef(chave), { comprovanteId: anexo.hash });
  await batch.commit();
}

export async function apagarComprovante(id: string): Promise<void> {
  const snap = await getDoc(comprovanteRef(id));
  if (!snap.exists()) return;
  const batch = writeBatch(db);
  batch.delete(comprovanteRef(id));
  const chave = String(snap.data().identificacao || '');
  if (chave) batch.delete(pixRef(chave));
  await batch.commit();
}

/** Somente download: o conteúdo nunca é renderizado como página. */
export async function baixarComprovante(id: string): Promise<void> {
  const snap = await getDoc(comprovanteRef(id));
  if (!snap.exists()) throw new Error('Comprovante não encontrado.');
  const data = snap.data();
  const bytes = (data.conteudo as Bytes).toUint8Array();
  const url = URL.createObjectURL(new Blob([bytes.slice()], { type: String(data.mime) }));
  const link = document.createElement('a');
  link.href = url;
  link.download = String(data.nome);
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---- Contrapartes ----

const contraparteRef = (id: string) => doc(db, `${RAIZ}/contrapartes`, id);

export async function listarContrapartes(): Promise<Contraparte[]> {
  const snap = await getDocs(collection(db, `${RAIZ}/contrapartes`));
  return snap.docs.map((item) => {
    const d = item.data();
    return {
      id: item.id,
      nome: String(d.nome || ''),
      vulgo: String(d.vulgo || ''),
      nomesAlternativos: Array.isArray(d.nomesAlternativos) ? d.nomesAlternativos.map(String) : [],
      documento: String(d.documento || ''),
      instituicao: String(d.instituicao || ''),
      categoriaPadraoId: typeof d.categoriaPadraoId === 'string' ? d.categoriaPadraoId : null,
      observacao: String(d.observacao || ''),
      ativo: d.ativo !== false,
      criadoEm: String(d.criadoEm || ''),
    };
  });
}

function dadosContraparte({ id: _id, ...c }: Contraparte) {
  return {
    nome: c.nome.trim().slice(0, 160),
    vulgo: (c.vulgo ?? '').trim().slice(0, 120),
    nomesAlternativos: c.nomesAlternativos.slice(0, 100),
    documento: c.documento.slice(0, 24),
    instituicao: c.instituicao.slice(0, 120),
    categoriaPadraoId: c.categoriaPadraoId,
    observacao: c.observacao.slice(0, 1000),
    ativo: c.ativo,
    criadoEm: c.criadoEm || new Date().toISOString(),
  };
}

export const salvarContraparte = (c: Contraparte) =>
  setDoc(contraparteRef(c.id), dadosContraparte(c));

/** Nunca sobrescreve: outra aba pode ter criado (e editado) a mesma contraparte. */
export const criarContraparteSeAusente = (c: Contraparte) =>
  runTransaction(db, async (t) => {
    if (!(await t.get(contraparteRef(c.id))).exists()) {
      t.set(contraparteRef(c.id), dadosContraparte(c));
    }
  });

export const excluirContraparte = (id: string) => deleteDoc(contraparteRef(id));
