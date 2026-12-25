const SUPABASE_URL = 'https://vgyhkvtzytfluulartkq.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_ttJE3tgF67fuBlmBIwzA7Q_ROF8AD0o'; // Mantén tu anon key actual
const SYNC_ROOM_KEY = 'RegistroHoras-Prueba1';
const JORNADA_BASE_HORAS = 6;

const KEY_RECORDS = 'p1_records_v1';
const KEY_EMPLOYEES = 'p1_employees_v1';
const KEY_LOGS = 'p1_logs_v1';
const KEY_SCHEDULE = 'p1_schedule_v1';

let stateColumnName = null;
let records = [];
let employees = [];
let auditLogs = [];

let adminSession = { logged: false, username: '', password: '' };
let activeSchedule = {
  shiftName: 'Turno Base 6h',
  entryTime: '07:00',
  exitTime: '13:00',
  toleranceMinutes: 0,
  clampEarlyEntry: true
};

function supabaseHeaders() {
  return {
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    'Content-Type': 'application/json',
    Prefer: 'return=representation'
  };
}

function pad2(n) { return String(n).padStart(2, '0'); }

function toMinutes(hhmm) {
  if (!hhmm || !hhmm.includes(':')) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return Number.isNaN(h) || Number.isNaN(m) ? null : h * 60 + m;
}

