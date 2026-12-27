const SUPABASE_URL = 'https://vgyhkvtzytfluulartkq.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_ttJE3tgF67fuBlmBIwzA7Q_ROF8AD0o'; // Mantén tu anon key actual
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
let draftEmpPhoto = '';
let syncTimer = null;
let isSyncing = false;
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
const todayISO = () => new Date().toISOString().slice(0, 10);

function toMinutes(hhmm) {
  if (!hhmm || !hhmm.includes(':')) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return Number.isNaN(h) || Number.isNaN(m) ? null : h * 60 + m;
}

function toHHMM(totalMin) {
  const norm = ((totalMin % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(norm / 60))}:${pad2(norm % 60)}`;
}

function parseISODate(iso) {
  const [y, m, d] = String(iso || todayISO()).split('-').map(Number);
  return new Date(y || 2026, (m || 1) - 1, d || 1);
}

function toISO(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function getWeekDays(refISO) {
  const base = parseISODate(refISO);
  const diff = base.getDay() === 0 ? -6 : 1 - base.getDay();
  const monday = new Date(base.getFullYear(), base.getMonth(), base.getDate() + diff);
  return ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'].map((label, i) => ({
    label,
    date: toISO(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i))
  }));
}

function getEmployeeLabel(code) {
  const found = employees.find((e) => String(e.code).toUpperCase() === String(code).toUpperCase());
  return found?.name ? `${found.name} (${code})` : code || 'EMP001';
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
  if (inMin === null || outMin === null || outMin <= inMin) return { effectiveIn, totalHours: 0, extraHours: 0 };
  const totalHours = (outMin - inMin) / 60;
  return { effectiveIn, totalHours, extraHours: Math.max(0, totalHours - JORNADA_BASE_HORAS) };
}

function formatHours(hDec) {
  const mins = Math.round(hDec * 60);
  return `${Math.floor(mins / 60)}h ${pad2(mins % 60)}m`;
}

function formatExtraBadge(hDec) {
  const mins = Math.round(hDec * 60);
  return `+${Math.floor(mins / 60)}h ${pad2(mins % 60)}m`;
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

async function pullFromSupabase() {
  const url = `${SUPABASE_URL}/rest/v1/prueba1_state?room_key=eq.${encodeURIComponent(SYNC_ROOM_KEY)}&select=*`;
  const res = await fetch(url, { headers: supabaseHeaders() });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const rows = await res.json();
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) return false;

  const jsonState = row.state_json || row.payload || row.data || row.state || null;
  records = Array.isArray(row.records) ? row.records : (jsonState?.records || records);
  employees = Array.isArray(row.employees) ? row.employees : (jsonState?.employees || employees);
  const rawLogs = Array.isArray(row.audit_logs) ? row.audit_logs : (jsonState?.auditLogs || auditLogs);

  let sched = jsonState?.schedule || null;
  auditLogs = rawLogs.filter((entry) => {
    if (entry && typeof entry === 'object' && entry.__schedule) {
      sched = entry.__schedule;
      return false;
    }
    return true;
  });
  if (sched?.entryTime) activeSchedule = { ...activeSchedule, ...sched };
  saveLocal();
  return true;
}

async function pushToSupabase() {
  const updatedAt = new Date().toISOString();
  const logsWithSchedule = [{ __schedule: activeSchedule, ts: updatedAt }, ...auditLogs.slice(0, 100)];
  const payload = {
    room_key: SYNC_ROOM_KEY,
    employees,
    records,
    audit_logs: logsWithSchedule,
    updated_at: updatedAt
  };

  const res = await fetch(`${SUPABASE_URL}/rest/v1/prueba1_state?on_conflict=room_key`, {
    method: 'POST',
    headers: { ...supabaseHeaders(), Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify([payload])
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

async function syncState({ pullFirst = false } = {}) {
  const statusEl = document.getElementById('syncStatusText');
  try {
    if (pullFirst) {
      const ok = await pullFromSupabase();
      if (!ok && (records.length || employees.length)) await pushToSupabase();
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

function scheduleSync(delayMs = 700) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => {
    if (isSyncing) return;
    isSyncing = true;
    try {
      await syncState({ pullFirst: false });
    } finally {
      isSyncing = false;
    }
  }, delayMs);
}

function fileToCompressedDataUrl(file, maxSize = 480, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width || 1, img.height || 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = reject;
      img.src = String(reader.result || '');
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function capturePhotoFromCamera() {
  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false
    });
    const video = document.createElement('video');
    video.srcObject = stream;
    video.playsInline = true;
    video.muted = true;
    await video.play();
    await new Promise((resolve) => {
      if (video.readyState >= 2 && video.videoWidth > 0) return resolve();
      video.onloadedmetadata = () => resolve();
      setTimeout(resolve, 600);
    });
    const canvas = document.createElement('canvas');
    const ratio = (video.videoHeight || 480) / (video.videoWidth || 640);
    canvas.width = 480;
    canvas.height = Math.round(480 * ratio);
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.72);
  } finally {
    stream?.getTracks().forEach((t) => t.stop());
  }
}

function resetEmployeeForm() {
  draftEmpPhoto = '';
  const nameEl = document.getElementById('empName');
  const roleEl = document.getElementById('empRole');
  const codeEl = document.getElementById('empCodeInput');
  const fileEl = document.getElementById('empPhotoInput');
  const imgEl = document.getElementById('empPhotoPreview');
  const phEl = document.getElementById('empPhotoPlaceholder');
  if (nameEl) nameEl.value = '';
  if (roleEl) roleEl.value = '';
  if (codeEl) codeEl.value = '';
  if (fileEl) fileEl.value = '';
  if (imgEl) { imgEl.removeAttribute('src'); imgEl.classList.add('hidden'); }
  phEl?.classList.remove('hidden');
}

function buildWeeklyGroups() {
  const dateRef = document.getElementById('reportWeekDate')?.value || todayISO();
  const empFilter = document.getElementById('reportEmployee')?.value || 'ALL';
  const days = getWeekDays(dateRef);
  const weekDates = new Set(days.map((d) => d.date));
  const codes = Array.from(new Set([
    ...(empFilter === 'ALL' ? employees.map((e) => e.code) : [empFilter]),
    ...records.filter((r) => weekDates.has(r.date) && (empFilter === 'ALL' || r.empCode === empFilter)).map((r) => r.empCode)
  ].filter(Boolean)));

  return {
    dateRef,
    days,
    groups: codes.map((code) => {
      let totalH = 0;
      let extraH = 0;
      const dayRows = days.map((d) => {
        const dayRecs = records.filter((r) => r.empCode === code && r.date === d.date);
        if (!dayRecs.length) return { ...d, inTime: '-', outTime: '-', hoursText: 'Día Libre', extraText: '-', isFree: true };
        let dayTotal = 0;
        let dayExtra = 0;
        for (const r of dayRecs) {
          const c = calcHours(r.inTime, r.outTime);
          dayTotal += c.totalHours;
          dayExtra += c.extraHours;
        }
        totalH += dayTotal;
        extraH += dayExtra;
        return {
          ...d,
          inTime: dayRecs[0].inTime || '-',
          outTime: dayRecs[dayRecs.length - 1].outTime || '-',
          hoursText: formatHours(dayTotal),
          extraText: formatExtraBadge(dayExtra),
          isFree: false
        };
      });
      return { code, label: getEmployeeLabel(code), totalH, extraH, dayRows };
    })
  };
}

function generateWeeklyPdfDoc() {
  const jsPDF = window.jspdf?.jsPDF;
  if (!jsPDF) return null;
  const { dateRef, days, groups } = buildWeeklyGroups();
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();

  const header = () => {
    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, pageW, 82, 'F');
    doc.setFillColor(59, 130, 246);
    doc.roundedRect(36, 21, 40, 40, 8, 8, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(18);
    doc.text('M', 50, 47);
    doc.setFontSize(16);
    doc.text('Marcación — Reporte Semanal', 88, 40);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(191, 219, 254);
    doc.text(`Semana ${days[0].date} al ${days[6].date} • Ref: ${dateRef} • Base: ${JORNADA_BASE_HORAS}h`, 88, 58);
  };

  header();
  let y = 108;

  for (const g of groups) {
    if (y > 620) { doc.addPage(); header(); y = 108; }
    doc.setFillColor(241, 245, 249);
    doc.roundedRect(36, y - 14, pageW - 72, 28, 6, 6, 'F');
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(g.label, 48, y + 4);
    doc.setFontSize(9.5);
    doc.setTextColor(22, 101, 52);
    doc.text(`Total: ${formatHours(g.totalH)}`, pageW - 215, y + 4);
    doc.setTextColor(91, 33, 182);
    doc.text(`Extras: ${formatHours(g.extraH)}`, pageW - 122, y + 4);
    y += 28;

    doc.setFillColor(226, 232, 240);
    doc.rect(36, y - 12, pageW - 72, 20, 'F');
    doc.setFontSize(9);
    doc.setTextColor(51, 65, 85);
    ['DÍA', 'FECHA', 'F1', 'F4', 'HORAS', 'EXTRAS (>6H)'].forEach((col, i) => {
      doc.text(col, [46, 135, 235, 295, 375, 455][i], y + 1);
    });
    y += 14;

    doc.setFont('helvetica', 'normal');
    g.dayRows.forEach((r, idx) => {
      if (idx % 2 === 1) { doc.setFillColor(248, 250, 252); doc.rect(36, y - 10, pageW - 72, 21, 'F'); }
      doc.setTextColor(15, 23, 42);
      doc.text(r.label, 46, y + 3);
      doc.setTextColor(100, 116, 139);
      doc.text(r.date, 135, y + 3);
      doc.setTextColor(15, 23, 42);
      doc.text(r.inTime, 235, y + 3);
      doc.text(r.outTime, 295, y + 3);
      doc.setTextColor(r.isFree ? 180 : 21, r.isFree ? 83 : 128, r.isFree ? 9 : 61);
      doc.text(r.hoursText, 375, y + 3);
      doc.setTextColor(109, 40, 217);
      doc.text(r.extraText, 455, y + 3);
      y += 22;
    });
    y += 18;
  }
  return doc;
}

async function handlePdfAction(mode = 'share') {
  const fileName = `reporte-marcacion-${todayISO()}.pdf`;
  const doc = generateWeeklyPdfDoc();
  if (!doc) { window.print(); return; }

  if (window.Capacitor?.isNativePlatform?.()) {
    const { Filesystem, Share } = window.Capacitor.Plugins || {};
    if (Filesystem && Share) {
      const base64 = (doc.output('datauristring').split(',')[1]) || '';
      const saved = await Filesystem.writeFile({ path: fileName, data: base64, directory: 'CACHE' });
      await Share.share({ title: 'Reporte Semanal - Marcación', url: saved.uri, dialogTitle: 'Guardar o compartir PDF' });
      return;
    }
  }
  if (mode === 'download') { doc.save(fileName); showToast('PDF descargado'); return; }
  const url = URL.createObjectURL(doc.output('blob'));
  const win = window.open(url, '_blank');
  if (win) win.onload = () => win.print();
  else doc.save(fileName);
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
    sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function renderRecords() {
  const list = document.getElementById('recordsList');
  if (!list) return;
  const fDate = document.getElementById('filterDate')?.value || '';
  const fEmp = document.getElementById('filterEmployee')?.value || 'ALL';
  const rows = records.filter((r) => (!fDate || r.date === fDate) && (fEmp === 'ALL' || r.empCode === fEmp));
  list.innerHTML = rows.length
    ? rows.slice().reverse().map((r) => {
        const c = calcHours(r.inTime, r.outTime);
        return `<article class="record-card"><div class="record-top"><strong>${getEmployeeLabel(r.empCode)}</strong><span class="pill-date">${r.date || ''}</span></div><div class="pills"><span class="pill pill-f1">F1 ${r.inTime || '--:--'}</span><span class="pill pill-f4">F4 ${r.outTime || '--:--'}</span><span class="pill">${formatHours(c.totalHours)}</span><span class="pill pill-extra">Extra: ${formatHours(c.extraHours)}</span></div><div class="record-actions"><button type="button" class="btn-secondary js-edit-rec" data-id="${r.id}">Editar</button><button type="button" class="btn-danger js-del-rec" data-id="${r.id}">Borrar</button></div></article>`;
      }).join('')
    : '<p class="muted">No hay registros para mostrar.</p>';
}

function renderWeeklyReport() {
  const box = document.getElementById('weeklyReportContainer');
  if (!box) return;
  const { groups } = buildWeeklyGroups();
  box.innerHTML = groups.length
    ? groups.map((g) => `<div class="record-card"><div class="card-header" style="margin-bottom:8px"><h3 style="margin:0;font-size:16px">${g.label}</h3><div class="pills" style="margin-bottom:0"><span class="pill pill-f1">Total: ${formatHours(g.totalH)}</span><span class="pill pill-extra">Extras: ${formatHours(g.extraH)}</span></div></div><div style="overflow-x:auto"><table class="report-table"><thead><tr><th>DÍA</th><th>F1</th><th>F4</th><th>HORAS</th><th>EXTRAS (&gt;6H)</th></tr></thead><tbody>${g.dayRows.map((r) => `<tr><td><strong>${r.label}</strong><div class="muted" style="font-size:11px">${r.date}</div></td><td>${r.inTime}</td><td>${r.outTime}</td><td><span class="pill ${r.isFree ? 'pill-f4' : 'pill-f1'}">${r.hoursText}</span></td><td>${r.isFree ? '<span class="muted">-</span>' : `<span class="pill pill-extra">${r.extraText}</span>`}</td></tr>`).join('')}</tbody></table></div></div>`).join('')
    : '<p class="muted">Sin registros para el reporte semanal.</p>';
}

function renderEmployees() {
  const box = document.getElementById('employeesContainer');
  const badge = document.getElementById('empCountBadge');
  if (badge) badge.textContent = String(employees.length);
  if (!box) return;
  box.innerHTML = employees.length
    ? employees.map((e, i) => `<div class="record-card record-top"><div style="display:flex;align-items:center;gap:10px">${e.photo ? `<img src="${e.photo}" class="emp-avatar" alt="${e.name}" />` : `<div class="brand-badge">${(e.name || 'E')[0]}</div>`}<div><strong>${e.name}</strong><div class="muted">${e.role || ''} • ${e.code}</div></div></div><button type="button" class="btn-danger js-del-emp" data-i="${i}">Eliminar</button></div>`).join('')
    : '<p class="muted">Sin empleados registrados.</p>';
}

function renderAudit() {
  const box = document.getElementById('auditList');
  const badge = document.getElementById('auditCountBadge');
  if (badge) badge.textContent = String(auditLogs.length);
  if (!box) return;
  box.innerHTML = auditLogs.length
    ? auditLogs.slice(0, 30).map((a) => {
        const raw = String(a.action || 'EVENTO').toUpperCase();
        const tag = raw.includes('EDIT') ? 'EDICION' : (raw === 'IN' || raw === 'OUT' ? 'MARCACION' : raw);
        return `<div class="record-card"><div class="record-top" style="margin-bottom:6px"><span class="pill ${tag === 'EDICION' ? 'pill-f4' : 'pill-info'}">${tag}</span><small class="muted">${String(a.ts || '').replace('T', ' ').slice(0, 19)}</small></div><div>${a.detail || a.action}</div></div>`;
      }).join('')
    : '<p class="muted">Sin movimientos registrados.</p>';
}

function renderAll() {
  const codes = Array.from(new Set([...employees.map((e) => e.code), ...records.map((r) => r.empCode)].filter(Boolean)));
  for (const id of ['filterEmployee', 'reportEmployee']) {
    const sel = document.getElementById(id);
    if (!sel) continue;
    const prev = sel.value || 'ALL';
    sel.innerHTML = '<option value="ALL">Todos</option>' + codes.map((c) => `<option value="${c}">${getEmployeeLabel(c)}</option>`).join('');
    sel.value = codes.includes(prev) ? prev : 'ALL';
  }
  const selAdmin = document.getElementById('adminRecordSelect');
  if (selAdmin && records.length) {
    selAdmin.innerHTML = records.slice().reverse().map((r) => `<option value="${r.id}">${r.date} | ${r.empCode} | ${r.inTime}-${r.outTime}</option>`).join('');
  }
  const todayRows = records.filter((r) => r.date === todayISO());
  const todayBadge = document.getElementById('todayCountBadge');
  if (todayBadge) todayBadge.textContent = String(todayRows.length);
  const todayBox = document.getElementById('todayRecordsList');
  if (todayBox) todayBox.innerHTML = todayRows.length ? todayRows.slice().reverse().map((r) => `<div class="record-card record-top"><strong>${r.empCode}</strong><span class="pill pill-f1">F1 ${r.inTime || '--:--'}</span><span class="pill pill-f4">F4 ${r.outTime || '--:--'}</span></div>`).join('') : '<p class="muted">Sin marcaciones hoy.</p>';
  renderRecords();
  renderEmployees();
  renderWeeklyReport();
  renderAudit();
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
  document.getElementById('openAdminSectionBtn')?.addEventListener('click', () => setAdminDrawerOpen(document.getElementById('adminSection')?.classList.contains('hidden')));
  document.getElementById('closeAdminDrawerBtn')?.addEventListener('click', () => setAdminDrawerOpen(false));
  document.getElementById('hideAdminDrawerBtn')?.addEventListener('click', () => setAdminDrawerOpen(false));
  document.getElementById('syncBtn')?.addEventListener('click', () => syncState({ pullFirst: false }));

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.target;
      document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('is-active', b === btn));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('is-active', p.dataset.tab === target));
      if (target === 'pdf') renderWeeklyReport();
    });
  });

  const punch = (kind) => {
    const empCode = (document.getElementById('quickEmpCode')?.value || '').trim().toUpperCase();
    if (!empCode) { showToast('Ingresa el código de empleado', true); return; }
    const date = todayISO();
    const now = new Date();
    const hhmm = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
    let rec = records.find((r) => r.date === date && r.empCode === empCode && !r.outTime);
    if (kind === 'in' || !rec) { rec = { id: `${Date.now()}`, empCode, date, inTime: hhmm, outTime: '' }; records.push(rec); }
    else rec.outTime = hhmm;
    auditLogs.unshift({ ts: now.toISOString(), action: kind, detail: `${kind.toUpperCase()} ${empCode} (${hhmm})` });
    saveLocal();
    renderAll();
    scheduleSync(400);
  };
  document.getElementById('punchInBtn')?.addEventListener('click', () => punch('in'));
  document.getElementById('punchOutBtn')?.addEventListener('click', () => punch('out'));

  document.getElementById('toggleCameraBtn')?.addEventListener('click', async () => {
    const video = document.getElementById('cameraPreview');
    const ph = document.getElementById('cameraPlaceholder');
    const btn = document.getElementById('toggleCameraBtn');
    if (cameraStream) {
      cameraStream.getTracks().forEach((t) => t.stop());
      cameraStream = null;
      video?.classList.add('hidden');
      ph?.classList.remove('hidden');
      if (btn) btn.textContent = 'Habilitar cámara';
      return;
    }
    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      if (video) { video.srcObject = cameraStream; video.classList.remove('hidden'); }
      ph?.classList.add('hidden');
      if (btn) btn.textContent = 'Desactivar cámara';
    } catch (err) { showToast(`Cámara no disponible: ${err.message}`, true); }
  });

  document.getElementById('autoGenCodeBtn')?.addEventListener('click', () => {
    const inp = document.getElementById('empCodeInput');
    if (inp) inp.value = `EMP${String(employees.length + 1).padStart(3, '0')}`;
  });
  document.getElementById('empPhotoInput')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      draftEmpPhoto = await fileToCompressedDataUrl(file);
      const img = document.getElementById('empPhotoPreview');
      if (img) { img.src = draftEmpPhoto; img.classList.remove('hidden'); }
      document.getElementById('empPhotoPlaceholder')?.classList.add('hidden');
      showToast('Foto cargada');
    } catch (err) {
      showToast(`No se pudo leer la imagen: ${err.message}`, true);
    } finally {
      e.target.value = '';
    }
  });
  document.getElementById('empPhotoCameraBtn')?.addEventListener('click', async () => {
    try {
      draftEmpPhoto = await capturePhotoFromCamera();
      const img = document.getElementById('empPhotoPreview');
      if (img) { img.src = draftEmpPhoto; img.classList.remove('hidden'); }
      document.getElementById('empPhotoPlaceholder')?.classList.add('hidden');
      showToast('Foto capturada');
    } catch (err) { showToast(`Cámara no disponible: ${err.message}`, true); }
  });

  document.getElementById('saveEmpBtn')?.addEventListener('click', () => {
    const name = document.getElementById('empName')?.value.trim();
    const role = document.getElementById('empRole')?.value.trim();
    const code = document.getElementById('empCodeInput')?.value.trim().toUpperCase();
    if (!name || !code) { showToast('Completa nombre y código', true); return; }
    employees.push({ name, role, code, photo: draftEmpPhoto });
    resetEmployeeForm();
    saveLocal();
    renderEmployees();
    renderAll();
    scheduleSync(400);
  });
  document.getElementById('employeesContainer')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.js-del-emp');
    if (!btn) return;
    employees.splice(Number(btn.dataset.i), 1);
    saveLocal();
    renderEmployees();
    scheduleSync(700);
  });

  document.getElementById('filterDate')?.addEventListener('change', renderRecords);
  document.getElementById('filterEmployee')?.addEventListener('change', renderRecords);
  document.getElementById('reportWeekDate')?.addEventListener('change', renderWeeklyReport);
  document.getElementById('reportEmployee')?.addEventListener('change', renderWeeklyReport);
  document.getElementById('downloadPdfBtn')?.addEventListener('click', () => handlePdfAction('download'));
  document.getElementById('sharePrintPdfBtn')?.addEventListener('click', () => handlePdfAction('share'));

  document.getElementById('exportJsonBtn')?.addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ records, employees, auditLogs, schedule: activeSchedule }, null, 2)], { type: 'application/json' }));
    a.download = `respaldo-marcacion-${todayISO()}.json`;
    a.click();
  });
  document.getElementById('importJsonInput')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const data = JSON.parse(await file.text());
    records = data.records || records;
    employees = data.employees || employees;
    auditLogs = data.auditLogs || auditLogs;
    if (data.schedule?.entryTime) activeSchedule = { ...activeSchedule, ...data.schedule };
    saveLocal();
    renderAll();
    scheduleSync(300);
  });

  document.getElementById('adminLoginBtn')?.addEventListener('click', async () => {
    const u = document.getElementById('adminUserInput')?.value.trim() || '';
    const p = document.getElementById('adminPassInput')?.value || '';
    const msg = document.getElementById('adminLoginMsg');
    try {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/verify_admin_login`, {
        method: 'POST', headers: supabaseHeaders(), body: JSON.stringify({ p_username: u, p_password: p })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if ((await res.json()) !== true) { if (msg) msg.textContent = 'Credenciales inválidas.'; return; }
      adminSession = { logged: true, username: u, password: p };
      updateAdminBadge();
      setAdminDrawerOpen(false);
      showToast(`Modo administrador activo (${u})`, false);
    } catch (err) { if (msg) msg.textContent = `Error: ${err.message}`; }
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
    await fetch(`${SUPABASE_URL}/rest/v1/rpc/save_admin_schedule`, {
      method: 'POST', headers: supabaseHeaders(),
      body: JSON.stringify({
        p_username: adminSession.username, p_password: adminSession.password,
        p_room_key: SYNC_ROOM_KEY, p_shift_name: activeSchedule.shiftName,
        p_entry_time: activeSchedule.entryTime, p_exit_time: activeSchedule.exitTime,
        p_tolerance_minutes: activeSchedule.toleranceMinutes
      })
    });
    saveLocal();
    renderAll();
    scheduleSync(300);
    setAdminDrawerOpen(false);
  });
  document.getElementById('adminApplyRecordEditBtn')?.addEventListener('click', () => {
    if (!adminSession.logged) return;
    const id = document.getElementById('adminRecordSelect').value;
    const reason = document.getElementById('adminEditReason').value.trim();
    if (!reason) { showToast('Escribe el motivo del ajuste', true); return; }
    const rec = records.find((r) => String(r.id) === String(id));
    if (!rec) return;
    rec.inTime = document.getElementById('adminEditInTime').value || rec.inTime;
    rec.outTime = document.getElementById('adminEditOutTime').value || rec.outTime;
    auditLogs.unshift({ ts: new Date().toISOString(), action: 'ADMIN_EDIT_RECORD', detail: `${rec.empCode} (${reason})` });
    saveLocal();
    renderAll();
    scheduleSync(300);
    setAdminDrawerOpen(false);
  });
  document.getElementById('recordsList')?.addEventListener('click', (e) => {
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
      renderRecords();
      scheduleSync(700);
    }
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  loadLocal();
  const weekInput = document.getElementById('reportWeekDate');
  if (weekInput && !weekInput.value) weekInput.value = todayISO();
  bindEvents();
  updateAdminBadge();
  startClock();
  renderAll();
  try { await syncState({ pullFirst: true }); } catch (_) {}
});
