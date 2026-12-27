const SUPABASE_URL = 'https://vgyhkvtzytfluulartkq.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_ttJE3tgF67fuBlmBIwzA7Q_ROF8AD0o'; // Conserva tu anon key actual
const SYNC_ROOM_KEY = 'RegistroHoras-Prueba1';
const JORNADA_BASE_HORAS = 6;

const KEY_RECORDS = 'p1_records_v1';
const KEY_EMPLOYEES = 'p1_employees_v1';
const KEY_LOGS = 'p1_logs_v1';
const KEY_SCHEDULE = 'p1_schedule_v1';

let records = [];
let employees = [];
let auditLogs = [];
let cameraStream = null;
let splashDismissed = false;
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

const pad2 = (n) => String(n).padStart(2, '0');

function toMinutes(hhmm) {
  if (!hhmm || !hhmm.includes(':')) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return Number.isNaN(h) || Number.isNaN(m) ? null : h * 60 + m;
}

function toHHMM(totalMin) {
  const norm = ((totalMin % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(norm / 60))}:${pad2(norm % 60)}`;
}

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function hideSplash(delayMs = 450) {
  if (splashDismissed) return;
  const splash = document.getElementById('splashScreen');
  if (!splash) return;
  setTimeout(() => {
    if (splashDismissed) return;
    splashDismissed = true;
    splash.classList.add('is-hidden');
    setTimeout(() => splash.remove(), 450);
  }, delayMs);
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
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
  const parsedRecords = Array.isArray(row.records) ? row.records : [];
  const parsedEmployees = Array.isArray(row.employees) ? row.employees : [];
  const rawLogs = Array.isArray(row.audit_logs) ? row.audit_logs : [];

  let schedule = null;
  const parsedLogs = rawLogs.filter((entry) => {
    if (entry && typeof entry === 'object' && entry.__schedule) {
      schedule = entry.__schedule;
      return false;
    }
    return true;
  });

  return {
    records: parsedRecords,
    employees: parsedEmployees,
    auditLogs: parsedLogs,
    schedule
  };
}

async function pullFromSupabase() {
  const url = `${SUPABASE_URL}/rest/v1/prueba1_state?room_key=eq.${encodeURIComponent(SYNC_ROOM_KEY)}&select=*`;
  const res = await fetchWithTimeout(url, { headers: supabaseHeaders() });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const rows = await res.json();
  const row = Array.isArray(rows) ? rows[0] : null;
  const parsed = extractStateObject(row);
  if (!parsed) return false;
  records = parsed.records;
  employees = parsed.employees;
  auditLogs = parsed.auditLogs;
  if (parsed.schedule?.entryTime) activeSchedule = { ...activeSchedule, ...parsed.schedule };
  saveLocal();
  return true;
}

async function pushToSupabase() {
  const updatedAt = new Date().toISOString();
  const logsWithSchedule = [
    { __schedule: activeSchedule, ts: updatedAt },
    ...auditLogs.slice(0, 100)
  ];

  const rowPayload = {
    room_key: SYNC_ROOM_KEY,
    employees: Array.isArray(employees) ? employees : [],
    records: Array.isArray(records) ? records : [],
    audit_logs: logsWithSchedule,
    updated_at: updatedAt
  };

  const postRes = await fetchWithTimeout(
    `${SUPABASE_URL}/rest/v1/prueba1_state?on_conflict=room_key`,
    {
      method: 'POST',
      headers: {
        ...supabaseHeaders(),
        Prefer: 'resolution=merge-duplicates,return=minimal'
      },
      body: JSON.stringify([rowPayload])
    }
  );
  if (postRes.ok) return;

  const patchRes = await fetchWithTimeout(
    `${SUPABASE_URL}/rest/v1/prueba1_state?room_key=eq.${encodeURIComponent(SYNC_ROOM_KEY)}`,
    {
      method: 'PATCH',
      headers: {
        ...supabaseHeaders(),
        Prefer: 'return=minimal'
      },
      body: JSON.stringify({
        employees: rowPayload.employees,
        records: rowPayload.records,
        audit_logs: rowPayload.audit_logs,
        updated_at: updatedAt
      })
    }
  );
  if (patchRes.ok) return;

  let detail = '';
  try {
    detail = await patchRes.text();
  } catch (_) {}
  throw new Error(`HTTP ${patchRes.status}${detail ? `: ${detail.slice(0, 90)}` : ''}`);
}

async function syncState({ pullFirst = false } = {}) {
  const statusEl = document.getElementById('syncStatusText');
  try {
    if (pullFirst) {
      const hadRemote = await pullFromSupabase();
      if (!hadRemote && (records.length || employees.length)) await pushToSupabase();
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

function buildReportHtml() {
  const dateRef = document.getElementById('reportWeekDate')?.value || todayISO();
  const empFilter = document.getElementById('reportEmployee')?.value || 'ALL';
  const rows = records.filter((r) => empFilter === 'ALL' || r.empCode === empFilter);
  const totalH = rows.reduce((acc, r) => acc + calcHours(r.inTime, r.outTime).totalHours, 0);
  const extraH = rows.reduce((acc, r) => acc + calcHours(r.inTime, r.outTime).extraHours, 0);

  const trs = rows.map((r) => {
    const c = calcHours(r.inTime, r.outTime);
    return `<tr><td>${r.date || ''}</td><td>${r.empCode || ''}</td><td>${r.inTime || '--:--'}</td><td>${r.outTime || '--:--'}</td><td>${formatHours(c.totalHours)}</td><td>${formatHours(c.extraHours)}</td></tr>`;
  }).join('');

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Reporte Semanal - Marcación</title>
    <style>body{font-family:system-ui,sans-serif;padding:20px;color:#0f172a}table{width:100%;border-collapse:collapse}th,td{border:1px solid #cbd5e1;padding:8px;font-size:12px}</style>
    </head><body><h2>Reporte Semanal — Marcación</h2><p>Ref: ${dateRef} | Total: ${formatHours(totalH)} | Extras: ${formatHours(extraH)}</p>
    <table><thead><tr><th>Fecha</th><th>Empleado</th><th>F1</th><th>F4</th><th>Horas</th><th>Extra</th></tr></thead><tbody>${trs}</tbody></table></body></html>`;
}

