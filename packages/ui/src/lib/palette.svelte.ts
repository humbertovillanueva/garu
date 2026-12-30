/** The jump box's state, shared so a search field on a page can open it, not only ⌘K. */
export const palette = $state({ open: false });
/** What had the keyboard when the box opened: focus goes back there when it closes. */
let invoker: HTMLElement | null = null;
export function openPalette(): void {
  invoker = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  palette.open = true;
}
export function closePalette(): void {
  palette.open = false;
  const back = invoker;
  invoker = null;
  if (back && back.isConnected) requestAnimationFrame(() => back.focus());
}
