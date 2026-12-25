import {
  buildActivateGeminiNotebookScript,
  buildNotebookScannerJsSnippet,
  buildRescanGeminiNotebooksBridgeScript,
  buildRescanGeminiNotebooksScript,
  type ParsedNotebookSyncPayload,
  type ScannedGeminiNotebook
} from './dispatch-gemini-notebook-scripts'

export {
  buildActivateGeminiNotebookScript,
  buildRescanGeminiNotebooksBridgeScript,
  buildRescanGeminiNotebooksScript,
  type ParsedNotebookSyncPayload,
  type ScannedGeminiNotebook
}

export const DISPATCH_CONSOLE_PREFIX = '__ORCA_DISPATCH__:'

export type DispatchBridgeKind = 'console' | 'rn-webview'

const ALLOWED_EXACT_GOOGLE_HOSTS = new Set([
  'gemini.google.com',
  'accounts.google.com',
  'accounts.youtube.com',
  'myaccount.google.com',
  'gds.google.com',
  'consent.google.com',
  'ogs.google.com'
])

/** Restrict in-pane navigation to Gemini and Google sign-in/asset hosts; other apps open externally. */
export function isAllowedGoogleUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false
    }
    const host = parsed.hostname.toLowerCase()
    return (
      ALLOWED_EXACT_GOOGLE_HOSTS.has(host) ||
      host.endsWith('.gstatic.com') ||
      host.endsWith('.googleusercontent.com')
    )
  } catch {
    return false
  }
}

export function isGeminiOriginUrl(rawUrl: string): boolean {
  try {
    return new URL(rawUrl).hostname.toLowerCase() === 'gemini.google.com'
  } catch {
    return false
  }
}

function unwrapBridgeJson(
  rawMessage: string,
  expectedToken: string,
  currentUrl: string
): Record<string, unknown> | null {
  if (!isGeminiOriginUrl(currentUrl) || !expectedToken) {
    return null
  }
  const jsonText = rawMessage.startsWith(DISPATCH_CONSOLE_PREFIX)
    ? rawMessage.slice(DISPATCH_CONSOLE_PREFIX.length)
    : rawMessage
  try {
    const parsed: unknown = JSON.parse(jsonText)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null
    }
    const token = 'token' in parsed ? parsed.token : undefined
    if (token !== expectedToken) {
      return null
    }
    return parsed as Record<string, unknown>
  } catch {
    return null
  }
}

export function parseDispatchBridgePayload(
  rawMessage: string,
  expectedToken: string,
  currentUrl: string
): { action: 'send-bound' | 'new-tab'; text: string } | null {
  const parsed = unwrapBridgeJson(rawMessage, expectedToken, currentUrl)
  if (!parsed) {
    return null
  }
  const action = parsed.action
  const text = parsed.text
  if (
    (action === 'send-bound' || action === 'new-tab') &&
    typeof text === 'string' &&
    text.trim()
  ) {
    return { action, text: text.trim() }
  }
  return null
}

function toNotebookEntry(raw: unknown): ScannedGeminiNotebook | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null
  }
  const name = 'name' in raw && typeof raw.name === 'string' ? raw.name.trim() : ''
  const url = 'url' in raw && typeof raw.url === 'string' ? raw.url.trim() : ''
  if (!name) {
    return null
  }
  return { name, url }
}

export function parseDispatchNotebookSyncPayload(
  rawMessage: string,
  expectedToken: string,
  currentUrl: string
): ParsedNotebookSyncPayload | null {
  const parsed = unwrapBridgeJson(rawMessage, expectedToken, currentUrl)
  if (!parsed || parsed.action !== 'sync-notebooks') {
    return null
  }
  const rawList = Array.isArray(parsed.notebooks) ? parsed.notebooks : []
  const notebooks = rawList
    .map(toNotebookEntry)
    .filter((item): item is ScannedGeminiNotebook => item !== null)
    .slice(0, 64)
  const activeNotebook = toNotebookEntry(parsed.activeNotebook) ?? undefined
  if (notebooks.length === 0 && !activeNotebook) {
    return null
  }
  return { notebooks, activeNotebook }
}