async function handlePdfAction(mode = 'share') {
  const html = buildReportHtml();
  const fileName = `reporte-marcacion-${todayISO()}.html`;

  if (window.Capacitor?.isNativePlatform?.()) {
    try {
      const { Filesystem, Share } = window.Capacitor.Plugins || {};
      if (!Filesystem || !Share) throw new Error('Plugins nativos no disponibles');
      const base64 = btoa(unescape(encodeURIComponent(html)));
      const saved = await Filesystem.writeFile({ path: fileName, data: base64, directory: 'CACHE' });
      await Share.share({
        title: 'Reporte Semanal - Marcación',
        text: 'Reporte de asistencia',
        url: saved.uri,
        dialogTitle: mode === 'download' ? 'Guardar reporte' : 'Imprimir o compartir reporte'
      });
      showToast('Reporte listo en el menú nativo', false);
      return;
    } catch (err) {
      showToast(`Error nativo PDF: ${err.message}`, true);
    }
  }

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  if (mode === 'download') {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    showToast('Reporte descargado', false);
  } else {
    const win = window.open(url, '_blank');
    if (win) win.onload = () => win.print();
    else window.print();
  }
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function toggleCamera() {
  const video = document.getElementById('cameraPreview');
  const placeholder = document.getElementById('cameraPlaceholder');
  const btn = document.getElementById('toggleCameraBtn');

  if (cameraStream) {
    cameraStream.getTracks().forEach((t) => t.stop());
    cameraStream = null;
    video?.classList.add('hidden');
    placeholder?.classList.remove('hidden');
    if (btn) btn.textContent = 'Habilitar cámara';
    return;
  }

  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    if (video) {
      video.srcObject = cameraStream;
      video.classList.remove('hidden');
    }
    placeholder?.classList.add('hidden');
    if (btn) btn.textContent = 'Desactivar cámara';
  } catch (err) {
    showToast(`Cámara no disponible: ${err.message}`, true);
  }
}

