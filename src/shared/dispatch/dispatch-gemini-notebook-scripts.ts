export type ScannedGeminiNotebook = {
  name: string
  url: string
}

export type ParsedNotebookSyncPayload = {
  notebooks: ScannedGeminiNotebook[]
  activeNotebook?: ScannedGeminiNotebook
}

export function buildNotebookScannerJsSnippet(): string {
  return `
  const ICON_SELECTOR = 'mat-icon, svg, [role="img"], .google-symbols, .material-icons, .material-symbols-outlined, [data-orca-dispatch-bar], button[aria-label*="固定"], button[aria-label*="Pin" i], button[aria-label*="更多"], button[aria-label*="More" i]';
  const HEADING_NAMES = new Set(['笔记本', 'notebooks', '我的笔记本']);
  const SKIP_NAMES = new Set(['新建笔记本', '＋ 新建笔记本', '+ 新建笔记本', 'new notebook', '展开', '收起', '更多', 'show more', 'show less', 'see more', '笔记本', 'notebooks', '我的笔记本']);
  let lastNotebookJson = '';

  function cleanLabel(el) {
    const clone = el.cloneNode(true);
    clone.querySelectorAll(ICON_SELECTOR).forEach((node) => node.remove());
    return (clone.innerText || clone.textContent || '').replace(/\\s+/g, ' ').trim();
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
    return document.querySelector(
      'button[aria-label*="主菜单"], button[aria-label*="菜单"], button[aria-label*="Main menu" i], button[aria-label*="menu" i], button[data-test-id*="sidenav" i]'
    );
  }

  function collectNotebookItems() {
    const map = new Map();
    let activeNotebook = null;
    const sidebarRoots = Array.from(document.querySelectorAll('mat-sidenav, bard-sidenav, nav, aside, [role="navigation"]'));
    const roots = sidebarRoots.length > 0 ? sidebarRoots : [document.body];

    const record = (el, name, url) => {
      const clean = name.replace(/^[+＋\\s]+/, '').trim();
      if (!clean || clean.length > 80 || SKIP_NAMES.has(clean.toLowerCase())) return;
      const key = clean.toLowerCase();
      const prev = map.get(key);
      const nextUrl = isSpecificGeminiUrl(url) ? url : (prev ? prev.url : '');
      map.set(key, { name: prev && prev.name ? prev.name : clean, url: nextUrl });
      if (isActiveNode(el) && isSpecificGeminiUrl(location.href)) {
        activeNotebook = { name: clean, url: location.href };
      }
    };

    for (const root of roots) {
      root.querySelectorAll('a[href]').forEach((a) => {
        const href = a.getAttribute('href') || '';
        if (/\\/(notebook|notebooks|gem|gems|project|projects)\\//i.test(href)) {
          record(a, cleanLabel(a), new URL(href, location.origin).href);
        }
      });

      const candidates = root.querySelectorAll('h1, h2, h3, h4, div, span, p, button');
      for (const el of candidates) {
        if (el.children.length > 3) continue;
        const label = cleanLabel(el).toLowerCase();
        if (!HEADING_NAMES.has(label)) continue;
        let container = el.parentElement;
        for (let depth = 0; depth < 3 && container; depth++) {
          const items = container.querySelectorAll('a, button, [role="button"], [role="listitem"], mat-list-item, li');
          if (items.length >= 2) {
            items.forEach((item) => {
              if (item === el || item.contains(el)) return;
              const txt = cleanLabel(item);
              if (!txt || HEADING_NAMES.has(txt.toLowerCase()) || SKIP_NAMES.has(txt.toLowerCase())) return;
              record(item, txt, extractHref(item));
            });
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

  function scanNotebooks(forceOpenMenu) {
    if (location.hostname !== 'gemini.google.com') return;
    const found = collectNotebookItems();
    if (found.notebooks.length === 0 && forceOpenMenu) {
      const btn = findMenuButton();
      if (btn) {
        btn.click();
        setTimeout(() => {
          const retry = collectNotebookItems();
          btn.click();
          emitNotebookPayload(retry);
        }, 450);
        return;
      }
    }
    emitNotebookPayload(found);
  }

  window.__orcaDispatchRescanNotebooks = (forceOpenMenu) => {
    lastNotebookJson = '';
    scanNotebooks(Boolean(forceOpenMenu));
  };`
}

export function buildRescanGeminiNotebooksScript(forceOpenMenu = true): string {
  return `(() => { if (typeof window.__orcaDispatchRescanNotebooks === 'function') { window.__orcaDispatchRescanNotebooks(${forceOpenMenu ? 'true' : 'false'}); return true; } return false; })();`
}

export function buildActivateGeminiNotebookScript(name: string): string {
  return `(() => {
    const target = ${JSON.stringify(name.trim().toLowerCase())};
    if (!target) return false;
    const ICON_SELECTOR = 'mat-icon, svg, [role="img"], .google-symbols, .material-icons, .material-symbols-outlined, [data-orca-dispatch-bar], button[aria-label*="固定"], button[aria-label*="Pin" i], button[aria-label*="更多"], button[aria-label*="More" i]';
    function clean(el) {
      const clone = el.cloneNode(true);
      clone.querySelectorAll(ICON_SELECTOR).forEach((n) => n.remove());
      return (clone.innerText || clone.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase();
    }
    function clickMatch() {
      const nodes = document.querySelectorAll('a, button, [role="button"], [role="listitem"], mat-list-item, li');
      for (const el of nodes) {
        if (clean(el) === target) {
          const clickable = el.querySelector('a, button, [role="button"]') || el;
          clickable.click();
          return true;
        }
      }
      return false;
    }
    if (clickMatch()) return true;
    const btn = document.querySelector(
      'button[aria-label*="主菜单"], button[aria-label*="菜单"], button[aria-label*="Main menu" i], button[aria-label*="menu" i], button[data-test-id*="sidenav" i]'
    );
    if (btn) {
      btn.click();
      setTimeout(() => { clickMatch(); }, 450);
      return true;
    }
    return false;
  })();`
}