function toHHMM(totalMin) {
  const norm = ((totalMin % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(norm / 60))}:${pad2(norm % 60)}`;
}

function showToast(message, isError = false) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = message;
  el.classList.toggle('is-error', isError);
  el.classList.add('is-visible');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('is-visible'), 2600);
}

function getEffectiveEntryTime(rawInTime) {
  if (!rawInTime || !activeSchedule.clampEarlyEntry || !activeSchedule.entryTime) return rawInTime || '';
  const inMin = toMinutes(rawInTime);
  const offMin = toMinutes(activeSchedule.entryTime);
  return inMin !== null && offMin !== null && inMin < offMin ? toHHMM(offMin) : rawInTime;
}

function calcHours(inTime, outTime) {
  const effectiveIn = getEffectiveEntryTime(inTime);
  const inMin = toMinutes(effectiveIn);
  const outMin = toMinutes(outTime);
  if (inMin === null || outMin === null || outMin <= inMin) {
    return { effectiveIn, totalHours: 0, extraHours: 0 };
  }
  const totalHours = (outMin - inMin) / 60;
  return { effectiveIn, totalHours, extraHours: Math.max(0, totalHours - JORNADA_BASE_HORAS) };
}

function formatHours(hDec) {
  const mins = Math.round(hDec * 60);
  return `${Math.floor(mins / 60)}h ${pad2(mins % 60)}m`;
}

function loadLocal() {
  try {
    records = JSON.parse(localStorage.getItem(KEY_RECORDS) || '[]');
    employees = JSON.parse(localStorage.getItem(KEY_EMPLOYEES) || '[]');
    auditLogs = JSON.parse(localStorage.getItem(KEY_LOGS) || '[]');
    const sched = JSON.parse(localStorage.getItem(KEY_SCHEDULE) || 'null');
    if (sched?.entryTime) activeSchedule = { ...activeSchedule, ...sched };
  } catch (_) {}
}

function saveLocal() {
  localStorage.setItem(KEY_RECORDS, JSON.stringify(records));
  localStorage.setItem(KEY_EMPLOYEES, JSON.stringify(employees));
  localStorage.setItem(KEY_LOGS, JSON.stringify(auditLogs));
  localStorage.setItem(KEY_SCHEDULE, JSON.stringify(activeSchedule));
}

function extractStateObject(row) {
  if (!row || typeof row !== 'object') return null;
  for (const key of ['state_json', 'payload', 'data', 'state']) {
    if (row[key] && typeof row[key] === 'object') {
      stateColumnName = key;
      return row[key];
    }
  }
  return null;
}

async function pullFromSupabase() {
  const url = `${SUPABASE_URL}/rest/v1/prueba1_state?room_key=eq.${encodeURIComponent(SYNC_ROOM_KEY)}&select=*`;
  const res = await fetch(url, { headers: supabaseHeaders() });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const rows = await res.json();
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) return false;

  const parsed = extractStateObject(row);
  if (!parsed) return false;

  if (Array.isArray(parsed.records) && parsed.records.length) records = parsed.records;
  if (Array.isArray(parsed.employees)) employees = parsed.employees;
  if (Array.isArray(parsed.auditLogs)) auditLogs = parsed.auditLogs;
  if (parsed.schedule?.entryTime) activeSchedule = { ...activeSchedule, ...parsed.schedule };
  saveLocal();
  return true;
}

async function pushToSupabase() {
  const candidates = stateColumnName
    ? [stateColumnName]
    : ['state_json', 'payload', 'data', 'state'];

  const stateObj = { records, employees, auditLogs, schedule: activeSchedule };
  let lastError = null;

  for (const col of candidates) {
    const body = [{
      room_key: SYNC_ROOM_KEY,
      [col]: stateObj,
      updated_at: new Date().toISOString()
    }];
    const res = await fetch(`${SUPABASE_URL}/rest/v1/prueba1_state?on_conflict=room_key`, {
      method: 'POST',
      headers: {
        ...supabaseHeaders(),
        Prefer: 'resolution=merge-duplicates,return=representation'
      },
      body: JSON.stringify(body)
    });
    if (res.ok) {
      stateColumnName = col;
      return;
    }
    lastError = new Error(`HTTP ${res.status}`);
  }
  throw lastError || new Error('Error al guardar estado');
}

async function syncState({ pullFirst = false } = {}) {
  const statusEl = document.getElementById('syncStatusText');
  try {
    if (pullFirst) {
      await pullFromSupabase();
    } else {
      await pushToSupabase();
    }
    if (statusEl) {
      statusEl.textContent = `Sincronizado (Supabase) • Jornada ${JORNADA_BASE_HORAS}h`;
      statusEl.classList.remove('is-error');
    }
    renderAll();
    showToast('Sincronizado con Supabase.', false);
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = `Error sync (${err.message}) • Jornada ${JORNADA_BASE_HORAS}h`;
      statusEl.classList.add('is-error');
    }
    showToast(`Error al sincronizar: ${err.message}`, true);
  }
}

async function adminLogin(username, password) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/verify_admin_login`, {
    method: 'POST',
    headers: supabaseHeaders(),
    body: JSON.stringify({ p_username: username.trim(), p_password: password })
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const ok = await res.json();
  if (ok === true) {
    adminSession = { logged: true, username: username.trim(), password };
    return true;
  }
  return false;
}

async function adminSaveSchedule(payload) {
  if (!adminSession.logged) throw new Error('Sesión requerida');
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/save_admin_schedule`, {
    method: 'POST',
    headers: supabaseHeaders(),
    body: JSON.stringify({
      p_username: adminSession.username,
      p_password: adminSession.password,
      p_room_key: SYNC_ROOM_KEY,
      p_shift_name: payload.shiftName,
      p_entry_time: payload.entryTime,
      p_exit_time: payload.exitTime,
      p_tolerance_minutes: Number(payload.toleranceMinutes) || 0
    })
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json();
}

function updateAdminBadge() {
  const badge = document.getElementById('adminSessionBadge');
  const btn = document.getElementById('openAdminSectionBtn');
  if (adminSession.logged) {
    if (badge) { badge.textContent = `Admin: ${adminSession.username}`; badge.classList.remove('hidden'); }
    if (btn) { btn.textContent = 'Ajustes Admin'; btn.classList.add('is-active'); }
  } else {
    if (badge) badge.classList.add('hidden');
    if (btn) { btn.textContent = 'Admin'; btn.classList.remove('is-active'); }
  }
}

function setAdminDrawerOpen(open) {
  const sec = document.getElementById('adminSection');
  if (!sec) return;
  sec.classList.toggle('hidden', !open);
  if (open) {
    document.getElementById('adminLoginBox')?.classList.toggle('hidden', adminSession.logged);
    document.getElementById('adminPanelBox')?.classList.toggle('hidden', !adminSession.logged);
    if (adminSession.logged) renderAdminRecordOptions();
    sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function renderRecords() {
  const list = document.getElementById('recordsList');
  if (!list) return;
  const fDate = document.getElementById('filterDate')?.value || '';
  const fEmp = document.getElementById('filterEmployee')?.value || 'ALL';

  const rows = records.filter((r) => (!fDate || r.date === fDate) && (fEmp === 'ALL' || r.empCode === fEmp));
  if (!rows.length) {
    list.innerHTML = '<p class="muted">No hay registros para mostrar.</p>';
    return;
  }

  list.innerHTML = rows.slice().reverse().map((r) => {
    const c = calcHours(r.inTime, r.outTime);
    return `
      <article class="record-card">
        <div class="record-top">
          <strong>${r.empCode || 'EMP001'}</strong>
          <span class="pill-date">${r.date || ''}</span>
        </div>
        <div class="pills">
          <span class="pill pill-f1">F1 ${r.inTime || '--:--'}</span>
          <span class="pill pill-f4">F4 ${r.outTime || '--:--'}</span>
          <span class="pill">${formatHours(c.totalHours)}</span>
          <span class="pill pill-extra">Extra: ${formatHours(c.extraHours)}</span>
        </div>
        <div class="record-actions">
          <button type="button" class="btn-secondary js-edit-rec" data-id="${r.id}">Editar</button>
          <button type="button" class="btn-danger js-del-rec" data-id="${r.id}">Borrar</button>
        </div>
      </article>
    `;
  }).join('');
}

function renderAdminRecordOptions() {
  const sel = document.getElementById('adminRecordSelect');
  if (!sel) return;
  sel.innerHTML = '';
  records.slice().reverse().forEach((r) => {
    const opt = document.createElement('option');
    opt.value = r.id;
    opt.textContent = `${r.date || ''} | ${r.empCode || ''} | ${r.inTime || '--:--'} - ${r.outTime || '--:--'}`;
    sel.appendChild(opt);
  });
  const cur = records.find((r) => String(r.id) === String(sel.value)) || records[records.length - 1];
  if (cur) {
    sel.value = cur.id;
    document.getElementById('adminEditInTime').value = cur.inTime || '';
    document.getElementById('adminEditOutTime').value = cur.outTime || '';
  }
}

function renderAudit() {
  const list = document.getElementById('auditList');
  if (!list) return;
  list.innerHTML = auditLogs.length
    ? auditLogs.slice(0, 30).map((a) => `<div class="record-card"><small>${a.ts}</small><div>${a.detail || a.action}</div></div>`).join('')
    : '<p class="muted">Sin movimientos registrados.</p>';
}

function renderAll() {
  const empSel = document.getElementById('filterEmployee');
  if (empSel) {
    const prev = empSel.value || 'ALL';
    const codes = Array.from(new Set(records.map((r) => r.empCode).filter(Boolean)));
    empSel.innerHTML = '<option value="ALL">Todos</option>' + codes.map((c) => `<option value="${c}">${c}</option>`).join('');
    empSel.value = codes.includes(prev) ? prev : 'ALL';
  }
  renderRecords();
  renderAudit();
  if (adminSession.logged) renderAdminRecordOptions();
}

function isNativeMobileApp() {
  return !!(window.Capacitor?.isNativePlatform?.());
}

async function exportPdfSmart(fileName = 'reporte-asistencia.pdf') {
  if (!isNativeMobileApp()) {
    window.print();
    return;
  }
  const { Filesystem, Share } = window.Capacitor?.Plugins || {};
  if (!Filesystem || !Share) {
    showToast('Plugins Filesystem/Share no disponibles en el APK', true);
    return;
  }
  const htmlBlob = new Blob([document.documentElement.outerHTML], { type: 'text/html' });
  const base64Data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(htmlBlob);
  });
  const saved = await Filesystem.writeFile({ path: fileName, data: base64Data, directory: 'CACHE' });
  await Share.share({ title: 'Reporte PDF - Prueba 1', url: saved.uri, dialogTitle: 'Guardar o imprimir PDF' });
}

function bindEvents() {
  document.getElementById('openAdminSectionBtn')?.addEventListener('click', () => {
    const sec = document.getElementById('adminSection');
    setAdminDrawerOpen(sec?.classList.contains('hidden'));
  });
  document.getElementById('closeAdminDrawerBtn')?.addEventListener('click', () => setAdminDrawerOpen(false));
  document.getElementById('hideAdminDrawerBtn')?.addEventListener('click', () => setAdminDrawerOpen(false));

  document.getElementById('syncBtn')?.addEventListener('click', () => syncState({ pullFirst: false }));

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.target;
      document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('is-active', b === btn));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('is-active', p.dataset.tab === target));
    });
  });

  document.getElementById('filterDate')?.addEventListener('change', renderRecords);
  document.getElementById('filterEmployee')?.addEventListener('change', renderRecords);
  document.getElementById('exportPdfBtn')?.addEventListener('click', () => exportPdfSmart());

  document.getElementById('quickSaveBtn')?.addEventListener('click', async () => {
    const empCode = (document.getElementById('quickEmpCode')?.value || 'EMP001').trim();
    const date = document.getElementById('quickDate')?.value || new Date().toISOString().slice(0, 10);
    const inTime = document.getElementById('quickInTime')?.value || '07:00';
    const outTime = document.getElementById('quickOutTime')?.value || '13:00';
    records.push({ id: `${Date.now()}`, empCode, date, inTime, outTime });
    saveLocal();
    await syncState({ pullFirst: false });
  });

  document.getElementById('adminLoginBtn')?.addEventListener('click', async () => {
    const u = document.getElementById('adminUserInput')?.value || '';
    const p = document.getElementById('adminPassInput')?.value || '';
    const msg = document.getElementById('adminLoginMsg');
    try {
      const ok = await adminLogin(u, p);
      if (!ok) { if (msg) msg.textContent = 'Credenciales inválidas.'; return; }
      if (msg) msg.textContent = '';
      updateAdminBadge();
      document.getElementById('adminShiftName').value = activeSchedule.shiftName;
      document.getElementById('adminEntryTime').value = activeSchedule.entryTime;
      document.getElementById('adminExitTime').value = activeSchedule.exitTime;
      document.getElementById('adminToleranceMin').value = activeSchedule.toleranceMinutes;
      document.getElementById('adminClampEarly').checked = !!activeSchedule.clampEarlyEntry;
      renderAdminRecordOptions();
      // Oculta el cajón tras iniciar sesión y deja el badge "Admin: usuario" visible
      setAdminDrawerOpen(false);
      showToast(`Modo administrador activo (${adminSession.username})`, false);
    } catch (err) {
      if (msg) msg.textContent = `Error: ${err.message}`;
    }
  });

  document.getElementById('adminLogoutBtn')?.addEventListener('click', () => {
    adminSession = { logged: false, username: '', password: '' };
    document.getElementById('adminPassInput').value = '';
    updateAdminBadge();
    setAdminDrawerOpen(false);
    showToast('Sesión de administrador cerrada', false);
  });

  document.getElementById('adminSaveScheduleBtn')?.addEventListener('click', async () => {
    if (!adminSession.logged) return;
    try {
      const next = {
        shiftName: document.getElementById('adminShiftName').value.trim() || 'Turno Base 6h',
        entryTime: document.getElementById('adminEntryTime').value || '07:00',
        exitTime: document.getElementById('adminExitTime').value || '13:00',
        toleranceMinutes: Number(document.getElementById('adminToleranceMin').value) || 0,
        clampEarlyEntry: !!document.getElementById('adminClampEarly').checked
      };
      await adminSaveSchedule(next);
      activeSchedule = next;
      saveLocal();
      await syncState({ pullFirst: false });
      setAdminDrawerOpen(false);
    } catch (err) {
      showToast(`Error al guardar horario: ${err.message}`, true);
    }
  });

  document.getElementById('adminRecordSelect')?.addEventListener('change', (e) => {
    const rec = records.find((r) => String(r.id) === String(e.target.value));
    if (!rec) return;
    document.getElementById('adminEditInTime').value = rec.inTime || '';
    document.getElementById('adminEditOutTime').value = rec.outTime || '';
  });

  document.getElementById('adminApplyRecordEditBtn')?.addEventListener('click', async () => {
    if (!adminSession.logged) return;
    const id = document.getElementById('adminRecordSelect').value;
    const newIn = document.getElementById('adminEditInTime').value;
    const newOut = document.getElementById('adminEditOutTime').value;
    const reason = document.getElementById('adminEditReason').value.trim();
    if (!reason) { showToast('Escribe el motivo del ajuste', true); return; }
    const idx = records.findIndex((r) => String(r.id) === String(id));
    if (idx === -1) return;
    const prevIn = records[idx].inTime;
    const prevOut = records[idx].outTime;
    records[idx].inTime = newIn;
    records[idx].outTime = newOut;
    records[idx].effectiveInTime = getEffectiveEntryTime(newIn);
    auditLogs.unshift({
      ts: new Date().toISOString(),
      action: 'ADMIN_EDIT_RECORD',
      detail: `${records[idx].empCode || id}: ${prevIn}->${newIn}, ${prevOut}->${newOut} (${reason})`
    });
    saveLocal();
    await syncState({ pullFirst: false });
    document.getElementById('adminEditReason').value = '';
    setAdminDrawerOpen(false);
  });

  document.getElementById('recordsList')?.addEventListener('click', (e) => {
    const editBtn = e.target.closest('.js-edit-rec');
    const delBtn = e.target.closest('.js-del-rec');
    if (editBtn) {
      if (!adminSession.logged) {
        setAdminDrawerOpen(true);
        showToast('Inicia sesión como administrador para editar', true);
        return;
      }
      setAdminDrawerOpen(true);
      const sel = document.getElementById('adminRecordSelect');
      if (sel) { sel.value = editBtn.dataset.id; sel.dispatchEvent(new Event('change')); }
    }
    if (delBtn) {
      if (!adminSession.logged) {
        setAdminDrawerOpen(true);
        showToast('Inicia sesión como administrador para borrar', true);
        return;
      }
      records = records.filter((r) => String(r.id) !== String(delBtn.dataset.id));
      auditLogs.unshift({ ts: new Date().toISOString(), action: 'ADMIN_DELETE', detail: `Borró ${delBtn.dataset.id}` });
      saveLocal();
      syncState({ pullFirst: false });
    }
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  loadLocal();
  bindEvents();
  updateAdminBadge();
  renderAll();
  try {
    await syncState({ pullFirst: true });
  } catch (_) {}
});