function renderTodayRecords() {
  const box = document.getElementById('todayRecordsList');
  const badge = document.getElementById('todayCountBadge');
  const today = todayISO();
  const rows = records.filter((r) => r.date === today);
  if (badge) badge.textContent = String(rows.length);
  if (!box) return;
  box.innerHTML = rows.length
    ? rows.slice().reverse().map((r) => `<div class="record-card record-top"><strong>${r.empCode}</strong><span class="pill pill-f1">F1 ${r.inTime || '--:--'}</span><span class="pill pill-f4">F4 ${r.outTime || '--:--'}</span></div>`).join('')
    : '<p class="muted">Sin marcaciones hoy.</p>';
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
        <div class="record-top"><strong>${r.empCode || 'EMP001'}</strong><span class="pill-date">${r.date || ''}</span></div>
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
      </article>`;
  }).join('');
}

function renderWeeklyReport() {
  const box = document.getElementById('weeklyReportContainer');
  if (!box) return;
  const empFilter = document.getElementById('reportEmployee')?.value || 'ALL';
  const rows = records.filter((r) => empFilter === 'ALL' || r.empCode === empFilter);
  if (!rows.length) {
    box.innerHTML = '<p class="muted">Sin registros para el reporte semanal.</p>';
    return;
  }
  const totalH = rows.reduce((acc, r) => acc + calcHours(r.inTime, r.outTime).totalHours, 0);
  const extraH = rows.reduce((acc, r) => acc + calcHours(r.inTime, r.outTime).extraHours, 0);
  box.innerHTML = `
    <div class="record-card">
      <div class="pills">
        <span class="pill pill-f1">Total: ${formatHours(totalH)}</span>
        <span class="pill pill-extra">Extras: ${formatHours(extraH)}</span>
      </div>
      <table class="report-table">
        <thead><tr><th>Fecha</th><th>EMP</th><th>F1</th><th>F4</th><th>Horas</th></tr></thead>
        <tbody>${rows.slice().reverse().map((r) => `<tr><td>${r.date}</td><td>${r.empCode}</td><td>${r.inTime || '--:--'}</td><td>${r.outTime || '--:--'}</td><td>${formatHours(calcHours(r.inTime, r.outTime).totalHours)}</td></tr>`).join('')}</tbody>
      </table>
    </div>`;
}

function renderEmployees() {
  const box = document.getElementById('employeesContainer');
  if (!box) return;
  box.innerHTML = employees.length
    ? employees.map((e, i) => `<div class="record-card record-top"><div><strong>${e.name}</strong><div class="muted">${e.role || ''} • ${e.code}</div></div><button type="button" class="btn-danger js-del-emp" data-i="${i}">Eliminar</button></div>`).join('')
    : '<p class="muted">Sin empleados registrados.</p>';
}

function renderAudit() {
  const box = document.getElementById('auditList');
  if (!box) return;
  box.innerHTML = auditLogs.length
    ? auditLogs.slice(0, 25).map((a) => `<div class="record-card"><small>${a.ts}</small><div>${a.detail || a.action}</div></div>`).join('')
    : '<p class="muted">Sin movimientos registrados.</p>';
}

function renderAll() {
  const codes = Array.from(new Set([...employees.map((e) => e.code), ...records.map((r) => r.empCode)].filter(Boolean)));
  for (const id of ['filterEmployee', 'reportEmployee']) {
    const sel = document.getElementById(id);
    if (!sel) continue;
    const prev = sel.value || 'ALL';
    sel.innerHTML = '<option value="ALL">Todos</option>' + codes.map((c) => `<option value="${c}">${c}</option>`).join('');
    sel.value = codes.includes(prev) ? prev : 'ALL';
  }
  const selAdmin = document.getElementById('adminRecordSelect');
  if (selAdmin && records.length) {
    selAdmin.innerHTML = records.slice().reverse().map((r) => `<option value="${r.id}">${r.date} | ${r.empCode} | ${r.inTime}-${r.outTime}</option>`).join('');
  }
  renderTodayRecords();
  renderRecords();
  renderEmployees();
  renderWeeklyReport();
  renderAudit();
}

function setAdminDrawerOpen(open) {
  const sec = document.getElementById('adminSection');
  if (!sec) return;
  sec.classList.toggle('hidden', !open);
  if (open) {
    document.getElementById('adminLoginBox')?.classList.toggle('hidden', adminSession.logged);
    document.getElementById('adminPanelBox')?.classList.toggle('hidden', !adminSession.logged);
    sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function updateAdminBadge() {
  const badge = document.getElementById('adminSessionBadge');
  const btn = document.getElementById('openAdminSectionBtn');
  if (adminSession.logged) {
    badge?.classList.remove('hidden');
    if (badge) badge.textContent = `Admin: ${adminSession.username}`;
    btn?.classList.add('is-active');
    if (btn) btn.textContent = 'Ajustes Admin';
  } else {
    badge?.classList.add('hidden');
    btn?.classList.remove('is-active');
    if (btn) btn.textContent = 'Admin';
  }
}

function startClock() {
  const tick = () => {
    const now = new Date();
    const clk = document.getElementById('liveClock');
    const dt = document.getElementById('liveDate');
    if (clk) clk.textContent = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
    if (dt) dt.textContent = now.toLocaleDateString('es-EC', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
  };
  tick();
  setInterval(tick, 1000);
}

function bindEvents() {
  document.getElementById('openAdminSectionBtn')?.addEventListener('click', () => {
    setAdminDrawerOpen(document.getElementById('adminSection')?.classList.contains('hidden'));
  });
  document.getElementById('closeAdminDrawerBtn')?.addEventListener('click', () => setAdminDrawerOpen(false));
  document.getElementById('hideAdminDrawerBtn')?.addEventListener('click', () => setAdminDrawerOpen(false));
  document.getElementById('syncBtn')?.addEventListener('click', () => syncState({ pullFirst: false }));
  document.getElementById('toggleCameraBtn')?.addEventListener('click', toggleCamera);

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.target;
      document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('is-active', b === btn));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('is-active', p.dataset.tab === target));
      if (target === 'pdf') renderWeeklyReport();
    });
  });

  const punch = async (kind) => {
    const empCode = (document.getElementById('quickEmpCode')?.value || '').trim();
    if (!empCode) { showToast('Ingresa el código de empleado', true); return; }
    const date = todayISO();
    const now = new Date();
    const hhmm = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
    let rec = records.find((r) => r.date === date && r.empCode === empCode && !r.outTime);
    if (kind === 'in' || !rec) {
      rec = { id: `${Date.now()}`, empCode, date, inTime: hhmm, outTime: '' };
      records.push(rec);
    } else {
      rec.outTime = hhmm;
    }
    auditLogs.unshift({ ts: now.toISOString(), action: kind, detail: `${kind.toUpperCase()} ${empCode} (${hhmm})` });
    saveLocal();
    renderAll();
    await syncState({ pullFirst: false });
  };

  document.getElementById('punchInBtn')?.addEventListener('click', () => punch('in'));
  document.getElementById('punchOutBtn')?.addEventListener('click', () => punch('out'));

  document.getElementById('saveEmpBtn')?.addEventListener('click', async () => {
    const name = document.getElementById('empName')?.value.trim();
    const role = document.getElementById('empRole')?.value.trim();
    const code = document.getElementById('empCodeInput')?.value.trim();
    if (!name || !code) { showToast('Completa nombre y código', true); return; }
    employees.push({ name, role, code });
    saveLocal();
    renderAll();
    await syncState({ pullFirst: false });
  });

  document.getElementById('employeesContainer')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.js-del-emp');
    if (!btn) return;
    employees.splice(Number(btn.dataset.i), 1);
    saveLocal();
    renderAll();
    await syncState({ pullFirst: false });
  });

  document.getElementById('filterDate')?.addEventListener('change', renderRecords);
  document.getElementById('filterEmployee')?.addEventListener('change', renderRecords);
  document.getElementById('reportEmployee')?.addEventListener('change', renderWeeklyReport);
  document.getElementById('downloadPdfBtn')?.addEventListener('click', () => handlePdfAction('download'));
  document.getElementById('sharePrintPdfBtn')?.addEventListener('click', () => handlePdfAction('share'));

  document.getElementById('exportJsonBtn')?.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify({ records, employees, auditLogs, schedule: activeSchedule }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `respaldo-marcacion-${todayISO()}.json`;
    a.click();
  });

  document.getElementById('importJsonInput')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const data = JSON.parse(await file.text());
    if (Array.isArray(data.records)) records = data.records;
    if (Array.isArray(data.employees)) employees = data.employees;
    if (Array.isArray(data.auditLogs)) auditLogs = data.auditLogs;
    if (data.schedule?.entryTime) activeSchedule = { ...activeSchedule, ...data.schedule };
    saveLocal();
    renderAll();
    await syncState({ pullFirst: false });
  });

  document.getElementById('adminLoginBtn')?.addEventListener('click', async () => {
    const u = document.getElementById('adminUserInput')?.value.trim() || '';
    const p = document.getElementById('adminPassInput')?.value || '';
    const msg = document.getElementById('adminLoginMsg');
    try {
      const res = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/rpc/verify_admin_login`, {
        method: 'POST', headers: supabaseHeaders(), body: JSON.stringify({ p_username: u, p_password: p })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if ((await res.json()) !== true) { if (msg) msg.textContent = 'Credenciales inválidas.'; return; }
      adminSession = { logged: true, username: u, password: p };
      updateAdminBadge();
      setAdminDrawerOpen(false);
      showToast(`Modo administrador activo (${u})`, false);
    } catch (err) {
      if (msg) msg.textContent = `Error: ${err.message}`;
    }
  });

  document.getElementById('adminLogoutBtn')?.addEventListener('click', () => {
    adminSession = { logged: false, username: '', password: '' };
    updateAdminBadge();
    setAdminDrawerOpen(false);
  });

  document.getElementById('adminSaveScheduleBtn')?.addEventListener('click', async () => {
    if (!adminSession.logged) return;
    activeSchedule = {
      shiftName: document.getElementById('adminShiftName').value.trim() || 'Turno Base 6h',
      entryTime: document.getElementById('adminEntryTime').value || '07:00',
      exitTime: document.getElementById('adminExitTime').value || '13:00',
      toleranceMinutes: Number(document.getElementById('adminToleranceMin').value) || 0,
      clampEarlyEntry: !!document.getElementById('adminClampEarly').checked
    };
    await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/rpc/save_admin_schedule`, {
      method: 'POST',
      headers: supabaseHeaders(),
      body: JSON.stringify({
        p_username: adminSession.username, p_password: adminSession.password,
        p_room_key: SYNC_ROOM_KEY, p_shift_name: activeSchedule.shiftName,
        p_entry_time: activeSchedule.entryTime, p_exit_time: activeSchedule.exitTime,
        p_tolerance_minutes: activeSchedule.toleranceMinutes
      })
    });
    saveLocal();
    renderAll();
    await syncState({ pullFirst: false });
    setAdminDrawerOpen(false);
  });

  document.getElementById('adminApplyRecordEditBtn')?.addEventListener('click', async () => {
    if (!adminSession.logged) return;
    const id = document.getElementById('adminRecordSelect').value;
    const reason = document.getElementById('adminEditReason').value.trim();
    if (!reason) { showToast('Escribe el motivo del ajuste', true); return; }
    const rec = records.find((r) => String(r.id) === String(id));
    if (!rec) return;
    rec.inTime = document.getElementById('adminEditInTime').value || rec.inTime;
    rec.outTime = document.getElementById('adminEditOutTime').value || rec.outTime;
    auditLogs.unshift({ ts: new Date().toISOString(), action: 'ADMIN_EDIT', detail: `${rec.empCode} (${reason})` });
    saveLocal();
    renderAll();
    await syncState({ pullFirst: false });
    setAdminDrawerOpen(false);
  });

  document.getElementById('recordsList')?.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('.js-edit-rec');
    const delBtn = e.target.closest('.js-del-rec');
    if (editBtn) {
      if (!adminSession.logged) { setAdminDrawerOpen(true); showToast('Inicia sesión como admin', true); return; }
      const rec = records.find((r) => String(r.id) === String(editBtn.dataset.id));
      if (!rec) return;
      setAdminDrawerOpen(true);
      document.getElementById('adminRecordSelect').value = rec.id;
      document.getElementById('adminEditInTime').value = rec.inTime || '';
      document.getElementById('adminEditOutTime').value = rec.outTime || '';
    }
    if (delBtn) {
      if (!adminSession.logged) { setAdminDrawerOpen(true); showToast('Inicia sesión como admin', true); return; }
      records = records.filter((r) => String(r.id) !== String(delBtn.dataset.id));
      saveLocal();
      renderAll();
      await syncState({ pullFirst: false });
    }
  });
}

window.addEventListener('error', () => hideSplash(0));
window.addEventListener('unhandledrejection', () => hideSplash(0));

document.addEventListener('DOMContentLoaded', async () => {
  const safetyTimer = setTimeout(() => hideSplash(0), 2500);
  try {
    loadLocal();
    const weekInput = document.getElementById('reportWeekDate');
    if (weekInput && !weekInput.value) weekInput.value = todayISO();
    bindEvents();
    updateAdminBadge();
    startClock();
    renderAll();
    await syncState({ pullFirst: true });
  } catch (err) {
    showToast(`Inicio con datos locales: ${err.message}`, true);
  } finally {
    clearTimeout(safetyTimer);
    hideSplash(350);
  }
});
