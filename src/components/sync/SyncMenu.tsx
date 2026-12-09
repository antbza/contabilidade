import { Timestamp, doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { Select } from '../ui/Select';
import { ChevronDown, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAccounting } from '../../context/AccountingContext';
import { useAuth } from '../../context/AuthContext';
import { db } from '../../firebase';
import { analisar } from '../../domain/conciliacao';
import { type SyncRequest, isOpen, localDay } from './syncData';

const STATE_LABELS: Record<SyncRequest['estado'], string> = {
  pendente: 'aguardando autorização no computador',
  executando: 'sincronizando',
  concluido: 'concluído',
  erro: 'falhou',
  recusado: 'recusado no computador',
};

const ref = (name: string) => doc(db, 'empresa/principal/sincronizacao', name);

export function SyncMenu() {
  const { user, role } = useAuth();
  const { notify, refreshTransactions, allTransactions } = useAccounting();
  const [request, setRequest] = useState<SyncRequest | null>(null);
  const [seenAt, setSeenAt] = useState(0);
  const [schedule, setSchedule] = useState({ ativa: false, hora: 9, dias: 7 });
  const [days, setDays] = useState(7);
  const [now, setNow] = useState(Date.now());
  const [menu, setMenu] = useState(false);
  const raiz = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const ignore = () => undefined;
    const stop = [
      onSnapshot(ref('pedido'), (s) => setRequest((s.data() as SyncRequest) ?? null), ignore),
      onSnapshot(ref('agente'), (s) => setSeenAt(s.data()?.vistoEm?.toMillis() ?? 0), ignore),
      onSnapshot(
        ref('agenda'),
        (s) => s.exists() && setSchedule(s.data() as typeof schedule),
        ignore
      ),
    ];
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      stop.forEach((unsubscribe) => unsubscribe());
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (request?.estado === 'concluido' && request.quantidade > 0) void refreshTransactions();
  }, [request?.estado, request?.quantidade, refreshTransactions]);

  useEffect(() => {
    if (!menu) return;
    const fora = (e: MouseEvent) => {
      if (!raiz.current?.contains(e.target as Node)) setMenu(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false);
    document.addEventListener('mousedown', fora);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', fora);
      document.removeEventListener('keydown', esc);
    };
  }, [menu]);

  const open = isOpen(request, now);
  const online = now - seenAt < 5 * 60_000;
  const duplicates = analisar(allTransactions).sugestoes.length;
  const fail = () => notify('Não foi possível registrar. Verifique seu acesso.', 'error');

  const synchronize = () =>
    setDoc(ref('pedido'), {
      inicio: localDay(days - 1),
      fim: localDay(0),
      solicitante: user!.email!.toLowerCase(),
      origem: 'manual',
      estado: 'pendente',
      criadoEm: serverTimestamp(),
      expiraEm: Timestamp.fromMillis(Date.now() + 23 * 3_600_000),
      mensagem: '',
      quantidade: 0,
    }).catch(fail);

  const saveSchedule = (patch: Partial<typeof schedule>) => {
    const next = { ...schedule, ...patch };
    setSchedule(next);
    setDoc(ref('agenda'), next).catch(fail);
  };

  const field = 'h-9 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 text-xs';

  const podeSincronizar = role !== 'leitor';
  const botao = 'inline-flex h-9 items-center gap-2 text-xs font-medium';

  return (
    <div ref={raiz} className="relative flex items-center">
      <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700">
        {podeSincronizar && (
          <button
            type="button"
            disabled={open}
            onClick={synchronize}
            title="Sincronizar o extrato do Bradesco"
            className={`${botao} rounded-l-lg bg-brand px-3 text-on-brand disabled:opacity-60`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${open ? 'animate-spin' : ''}`} strokeWidth={1.75} />
            <span className="sr-only sm:not-sr-only">{open ? 'Sincronizando' : 'Sincronizar'}</span>
          </button>
        )}
        <button
          type="button"
          aria-expanded={menu}
          aria-haspopup="dialog"
          aria-label="Extrato do Bradesco: detalhes da sincronização"
          onClick={() => setMenu(!menu)}
          className={`${botao} gap-1.5 px-2.5 text-slate-700 dark:text-slate-300 ${
            podeSincronizar ? '' : 'rounded-l-lg'
          } rounded-r-lg hover:bg-slate-50 dark:hover:bg-slate-800/50`}
        >
          <span
            aria-hidden="true"
            className={`h-2 w-2 rounded-full ${online ? 'bg-emerald-500' : 'bg-slate-400'}`}
          />
          <span className="hidden md:inline">Bradesco</span>
          {duplicates > 0 && (
            <span className="rounded-full bg-amber-100 px-1.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
              {duplicates}
            </span>
          )}
          <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.75} />
        </button>
      </div>

      {menu && (
        <section
          role="dialog"
          aria-label="Sincronização com o Bradesco"
          className="absolute top-full right-0 z-30 mt-2 w-[min(22rem,calc(100vw-2rem))] space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-lg dark:border-slate-800 dark:bg-slate-900"
        >
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Extrato do Bradesco
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Computador de sincronização: {online ? 'online' : 'offline (o pedido espera)'}
              {request && (
                <>
                  {' · Último pedido: '}
                  {open || !['pendente', 'executando'].includes(request.estado)
                    ? STATE_LABELS[request.estado]
                    : 'expirado'}
                  {request.estado === 'concluido' && ` (${request.quantidade} novos)`}
                </>
              )}
            </p>
            {duplicates > 0 && (
              <p className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-400">
                {duplicates} lançamento(s) manual(is) podem ser os mesmos do banco. Escolha em
                Movimentações para não contar duas vezes.
              </p>
            )}
          </div>
          {podeSincronizar && (
            <div className="flex items-center gap-2">
              <label className="text-xs text-slate-600 dark:text-slate-300" htmlFor="sync-dias">
                Período
              </label>
              <Select
              id="sync-dias"
              className={field}
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
            >
              <option value={1}>Ontem</option>
              <option value={7}>Últimos 7 dias</option>
              <option value={31}>Últimos 31 dias</option>
              <option value={60}>Últimos 60 dias</option>
              <option value={90}>Últimos 90 dias</option>
              <option value={151}>Últimos 151 dias</option>
            </Select>
            </div>
          )}
          {role === 'administrador' && (
            <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300">
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={schedule.ativa}
                  onChange={(e) => saveSchedule({ ativa: e.target.checked })}
                />
                Pedir todo dia
              </label>
              <label className="inline-flex items-center gap-2">
                a partir das
                <Select
                  className={field}
                  value={schedule.hora}
                  onChange={(e) => saveSchedule({ hora: Number(e.target.value) })}
                >
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={h}>
                      {h}h
                    </option>
                  ))}
                </Select>
              </label>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
