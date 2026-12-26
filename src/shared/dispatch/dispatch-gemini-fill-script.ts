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
