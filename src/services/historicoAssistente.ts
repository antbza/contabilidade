// Histórico do assistente: um documento por usuário. Guarda a pergunta e a consulta montada
// pela IA (nunca resultados ou valores); o resultado é recalculado com os dados atuais.
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../firebase';

export interface ItemHistorico {
  id: number;
  question: string;
  today: string;
  raw: string;
}

export const MAXIMO_HISTORICO = 30;
const LIMITE_BYTES = 100_000;

const ref = (uid: string) => doc(db, 'empresa', 'principal', 'assistente', uid);

export function aparar(itens: ItemHistorico[]): string {
  let recentes = itens.slice(-MAXIMO_HISTORICO);
  let dados = JSON.stringify(recentes);
  while (recentes.length && new TextEncoder().encode(dados).length > LIMITE_BYTES) {
    recentes = recentes.slice(1);
    dados = JSON.stringify(recentes);
  }
  return dados;
}

export async function carregarHistorico(uid: string): Promise<ItemHistorico[]> {
  const snapshot = await getDoc(ref(uid));
  try {
    const itens: unknown = JSON.parse(String(snapshot.data()?.dados ?? '[]'));
    return Array.isArray(itens)
      ? itens.filter(
          (i): i is ItemHistorico =>
            typeof i?.id === 'number' &&
            typeof i.question === 'string' &&
            typeof i.today === 'string' &&
            typeof i.raw === 'string'
        )
      : [];
  } catch {
    return [];
  }
}

export const salvarHistorico = (uid: string, itens: ItemHistorico[]) =>
  setDoc(ref(uid), { dados: aparar(itens), atualizadoEm: serverTimestamp() });

export const limparHistorico = (uid: string) => deleteDoc(ref(uid));
