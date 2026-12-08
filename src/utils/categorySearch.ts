import type { Category, TransactionType } from '../types/accounting';

export const CATEGORY_NAME_MAX = 120;

/** Chave de comparação: ignora maiúsculas, acentos e espaços. */
export function categoryNameKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

export interface CategorySearch {
  /** Categorias ativas do tipo que combinam com o texto. */
  matches: Category[];
  /** Nomes sugeridos que combinam e ainda não existem no cadastro. */
  suggestions: string[];
  /** Categoria do mesmo tipo com o mesmo nome (ativa ou não). */
  exact: Category | null;
  /** Nome que pode ser criado, ou null quando não há o que criar. */
  newName: string | null;
}

export function searchCategories(
  categories: Category[],
  tipo: TransactionType,
  query: string,
  suggestedNames: string[] = []
): CategorySearch {
  const name = query.trim().replace(/\s+/g, ' ').slice(0, CATEGORY_NAME_MAX);
  const key = categoryNameKey(name);
  const ofType = categories.filter((category) => category.tipo === tipo);
  const matches = ofType
    .filter(
      (category) =>
        category.ativa &&
        categoryNameKey(`${category.codigoContabil}${category.nome}`).includes(key)
    )
    .sort(
      (a, b) =>
        a.codigoContabil.localeCompare(b.codigoContabil) || a.nome.localeCompare(b.nome)
    );
  const known = new Set(ofType.map((category) => categoryNameKey(category.nome)));
  const suggestions = suggestedNames.filter((suggestion) => {
    const suggestionKey = categoryNameKey(suggestion);
    if (known.has(suggestionKey) || !suggestionKey.includes(key)) return false;
    known.add(suggestionKey);
    return true;
  });
  const sameName = ofType.filter((category) => categoryNameKey(category.nome) === key);
  const exact = key ? (sameName.find((category) => category.ativa) ?? sameName[0] ?? null) : null;
  return { matches, suggestions, exact, newName: key && !exact ? name : null };
}
