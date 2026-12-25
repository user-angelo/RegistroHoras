const SUPABASE_URL = 'https://vgyhkvtzytfluulartkq.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_ttJE3tgF67fuBlmBIwzA7Q_ROF8AD0o'; // Mantén aquí la misma clave que ya te funciona
const SYNC_ROOM_KEY = 'RegistroHoras-Prueba1';
const JORNADA_BASE_HORAS = 6;

const KEY_RECORDS = 'p1_records_v1';
const KEY_EMPLOYEES = 'p1_employees_v1';
const KEY_LOGS = 'p1_logs_v1';
const KEY_SCHEDULE = 'p1_schedule_v1';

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

function pad2(n) {
  return String(n).padStart(2, '0');
}

function toMinutes(hhmm) {
  if (!hhmm || !hhmm.includes(':')) return null;
  const [h, m] = hhmm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

function toHHMM(totalMin) {
  const norm = ((totalMin % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(norm / 60))}:${pad2(norm % 60)}`;
}

function showToast(message, type = 'info') {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = message;
  toast.dataset.type = type;
  toast.classList.add('is-visible');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    toast.classList.remove('is-visible');
  }, 2600);
}

function getEffectiveEntryTime(rawInTime) {
  if (!rawInTime) return '';
  if (!activeSchedule.clampEarlyEntry || !activeSchedule.entryTime) return rawInTime;
  const inMin = toMinutes(rawInTime);
  const officialMin = toMinutes(activeSchedule.entryTime);
  if (inMin === null || officialMin === null) return rawInTime;
  return inMin < officialMin ? toHHMM(officialMin) : rawInTime;
}

function calcHours(inTime, outTime) {
  const effectiveIn = getEffectiveEntryTime(inTime);
  const inMin = toMinutes(effectiveIn);
  const outMin = toMinutes(outTime);
  if (inMin === null || outMin === null || outMin <= inMin) {
    return { effectiveIn, totalHours: 0, extraHours: 0 };
  }
  const totalHours = (outMin - inMin) / 60;
  const extraHours = Math.max(0, totalHours - JORNADA_BASE_HORAS);
  return { effectiveIn, totalHours, extraHours };
}

function formatHoursLabel(decimalHours) {
  const totalMin = Math.round(decimalHours * 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${h}h ${pad2(m)}m`;
}

function loadLocal() {
  try {
    records = JSON.parse(localStorage.getItem(KEY_RECORDS) || '[]');
    employees = JSON.parse(localStorage.getItem(KEY_EMPLOYEES) || '[]');
    auditLogs = JSON.parse(localStorage.getItem(KEY_LOGS) || '[]');
    const savedSchedule = JSON.parse(localStorage.getItem(KEY_SCHEDULE) || 'null');
    if (savedSchedule && savedSchedule.entryTime) {
      activeSchedule = { ...activeSchedule, ...savedSchedule };
    }
  } catch (_) {
    records = [];
    employees = [];
    auditLogs = [];
  }
}

function saveLocal() {
  localStorage.setItem(KEY_RECORDS, JSON.stringify(records));
  localStorage.setItem(KEY_EMPLOYEES, JSON.stringify(employees));
  localStorage.setItem(KEY_LOGS, JSON.stringify(auditLogs));
  localStorage.setItem(KEY_SCHEDULE, JSON.stringify(activeSchedule));
}

async function syncState() {
  const statusEl = document.getElementById('syncStatusText');
  try {
    const payload = {
      room_key: SYNC_ROOM_KEY,
      state_json: {
        records,
        employees,
        auditLogs,
        schedule: activeSchedule
      },
      updated_at: new Date().toISOString()
    };

    const res = await fetch(`${SUPABASE_URL}/rest/v1/prueba1_state?on_conflict=room_key`, {
      method: 'POST',
      headers: {
        ...supabaseHeaders(),
        Prefer: 'resolution=merge-duplicates,return=representation'
      },
      body: JSON.stringify(payload)
    });

    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (statusEl) {
      statusEl.textContent = `Sincronizado (Supabase) • Jornada ${JORNADA_BASE_HORAS}h`;
    }
    showToast('Sincronizado con Supabase', 'success');
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = `Error sync (${err.message}) • Jornada ${JORNADA_BASE_HORAS}h`;
    }
    showToast('Error al sincronizar: ' + err.message, 'warning');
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
  if (!adminSession.logged) throw new Error('Sesión de administrador requerida');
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

function isNativeMobileApp() {
  return !!(
    window.Capacitor &&
    typeof window.Capacitor.isNativePlatform === 'function' &&
    window.Capacitor.isNativePlatform()
  );
}

async function exportPdfSmart(pdfDoc, fileName = 'reporte-asistencia.pdf') {
  if (!isNativeMobileApp()) {
    if (pdfDoc && typeof pdfDoc.save === 'function') {
      pdfDoc.save(fileName);
    } else if (typeof window.print === 'function') {
      window.print();
    }
    return;
  }

  try {
    const plugins = window.Capacitor.Plugins || {};
    const Filesystem = plugins.Filesystem;
    const Share = plugins.Share;
    if (!Filesystem || !Share) {
      throw new Error('Plugins Filesystem/Share no disponibles en el APK');
    }

    let base64Data = '';
    if (pdfDoc && typeof pdfDoc.output === 'function') {
      base64Data = String(pdfDoc.output('datauristring')).split(',')[1] || '';
    } else if (pdfDoc instanceof Blob) {
      base64Data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.onerror = reject;
        reader.readAsDataURL(pdfDoc);
      });
    } else {
      const htmlBlob = new Blob([document.documentElement.outerHTML], { type: 'text/html' });
      base64Data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.onerror = reject;
        reader.readAsDataURL(htmlBlob);
      });
    }

    const saved = await Filesystem.writeFile({
      path: fileName,
      data: base64Data,
      directory: 'CACHE'
    });

    await Share.share({
      title: 'Reporte PDF - Prueba 1',
      text: 'Reporte de asistencia',
      url: saved.uri,
      dialogTitle: 'Guardar, compartir o imprimir PDF'
    });
  } catch (err) {
    showToast('No se pudo exportar en APK: ' + (err?.message || err), 'warning');
  }
}

