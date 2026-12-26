export type DispatchGeminiImageAttachment = {
  name: string
  mimeType: string
  base64: string
}

export function buildAttachGeminiImagesScript(
  images: readonly DispatchGeminiImageAttachment[]
): string {
  return `(() => {
    const items = ${JSON.stringify(images)};
    if (!Array.isArray(items) || items.length === 0) return 0;
    const editor =
      document.querySelector('rich-textarea .ql-editor[contenteditable="true"]') ||
      document.querySelector('rich-textarea [contenteditable="true"]') ||
      document.querySelector('div[contenteditable="true"][role="textbox"]') ||
      document.querySelector('textarea');
    if (!editor) return 0;
    try {
      const dt = new DataTransfer();
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const bin = atob(item.base64);
        const bytes = new Uint8Array(bin.length);
        for (let j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);
        dt.items.add(new File([bytes], item.name || ('image-' + (i + 1) + '.png'), { type: item.mimeType || 'image/png' }));
      }
      if (dt.files.length === 0) return 0;
      editor.focus();
      const pasteEvent = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dt
      });
      const notCancelled = editor.dispatchEvent(pasteEvent);
      if (notCancelled) {
        const dropTarget = editor.closest('rich-textarea, input-area-v2, .input-area') || editor;
        dropTarget.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      }
      return dt.files.length;
    } catch {
      return 0;
    }
  })();`
}

export function buildFillGeminiInputScript(
  text: string,
  bridge?: { token: string; replyId: string }
): string {
  const report = bridge
    ? `function report(ok) { if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) { window.ReactNativeWebView.postMessage(JSON.stringify({ token: ${JSON.stringify(bridge.token)}, type: 'fill-result', replyId: ${JSON.stringify(bridge.replyId)}, ok })); } }`
    : 'function report(ok) { return ok; }'
  return `(() => {
    ${report}
    const value = ${JSON.stringify(text)};
    const el =
      document.querySelector('rich-textarea .ql-editor[contenteditable="true"]') ||
      document.querySelector('rich-textarea [contenteditable="true"]') ||
      document.querySelector('div[contenteditable="true"][role="textbox"]') ||
      document.querySelector('textarea');
    if (!el) {
      return report(false);
    }
    el.focus();
    if (el.tagName === 'TEXTAREA') {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      if (setter) {
        setter.call(el, value);
      } else {
        el.value = value;
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return report(Boolean(el.value && el.value.trim().length > 0));
    }
    const readText = () => (el.innerText || el.textContent || '').trim();
    let inserted = false;
    try {
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      inserted = document.execCommand('insertText', false, value);
    } catch {
      inserted = false;
    }
    if (!inserted || !readText()) {
      const lines = value.split(/\\r?\\n/);
      const frag = document.createDocumentFragment();
      for (const line of lines) {
        const p = document.createElement('p');
        if (line) {
          p.textContent = line;
        } else {
          p.appendChild(document.createElement('br'));
        }
        frag.appendChild(p);
      }
      el.replaceChildren(frag);
      el.classList.remove('ql-blank');
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      try {
        el.dispatchEvent(new InputEvent('input', { bubbles: true, data: value, inputType: 'insertText' }));
      } catch {
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
    return report(readText().length > 0);
  })();`
}
