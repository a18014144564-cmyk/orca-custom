import { buildDispatchActionBarJsSnippet } from './dispatch-gemini-action-bar-script'
import {
  buildAttachGeminiImagesScript,
  buildFillGeminiInputScript,
  buildScrollGeminiToBottomScript,
  type DispatchGeminiImageAttachment
} from './dispatch-gemini-fill-script'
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
  buildAttachGeminiImagesScript,
  buildFillGeminiInputScript,
  buildScrollGeminiToBottomScript,
  buildRescanGeminiNotebooksBridgeScript,
  buildRescanGeminiNotebooksScript,
  type DispatchGeminiImageAttachment,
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
  'ogs.google.com',
  'recaptcha.net',
  'www.recaptcha.net'
])

const GOOGLE_APEX_HOST_RE = /^(?:www\.)?google\.(?:[a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2})$/
const GOOGLE_AUTH_OR_SORRY_PATH_RE = /^\/(?:sorry|recaptcha|signin|accounts|ServiceLogin)(?:\/|$)/i

/** Restrict in-pane navigation to Gemini and Google sign-in/verification/asset hosts; other apps open externally. */
export function isAllowedGoogleUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false
    }
    const host = parsed.hostname.toLowerCase()
    if (
      ALLOWED_EXACT_GOOGLE_HOSTS.has(host) ||
      host.endsWith('.gstatic.com') ||
      host.endsWith('.googleusercontent.com')
    ) {
      return true
    }
    return GOOGLE_APEX_HOST_RE.test(host) && GOOGLE_AUTH_OR_SORRY_PATH_RE.test(parsed.pathname)
  } catch {
    return false
  }
}

/** True for Google/reCAPTCHA hosts that should never be bounced out to the system browser on redirects. */
export function isGoogleInternalRedirectHost(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase()
    return (
      ALLOWED_EXACT_GOOGLE_HOSTS.has(host) ||
      GOOGLE_APEX_HOST_RE.test(host) ||
      host.endsWith('.google.com') ||
      host.endsWith('.gstatic.com') ||
      host.endsWith('.googleusercontent.com') ||
      host.endsWith('.recaptcha.net')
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

export function parseDispatchGeminiStatePayload(
  rawMessage: string,
  expectedToken: string,
  currentUrl: string
): { generating: boolean } | null {
  const parsed = unwrapBridgeJson(rawMessage, expectedToken, currentUrl)
  return parsed && parsed.action === 'gemini-state' && typeof parsed.generating === 'boolean'
    ? { generating: parsed.generating }
    : null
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

${buildNotebookScannerJsSnippet()}
${buildDispatchActionBarJsSnippet()}

  let rafId = 0, lastGenerating = null;
  function reportGenerating() {
    if (location.hostname !== 'gemini.google.com') return false;
    const g = Boolean(document.querySelector(GENERATING_SELECTOR));
    if (g !== lastGenerating) { lastGenerating = g; send({ token: TOKEN, action: 'gemini-state', generating: g }); }
    return g;
  }
  function syncOverlay() {
    rafId = 0;
    if (location.hostname !== 'gemini.google.com') return;
    const isGenerating = reportGenerating();
    if (document.hidden) return;
    ensureStyle();
    const root = ensureOverlayRoot();
    if (document.querySelector('mat-sidenav.mat-drawer-opened, .mat-drawer-backdrop-shown')) { Array.from(root.children).forEach((c) => { c.style.display = 'none'; }); return; }
    syncTaskGoalHighlights(isGenerating);
    const minTop = 52, maxBottom = Math.max(92, window.innerHeight - 86);
    activeBarEls.clear();
    const nodes = Array.from(document.querySelectorAll('model-response, [data-message-author-role="model"]'));
    let lastSentNodeIdx = -1;
    for (let i = nodes.length - 1; sentSigs.size > 0 && i >= 0; i--) {
      if (sentSigs.has(orcaFp(extractText(nodes[i]))) || Array.from(nodes[i].querySelectorAll('code-block')).some((b) => sentSigs.has(orcaFp(extractCodeBlockText(b))))) { lastSentNodeIdx = i; break; }
    }
    nodes.forEach((node, idx) => {
      if (isGenerating && idx === nodes.length - 1) return;
      const actionsRow = node.querySelector(ACTIONS_SELECTOR);
      if (!actionsRow) return;
      const replySig = orcaFp(extractText(node)), replySent = Boolean(replySig && sentSigs.has(replySig)), archivedEarlier = idx < lastSentNodeIdx;
      const replyCollapsed = (replySent || archivedEarlier) && Boolean(replySig) && !userExpandedSigs.has(replySig);
      node.classList.toggle('orca-reply-collapsed', replyCollapsed);
      if (replySent || archivedEarlier) bindCollapsedClick(node, 'orca-reply-collapsed', () => orcaFp(extractText(node)));
      if (replyCollapsed) { const nRect = node.getBoundingClientRect(); if (nRect.width > 120 && nRect.height > 20) placeSentPill(getOrCreateSentPill(node, false, replySig, true), nRect, minTop, maxBottom, true, 8); return; }
      attachCodeBlockBars(node, minTop, maxBottom);
      const btns = actionsRow.querySelectorAll('button'), rect = (btns.length > 0 ? btns[btns.length - 1] : actionsRow).getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const left = Math.min(window.innerWidth - 72, rect.right + 6), top = rect.top + (rect.height - 28) / 2;
        placeBar(getOrCreateResponseBar(node), left, top, minTop, maxBottom);
        if (replySent || archivedEarlier) placeSentPill(getOrCreateSentPill(node, false, replySig, false), { left: 0, right: node.getBoundingClientRect().right, top, bottom: top + 28, height: 28, width: 200 }, minTop, maxBottom, true, left + 70);
      }
    });
    Array.from(root.children).forEach((child) => { const t = barTargets.get(child); if (t && !t.isConnected) child.remove(); else if (!activeBarEls.has(child)) child.style.display = 'none'; });
  }

  function scheduleSync() {
    if (rafId) return;
    rafId = window.requestAnimationFrame(syncOverlay);
  }

  window.addEventListener('scroll', scheduleSync, { capture: true, passive: true });
  window.addEventListener('resize', scheduleSync, { passive: true });
  setInterval(reportGenerating, 1200);
  setInterval(syncOverlay, 1200);
  syncOverlay();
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
