import { collection, deleteDoc, doc, onSnapshot, setDoc } from 'firebase/firestore';
import React, { useEffect, useState } from 'react';
import { useAccounting } from '../../context/AccountingContext';
import { db } from '../../firebase';

const PATH = 'empresa/principal/agentes';

interface Agent {
  id: string;
  nome: string;
  ativo: boolean;
}

/** Aprovação do computador que sincroniza (somente administradores). */
export function AgentAdmin() {
  const { notify } = useAccounting();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [id, setId] = useState('');

  useEffect(
    () =>
      onSnapshot(
        collection(db, PATH),
        (s) => setAgents(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Agent, 'id'>) }))),
        () => undefined
      ),
    []
  );

  const fail = () => notify('Não foi possível salvar o computador.', 'error');
  const approve = (event: React.FormEvent) => {
    event.preventDefault();
    const clean = id.trim();
    if (!/^[A-Za-z0-9_-]{6,128}$/.test(clean)) {
      notify('Identificador inválido.', 'error');
      return;
    }
    setDoc(doc(db, PATH, clean), { nome: 'Computador de sincronização', ativo: true })
      .then(() => setId(''))
      .catch(fail);
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6">
      <h2 className="font-display text-base font-semibold text-slate-900">
        Computador de sincronização
      </h2>
      <p className="mt-1 text-xs text-slate-500">
        Aprove somente o identificador mostrado pela instalação no seu computador.
      </p>
      <form onSubmit={approve} className="mt-3 flex flex-wrap gap-2">
        <input
          value={id}
          onChange={(e) => setId(e.target.value)}
          aria-label="Identificador do computador"
          placeholder="Identificador do computador"
          className="h-9 flex-1 rounded-lg border border-slate-200 px-3 text-xs"
        />
        <button
          type="submit"
          className="h-9 rounded-lg bg-[#0B1F3A] px-4 text-xs font-medium text-white"
        >
          Aprovar
        </button>
      </form>
      <ul className="mt-3 divide-y divide-slate-100 text-xs">
        {agents.map((agent) => (
          <li key={agent.id} className="flex items-center justify-between gap-3 py-2">
            <code className="truncate">{agent.id}</code>
            <span className="flex gap-3">
              <button
                type="button"
                className="font-medium hover:underline"
                onClick={() =>
                  setDoc(doc(db, PATH, agent.id), { nome: agent.nome, ativo: !agent.ativo }).catch(
                    fail
                  )
                }
              >
                {agent.ativo ? 'Ativo' : 'Inativo'}
              </button>
              <button
                type="button"
                className="font-medium text-red-700 hover:underline"
                onClick={() => deleteDoc(doc(db, PATH, agent.id)).catch(fail)}
              >
                Remover
              </button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
