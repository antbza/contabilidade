// Anexo de comprovante e os dados lidos dele (sempre editáveis).
import { Download, Loader2, Paperclip, X } from 'lucide-react';
import type { DetalhesPagamento } from '../../types/accounting';
import { useAccounting } from '../../context/AccountingContext';
import type { Anexo } from '../../services/vinculos';
import { BUTTON, FIELD } from './styles';

export const ACEITOS = 'application/pdf,image/jpeg,image/png,image/webp';

export function BotaoArquivo({
  label,
  multiple,
  busy,
  disabled,
  onFiles,
}: {
  label: string;
  multiple?: boolean;
  busy: boolean;
  disabled?: boolean;
  onFiles: (files: File[]) => void;
}) {
  return (
    <label className={`relative ${BUTTON} ${busy || disabled ? 'pointer-events-none opacity-50' : ''}`}>
      {busy ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <Paperclip className="h-3.5 w-3.5" />
      )}
      {busy ? 'Lendo comprovante...' : label}
      <input
        type="file"
        accept={ACEITOS}
        multiple={multiple}
        disabled={busy || disabled}
        className="sr-only"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) onFiles(files);
        }}
      />
    </label>
  );
}

export function ComprovanteAnexado({
  id,
  anexo,
  disabled,
  onRemove,
}: {
  id: string;
  /** Presente quando o arquivo ainda não foi salvo. */
  anexo?: Anexo;
  disabled?: boolean;
  onRemove: () => void;
}) {
  const { baixarComprovante } = useAccounting();
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-xs">
      {anexo ? (
        <span className="max-w-[220px] truncate">{anexo.nome} (será salvo)</span>
      ) : (
        <button type="button" className={BUTTON} onClick={() => void baixarComprovante(id)}>
          <Download className="h-3.5 w-3.5" /> Baixar comprovante
        </button>
      )}
      <button type="button" className={BUTTON} disabled={disabled} onClick={onRemove}>
        <X className="h-3.5 w-3.5" /> Remover
      </button>
    </span>
  );
}

const CAMPOS: Array<[keyof DetalhesPagamento, string]> = [
  ['horario', 'Horário'],
  ['identificacao', 'Identificação do Pix'],
  ['recebedorNome', 'Quem recebeu'],
  ['recebedorDocumento', 'CPF/CNPJ de quem recebeu'],
  ['recebedorInstituicao', 'Instituição de quem recebeu'],
  ['pagadorNome', 'Quem pagou'],
  ['pagadorDocumento', 'CPF/CNPJ de quem pagou'],
  ['pagadorInstituicao', 'Instituição de quem pagou'],
];

export function DetalhesFields({
  value,
  disabled,
  open,
  onChange,
}: {
  value: DetalhesPagamento;
  disabled?: boolean;
  open?: boolean;
  onChange: (value: DetalhesPagamento) => void;
}) {
  return (
    <details open={open} className="rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-800">
      <summary className="cursor-pointer text-xs font-medium">Dados do pagamento</summary>
      <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {CAMPOS.map(([campo, label]) => (
          <label key={campo} className="block text-xs font-medium">
            {label}
            <input
              type="text"
              disabled={disabled}
              maxLength={120}
              value={value[campo] ?? ''}
              onChange={(e) => onChange({ ...value, [campo]: e.target.value })}
              className={FIELD}
            />
          </label>
        ))}
      </div>
    </details>
  );
}

export function AvisoConferir() {
  return (
    <p
      role="status"
      className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
    >
      Confira os campos lidos do comprovante antes de salvar: a leitura automática pode errar.
    </p>
  );
}
