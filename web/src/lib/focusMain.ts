/**
 * Next keeps the previous page's tree in the document, hidden, after a client-side
 * navigation, so "main#main" can name more than one element. This is the one on screen.
 */
export function visibleMain(): HTMLElement | undefined {
  return Array.from(document.querySelectorAll<HTMLElement>("main#main")).find((m) => m.getClientRects().length > 0);
}
