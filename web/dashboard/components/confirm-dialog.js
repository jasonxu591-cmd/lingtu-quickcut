const dialog = document.querySelector('#confirm-dialog');
const heading = dialog.querySelector('#confirm-title');
const description = dialog.querySelector('#confirm-message');
const confirmButton = dialog.querySelector('[value="confirm"]');
let pending = false;

dialog.addEventListener('click', event => {
  if (event.target !== dialog) return;
  const { left, top, right, bottom } = dialog.getBoundingClientRect();
  if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) {
    dialog.close('cancel');
  }
});

export async function confirmAction({ title, message, confirmLabel = '确认' }) {
  if (pending || dialog.open) return false;
  heading.textContent = title;
  description.textContent = message;
  confirmButton.textContent = confirmLabel;
  dialog.returnValue = 'cancel';
  dialog.showModal();
  pending = true;
  await new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
  pending = false;
  return dialog.returnValue === 'confirm';
}
