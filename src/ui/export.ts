import { button, h, text } from './dom';

/** Starts a download. Returns false where the browser refuses, so the caller can point at the text instead. */
export function download(name: string, body: string): boolean {
  try {
    const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
    const a = h('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return true;
  } catch {
    return false;
  }
}

/** Copies, or leaves the text selected for copying by hand. */
export async function copy(area: HTMLTextAreaElement): Promise<string> {
  try {
    await navigator.clipboard.writeText(area.value);
    return 'Copied.';
  } catch {
    area.focus();
    area.select();
    return 'The clipboard is unavailable. The text below is selected; copy it by hand.';
  }
}

/** Download, copy and selectable text for one JSON document, built only when asked for. */
export function exportBox(id: string, label: string, make: () => { name: string; body: string; note: string }): { root: HTMLElement; run(): void; clear(): void } {
  const area = h('textarea', { rows: 6, spellcheck: false, readonly: true, 'aria-label': label, id: `${id}-text`, hidden: true });
  const message = h('p', { class: 'said', role: 'status', id: `${id}-message` });
  const fill = (): { name: string; note: string } => {
    const { name, body, note } = make();
    area.value = body;
    area.hidden = false;
    return { name, note };
  };
  const run = (): void => {
    const { name, note } = fill();
    text(message, `${download(name, area.value) ? `Saved as ${name}. It is also below.` : 'This browser would not save a file. Copy the text below.'} ${note}`);
  };
  const root = h('div', {},
    h('div', { class: 'row' },
      button(label, id, run, 'button primary'),
      button('Copy', `${id}-copy`, async () => {
        const { note } = fill();
        text(message, `${await copy(area)} ${note}`);
      }, 'button', `Copy: ${label}`)),
    message, area);
  /** Forgets the last document, once what it described has been replaced. */
  const clear = (): void => {
    area.value = '';
    area.hidden = true;
    text(message, '');
  };
  return { root, run, clear };
}
