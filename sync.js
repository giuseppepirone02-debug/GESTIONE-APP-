// StipManager Pro — Sincronizzazione Automatica Bidirezionale (AES-256-GCM)
(function () {
  if (window.__STIP_AUTOSYNC__) return;
  window.__STIP_AUTOSYNC__ = true;

  let isPulling = false, isPushing = false, pushTimer = null, lastPullAt = 0;

  function setupSyncUI() {
    const badge = document.getElementById('syncStatusBadge');
    if (badge && !document.getElementById('btnQuickSync')) {
      const btn = document.createElement('button');
      btn.id = 'btnQuickSync';
      btn.type = 'button';
      btn.title = 'Sincronizza subito con Supabase';
      btn.textContent = '🔄';
      btn.className = 'inline-flex items-center justify-center w-6 h-6 rounded-full bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold border border-indigo-200 transition-colors';
      btn.onclick = () => quickSyncNow();
      badge.parentNode.insertBefore(btn, badge.nextSibling);
    }

    const form = document.querySelector('#view-privacy form');
    if (form && !document.getElementById('sb_remember')) {
      const wrap = document.createElement('label');
      wrap.className = 'flex items-center gap-2 pt-1 text-xs font-semibold text-slate-700 cursor-pointer select-none';
      wrap.innerHTML = `<input id="sb_remember" type="checkbox" class="w-4 h-4 rounded text-indigo-600" />
        <span>Ricorda credenziali su questo dispositivo per <strong>Auto-Sync</strong> (disattivato su PC Aziendale)</span>`;
      const btnRow = form.querySelector('div.flex.flex-wrap.gap-2');
      form.insertBefore(wrap, btnRow || null);
      document.getElementById('sb_remember').addEventListener('change', saveAllSbPrefs);
    }
  }

  function setBadge(text, color = 'emerald') {
    const b = document.getElementById('syncStatusBadge');
    if (!b) return;
    const dot = color === 'indigo' ? 'bg-indigo-500' : color === 'amber' ? 'bg-amber-500 animate-pulse' : color === 'rose' ? 'bg-rose-500' : 'bg-emerald-500';
    b.innerHTML = `<span class="w-1.5 h-1.5 rounded-full ${dot}"></span> ${text}`;
  }

  function saveAllSbPrefs() {
    if (workPcMode) return;
    const remEl = document.getElementById('sb_remember');
    const remember = remEl ? remEl.checked : false;
    const prefs = {
      url: (document.getElementById('sb_url')?.value || DEFAULT_SB_URL).trim(),
      key: (document.getElementById('sb_key')?.value || DEFAULT_SB_KEY).trim(),
      email: (document.getElementById('sb_email')?.value || '').trim(),
      remember,
      pass: remember ? (document.getElementById('sb_pass')?.value || '') : '',
      master: remember ? (document.getElementById('sb_master')?.value || '') : ''
    };
    try { localStorage.setItem(SB_PREFS_KEY, JSON.stringify(prefs)); } catch (e) {}
  }

  function loadAllSbPrefs() {
    try {
      const raw = localStorage.getItem(SB_PREFS_KEY);
      if (!raw) return false;
      const p = JSON.parse(raw);
      if (p.url) document.getElementById('sb_url').value = p.url;
      if (p.key) document.getElementById('sb_key').value = p.key;
      if (p.email) document.getElementById('sb_email').value = p.email;
      const remEl = document.getElementById('sb_remember');
      if (remEl) remEl.checked = !!p.remember && !workPcMode;
      if (p.remember && !workPcMode) {
        if (p.pass) document.getElementById('sb_pass').value = p.pass;
        if (p.master) document.getElementById('sb_master').value = p.master;
        return !!(p.email && p.pass && p.master);
      }
    } catch (e) {}
    return false;
  }

  window.saveSbPrefs = saveAllSbPrefs;
  window.loadSbPrefs = loadAllSbPrefs;

  const origToggleWorkPc = window.toggleWorkPcMode;
  window.toggleWorkPcMode = function () {
    origToggleWorkPc();
    if (workPcMode) {
      const remEl = document.getElementById('sb_remember');
      if (remEl) remEl.checked = false;
      try {
        localStorage.setItem(SB_PREFS_KEY, JSON.stringify({
          url: (document.getElementById('sb_url')?.value || DEFAULT_SB_URL).trim(),
          key: (document.getElementById('sb_key')?.value || DEFAULT_SB_KEY).trim(),
          email: '', remember: false, pass: '', master: ''
        }));
      } catch (e) {}
    } else {
      saveAllSbPrefs();
    }
  };

  async function autoPush(silent = true) {
    const master = document.getElementById('sb_master')?.value;
    const email = document.getElementById('sb_email')?.value;
    const pass = document.getElementById('sb_pass')?.value;
    if (!master || (!sbSession && (!email || !pass))) return;
    if (isPushing || isPulling) return;

    isPushing = true;
    setBadge('Sync...', 'amber');
    try {
      saveAllSbPrefs();
      let sess = sbSession || await supabaseAuth();
      const enc = await encryptPayload(state, master);
      const send = (s) => fetch(`${s.url}/rest/v1/stip_vault`, {
        method: 'POST',
        headers: {
          'apikey': s.key,
          'Authorization': `Bearer ${s.access_token}`,
          'Content-Type': 'application/json',
          'Prefer': 'resolution=merge-duplicates'
        },
        body: JSON.stringify({ user_id: s.user_id, ...enc, updated_at: new Date().toISOString() })
      });
      let res = await send(sess);
      if (res.status === 401 || res.status === 403) { sbSession = null; sess = await supabaseAuth(); res = await send(sess); }
      if (!res.ok) throw new Error('Errore sync (' + res.status + ')');
      setBadge('Auto-Sync OK', 'indigo');
      setSbStatus(`Sincronizzato (${state.records.length} mesi) alle ${new Date().toLocaleTimeString('it-IT', {hour:'2-digit', minute:'2-digit'})}`);
      if (!silent) showToast('☁️ Salvato su Supabase!');
    } catch (e) {
      setBadge('Errore Sync', 'rose');
      setSbStatus(e.message, false);
    } finally {
      isPushing = false;
    }
  }

  async function autoPull(silent = true) {
    const master = document.getElementById('sb_master')?.value;
    const email = document.getElementById('sb_email')?.value;
    const pass = document.getElementById('sb_pass')?.value;
    if (!master || (!sbSession && (!email || !pass))) return;
    if (isPulling || isPushing) return;

    isPulling = true;
    setBadge('Aggiorno...', 'amber');
    try {
      saveAllSbPrefs();
      let sess = sbSession || await supabaseAuth();
      const get = (s) => fetch(`${s.url}/rest/v1/stip_vault?user_id=eq.${s.user_id}&select=*`, {
        headers: { 'apikey': s.key, 'Authorization': `Bearer ${s.access_token}` }
      });
      let res = await get(sess);
      if (res.status === 401 || res.status === 403) { sbSession = null; sess = await supabaseAuth(); res = await get(sess); }
      const rows = await res.json();
      if (!res.ok) throw new Error('Errore lettura Supabase');
      if (rows.length) {
        state = normalizeState(await decryptPayload(rows[0], master));
        origSaveState();
        renderAll();
        setSbStatus(`Aggiornato da Supabase (${state.records.length} mesi) alle ${new Date().toLocaleTimeString('it-IT', {hour:'2-digit', minute:'2-digit'})}`);
        if (!silent) showToast(`☁️ Scaricati ${state.records.length} mesi!`);
      }
      lastPullAt = Date.now();
      setBadge('Auto-Sync OK', 'indigo');
    } catch (e) {
      setBadge('Errore Sync', 'rose');
      if (!silent) setSbStatus('Errore: ' + e.message, false);
    } finally {
      isPulling = false;
    }
  }

  window.supabasePush = () => autoPush(false);
  window.supabasePull = () => autoPull(false);
  window.quickSyncNow = () => {
    if (!document.getElementById('sb_master')?.value) { switchTab('privacy'); return showToast('Inserisci la Password Master per attivare Auto-Sync'); }
    autoPull(false);
  };

  const origSaveState = window.saveState;
  window.saveState = function () {
    origSaveState();
    if (isPulling) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => autoPush(true), 1000);
  };

  setupSyncUI();
  if (loadAllSbPrefs()) autoPull(true);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastPullAt > 8000) autoPull(true);
  });
})();
