/* Mostra os códigos de recuperação da 2FA (só aparecem uma vez). */
import { h, icon, modal, copyText } from './core.js';

export function showRecoveryCodes(codes, { who, onClose } = {}) {
  if (!codes?.length) return onClose?.();
  const text = codes.join('\n');
  modal({
    title: 'Códigos de recuperação', icon: 'key', onClose,
    body: h('div', null,
      h('p', { class: 'muted-p' }, who
        ? `Entrega estes códigos a ${who}. Cada um serve uma vez, para entrar sem o telemóvel.`
        : 'Se perderes o telemóvel, entras com um destes códigos. Cada um serve uma vez.'),
      h('pre', { class: 'rec-codes' }, text),
      h('div', { class: 'note warn' }, icon('alert', 18), h('span', null, 'Guarda-os agora fora do telemóvel. Não voltam a ser mostrados.')),
      h('button', { class: 'btn btn-sm', type: 'button', onclick: () => copyText(text) }, icon('copy', 14), 'Copiar todos')),
    actions: [{ label: 'Já guardei', kind: 'primary' }],
  });
}
