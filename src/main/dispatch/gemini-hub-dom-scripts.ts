import { buildNotebookScannerJsSnippet } from '../../shared/dispatch/dispatch-gemini-notebook-scripts'

const HUB_INPUT_SELECTOR =
  'rich-textarea [contenteditable="true"], div[contenteditable="true"][role="textbox"], textarea'
const HUB_STOP_SELECTOR = 'button[aria-label*="停止"], button[aria-label*="Stop" i]'
const HUB_SEND_SELECTOR =
  'button[aria-label*="发送"], button[aria-label*="Send" i], .send-button-container button'
const HUB_ICON_STRIP =
  'mat-icon, svg, [role="img"], .google-symbols, .material-icons, .material-symbols-outlined, [data-orca-dispatch-bar], .cdk-visually-hidden, .sr-only, .screen-reader-only, button, [role="button"], message-actions, .response-container-header, model-thoughts, .code-block-decoration, .query-file-preview'

const HUB_SIGNED_IN_AVATAR_SELECTOR =
  'a[href*="SignOutOptions"], a[aria-label*="Google 账号"], a[aria-label*="Google Account" i], button[aria-label*="Google 账号"], button[aria-label*="Google Account" i]'
const HUB_SIGN_IN_CTA_SELECTOR = 'a[href*="ServiceLogin"], a[href*="accounts.google.com/v3/signin"]'

export function buildHubCheckLoginScript(): string {
  return `(() => {
    const url = location.href || '';
    const onAccounts = url.includes('accounts.google.com') || url.includes('consent.google.com');
    const hasInput = Boolean(document.querySelector(${JSON.stringify(HUB_INPUT_SELECTOR)}));
    const hasSignedInAvatar = Boolean(document.querySelector(${JSON.stringify(HUB_SIGNED_IN_AVATAR_SELECTOR)}));
    const rawSignInCta = Boolean(document.querySelector(${JSON.stringify(HUB_SIGN_IN_CTA_SELECTOR)}));
    const hasSignInCta = !hasSignedInAvatar && rawSignInCta;
    const loggedIn = !onAccounts && !hasSignInCta && url.includes('gemini.google.com') && hasInput;
    return { loggedIn, hasSignInCta, currentUrl: url, title: document.title || 'Google Gemini' };
  })();`
}

export function buildHubScanNotebooksScript(forceOpenMenu: boolean): string {
  return `new Promise((resolve) => {
    let captured = null;
    function send(obj) {
      captured = obj;
    }
    ${buildNotebookScannerJsSnippet()}
    scanNotebooks(${forceOpenMenu ? 'true' : 'false'}, (result) => {
      if (result && typeof result === 'object') {
        resolve({
          notebooks: Array.isArray(result.notebooks) ? result.notebooks : [],
          activeNotebook: result.activeNotebook || undefined
        });
      } else if (captured && typeof captured === 'object') {
        resolve({
          notebooks: Array.isArray(captured.notebooks) ? captured.notebooks : [],
          activeNotebook: captured.activeNotebook || undefined
        });
      } else {
        resolve({ notebooks: [] });
      }
    });
  });`
}

