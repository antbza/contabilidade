export const MONTH_NAMES = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
] as const;

export const MONTH_SHORT_NAMES = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
] as const;

export function formatCurrency(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatDate(isoDate: string): string {
  if (!isoDate) return '—';
  const parts = isoDate.split('T')[0].split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function formatDateTime(isoDateTime: string): string {
  if (!isoDateTime) return '—';
  const date = new Date(isoDateTime);
  if (Number.isNaN(date.getTime())) return isoDateTime;
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatFileSize(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, index);
  return `${value.toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

export function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function parseBrazilianAmount(raw: string): number {
  const cleaned = raw
    .trim()
    .replace(/^R\$\s*/i, '')
    .replace(/\s+/g, '');
  if (!cleaned) return Number.NaN;

  // Formato brasileiro com vírgula decimal: "1.234,56" ou "1234,56"
  if (cleaned.includes(',')) {
    const parts = cleaned.split(',');
    if (parts.length !== 2) return Number.NaN;
    const integerPart = parts[0].replace(/\./g, '');
    const decimalPart = parts[1];
    if (!/^-?\d+$/.test(integerPart) || !/^\d{1,4}$/.test(decimalPart)) {
      return Number.NaN;
    }
    return Number(`${integerPart}.${decimalPart}`);
  }

  // Formato brasileiro com separador de milhar sem centavos: "1.500" ou "12.345.678"
  if (/^-?\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    return Number(cleaned.replace(/\./g, ''));
  }

  // Formato decimal com ponto: "1234.56" ou inteiro simples "1234"
  if (/^-?\d+(\.\d{1,4})?$/.test(cleaned)) {
    return Number(cleaned);
  }

  return Number.NaN;
}

export function formatAmountInput(value: number): string {
  if (!Number.isFinite(value)) return '';
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function isValidCalendarDate(isoDate: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return false;
  const [y, m, d] = isoDate.split('-').map(Number);
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const check = new Date(Date.UTC(y, m - 1, d));
  return (
    check.getUTCFullYear() === y &&
    check.getUTCMonth() === m - 1 &&
    check.getUTCDate() === d
  );
}

export function formatUserFriendlyError(
  err: unknown,
  fallback = 'Não foi possível concluir a operação no banco de dados.'
): string {
  const rawMessage = err instanceof Error ? err.message : String(err ?? '');
  if (!rawMessage.trim()) return fallback;

  let extracted = rawMessage;
  if (rawMessage.startsWith('{') && rawMessage.endsWith('}')) {
    try {
      const parsed = JSON.parse(rawMessage) as { error?: string };
      if (typeof parsed.error === 'string' && parsed.error.trim()) {
        extracted = parsed.error;
      }
    } catch {
      // keep rawMessage
    }
  }

  const lower = extracted.toLowerCase();
  if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
    return 'Permissão negada ao gravar no banco de dados. Verifique sua sessão e os campos preenchidos.';
  }
  if (lower.includes('not-found') || lower.includes('no document to update')) {
    return 'O lançamento não foi encontrado no banco de dados. Ele pode ter sido excluído em outra aba.';
  }
  if (
    lower.includes('unavailable') ||
    lower.includes('network') ||
    lower.includes('offline') ||
    lower.includes('failed to fetch')
  ) {
    return 'Falha de conexão com o banco de dados. Verifique sua internet e tente salvar novamente.';
  }
  if (lower.includes('invalid-argument') || lower.includes('unsupported field value')) {
    return 'Um ou mais campos informados possuem formato inválido. Revise os dados e tente novamente.';
  }

  return extracted;
}
