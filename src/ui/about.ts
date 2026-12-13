// About modal — wires the static #about-button to the static #about-dialog.
//
// The dialog's content lives in index.html, not here: it is the page's real,
// crawlable description of the app (see tests/discoverability.test.ts). This
// module only opens and closes it. Native <dialog>.showModal() provides the
// focus trap, Esc-to-close, the ::backdrop and focus return.

export function initAbout(doc: Document = document): () => void {
  const button = doc.querySelector<HTMLButtonElement>('#about-button');
  const dialog = doc.querySelector<HTMLDialogElement>('#about-dialog');
  if (!button || !dialog) return () => {};

  const open = (): void => {
    if (!dialog.open) dialog.showModal();
  };
  const close = (): void => {
    if (dialog.open) dialog.close();
  };
  // The dialog box is filled edge to edge by its children, so a click whose
  // target is the dialog element itself landed on the backdrop.
  const onDialogClick = (e: MouseEvent): void => {
    if (e.target === dialog) close();
  };

  const closers = [...dialog.querySelectorAll<HTMLElement>('[data-close-about]')];
  button.addEventListener('click', open);
  dialog.addEventListener('click', onDialogClick);
  for (const el of closers) el.addEventListener('click', close);

  return () => {
    close();
    button.removeEventListener('click', open);
    dialog.removeEventListener('click', onDialogClick);
    for (const el of closers) el.removeEventListener('click', close);
  };
}