function renderRecords() {
  const list = document.getElementById('recordsList');
  if (!list) return;

  const filterDate = document.getElementById('filterDate')?.value || '';
  const filterEmp = document.getElementById('filterEmployee')?.value || 'ALL';

  const filtered = records.filter((r) => {
    const matchDate = !filterDate || r.date === filterDate;
    const matchEmp = filterEmp === 'ALL' || r.empCode === filterEmp;
    return matchDate && matchEmp;
  });

  if (!filtered.length) {
    list.innerHTML = '<p class="muted">No hay registros para el filtro seleccionado.</p>';
    return;
  }

  list.innerHTML = filtered
    .slice()
    .reverse()
    .map((r) => {
      const calc = calcHours(r.inTime, r.outTime);
      const clampedBadge =
        r.inTime && calc.effectiveIn !== r.inTime
          ? `<span class="pill pill-warn">Ef ${calc.effectiveIn}</span>`
          : '';

      return `
        <article class="record-card" data-id="${r.id}">
          <div class="record-top">
            <strong>${r.empCode || 'EMP'}</strong>
            <span class="pill-date">${r.date || ''}</span>
          </div>
          <div class="pills">
            <span class="pill pill-ok">F1 ${r.inTime || '--:--'}</span>
            ${clampedBadge}
            <span class="pill pill-warn">F4 ${r.outTime || '--:--'}</span>
            <span class="pill">${formatHoursLabel(calc.totalHours)}</span>
            <span class="pill">Extra: ${formatHoursLabel(calc.extraHours)}</span>
          </div>
          <div class="record-actions">
            <button type="button" class="btn-secondary js-edit-rec" data-id="${r.id}">Editar</button>
            <button type="button" class="btn-danger js-del-rec" data-id="${r.id}">Borrar</button>
          </div>
        </article>
      `;
    })
    .join('');
}

