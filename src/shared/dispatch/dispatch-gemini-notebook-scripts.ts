export type ScannedGeminiNotebook = {
  name: string
  url: string
}

export type ParsedNotebookSyncPayload = {
  notebooks: ScannedGeminiNotebook[]
  activeNotebook?: ScannedGeminiNotebook
}

const MENU_BUTTON_SELECTOR =
  'button[aria-label*="主菜单"], button[aria-label*="菜单"], button[aria-label*="侧边栏"], button[aria-label*="边栏"], button[aria-label*="Main menu" i], button[aria-label*="menu" i], button[aria-label*="sidebar" i], button[aria-label*="navigation" i], button[data-test-id*="sidenav" i], button[data-test-id*="side-nav" i], button[data-test-id*="menu" i]'

export function buildNotebookScannerJsSnippet(): string {
  return `
  const ICON_SELECTOR = 'mat-icon, svg, [role="img"], .google-symbols, .material-icons, .material-symbols-outlined, [data-orca-dispatch-bar], button[aria-label*="固定"], button[aria-label*="Pin" i], button[aria-label*="更多"], button[aria-label*="More" i]';
  const HEADING_NAMES = new Set(['笔记本', 'notebooks', '我的笔记本']);
  const SKIP_NAMES = new Set(['新建笔记本', '＋ 新建笔记本', '+ 新建笔记本', 'new notebook', '展开', '收起', '更多', 'show more', 'show less', 'see more', '笔记本', 'notebooks', '我的笔记本']);
  let lastNotebookJson = '';
  let lastPassiveScanAt = 0;

  function fastText(el) {
    return (el.textContent || '').replace(/\\s+/g, ' ').trim();
  }

  function cleanLabel(el) {
    const raw = fastText(el);
    if (!raw) return '';
    if (!el.querySelector(ICON_SELECTOR)) return raw;
    const clone = el.cloneNode(true);
    clone.querySelectorAll(ICON_SELECTOR).forEach((node) => node.remove());
    return (clone.textContent || '').replace(/\\s+/g, ' ').trim();
  }

  function isSpecificGeminiUrl(raw) {
    try {
      const u = new URL(raw, location.origin);
      if (u.hostname.toLowerCase() !== 'gemini.google.com') return false;
      const p = u.pathname.replace(/\\/+$/, '') || '/';
      const blank = p === '/' || p === '/app' || /^\\/u\\/\\d+(\\/app)?$/.test(p);
      return !(blank && u.search.length <= 1);
    } catch { return false; }
  }

  function isActiveNode(el) {
    if (!el) return false;
    return (
      el.getAttribute('aria-current') === 'page' ||
      el.getAttribute('aria-selected') === 'true' ||
      el.classList.contains('selected') ||
      el.classList.contains('active') ||
      Boolean(el.querySelector('[aria-current="page"], [aria-selected="true"], .selected, .active'))
    );
  }

  function extractHref(el) {
    const a = el.tagName === 'A' ? el : el.querySelector('a[href]');
    const href = a && a.getAttribute('href') ? new URL(a.getAttribute('href'), location.origin).href : '';
    return isSpecificGeminiUrl(href) ? href : '';
  }

  function findMenuButton() {
    return document.querySelector(${JSON.stringify(MENU_BUTTON_SELECTOR)});
  }

  function collectNotebookItems() {
    const map = new Map();
    let activeNotebook = null;
    const sidebarRoots = Array.from(document.querySelectorAll('mat-sidenav, bard-sidenav, nav, aside, [role="navigation"]'));
    if (sidebarRoots.length === 0) {
      return { notebooks: [], activeNotebook: null };
    }

    const record = (el, name, url) => {
      const clean = name.replace(/^[+＋\\s]+/, '').trim();
      if (!clean || clean.length > 80 || SKIP_NAMES.has(clean.toLowerCase())) return false;
      const key = clean.toLowerCase();
      const prev = map.get(key);
      const nextUrl = isSpecificGeminiUrl(url) ? url : (prev ? prev.url : '');
      map.set(key, { name: prev && prev.name ? prev.name : clean, url: nextUrl });
      if (isActiveNode(el) && isSpecificGeminiUrl(location.href)) {
        activeNotebook = { name: clean, url: location.href };
      }
      return true;
    };

    for (const root of sidebarRoots) {
      root.querySelectorAll('a[href]').forEach((a) => {
        const href = a.getAttribute('href') || '';
        if (/\\/(notebook|notebooks|gem|gems|project|projects)\\//i.test(href)) {
          record(a, cleanLabel(a), new URL(href, location.origin).href);
        }
      });

      const candidates = root.querySelectorAll('h1, h2, h3, h4, div, span, p, button');
      for (const el of candidates) {
        if (el.children.length > 3) continue;
        const quick = fastText(el);
        if (!quick || quick.length > 32) continue;
        const label = cleanLabel(el).toLowerCase();
        if (!HEADING_NAMES.has(label)) continue;
        let container = el.parentElement;
        for (let depth = 0; depth <= 4 && container; depth++) {
          let recordedInContainer = 0;
          const items = container.querySelectorAll('a, button, [role="button"], [role="listitem"], mat-list-item, li');
          items.forEach((item) => {
            if (item === el || item.contains(el)) return;
            const txt = cleanLabel(item);
            if (!txt || HEADING_NAMES.has(txt.toLowerCase()) || SKIP_NAMES.has(txt.toLowerCase())) return;
            if (record(item, txt, extractHref(item))) {
              recordedInContainer += 1;
            }
          });
          if (recordedInContainer > 0) {
            break;
          }
          container = container.nextElementSibling || container.parentElement;
        }
      }
    }

    return { notebooks: Array.from(map.values()).slice(0, 48), activeNotebook };
  }

  function emitNotebookPayload(result) {
    if (result.notebooks.length === 0 && !result.activeNotebook) return;
    const json = JSON.stringify(result);
    if (json !== lastNotebookJson) {
      lastNotebookJson = json;
      send({ token: TOKEN, action: 'sync-notebooks', notebooks: result.notebooks, activeNotebook: result.activeNotebook || undefined });
    }
  }

  function pollNotebooksAfterOpen(btn, onDone) {
    const start = Date.now();
    let prevKey = '';
    let stableHits = 0;
    const tick = () => {
      const retry = collectNotebookItems();
      const key = JSON.stringify(retry.notebooks);
      if (retry.notebooks.length > 0) {
        stableHits = key === prevKey ? stableHits + 1 : 0;
        prevKey = key;
        if (stableHits >= 1 || Date.now() - start >= 2200) {
          btn.click();
          onDone(retry);
          return;
        }
      } else if (Date.now() - start >= 2200) {
        btn.click();
        onDone(retry);
        return;
      }
      setTimeout(tick, 250);
    };
    setTimeout(tick, 250);
  }

  function scanNotebooks(forceOpenMenu, onDone) {
    const finish = typeof onDone === 'function' ? onDone : emitNotebookPayload;
    if (location.hostname !== 'gemini.google.com') {
      finish({ notebooks: [], activeNotebook: null });
      return;
    }
    if (!forceOpenMenu && typeof onDone !== 'function') {
      const now = Date.now();
      if (now - lastPassiveScanAt < 15000) {
        return;
      }
      lastPassiveScanAt = now;
    }
    const found = collectNotebookItems();
    if (found.notebooks.length === 0 && forceOpenMenu) {
      const btn = findMenuButton();
      if (btn) {
        btn.click();
        pollNotebooksAfterOpen(btn, (retry) => {
          emitNotebookPayload(retry);
          if (typeof onDone === 'function') onDone(retry);
        });
        return;
      }
    }
    emitNotebookPayload(found);
    if (typeof onDone === 'function') onDone(found);
  }

  window.__orcaDispatchRescanNotebooks = (forceOpenMenu) => {
    lastNotebookJson = '';
    return new Promise((resolve) => {
      scanNotebooks(Boolean(forceOpenMenu), resolve);
    });
  };`
}

