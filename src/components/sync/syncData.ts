export interface SyncRequest {
  inicio: string;
  fim: string;
  solicitante: string;
  estado: 'pendente' | 'executando' | 'concluido' | 'erro' | 'recusado';
  mensagem: string;
  quantidade: number;
  expiraEm: { toMillis(): number };
}

export const isOpen = (r: SyncRequest | null, now = Date.now()) =>
  !!r && (r.estado === 'pendente' || r.estado === 'executando') && r.expiraEm.toMillis() > now;

export const localDay = (daysAgo: number, now = new Date()) => {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