function renderAdminRecordOptions() {
  const sel = document.getElementById('adminRecordSelect');
  if (!sel) return;
  sel.innerHTML = '';

  records
    .slice()
    .reverse()
    .forEach((r) => {
      const opt = document.createElement('option');
      opt.value = r.id;
      opt.textContent = `${r.date || ''} | ${r.empCode || ''} | Ent: ${r.inTime || '--:--'} | Sal: ${r.outTime || '--:--'}`;
      sel.appendChild(opt);
    });

  const current = records.find((r) => String(r.id) === String(sel.value)) || records[records.length - 1];
  if (current) {
    sel.value = current.id;
    const inEl = document.getElementById('adminEditInTime');
    const outEl = document.getElementById('adminEditOutTime');
    if (inEl) inEl.value = current.inTime || '';
    if (outEl) outEl.value = current.outTime || '';
  }
}

function renderAudit() {
  const list = document.getElementById('auditList');
  if (!list) return;
  if (!auditLogs.length) {
    list.innerHTML = '<p class="muted">Sin movimientos registrados.</p>';
    return;
  }
  list.innerHTML = auditLogs
    .slice(0, 30)
    .map((a) => `<div class="record-card"><small>${a.ts}</small><div>${a.detail || a.action}</div></div>`)
    .join('');
}

function renderAll() {
  const empSelect = document.getElementById('filterEmployee');
  if (empSelect) {
    const prev = empSelect.value || 'ALL';
    const codes = Array.from(new Set(records.map((r) => r.empCode).filter(Boolean)));
    empSelect.innerHTML = '<option value="ALL">Todos</option>' + codes.map((c) => `<option value="${c}">${c}</option>`).join('');
    empSelect.value = codes.includes(prev) ? prev : 'ALL';
  }
  renderRecords();
  renderAudit();
  if (adminSession.logged) renderAdminRecordOptions();
}

function toggleAdminSection(forceOpen = null) {
  const sec = document.getElementById('adminSection');
  const btn = document.getElementById('openAdminSectionBtn');
  if (!sec) return;

  const shouldOpen = forceOpen !== null ? forceOpen : !sec.classList.contains('is-open');
  sec.classList.toggle('is-open', shouldOpen);
  sec.style.display = shouldOpen ? 'block' : 'none';
  sec.setAttribute('aria-hidden', String(!shouldOpen));
  btn?.classList.toggle('is-open', shouldOpen);

  if (shouldOpen) {
    sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (adminSession.logged) renderAdminRecordOptions();
  }
}