export function buildDispatchInjectScript(
  token: string,
  bridge: DispatchBridgeKind = 'console'
): string {
  const sendExpr =
    bridge === 'rn-webview'
      ? 'if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) { window.ReactNativeWebView.postMessage(payload); }'
      : 'console.info(PREFIX + payload);'

  return `(() => {
  if (window.__orcaDispatchToken === ${JSON.stringify(token)}) {
    return;
  }
  window.__orcaDispatchToken = ${JSON.stringify(token)};

  const MARK = 'data-orca-dispatch-bar';
  const PREFIX = ${JSON.stringify(DISPATCH_CONSOLE_PREFIX)};
  const TOKEN = ${JSON.stringify(token)};

  function send(obj) {
    const payload = JSON.stringify(obj);
    ${sendExpr}
  }

  function extractText(container) {
    const clone = container.cloneNode(true);
    clone.querySelectorAll('[' + MARK + ']').forEach((el) => el.remove());
    return (clone.innerText || clone.textContent || '').trim();
  }
${buildNotebookScannerJsSnippet()}

  function makeBtn(label, action, primary) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.style.cssText = [
      'appearance:none',
      'font:500 12px/1.2 system-ui,-apple-system,"PingFang SC",sans-serif',
      'padding:5px 10px',
      'border-radius:999px',
      'cursor:pointer',
      'transition:opacity .15s',
      primary
        ? 'border:1px solid transparent;background:#1a73e8;color:#fff;'
        : 'border:1px solid rgba(128,128,128,0.35);background:rgba(128,128,128,0.08);color:inherit;'
    ].join(';');
    btn.addEventListener('mouseenter', () => { btn.style.opacity = '0.85'; });
    btn.addEventListener('mouseleave', () => { btn.style.opacity = '1'; });
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const root = btn.closest('model-response, message-content, [data-message-author-role="model"]') || btn.parentElement.parentElement;
      const text = extractText(root);
      send({ token: TOKEN, action, text });
    });
    return btn;
  }

  function scan() {
    if (location.hostname !== 'gemini.google.com') {
      return;
    }
    const nodes = document.querySelectorAll('model-response, [data-message-author-role="model"]');
    nodes.forEach((node) => {
      if (node.querySelector('[' + MARK + ']')) {
        return;
      }
      const text = extractText(node);
      if (text.length < 12) {
        return;
      }
      const bar = document.createElement('div');
      bar.setAttribute(MARK, '1');
      bar.style.cssText = 'display:flex;align-items:center;gap:6px;margin:8px 0 4px;flex-wrap:wrap;';
      bar.appendChild(makeBtn('发给绑定窗口', 'send-bound', true));
      bar.appendChild(makeBtn('新开标签页派发', 'new-tab', false));
      const host = node.querySelector('message-content') || node;
      host.appendChild(bar);
    });
    scanNotebooks(false);
  }

  let timer = null;
  const observer = new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(scan, 250);
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  scan();
})();`
}

export function parseDispatchRescanResult(
  rawMessage: string,
  expectedToken: string,
  currentUrl: string
): {
  replyId: string
  notebooks: ScannedGeminiNotebook[]
  activeNotebook?: ScannedGeminiNotebook
} | null {
  const parsed = unwrapBridgeJson(rawMessage, expectedToken, currentUrl)
  if (!parsed || parsed.type !== 'rescan-result' || typeof parsed.replyId !== 'string') {
    return null
  }
  const rawList = Array.isArray(parsed.notebooks) ? parsed.notebooks : []
  const notebooks = rawList
    .map(toNotebookEntry)
    .filter((item): item is ScannedGeminiNotebook => item !== null)
    .slice(0, 64)
  const activeNotebook = toNotebookEntry(parsed.activeNotebook) ?? undefined
  return { replyId: parsed.replyId, notebooks, activeNotebook }
}

export function parseDispatchFillResult(
  rawMessage: string,
  expectedToken: string,
  currentUrl: string
): { replyId: string; ok: boolean } | null {
  if (!isGeminiOriginUrl(currentUrl) || !expectedToken) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(rawMessage)
    if (!parsed || typeof parsed !== 'object') {
      return null
    }
    const token = 'token' in parsed ? parsed.token : undefined
    const type = 'type' in parsed ? parsed.type : undefined
    const replyId = 'replyId' in parsed ? parsed.replyId : undefined
    const ok = 'ok' in parsed ? parsed.ok : undefined
    if (
      token === expectedToken &&
      type === 'fill-result' &&
      typeof replyId === 'string' &&
      typeof ok === 'boolean'
    ) {
      return { replyId, ok }
    }
  } catch {
    // Ignore non-JSON or unrelated messages.
  }
  return null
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
      return report(true);
    }
    try {
      document.execCommand('selectAll', false, null);
      document.execCommand('insertText', false, value);
    } catch {
      el.textContent = value;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: value, inputType: 'insertText' }));
    }
    return report(true);
  })();`
}
