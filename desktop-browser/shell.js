'use strict';

(async function () {
  const api = window.visionBrowser;
  if (!api) return;

  const tabStrip = document.getElementById('tabStrip');
  const btnNewTab = document.getElementById('btnNewTab');
  const btnReopenTab = document.getElementById('btnReopenTab');
  const btnBack = document.getElementById('btnBack');
  const btnForward = document.getElementById('btnForward');
  const btnReloadStop = document.getElementById('btnReloadStop');
  const btnHome = document.getElementById('btnHome');
  const btnBookmark = document.getElementById('btnBookmark');
  const btnZoomReset = document.getElementById('btnZoomReset');
  const btnEmergencyStop = document.getElementById('btnEmergencyStop');
  const btnSidePanel = document.getElementById('btnSidePanel');
  const btnCloseSide = document.getElementById('btnCloseSide');
  const btnStopAgent = document.getElementById('btnStopAgent');
  const btnSummarize = document.getElementById('btnSummarize');
  const btnExplainSel = document.getElementById('btnExplainSel');
  const btnCompareTabs = document.getElementById('btnCompareTabs');
  const btnRunAgent = document.getElementById('btnRunAgent');
  const omnibox = document.getElementById('omnibox');
  const profileSelect = document.getElementById('profileSelect');
  const workspace = document.getElementById('workspace');
  const homeStage = document.getElementById('homeStage');
  const homeSearchForm = document.getElementById('homeSearchForm');
  const homeSearchInput = document.getElementById('homeSearchInput');
  const searchVerticals = document.getElementById('searchVerticals');
  const shortcuts = document.getElementById('shortcuts');
  const sidePanel = document.getElementById('sidePanel');
  const sideResizer = document.getElementById('sideResizer');
  const sideMessages = document.getElementById('sideMessages');
  const askForm = document.getElementById('askForm');
  const askInput = document.getElementById('askInput');
  const statusLine = document.getElementById('statusLine');
  const errorBanner = document.getElementById('errorBanner');
  const findBar = document.getElementById('findBar');
  const findInput = document.getElementById('findInput');
  const findCount = document.getElementById('findCount');
  const btnFindPrev = document.getElementById('btnFindPrev');
  const btnFindNext = document.getElementById('btnFindNext');
  const btnFindClose = document.getElementById('btnFindClose');
  const drawer = document.getElementById('drawer');
  const drawerTitle = document.getElementById('drawerTitle');
  const drawerBody = document.getElementById('drawerBody');
  const btnDrawerClose = document.getElementById('btnDrawerClose');
  const btnDrawerBookmarks = document.getElementById('btnDrawerBookmarks');
  const btnDrawerHistory = document.getElementById('btnDrawerHistory');
  const btnDrawerDownloads = document.getElementById('btnDrawerDownloads');
  const btnDrawerSettings = document.getElementById('btnDrawerSettings');

  let currentState = {
    tabs: [],
    activeTabId: null,
    sidePanelOpen: false,
    sidePanelWidth: 372,
    findBarOpen: false,
    profileId: 'prof_default',
    searchEngine: 'google',
    automationPaused: false,
    downloads: [],
  };
  let openDrawer = null;

  function showError(msg) {
    if (!msg) {
      errorBanner.style.display = 'none';
      return;
    }
    errorBanner.textContent = msg;
    errorBanner.style.display = 'block';
  }

  function appendSideMessage(text, role) {
    const div = document.createElement('div');
    div.className = role === 'user' ? 'msg user' : role === 'warn' ? 'msg warn' : 'msg';
    div.textContent = text;
    sideMessages.appendChild(div);
    sideMessages.scrollTop = sideMessages.scrollHeight;
  }

  function getActiveTab() {
    return (currentState.tabs || []).find((t) => t.id === currentState.activeTabId) || null;
  }

  function render(state) {
    currentState = state;
    Array.from(tabStrip.querySelectorAll('.tab')).forEach((el) => el.remove());

    for (const tab of state.tabs || []) {
      const el = document.createElement('div');
      el.className = `tab${tab.active ? ' active' : ''}${tab.pinned ? ' pinned' : ''}`;
      el.title = tab.url || tab.title;
      if (tab.favicon) {
        const img = document.createElement('img');
        img.className = 'tab-favicon';
        img.src = tab.favicon;
        img.alt = '';
        el.appendChild(img);
      }
      if (tab.groupName) {
        const grp = document.createElement('span');
        grp.className = 'tab-group';
        grp.textContent = tab.groupName;
        el.appendChild(grp);
      }
      const title = document.createElement('span');
      title.className = 'tab-title';
      title.textContent = tab.loading ? 'Loading...' : tab.pinned ? (tab.title || 'Pin').slice(0, 6) : tab.title || 'New Tab';
      el.appendChild(title);

      if (!tab.pinned) {
        const close = document.createElement('button');
        close.className = 'tab-close';
        close.textContent = '×';
        close.title = 'Close tab';
        close.addEventListener('click', (e) => {
          e.stopPropagation();
          api.closeTab(tab.id);
        });
        el.appendChild(close);
      }

      el.addEventListener('click', () => api.selectTab(tab.id));
      el.addEventListener('auxclick', (e) => {
        if (e.button === 1 && !tab.pinned) api.closeTab(tab.id);
      });
      tabStrip.insertBefore(el, btnNewTab);
    }

    const active = getActiveTab();
    if (active) {
      if (document.activeElement !== omnibox) {
        omnibox.value = active.url === 'about:blank' ? '' : active.url;
      }
      btnBack.disabled = !active.canGoBack;
      btnForward.disabled = !active.canGoForward;
      btnReloadStop.textContent = active.loading ? '✕' : '↻';
      btnReloadStop.title = active.loading ? 'Stop loading' : 'Reload';
      btnZoomReset.textContent = `${Math.round((active.zoomFactor || 1) * 100)}%`;
      homeStage.style.display = active.url === 'about:blank' ? 'flex' : 'none';
    }

    btnReopenTab.disabled = !state.closedCount;
    btnEmergencyStop.classList.toggle('active', Boolean(state.automationPaused));
    btnEmergencyStop.title = state.automationPaused
      ? 'Automation Paused — Click to resume'
      : 'Emergency Stop Automation (Ctrl+Shift+Esc)';

    findBar.classList.toggle('open', Boolean(state.findBarOpen));
    workspace.classList.toggle('find-open', Boolean(state.findBarOpen));
    sidePanel.classList.toggle('open', Boolean(state.sidePanelOpen));
    sideResizer.classList.toggle('open', Boolean(state.sidePanelOpen));
    sidePanel.style.width = `${state.sidePanelWidth || 372}px`;

    statusLine.textContent = `v${state.appVersion || '1.0.0'} · Default search: ${(state.searchEngine || 'google').toUpperCase()} · Backend: ${state.backendUrl || 'http://127.0.0.1:3000'}${state.automationPaused ? ' · AUTOMATION PAUSED' : ''}`;

    if (openDrawer === 'downloads') {
      renderDownloadsDrawer();
    }
  }

  function makeDrawerItem(titleText, subText, actions) {
    const card = document.createElement('div');
    card.className = 'drawer-item';
    const title = document.createElement('div');
    title.className = 'drawer-item-title';
    title.textContent = titleText;
    const sub = document.createElement('div');
    sub.className = 'drawer-item-sub';
    sub.textContent = subText;
    card.appendChild(title);
    card.appendChild(sub);
    if (actions && actions.length) {
      const row = document.createElement('div');
      row.className = 'drawer-actions';
      for (const act of actions) {
        const b = document.createElement('button');
        b.className = act.primary ? 'btn' : 'btn secondary';
        b.textContent = act.label;
        b.addEventListener('click', act.onClick);
        row.appendChild(b);
      }
      card.appendChild(row);
    }
    return card;
  }

  function renderDownloadsDrawer() {
    drawerTitle.textContent = 'Downloads';
    drawerBody.innerHTML = '';
    const list = currentState.downloads || [];
    if (!list.length) {
      drawerBody.appendChild(makeDrawerItem('No downloads yet', 'Files require approval before saving.', []));
      return;
    }
    for (const d of list) {
      const pct = d.totalBytes > 0 ? ` (${Math.round((d.receivedBytes / d.totalBytes) * 100)}%)` : '';
      const actions = [];
      if (d.state === 'progressing') {
        actions.push({ label: 'Cancel', onClick: () => api.downloadAction(d.id, 'cancel') });
      }
      if (d.state === 'completed') {
        actions.push({ label: 'Open', primary: true, onClick: () => api.downloadAction(d.id, 'open') });
        actions.push({ label: 'Show Folder', onClick: () => api.downloadAction(d.id, 'show') });
      }
      actions.push({ label: 'Remove', onClick: () => api.downloadAction(d.id, 'remove') });
      drawerBody.appendChild(
        makeDrawerItem(
          `${d.filename}${d.isExecutable ? ' [EXE]' : ''}`,
          `${d.state}${pct} · ${String(d.url || '').split('?')[0]}`,
          actions,
        ),
      );
    }
  }

  async function showDrawer(kind) {
    if (openDrawer === kind) {
      openDrawer = null;
      drawer.classList.remove('open');
      return;
    }
    openDrawer = kind;
    drawer.classList.add('open');
    drawerBody.innerHTML = '';

    if (kind === 'downloads') {
      renderDownloadsDrawer();
      return;
    }

    if (kind === 'bookmarks') {
      drawerTitle.textContent = 'Bookmarks';
      const res = await api.backendFetch(`/api/browser/bookmarks?profileId=${encodeURIComponent(currentState.profileId)}`, 'GET');
      const items = res.ok && Array.isArray(res.data.bookmarks) ? res.data.bookmarks : [];
      if (!items.length) {
        drawerBody.appendChild(makeDrawerItem('No bookmarks yet', 'Click the star icon in the toolbar to save a page.', []));
        return;
      }
      for (const bm of items) {
        drawerBody.appendChild(
          makeDrawerItem(bm.title || bm.url, `${bm.folder || 'General'} · ${bm.url}`, [
            { label: 'Open', primary: true, onClick: () => { api.navigate(bm.url); drawer.classList.remove('open'); openDrawer = null; } },
            { label: 'Delete', onClick: async () => { await api.backendFetch(`/api/browser/bookmarks/${encodeURIComponent(bm.id)}`, 'DELETE'); openDrawer = null; showDrawer('bookmarks'); } },
          ]),
        );
      }
      return;
    }

    if (kind === 'history') {
      drawerTitle.textContent = 'History';
      const res = await api.backendFetch(`/api/browser/history?profileId=${encodeURIComponent(currentState.profileId)}`, 'GET');
      const items = res.ok && Array.isArray(res.data.history) ? res.data.history : [];
      const clearBtn = document.createElement('button');
      clearBtn.className = 'btn crimson';
      clearBtn.textContent = 'Clear All History';
      clearBtn.addEventListener('click', async () => {
        await api.backendFetch(`/api/browser/history?profileId=${encodeURIComponent(currentState.profileId)}`, 'DELETE');
        openDrawer = null;
        showDrawer('history');
      });
      drawerBody.appendChild(clearBtn);
      for (const h of items.slice(0, 60)) {
        drawerBody.appendChild(
          makeDrawerItem(h.title || h.url, `${h.url}`, [
            { label: 'Open', primary: true, onClick: () => { api.navigate(h.url); drawer.classList.remove('open'); openDrawer = null; } },
            { label: 'Remove', onClick: async () => { await api.backendFetch(`/api/browser/history/${encodeURIComponent(h.id)}?profileId=${encodeURIComponent(currentState.profileId)}`, 'DELETE'); openDrawer = null; showDrawer('history'); } },
          ]),
        );
      }
      return;
    }

    if (kind === 'settings') {
      drawerTitle.textContent = 'Browser Settings';
      const engSelect = document.createElement('select');
      engSelect.className = 'profile-select';
      for (const [val, label] of [
        ['google', 'Google Search (Default)'],
        ['duckduckgo', 'DuckDuckGo'],
        ['wikipedia', 'Wikipedia'],
      ]) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = label;
        if (currentState.searchEngine === val) opt.selected = true;
        engSelect.appendChild(opt);
      }
      engSelect.addEventListener('change', async () => {
        await api.setSearchEngine(engSelect.value);
        await api.backendFetch('/api/browser/settings', 'PATCH', {
          profileId: currentState.profileId,
          defaultSearchEngine: engSelect.value,
        });
      });
      const engCard = makeDrawerItem('Default Search Engine', 'Address bar queries open directly in this search engine.', []);
      engCard.appendChild(engSelect);
      drawerBody.appendChild(engCard);

      drawerBody.appendChild(
        makeDrawerItem('Clear Website Data', 'Wipes cookies, cache, and storage for the current profile partition.', [
          {
            label: 'Clear Profile Data',
            onClick: async () => {
              const r = await api.clearWebsiteData();
              appendSideMessage(r.ok ? 'Cleared profile website data.' : 'Failed to clear data.', r.ok ? 'assistant' : 'warn');
            },
          },
        ]),
      );

      drawerBody.appendChild(
        makeDrawerItem(
          'Updates',
          (currentState.updaterStatus && currentState.updaterStatus.message) || `Current version v${currentState.appVersion || '1.0.0'}`,
          [
            {
              label: 'Check for Updates',
              primary: true,
              onClick: async () => {
                const r = await api.checkUpdates();
                appendSideMessage(r.ok ? `Update check complete (${r.version || 'latest'}).` : `Update check skipped: ${r.reason}`, 'assistant');
              },
            },
          ],
        ),
      );
    }
  }

  async function navigateInput(raw, vertical = 'all') {
    showError('');
    const res = await api.navigate(raw, vertical);
    if (!res.ok) showError(res.error || 'Navigation blocked.');
  }

  async function runQuickAsk(question, mode) {
    appendSideMessage(question, 'user');
    const extracted = await api.extractActivePage();
    if (!extracted.ok && mode !== 'agent' && mode !== 'compare') {
      appendSideMessage(extracted.error || 'Open a webpage first.', 'warn');
      return;
    }

    if (mode === 'agent') {
      const res = await api.backendFetch('/api/browser/agent/run', 'POST', {
        profileId: currentState.profileId,
        objective: question,
        selectedText: extracted.ok ? extracted.page.selection : undefined,
      });
      if (res.status === 409 && res.data) {
        const msg =
          (res.data.task && res.data.task.summary) ||
          res.data.error ||
          'Sensitive action blocked until approved.';
        appendSideMessage(`Confirmation required: ${msg}`, 'warn');
        return;
      }
      if (res.ok && res.data && res.data.task) {
        const stepsText = (res.data.task.steps || []).map((s) => `• [${s.status}] ${s.label}: ${s.detail}`).join('\n');
        appendSideMessage(`${res.data.task.summary || 'Task finished.'}\n${stepsText}`, 'assistant');
      } else {
        appendSideMessage(`Agent error: ${(res.data && res.data.error) || 'Backend unreachable.'}`, 'warn');
      }
      return;
    }

    if (mode === 'compare') {
      const res = await api.backendFetch('/api/browser/compare', 'POST', {
        profileId: currentState.profileId,
        question,
      });
      appendSideMessage(
        res.ok && res.data && res.data.comparison
          ? res.data.comparison
          : `Error: ${(res.data && res.data.error) || 'Open at least two tabs to compare.'}`,
        res.ok ? 'assistant' : 'warn',
      );
      return;
    }

    const created = await api.backendFetch('/api/browser/tabs', 'POST', {
      profileId: currentState.profileId,
      url: extracted.page.url,
      title: extracted.page.title,
    });
    const tabId = created.ok && created.data && created.data.tab ? created.data.tab.id : null;
    if (!tabId) {
      appendSideMessage('VISION backend unreachable. Check VISION_BACKEND_URL.', 'warn');
      return;
    }
    const route = mode === 'summarize' ? `/api/browser/tabs/${encodeURIComponent(tabId)}/summarize` : `/api/browser/tabs/${encodeURIComponent(tabId)}/ask`;
    const askRes = await api.backendFetch(route, 'POST', mode === 'summarize' ? {} : { question });
    appendSideMessage(
      askRes.ok && askRes.data && (askRes.data.answer || askRes.data.summary)
        ? askRes.data.answer || askRes.data.summary
        : `Error: ${(askRes.data && askRes.data.error) || 'Unable to process request.'}`,
      askRes.ok ? 'assistant' : 'warn',
    );
    await api.backendFetch(`/api/browser/tabs/${encodeURIComponent(tabId)}`, 'DELETE');
  }

  btnNewTab.addEventListener('click', () => api.newTab());
  btnReopenTab.addEventListener('click', () => api.reopenClosedTab());
  btnBack.addEventListener('click', () => api.goBack());
  btnForward.addEventListener('click', () => api.goForward());
  btnReloadStop.addEventListener('click', () => {
    const active = getActiveTab();
    if (active && active.loading) api.stopLoading();
    else api.reload();
  });
  btnHome.addEventListener('click', () => api.goHome());
  btnZoomReset.addEventListener('click', () => api.setZoom(1));
  btnEmergencyStop.addEventListener('click', () => {
    if (currentState.automationPaused) api.setAutomationPaused(false);
    else api.emergencyStop();
  });
  btnSidePanel.addEventListener('click', () => api.toggleSidePanel());
  btnCloseSide.addEventListener('click', () => api.toggleSidePanel(false));
  btnStopAgent.addEventListener('click', async () => {
    await api.backendFetch('/api/browser/agent/stop', 'POST', { profileId: currentState.profileId });
    appendSideMessage('Active AI task stop requested.', 'warn');
  });

  btnSummarize.addEventListener('click', () => runQuickAsk('Summarize this page', 'summarize'));
  btnExplainSel.addEventListener('click', async () => {
    const ex = await api.extractActivePage();
    if (ex.ok && ex.page.selection) {
      runQuickAsk(`Explain this selected text clearly:\n\n${ex.page.selection}`, 'ask');
    } else {
      appendSideMessage('Highlight text on the webpage first, then click Explain Selection.', 'warn');
    }
  });
  btnCompareTabs.addEventListener('click', () => runQuickAsk('Compare my open tabs', 'compare'));
  btnRunAgent.addEventListener('click', () => {
    const q = askInput.value.trim();
    if (!q) {
      appendSideMessage('Type a task in the box below, then click Run Agent Task.', 'assistant');
      return;
    }
    askInput.value = '';
    runQuickAsk(q, 'agent');
  });

  btnDrawerBookmarks.addEventListener('click', () => showDrawer('bookmarks'));
  btnDrawerHistory.addEventListener('click', () => showDrawer('history'));
  btnDrawerDownloads.addEventListener('click', () => showDrawer('downloads'));
  btnDrawerSettings.addEventListener('click', () => showDrawer('settings'));
  btnDrawerClose.addEventListener('click', () => { openDrawer = null; drawer.classList.remove('open'); });

  btnFindPrev.addEventListener('click', () => api.findInPage(findInput.value, { forward: false, findNext: true }));
  btnFindNext.addEventListener('click', () => api.findInPage(findInput.value, { forward: true, findNext: true }));
  btnFindClose.addEventListener('click', () => api.toggleFindBar(false));
  findInput.addEventListener('input', () => api.findInPage(findInput.value, { forward: true, findNext: false }));
  findInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') api.findInPage(findInput.value, { forward: !e.shiftKey, findNext: true });
    if (e.key === 'Escape') api.toggleFindBar(false);
  });

  omnibox.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') navigateInput(omnibox.value);
  });

  homeSearchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    navigateInput(homeSearchInput.value, 'all');
  });

  searchVerticals.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-vertical]');
    if (!btn) return;
    const vertical = btn.getAttribute('data-vertical');
    const q = homeSearchInput.value.trim() || omnibox.value.trim();
    if (q) navigateInput(q, vertical);
    else homeSearchInput.focus();
  });

  shortcuts.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-url]');
    if (!btn) return;
    navigateInput(btn.getAttribute('data-url'));
  });

  btnBookmark.addEventListener('click', async () => {
    const active = getActiveTab();
    if (!active || active.url === 'about:blank') return;
    const res = await api.backendFetch('/api/browser/bookmarks', 'POST', {
      profileId: currentState.profileId,
      url: active.url,
      title: active.title,
      folder: 'Desktop',
    });
    appendSideMessage(
      res.ok ? `Bookmarked: ${active.title}` : `Could not save bookmark: ${(res.data && res.data.error) || 'Backend offline'}`,
      res.ok ? 'assistant' : 'warn',
    );
  });

  profileSelect.addEventListener('change', async () => {
    const res = await api.setProfile(profileSelect.value);
    if (res && res.ok === false) {
      showError(res.error || 'Could not switch profile (locked by another browser).');
      profileSelect.value = currentState.profileId;
    }
  });

  askForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = askInput.value.trim();
    if (!q) return;
    askInput.value = '';
    const looksLikeTask = /^(open|search|find|research|compare|buy|purchase|add|click|scroll|fill|go to)\b/i.test(q);
    runQuickAsk(q, looksLikeTask ? 'agent' : 'ask');
  });

  // Resizable AI side panel drag handler
  let resizing = false;
  sideResizer.addEventListener('mousedown', () => { resizing = true; });
  window.addEventListener('mouseup', () => {
    if (resizing) {
      resizing = false;
      api.resizeSidePanel(sidePanel.offsetWidth);
    }
  });
  window.addEventListener('mousemove', (e) => {
    if (!resizing) return;
    const width = Math.min(560, Math.max(300, window.innerWidth - e.clientX));
    sidePanel.style.width = `${width}px`;
  });

  api.onTabsUpdated(render);
  api.onFindResult((r) => {
    findCount.textContent = r.matches ? `${r.activeMatchOrdinal}/${r.matches}` : '0 matches';
  });
  api.onAskSelection((payload) => {
    if (payload && payload.text) {
      runQuickAsk(`Explain this selected text:\n\n${payload.text}`, 'ask');
    }
  });
  api.onEmergencyStopped(() => {
    appendSideMessage('Emergency stop triggered. Automation is now paused.', 'warn');
  });
  api.onShortcut((payload) => {
    if (!payload) return;
    if (payload.action === 'focus-omnibox') {
      omnibox.focus();
      omnibox.select();
    } else if (payload.action === 'focus-find') {
      findInput.focus();
      findInput.select();
    } else if (payload.action === 'bookmark-active') {
      btnBookmark.click();
    } else if (payload.action === 'open-drawer' && payload.drawer) {
      showDrawer(payload.drawer);
    }
  });

  const initial = await api.getState();
  render(initial);

  const profRes = await api.backendFetch('/api/browser/profiles', 'GET');
  if (profRes.ok && Array.isArray(profRes.data.profiles)) {
    profileSelect.innerHTML = '';
    for (const p of profRes.data.profiles) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      if (p.id === initial.profileId) opt.selected = true;
      profileSelect.appendChild(opt);
    }
  } else {
    const opt = document.createElement('option');
    opt.value = 'prof_default';
    opt.textContent = 'Default';
    profileSelect.appendChild(opt);
  }
})();