function bindEvents() {
  document.getElementById('openAdminSectionBtn')?.addEventListener('click', (e) => {
    e.preventDefault();
    toggleAdminSection();
  });

  document.getElementById('syncBtn')?.addEventListener('click', () => {
    syncState();
  });

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.target;
      document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('is-active', b === btn));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('is-active', p.dataset.tab === target));
    });
  });

  document.getElementById('filterDate')?.addEventListener('change', renderRecords);
  document.getElementById('filterEmployee')?.addEventListener('change', renderRecords);

  document.getElementById('exportPdfBtn')?.addEventListener('click', () => {
    exportPdfSmart(null, 'reporte-asistencia.pdf');
  });

  document.getElementById('adminLoginBtn')?.addEventListener('click', async () => {
    const u = document.getElementById('adminUserInput')?.value || '';
    const p = document.getElementById('adminPassInput')?.value || '';
    const msg = document.getElementById('adminLoginMsg');
    try {
      const ok = await adminLogin(u, p);
      if (!ok) {
        if (msg) msg.textContent = 'Credenciales inválidas.';
        return;
      }
      document.getElementById('adminLoginBox')?.classList.add('hidden');
      document.getElementById('adminPanelBox')?.classList.remove('hidden');
      document.getElementById('adminShiftName').value = activeSchedule.shiftName;
      document.getElementById('adminEntryTime').value = activeSchedule.entryTime;
      document.getElementById('adminExitTime').value = activeSchedule.exitTime;
      document.getElementById('adminToleranceMin').value = activeSchedule.toleranceMinutes;
      document.getElementById('adminClampEarly').checked = !!activeSchedule.clampEarlyEntry;
      renderAdminRecordOptions();
      if (msg) msg.textContent = '';
      showToast('Sesión de administrador iniciada', 'success');
    } catch (err) {
      if (msg) msg.textContent = 'Error: ' + err.message;
    }
  });

  document.getElementById('adminLogoutBtn')?.addEventListener('click', () => {
    adminSession = { logged: false, username: '', password: '' };
    document.getElementById('adminPanelBox')?.classList.add('hidden');
    document.getElementById('adminLoginBox')?.classList.remove('hidden');
    document.getElementById('adminPassInput').value = '';
  });

  document.getElementById('adminSaveScheduleBtn')?.addEventListener('click', async () => {
    if (!adminSession.logged) return;
    try {
      const nextSchedule = {
        shiftName: document.getElementById('adminShiftName').value.trim() || 'Turno Base 6h',
        entryTime: document.getElementById('adminEntryTime').value || '07:00',
        exitTime: document.getElementById('adminExitTime').value || '13:00',
        toleranceMinutes: Number(document.getElementById('adminToleranceMin').value) || 0,
        clampEarlyEntry: !!document.getElementById('adminClampEarly').checked
      };
      await adminSaveSchedule(nextSchedule);
      activeSchedule = nextSchedule;
      saveLocal();
      await syncState();
      renderAll();
      showToast('Horario guardado y aplicado', 'success');
    } catch (err) {
      showToast('Error al guardar horario: ' + err.message, 'warning');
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

    if (!reason) {
      showToast('Escribe el motivo del ajuste', 'warning');
      return;
    }

    const idx = records.findIndex((r) => String(r.id) === String(id));
    if (idx === -1) return;

    const prevIn = records[idx].inTime;
    const prevOut = records[idx].outTime;
    records[idx].inTime = newIn;
    records[idx].outTime = newOut;
    records[idx].effectiveInTime = getEffectiveEntryTime(newIn);
    records[idx].editedByAdmin = adminSession.username;

    auditLogs.unshift({
      ts: new Date().toISOString(),
      action: 'ADMIN_EDIT_RECORD',
      detail: `${records[idx].empCode || id}: ${prevIn}->${newIn}, ${prevOut}->${newOut} (${reason})`
    });

    saveLocal();
    await syncState();
    renderAll();
    document.getElementById('adminEditReason').value = '';
    showToast('Marcación actualizada', 'success');
  });

  document.getElementById('recordsList')?.addEventListener('click', (e) => {
    const editBtn = e.target.closest('.js-edit-rec');
    const delBtn = e.target.closest('.js-del-rec');

    if (editBtn) {
      if (!adminSession.logged) {
        toggleAdminSection(true);
        showToast('Inicia sesión como administrador para editar', 'warning');
        return;
      }
      toggleAdminSection(true);
      const sel = document.getElementById('adminRecordSelect');
      if (sel) {
        sel.value = editBtn.dataset.id;
        sel.dispatchEvent(new Event('change'));
      }
    }

    if (delBtn) {
      if (!adminSession.logged) {
        toggleAdminSection(true);
        showToast('Inicia sesión como administrador para borrar', 'warning');
        return;
      }
      const id = delBtn.dataset.id;
      records = records.filter((r) => String(r.id) !== String(id));
      auditLogs.unshift({
        ts: new Date().toISOString(),
        action: 'ADMIN_DELETE_RECORD',
        detail: `Registro eliminado: ${id} por ${adminSession.username}`
      });
      saveLocal();
      syncState();
      renderAll();
      showToast('Registro eliminado', 'success');
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  loadLocal();
  bindEvents();
  renderAll();
});
