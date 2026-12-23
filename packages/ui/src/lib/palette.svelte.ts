/** The jump box's state, shared so a search field on a page can open it, not only ⌘K. */
export const palette = $state({ open: false });
export function openPalette(): void { palette.open = true; }