export function buildHubReadConversationScript(): string {
  return `(() => {
    const strip = ${JSON.stringify(HUB_ICON_STRIP)};
    function clean(el, role) {
      const target =
        role === 'user'
          ? (el.querySelector('.query-text') || el)
          : (el.querySelector('message-content .markdown, .markdown, message-content') || el);
      const clone = target.cloneNode(true);
      clone.querySelectorAll(strip).forEach((n) => n.remove());
      clone.querySelectorAll('br').forEach((n) => n.replaceWith(document.createTextNode('\\n')));
      clone.querySelectorAll('p, li, h1, h2, h3, h4, pre, tr, blockquote').forEach((n) => {
        n.appendChild(document.createTextNode('\\n'));
      });
      clone.querySelectorAll('p, h1, h2, h3, h4, pre, blockquote').forEach((n) => {
        n.appendChild(document.createTextNode('\\n'));
      });
      let text = (clone.textContent || '');
      if (role === 'user') {
        text = text.replace(/^(?:你说|You said)\\s*[:：]?\\s*/i, '');
      } else {
        text = text.replace(/^(?:Gemini\\s*说|Gemini\\s*said)\\s*[:：]?\\s*/i, '');
      }
      return text.replace(/\\n[ \\t]+/g, '\\n').replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, 12000);
    }
    const rawNodes = Array.from(
      document.querySelectorAll(
        'user-query, [data-message-author-role="user"], model-response, [data-message-author-role="model"]'
      )
    );
    const filtered = rawNodes.filter((el) => {
      const tag = el.tagName.toLowerCase();
      if (tag === 'user-query' || tag === 'model-response') return true;
      return !el.closest('user-query, model-response');
    });
    const messages = [];
    filtered.forEach((el, idx) => {
      const tag = el.tagName.toLowerCase();
      const role = tag === 'user-query' || el.getAttribute('data-message-author-role') === 'user' ? 'user' : 'model';
      const text = clean(el, role);
      if (!text) return;
      messages.push({ id: role + '_' + idx, role, text });
    });
    const generating = Boolean(document.querySelector(${JSON.stringify(HUB_STOP_SELECTOR)}));
    const url = location.href || '';
    const onAccounts = url.includes('accounts.google.com') || url.includes('consent.google.com');
    const hasInput = Boolean(document.querySelector(${JSON.stringify(HUB_INPUT_SELECTOR)}));
    const hasSignedInAvatar = Boolean(document.querySelector(${JSON.stringify(HUB_SIGNED_IN_AVATAR_SELECTOR)}));
    const rawSignInCta = Boolean(document.querySelector(${JSON.stringify(HUB_SIGN_IN_CTA_SELECTOR)}));
    const hasSignInCta = !hasSignedInAvatar && rawSignInCta;
    return {
      loggedIn: !onAccounts && !hasSignInCta && url.includes('gemini.google.com') && hasInput,
      conversationUrl: url,
      title: document.title || 'Google Gemini',
      generating,
      messages: messages.slice(-30)
    };
  })();`
}

export function buildHubSendMessageScript(text: string): string {
  return `new Promise((resolve) => {
    const modelNodes = Array.from(document.querySelectorAll('model-response, [data-message-author-role="model"]'))
      .filter((el) => el.tagName.toLowerCase() === 'model-response' || !el.closest('model-response'));
    const prevCount = modelNodes.length;
    const prevLast = modelNodes.length > 0
      ? ((modelNodes[modelNodes.length - 1].querySelector('message-content .markdown, .markdown, message-content') || modelNodes[modelNodes.length - 1]).innerText || '').trim()
      : '';

    const el = document.querySelector(${JSON.stringify(HUB_INPUT_SELECTOR)});
    if (!el) {
      resolve({ sent: false, reason: 'no_input', prevCount, prevLast });
      return;
    }
    el.focus();
    const value = ${JSON.stringify(text)};
    if (el.tagName === 'TEXTAREA') {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      if (setter) {
        setter.call(el, value);
      } else {
        el.value = value;
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      try {
        document.execCommand('selectAll', false, null);
        document.execCommand('insertText', false, value);
      } catch {
        el.textContent = value;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, data: value, inputType: 'insertText' }));
      }
    }

    setTimeout(() => {
      const sendBtn = Array.from(document.querySelectorAll(${JSON.stringify(HUB_SEND_SELECTOR)}))
        .find((b) => !b.disabled && b.getAttribute('aria-disabled') !== 'true');
      if (sendBtn) {
        sendBtn.click();
        resolve({ sent: true, prevCount, prevLast });
        return;
      }
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
      el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
      resolve({ sent: true, prevCount, prevLast });
    }, 260);
  });`
}