export function buildRescanGeminiNotebooksScript(forceOpenMenu = true): string {
  return `(() => { if (typeof window.__orcaDispatchRescanNotebooks === 'function') { return window.__orcaDispatchRescanNotebooks(${forceOpenMenu ? 'true' : 'false'}); } return Promise.resolve({ notebooks: [], activeNotebook: null }); })();`
}

export function buildRescanGeminiNotebooksBridgeScript(
  token: string,
  replyId: string,
  forceOpenMenu = true
): string {
  return `(() => {
    const report = (res) => {
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify({
          token: ${JSON.stringify(token)},
          type: 'rescan-result',
          replyId: ${JSON.stringify(replyId)},
          notebooks: res && Array.isArray(res.notebooks) ? res.notebooks : [],
          activeNotebook: res && res.activeNotebook ? res.activeNotebook : undefined
        }));
      }
    };
    if (typeof window.__orcaDispatchRescanNotebooks === 'function') {
      Promise.resolve(window.__orcaDispatchRescanNotebooks(${forceOpenMenu ? 'true' : 'false'}))
        .then(report)
        .catch(() => report({ notebooks: [] }));
    } else {
      report({ notebooks: [] });
    }
  })();`
}

export function buildActivateGeminiNotebookScript(name: string): string {
  return `(() => {
    const target = ${JSON.stringify(name.trim().toLowerCase())};
    if (!target) return false;
    if (window.__orcaDispatchActivateTimer) {
      clearTimeout(window.__orcaDispatchActivateTimer);
      window.__orcaDispatchActivateTimer = null;
    }
    const ICON_SELECTOR = 'mat-icon, svg, [role="img"], .google-symbols, .material-icons, .material-symbols-outlined, [data-orca-dispatch-bar], button[aria-label*="固定"], button[aria-label*="Pin" i], button[aria-label*="更多"], button[aria-label*="More" i]';
    const SIDEBAR_SELECTOR = 'mat-sidenav, bard-sidenav, nav, aside, [role="navigation"]';
    const ITEM_SELECTOR = 'a, button, [role="button"], [role="listitem"], mat-list-item, li';
    function clean(el) {
      const clone = el.cloneNode(true);
      clone.querySelectorAll(ICON_SELECTOR).forEach((n) => n.remove());
      return (clone.innerText || clone.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase();
    }
    function findAndClickIn(root) {
      const nodes = root.querySelectorAll(ITEM_SELECTOR);
      for (const el of nodes) {
        if (clean(el) === target) {
          const clickable = el.matches('a, button, [role="button"]')
            ? el
            : (el.querySelector('a, button, [role="button"]') || el);
          clickable.click();
          return true;
        }
      }
      return false;
    }
    function clickMatch() {
      const sidebars = Array.from(document.querySelectorAll(SIDEBAR_SELECTOR));
      for (const root of sidebars) {
        if (findAndClickIn(root)) return true;
      }
      return findAndClickIn(document);
    }
    function closeOverlayIfOpen(btn) {
      const hasBackdrop = Boolean(document.querySelector('.cdk-overlay-backdrop, [data-test-id*="overlay-backdrop" i]'));
      if (hasBackdrop && btn.getAttribute('aria-expanded') === 'true') {
        btn.click();
      }
    }
    if (clickMatch()) return true;
    const btn = document.querySelector(${JSON.stringify(MENU_BUTTON_SELECTOR)});
    if (btn) {
      btn.click();
      const delays = [200, 450, 800, 1200];
      let step = 0;
      const attempt = () => {
        if (clickMatch()) {
          window.__orcaDispatchActivateTimer = setTimeout(() => {
            window.__orcaDispatchActivateTimer = null;
            closeOverlayIfOpen(btn);
          }, 120);
          return;
        }
        step += 1;
        if (step < delays.length) {
          window.__orcaDispatchActivateTimer = setTimeout(attempt, delays[step] - delays[step - 1]);
        } else {
          window.__orcaDispatchActivateTimer = null;
        }
      };
      window.__orcaDispatchActivateTimer = setTimeout(attempt, delays[0]);
      return true;
    }
    return false;
  })();`
}
