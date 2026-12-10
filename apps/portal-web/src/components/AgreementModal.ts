export interface RouterLike {
  push(path: string): Promise<void> | void;
}

export function createAgreementModal(doc: Document, router: RouterLike) {
  let overlayEl: HTMLDivElement | null = null;

  function open(contentHtml: string) {
    if (overlayEl) return;
    overlayEl = doc.createElement("div");
    overlayEl.className = "transfer-agreement-overlay";
    overlayEl.innerHTML = contentHtml;
    doc.body.appendChild(overlayEl);
  }

  function close() {
    if (!overlayEl) return;
    overlayEl.remove();
    overlayEl = null;
  }

  return { open, close, isOpen: () => Boolean(overlayEl), router };
}
