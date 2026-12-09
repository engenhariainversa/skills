/** Espaço que o breadcrumb guarda antes de as ações irem para o menu "⋯", em px. */
export const CRUMBS_MIN_WIDTH = 160;
/** Gap entre botões e entre o breadcrumb e as ações (gap-2), em px. */
export const BAR_GAP = 8;

/**
 * As ações da página, em linha, ainda cabem ao lado do breadcrumb? `itemWidths` são as larguras
 * naturais dos botões; `available` é a largura interna da barra (menos o que já está fixo nela).
 * Função pura para ser testada sem DOM.
 */
export function actionsFit(itemWidths: readonly number[], available: number): boolean {
  if (itemWidths.length === 0) return true;
  const row = itemWidths.reduce((sum, w) => sum + w, 0) + BAR_GAP * (itemWidths.length - 1);
  return CRUMBS_MIN_WIDTH + BAR_GAP * 2 + row <= available;
}
