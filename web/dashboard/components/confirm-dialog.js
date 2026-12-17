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

export async function confirmAction({ title, message, confirmLabel = '确认', option }) {
  if (pending || dialog.open) return false;
  heading.textContent = title;
  description.textContent = message;
  confirmButton.textContent = confirmLabel;
  const choice = document.createElement('label');
  const checkbox = document.createElement('input');
  if (option) {
    checkbox.type = 'checkbox';
    checkbox.checked = option.checked;
    choice.append(checkbox, ' ' + option.label);
    description.before(choice);
  }
  dialog.returnValue = 'cancel';
  dialog.showModal();
  pending = true;
  await new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
  if (option) {
    option.checked = checkbox.checked;
    choice.remove();
  }
  pending = false;
  return dialog.returnValue === 'confirm';
}
