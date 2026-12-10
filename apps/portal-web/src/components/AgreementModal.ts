import { escapeNoticeText } from "@demo/settlement-sdk";

export interface RouterLike {
  push(path: string): Promise<void> | void;
}

export function createAgreementModal(doc: Document, router: RouterLike) {
  let overlayEl: HTMLDivElement | null = null;

  function open(title: string, bodyText: string) {
    if (overlayEl) return;
    overlayEl = doc.createElement("div");
    overlayEl.className = "transfer-agreement-overlay";
    overlayEl.innerHTML = [
      `<div class="modal-card">`,
      `<h3>${escapeNoticeText(title)}</h3>`,
      `<p>${escapeNoticeText(bodyText)}</p>`,
      `<button type="button" data-action="terms">View full terms</button>`,
      `<button type="button" data-action="close">Close</button>`,
      `</div>`,
    ].join("");

    overlayEl.addEventListener("click", (ev) => {
      const target = ev.target as HTMLElement | null;
      const action = target?.dataset?.action;
      if (action === "close") {
        close();
      } else if (action === "terms") {
        void router.push("/legal/transfer-terms");
      }
    });

    doc.body.appendChild(overlayEl);
  }

  function close() {
    if (!overlayEl) return;
    overlayEl.remove();
    overlayEl = null;
  }

  return { open, close, isOpen: () => Boolean(overlayEl) };
}
