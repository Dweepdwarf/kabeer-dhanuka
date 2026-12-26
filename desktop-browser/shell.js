'use strict';

(async function () {
  const api = window.visionBrowser;
  if (!api) return;

  const tabStrip = document.getElementById('tabStrip');
  const btnNewTab = document.getElementById('btnNewTab');
  const btnBack = document.getElementById('btnBack');
  const btnForward = document.getElementById('btnForward');
  const btnReload = document.getElementById('btnReload');
  const btnBookmark = document.getElementById('btnBookmark');
  const btnSidePanel = document.getElementById('btnSidePanel');
  const btnCloseSide = document.getElementById('btnCloseSide');
  const omnibox = document.getElementById('omnibox');
  const profileSelect = document.getElementById('profileSelect');
  const homeStage = document.getElementById('homeStage');
  const homeSearchForm = document.getElementById('homeSearchForm');
  const homeSearchInput = document.getElementById('homeSearchInput');
  const sidePanel = document.getElementById('sidePanel');
  const sideMessages = document.getElementById('sideMessages');
  const askForm = document.getElementById('askForm');
  const askInput = document.getElementById('askInput');
  const statusLine = document.getElementById('statusLine');
  const errorBanner = document.getElementById('errorBanner');

  let currentState = { tabs: [], activeTabId: null, sidePanelOpen: false, profileId: 'prof_default' };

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
    div.className = role === 'user' ? 'msg user' : 'msg';
    div.textContent = text;
    sideMessages.appendChild(div);
    sideMessages.scrollTop = sideMessages.scrollHeight;
  }

  function render(state) {
    currentState = state;
    Array.from(tabStrip.querySelectorAll('.tab')).forEach((el) => el.remove());

    for (const tab of state.tabs || []) {
      const el = document.createElement('div');
      el.className = tab.active ? 'tab active' : 'tab';
      const title = document.createElement('span');
      title.className = 'tab-title';
      title.textContent = tab.loading ? 'Loading...' : tab.title || 'New Tab';
      const close = document.createElement('button');
      close.className = 'tab-close';
      close.textContent = '×';
      close.title = 'Close tab';
      close.addEventListener('click', (e) => {
        e.stopPropagation();
        api.closeTab(tab.id);
      });
      el.appendChild(title);
      el.appendChild(close);
      el.addEventListener('click', () => api.selectTab(tab.id));
      tabStrip.insertBefore(el, btnNewTab);
    }

    const active = (state.tabs || []).find((t) => t.id === state.activeTabId);
    if (active) {
      if (document.activeElement !== omnibox) {
        omnibox.value = active.url === 'about:blank' ? '' : active.url;
      }
      btnBack.disabled = !active.canGoBack;
      btnForward.disabled = !active.canGoForward;
      homeStage.style.display = active.url === 'about:blank' ? 'flex' : 'none';
    }

    sidePanel.classList.toggle('open', Boolean(state.sidePanelOpen));
    statusLine.textContent = `Connected backend: ${state.backendUrl || 'http://127.0.0.1:3000'} · Engine: Electron Chromium`;
  }

  async function navigateInput(raw) {
    showError('');
    const res = await api.navigate(raw);
    if (!res.ok) showError(res.error || 'Navigation blocked.');
  }

  btnNewTab.addEventListener('click', () => api.newTab());
  btnBack.addEventListener('click', () => api.goBack());
  btnForward.addEventListener('click', () => api.goForward());
  btnReload.addEventListener('click', () => api.reload());
  btnSidePanel.addEventListener('click', () => api.toggleSidePanel());
  btnCloseSide.addEventListener('click', () => api.toggleSidePanel(false));

  omnibox.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      navigateInput(omnibox.value);
    }
  });

  homeSearchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    navigateInput(homeSearchInput.value);
  });

  btnBookmark.addEventListener('click', async () => {
    const active = (currentState.tabs || []).find((t) => t.id === currentState.activeTabId);
    if (!active || active.url === 'about:blank') return;
    const res = await api.backendFetch('/api/browser/bookmarks', 'POST', {
      profileId: currentState.profileId,
      url: active.url,
      title: active.title,
      folder: 'Desktop',
    });
    appendSideMessage(
      res.ok ? `Bookmarked: ${active.title}` : `Could not save bookmark: ${(res.data && res.data.error) || 'Backend offline'}`,
      'assistant',
    );
  });

  profileSelect.addEventListener('change', async () => {
    const res = await api.setProfile(profileSelect.value);
    if (res && res.ok === false) {
      showError(res.error || 'Could not switch profile (locked by another browser).');
      profileSelect.value = currentState.profileId;
    }
  });

  askForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = askInput.value.trim();
    if (!q) return;
    askInput.value = '';
    appendSideMessage(q, 'user');
    const extracted = await api.extractActivePage();
    if (!extracted.ok) {
      appendSideMessage(extracted.error || 'Load a webpage first.', 'assistant');
      return;
    }
    const created = await api.backendFetch('/api/browser/tabs', 'POST', {
      profileId: currentState.profileId,
      url: extracted.page.url,
      title: extracted.page.title,
    });
    const tabId = created.ok && created.data && created.data.tab ? created.data.tab.id : null;
    if (!tabId) {
      appendSideMessage('VISION backend unreachable. Check VISION_BACKEND_URL.', 'assistant');
      return;
    }
    const askRes = await api.backendFetch(`/api/browser/tabs/${encodeURIComponent(tabId)}/ask`, 'POST', {
      question: q,
    });
    appendSideMessage(
      askRes.ok && askRes.data && askRes.data.answer
        ? askRes.data.answer
        : `Error: ${(askRes.data && askRes.data.error) || 'Unable to answer.'}`,
      'assistant',
    );
    await api.backendFetch(`/api/browser/tabs/${encodeURIComponent(tabId)}`, 'DELETE');
  });

  api.onTabsUpdated(render);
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
