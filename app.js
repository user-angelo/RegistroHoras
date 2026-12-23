// ==================== CONEXIÓN SUPABASE ====================
const KEY_EMPLOYEES = 'p1_employees_v2';
const KEY_RECORDS   = 'p1_records_v2';
const KEY_LOGS      = 'p1_logs_v2';

const SUPABASE_URL = 'https://vgyhkvtzytfluulartkq.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_ttJE3tgF67fuBlmBIwzA7Q_ROF8AD0o'; // <-- LÍNEA 7: pega aquí tu clave pública anon
const SUPABASE_TABLE = 'prueba1_state';
const SYNC_ROOM_KEY = 'RegistroHoras-Prueba1';

const JORNADA_BASE_HORAS = 6;

let employees = [];
let records = [];
let auditLogs = [];
let tempMarkPhoto = '';
let tempEmpPhoto = '';
let streams = { mark: null, emp: null };
let editingRecordId = null;

const pad2 = (n) => String(n).padStart(2, '0');
const getTodayISO = () => {
  const d = new Date();
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
};
const getNowHHMM = () => {
  const d = new Date();
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
};
const getNowHHMMSS = () => {
  const d = new Date();
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
};
const escapeHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, m => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[m]));

function calcHours(inT, outT) {
  if (!inT || !outT) return 0;
  const [h1, m1] = inT.split(':').map(Number);
  const [h2, m2] = outT.split(':').map(Number);
  const diff = (h2 * 60 + m2) - (h1 * 60 + m1);
  return diff > 0 ? diff / 60 : 0;
}

function calcExtraHours(totalHours) {
  return totalHours > JORNADA_BASE_HORAS ? (totalHours - JORNADA_BASE_HORAS) : 0;
}

function formatHours(hoursDec) {
  if (!hoursDec || hoursDec <= 0) return '0h 00m';
  const totalMin = Math.round(hoursDec * 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h + 'h ' + pad2(m) + 'm';
}

function showToast(msg, type = 'info') {
  const box = document.getElementById('toastBox');
  const el = document.createElement('div');
  el.className = 'toast toast-' + type;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

function loadLocal() {
  try {
    employees = JSON.parse(localStorage.getItem(KEY_EMPLOYEES) || '[]');
    records = JSON.parse(localStorage.getItem(KEY_RECORDS) || '[]');
    auditLogs = JSON.parse(localStorage.getItem(KEY_LOGS) || '[]');
    if (!Array.isArray(employees)) employees = [];
    if (!Array.isArray(records)) records = [];
    if (!Array.isArray(auditLogs)) auditLogs = [];
  } catch {
    employees = []; records = []; auditLogs = [];
  }
}

function saveLocal() {
  localStorage.setItem(KEY_EMPLOYEES, JSON.stringify(employees));
  localStorage.setItem(KEY_RECORDS, JSON.stringify(records));
  localStorage.setItem(KEY_LOGS, JSON.stringify(auditLogs));
}

function hasSupabaseConfig() {
  return Boolean(
    SUPABASE_URL &&
    SUPABASE_URL.startsWith('https://') &&
    SUPABASE_ANON_KEY &&
    !SUPABASE_ANON_KEY.includes('PEGA_AQUI')
  );
}

function supabaseHeaders() {
  return {
    'apikey': SUPABASE_ANON_KEY,
    'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
    'Content-Type': 'application/json',
    'Prefer': 'resolution=merge-duplicates,return=minimal'
  };
}

async function pushCloud() {
  if (!hasSupabaseConfig() || !navigator.onLine) return;
  try {
    const endpoint = `${SUPABASE_URL}/rest/v1/${SUPABASE_TABLE}?on_conflict=room_key`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: supabaseHeaders(),
      body: JSON.stringify([{
        room_key: SYNC_ROOM_KEY,
        employees,
        records,
        audit_logs: auditLogs,
        updated_at: new Date().toISOString()
      }])
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    document.getElementById('syncBadge').textContent = 'Sincronizado (Supabase) • Jornada 6h';
  } catch (err) {
    console.warn('Error al subir a Supabase:', err);
    document.getElementById('syncBadge').textContent = 'Cola local • Jornada 6h';
  }
}

async function syncNow() {
  loadLocal();
  if (!hasSupabaseConfig() || !navigator.onLine) {
    renderAll();
    showToast('Datos locales cargados.', 'info');
    return;
  }
  try {
    const endpoint = `${SUPABASE_URL}/rest/v1/${SUPABASE_TABLE}?room_key=eq.${encodeURIComponent(SYNC_ROOM_KEY)}&select=employees,records,audit_logs`;
    const res = await fetch(endpoint, {
      headers: supabaseHeaders(),
      cache: 'no-store'
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = await res.json();

    if (Array.isArray(rows) && rows.length > 0) {
      const row = rows[0];
      const remoteHasData =
        (Array.isArray(row.employees) && row.employees.length > 0) ||
        (Array.isArray(row.records) && row.records.length > 0);

      if (remoteHasData) {
        if (Array.isArray(row.employees)) employees = row.employees;
        if (Array.isArray(row.records)) records = row.records;
        if (Array.isArray(row.audit_logs)) auditLogs = row.audit_logs;
        saveLocal();
      } else if (employees.length > 0 || records.length > 0) {
        await pushCloud();
      }
    }

    document.getElementById('syncBadge').textContent = 'Sincronizado (Supabase) • Jornada 6h';
    showToast('Sincronizado con Supabase.', 'success');
  } catch (err) {
    console.warn('Error al sincronizar con Supabase:', err);
    document.getElementById('syncBadge').textContent = 'Sin conexión • Jornada 6h';
    showToast('No se pudo conectar con Supabase.', 'warning');
  }
  renderAll();
}

function persistData() {
  saveLocal();
  pushCloud();
}

function addAuditLog(type, detail) {
  auditLogs.unshift({ id: Date.now() + '_' + Math.random().toString(36).slice(2, 6), ts: getTodayISO() + ' ' + getNowHHMMSS(), type, detail });
  if (auditLogs.length > 500) auditLogs = auditLogs.slice(0, 500);
  persistData();
}

async function exportFileNativeSafe(filename, content, mimeType, isBase64 = false) {
  const cap = window.Capacitor;
  if (cap?.isNativePlatform?.() && cap.Plugins?.Filesystem) {
    try {
      const base64Data = isBase64 ? content : btoa(unescape(encodeURIComponent(content)));
      const saved = await cap.Plugins.Filesystem.writeFile({
        path: filename,
        data: base64Data,
        directory: 'CACHE'
      });
      if (cap.Plugins?.Share) {
        await cap.Plugins.Share.share({ title: filename, url: saved.uri });
      }
      showToast('Archivo listo para compartir/guardar: ' + filename, 'success');
      return;
    } catch (err) {
      console.warn('Filesystem/Share falló:', err);
    }
  }

  const blob = isBase64
    ? new Blob([Uint8Array.from(atob(content), c => c.charCodeAt(0))], { type: mimeType })
    : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function compressImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Error leyendo archivo'));
    reader.onload = (ev) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Imagen no válida'));
      img.onload = () => {
        const maxW = 280;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.72));
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  });
}

async function onEmpFileSelected(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  try {
    stopLiveCamera('emp');
    tempEmpPhoto = await compressImageFile(file);
    setPhotoPreview('emp', tempEmpPhoto);
    showToast('Foto de archivo cargada.', 'success');
  } catch {
    showToast('No se pudo procesar la imagen.', 'error');
  } finally {
    event.target.value = '';
  }
}

function setPhotoPreview(prefix, dataUrl) {
  const img = document.getElementById(prefix + 'PhotoImg');
  const ph = document.getElementById(prefix + 'PhotoPlaceholder');
  const clearBtn = document.getElementById(prefix + 'ClearPhotoBtn');
  if (dataUrl) {
    img.src = dataUrl; img.classList.remove('hidden'); ph.classList.add('hidden'); clearBtn.classList.remove('hidden');
  } else {
    img.src = ''; img.classList.add('hidden'); ph.classList.remove('hidden'); clearBtn.classList.add('hidden');
  }
}

async function startLiveCamera(prefix) {
  const video = document.getElementById(prefix + 'Video');
  const capBtn = document.getElementById(prefix + 'CaptureBtn');
  const stopBtn = document.getElementById(prefix + 'StopCamBtn');
  const status = document.getElementById(prefix + 'CamStatus');

  if (!navigator.mediaDevices?.getUserMedia) {
    showToast('Este dispositivo no permite cámara en vivo aquí.', 'error');
    return;
  }
  try {
    stopLiveCamera(prefix);
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'user' }, width: { ideal: 480 }, height: { ideal: 360 } },
      audio: false
    });
    streams[prefix] = stream;
    video.srcObject = stream;
    video.classList.remove('hidden');
    document.getElementById(prefix + 'PhotoImg').classList.add('hidden');
    document.getElementById(prefix + 'PhotoPlaceholder').classList.add('hidden');
    capBtn.classList.remove('hidden');
    stopBtn.classList.remove('hidden');
    if (status) status.textContent = 'Cámara frontal activa.';
  } catch (err) {
    showToast('Permiso de cámara denegado: ' + err.message, 'error');
  }
}

function stopLiveCamera(prefix) {
  if (streams[prefix]) {
    streams[prefix].getTracks().forEach(t => t.stop());
    streams[prefix] = null;
  }
  const video = document.getElementById(prefix + 'Video');
  const capBtn = document.getElementById(prefix + 'CaptureBtn');
  const stopBtn = document.getElementById(prefix + 'StopCamBtn');
  if (video) video.classList.add('hidden');
  if (capBtn) capBtn.classList.add('hidden');
  if (stopBtn) stopBtn.classList.add('hidden');
  setPhotoPreview(prefix, prefix === 'mark' ? tempMarkPhoto : tempEmpPhoto);
}

function captureLivePhoto(prefix) {
  const video = document.getElementById(prefix + 'Video');
  if (!streams[prefix] || video.readyState < 2) {
    showToast('Espera a que cargue la cámara.', 'warning');
    return;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 280; canvas.height = 210;
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
  if (prefix === 'mark') tempMarkPhoto = dataUrl; else tempEmpPhoto = dataUrl;
  stopLiveCamera(prefix);
  setPhotoPreview(prefix, dataUrl);
  showToast('Foto capturada.', 'success');
}

function clearMarkPhoto() { tempMarkPhoto = ''; setPhotoPreview('mark', ''); }
function clearEmpPhoto() { tempEmpPhoto = ''; setPhotoPreview('emp', ''); }

function switchTab(tabId) {
  if (tabId !== 'marcar') stopLiveCamera('mark');
  if (tabId !== 'empleados') stopLiveCamera('emp');
  ['marcar', 'empleados', 'historial', 'pdf', 'actividad'].forEach(t => {
    document.getElementById('tab-' + t).classList.toggle('hidden', t !== tabId);
  });
  document.querySelectorAll('.nav-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tabId));
  renderAll();
}

function updateClock() {
  const now = new Date();
  document.getElementById('liveClock').textContent = getNowHHMMSS();
  document.getElementById('liveDate').textContent = now.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

function generateEmpCode() {
  let n = employees.length + 1;
  let code = 'EMP' + String(n).padStart(3, '0');
  while (employees.some(e => e.code.toUpperCase() === code)) { n++; code = 'EMP' + String(n).padStart(3, '0'); }
  document.getElementById('empCode').value = code;
}

function saveEmployee(e) {
  e.preventDefault();
  const name = document.getElementById('empName').value.trim();
  const role = document.getElementById('empRole').value.trim();
  const code = document.getElementById('empCode').value.trim().toUpperCase();
  if (!name || !role || !code) {
    showToast('Completa nombre, cargo y código.', 'warning');
    return;
  }
  if (employees.some(x => x.code.toUpperCase() === code)) {
    showToast('Código duplicado.', 'error');
    return;
  }
  employees.push({ code, name, role, photo: tempEmpPhoto || '', createdAt: getTodayISO() });
  addAuditLog('EMPLEADO', `Alta: ${name} (${code})`);
  document.getElementById('empForm').reset();
  stopLiveCamera('emp');
  clearEmpPhoto();
  renderAll();
  showToast('Empleado guardado.', 'success');
}

function deleteEmployee(code) {
  employees = employees.filter(e => e.code !== code);
  addAuditLog('EMPLEADO', `Eliminado: ${code}`);
  renderAll();
  showToast('Empleado eliminado.', 'warning');
}

function findEmployeeByCode(raw) {
  const c = String(raw || '').trim().toUpperCase();
  return employees.find(e => e.code.toUpperCase() === c) || null;
}

function onCodeSearch() {
  const emp = findEmployeeByCode(document.getElementById('markCodeInput').value);
  const card = document.getElementById('markEmpPreview');
  if (!emp) { card.classList.add('hidden'); return; }
  const rec = records.find(r => r.empCode === emp.code && r.date === getTodayISO());
  document.getElementById('markEmpAvatarWrap').innerHTML = emp.photo ? `<img class="avatar" src="${emp.photo}" />` : `<div class="avatar">${escapeHtml(emp.name[0])}</div>`;
  document.getElementById('markEmpName').textContent = emp.name;
  document.getElementById('markEmpRole').textContent = emp.role;
  document.getElementById('markEmpCodeBadge').textContent = emp.code;
  document.getElementById('markEmpTodayBadge').textContent = rec ? `F1: ${rec.inTime || '--:--'} | F4: ${rec.outTime || '--:--'}` : 'Sin marcación hoy';
  card.classList.remove('hidden');
}

function registerMark(action) {
  const emp = findEmployeeByCode(document.getElementById('markCodeInput').value);
  if (!emp) { showToast('Ingresa un código de empleado válido.', 'warning'); return; }

  const today = getTodayISO();
  const nowTime = getNowHHMM();
  let rec = records.find(r => r.empCode === emp.code && r.date === today);

  if (action === 'F1') {
    if (!rec) {
      rec = { id: Date.now() + '_' + Math.random().toString(36).slice(2, 6), empCode: emp.code, date: today, inTime: nowTime, outTime: '', dayOff: false, photoIn: tempMarkPhoto || '', photoOut: '' };
      records.push(rec);
    } else if (!rec.inTime) {
      rec.inTime = nowTime;
      rec.dayOff = false;
      if (tempMarkPhoto) rec.photoIn = tempMarkPhoto;
    } else {
      showToast('Ya marcó F1 hoy (' + rec.inTime + ').', 'warning');
      document.getElementById('markCodeInput').value = '';
      document.getElementById('markEmpPreview').classList.add('hidden');
      clearMarkPhoto();
      return;
    }
  } else {
    if (!rec) {
      rec = { id: Date.now() + '_' + Math.random().toString(36).slice(2, 6), empCode: emp.code, date: today, inTime: '', outTime: nowTime, dayOff: false, photoIn: '', photoOut: tempMarkPhoto || '' };
      records.push(rec);
    } else {
      rec.outTime = nowTime;
      rec.dayOff = false;
      if (tempMarkPhoto) rec.photoOut = tempMarkPhoto;
    }
  }

  addAuditLog('MARCACION', `${action} ${emp.code} (${nowTime})`);
  document.getElementById('markCodeInput').value = '';
  document.getElementById('markEmpPreview').classList.add('hidden');
  stopLiveCamera('mark');
  clearMarkPhoto();
  renderAll();
  showToast(`${action} registrado para ${emp.name} (${nowTime}).`, 'success');
}

function openAddManualModal() {
  if (!employees.length) {
    showToast('Primero registra al menos un empleado.', 'warning');
    return;
  }
  editingRecordId = null;
  document.getElementById('editModalTitle').textContent = 'Nuevo Registro';
  document.getElementById('editEmpSelectWrap').classList.remove('hidden');
  document.getElementById('editDate').value = getTodayISO();
  document.getElementById('editDayOff').checked = false;
  document.getElementById('editInTime').value = '08:00';
  document.getElementById('editOutTime').value = '14:00';
  toggleEditDayOff();
  document.getElementById('editModal').classList.remove('hidden');
}

function openEditModal(id) {
  const r = records.find(x => x.id === id);
  if (!r) return;
  editingRecordId = id;
  document.getElementById('editModalTitle').textContent = 'Editar ' + r.empCode;
  document.getElementById('editEmpSelectWrap').classList.add('hidden');
  document.getElementById('editEmpCode').value = r.empCode;
  document.getElementById('editDate').value = r.date;
  document.getElementById('editDayOff').checked = !!r.dayOff;
  document.getElementById('editInTime').value = r.inTime || '';
  document.getElementById('editOutTime').value = r.outTime || '';
  toggleEditDayOff();
  document.getElementById('editModal').classList.remove('hidden');
}

function closeEditModal() { document.getElementById('editModal').classList.add('hidden'); }
function toggleEditDayOff() { document.getElementById('editTimesWrap').classList.toggle('hidden', document.getElementById('editDayOff').checked); }

function saveEditModal(e) {
  e.preventDefault();
  const date = document.getElementById('editDate').value;
  const dayOff = document.getElementById('editDayOff').checked;
  const inTime = dayOff ? '' : document.getElementById('editInTime').value;
  const outTime = dayOff ? '' : document.getElementById('editOutTime').value;

  if (editingRecordId) {
    const r = records.find(x => x.id === editingRecordId);
    if (r) { Object.assign(r, { date, dayOff, inTime, outTime }); }
  } else {
    const empCode = document.getElementById('editEmpSelect').value;
    const existing = records.find(x => x.empCode === empCode && x.date === date);
    if (existing) {
      Object.assign(existing, { dayOff, inTime, outTime });
    } else {
      records.push({ id: Date.now() + '_' + Math.random().toString(36).slice(2, 6), empCode, date, inTime, outTime, dayOff, photoIn: '', photoOut: '' });
    }
  }
  addAuditLog('EDICION', `Registro actualizado (${date})`);
  closeEditModal();
  renderAll();
  showToast('Cambios guardados.', 'success');
}

function deleteRecord(id) {
  records = records.filter(x => x.id !== id);
  addAuditLog('EDICION', `Registro eliminado (${id})`);
  renderAll();
  showToast('Registro eliminado.', 'warning');
}

function getWeekDays(refStr) {
  const [y, m, d] = (refStr || getTodayISO()).split('-').map(Number);
  const ref = new Date(y, m - 1, d);
  const diff = ref.getDay() === 0 ? -6 : 1 - ref.getDay();
  const monday = new Date(ref); monday.setDate(ref.getDate() + diff);
  const names = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
  return names.map((name, i) => {
    const cur = new Date(monday); cur.setDate(monday.getDate() + i);
    return { name, date: cur.getFullYear() + '-' + pad2(cur.getMonth() + 1) + '-' + pad2(cur.getDate()) };
  });
}

function renderWeeklyReport() {
  const refDate = document.getElementById('reportRefDate').value || getTodayISO();
  const empFilter = document.getElementById('reportEmpFilter').value;
  const days = getWeekDays(refDate);
  const list = empFilter ? employees.filter(e => e.code === empFilter) : employees;
  const wrap = document.getElementById('weeklyReportPreview');
  if (!list.length) { wrap.innerHTML = '<div class="card text-center text-muted">Sin empleados.</div>'; return; }

  let generalHours = 0;
  let generalExtra = 0;

  const cardsHtml = list.map(emp => {
    let total = 0;
    let totalExtra = 0;
    const rows = days.map(d => {
      const rec = records.find(r => r.empCode === emp.code && r.date === d.date);
      if (!rec || rec.dayOff || (!rec.inTime && !rec.outTime)) {
        return `<tr><td>${d.name}<br><span class="text-xs text-muted">${d.date}</span></td><td>-</td><td>-</td><td><span class="badge badge-amber">Día Libre</span></td><td>-</td></tr>`;
      }
      const h = calcHours(rec.inTime, rec.outTime);
      const extra = calcExtraHours(h);
      total += h;
      totalExtra += extra;
      const extraBadge = extra > 0
        ? `<span class="badge badge-purple">+${formatHours(extra)}</span>`
        : `<span class="text-xs text-muted">0h 00m</span>`;
      return `<tr>
        <td>${d.name}<br><span class="text-xs text-muted">${d.date}</span></td>
        <td>${rec.inTime || '--'}</td>
        <td>${rec.outTime || '--'}</td>
        <td><span class="badge badge-green">${formatHours(h)}</span></td>
        <td>${extraBadge}</td>
      </tr>`;
    }).join('');

    generalHours += total;
    generalExtra += totalExtra;

    return `<div class="card">
      <div class="card-title">
        <span>${escapeHtml(emp.name)} (${emp.code})</span>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <span class="badge badge-blue">Total: ${formatHours(total)}</span>
          <span class="badge badge-purple">Extras: ${formatHours(totalExtra)}</span>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Día</th><th>F1</th><th>F4</th><th>Horas</th><th>Extras (&gt;6h)</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>`;
  }).join('');

  const summaryHtml = list.length > 1
    ? `<div class="card">
        <div class="card-title"><span>Resumen General de la Semana</span></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <span class="badge badge-blue">Total horas: ${formatHours(generalHours)}</span>
          <span class="badge badge-purple">Total horas extras: ${formatHours(generalExtra)}</span>
        </div>
      </div>`
    : '';

  wrap.innerHTML = summaryHtml + cardsHtml;
}

async function downloadWeeklyPDF() {
  if (!window.jspdf?.jsPDF) { printWeeklyReport(); return; }
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const refDate = document.getElementById('reportRefDate').value || getTodayISO();
  const days = getWeekDays(refDate);
  let y = 16;

  doc.setFontSize(14);
  doc.text('Prueba 1 - Reporte Semanal (Jornada 6h)', 14, y);
  y += 6;
  doc.setFontSize(10);
  doc.text(`Semana del ${days[0].date} al ${days[6].date}`, 14, y);
  y += 10;

  employees.forEach(emp => {
    if (y > 220) { doc.addPage(); y = 16; }
    let total = 0;
    let totalExtra = 0;
    doc.setFontSize(11);
    doc.text(`${emp.name} (${emp.code})`, 14, y);
    y += 6;
    doc.setFontSize(9);

    days.forEach(d => {
      const rec = records.find(r => r.empCode === emp.code && r.date === d.date);
      if (!rec || rec.dayOff || (!rec.inTime && !rec.outTime)) {
        doc.text(`${d.name} ${d.date}: Dia Libre`, 18, y);
      } else {
        const h = calcHours(rec.inTime, rec.outTime);
        const extra = calcExtraHours(h);
        total += h;
        totalExtra += extra;
        doc.text(`${d.name} ${d.date} | ${rec.inTime || '--'} - ${rec.outTime || '--'} | Total: ${formatHours(h)} | Extras: ${formatHours(extra)}`, 18, y);
      }
      y += 5;
    });

    doc.setFontSize(10);
    doc.text(`TOTAL HORAS: ${formatHours(total)}   |   TOTAL HORAS EXTRAS: ${formatHours(totalExtra)}`, 18, y + 1);
    y += 10;
  });

  const dataUri = doc.output('datauristring');
  const base64 = dataUri.split(',')[1];
  await exportFileNativeSafe(`Asistencia_${refDate}.pdf`, base64, 'application/pdf', true);
}

function printWeeklyReport() {
  if (window.Capacitor?.isNativePlatform?.()) {
    const html = document.getElementById('weeklyReportPreview').innerHTML;
    exportFileNativeSafe(`Reporte_${getTodayISO()}.html`, `<html><body>${html}</body></html>`, 'text/html');
    return;
  }
  window.print();
}

function exportBackupJSON() {
  const payload = JSON.stringify({ employees, records, auditLogs, exportedAt: new Date().toISOString() }, null, 2);
  exportFileNativeSafe(`Respaldo_Prueba1_${getTodayISO()}.json`, payload, 'application/json');
}

function importBackupJSON(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = ev => {
    try {
      const data = JSON.parse(ev.target.result);
      if (!Array.isArray(data.employees) || !Array.isArray(data.records)) throw new Error();
      employees = data.employees; records = data.records; auditLogs = data.auditLogs || [];
      persistData(); renderAll(); showToast('Respaldo restaurado.', 'success');
    } catch { showToast('JSON inválido.', 'error'); }
    e.target.value = '';
  };
  reader.readAsText(file);
}

function renderAll() {
  const opts = '<option value="">Todos</option>' + employees.map(e => `<option value="${escapeHtml(e.code)}">${escapeHtml(e.name)} (${escapeHtml(e.code)})</option>`).join('');
  const hSel = document.getElementById('histFilterEmp');
  const rSel = document.getElementById('reportEmpFilter');
  const hv = hSel.value; const rv = rSel.value;
  hSel.innerHTML = opts; rSel.innerHTML = opts; hSel.value = hv; rSel.value = rv;
  document.getElementById('editEmpSelect').innerHTML = employees.map(e => `<option value="${escapeHtml(e.code)}">${escapeHtml(e.name)} (${escapeHtml(e.code)})</option>`).join('');

  const today = getTodayISO();
  const todayRecs = records.filter(r => r.date === today);
  document.getElementById('todayCountBadge').textContent = String(todayRecs.length);
  document.getElementById('todayMarksList').innerHTML = todayRecs.length ? todayRecs.map(r => {
    const h = r.dayOff ? 0 : calcHours(r.inTime, r.outTime);
    const extra = r.dayOff ? 0 : calcExtraHours(h);
    return `<div class="list-item">
      <div>
        <strong>${escapeHtml(r.empCode)}</strong>
        <div class="text-xs text-muted">${r.dayOff ? 'Día Libre' : `${formatHours(h)} ${extra > 0 ? '• Extras: ' + formatHours(extra) : ''}`}</div>
      </div>
      <div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end;">
        <span class="badge badge-green">F1 ${r.inTime || '--'}</span>
        <span class="badge badge-amber">F4 ${r.outTime || '--'}</span>
      </div>
    </div>`;
  }).join('') : '<p class="text-sm text-muted text-center">Sin marcaciones hoy.</p>';

  document.getElementById('empCountBadge').textContent = String(employees.length);
  document.getElementById('employeesList').innerHTML = employees.map(e => `<div class="list-item">
    <div class="flex items-center gap-2">
      ${e.photo ? `<img class="avatar avatar-sm" src="${e.photo}" />` : `<div class="avatar avatar-sm">${escapeHtml(e.name[0] || '?')}</div>`}
      <div><strong>${escapeHtml(e.name)}</strong><div class="text-xs text-muted">${escapeHtml(e.role)} &bull; ${escapeHtml(e.code)}</div></div>
    </div>
    <button type="button" class="btn btn-sm btn-red" onclick="deleteEmployee('${escapeHtml(e.code)}')">Eliminar</button>
  </div>`).join('') || '<p class="text-sm text-muted text-center">Sin empleados.</p>';

  const fDate = document.getElementById('histFilterDate').value;
  const fEmp = document.getElementById('histFilterEmp').value;
  const hist = records.filter(r => (!fDate || r.date === fDate) && (!fEmp || r.empCode === fEmp))
    .sort((a, b) => (b.date + (b.inTime || '')).localeCompare(a.date + (a.inTime || '')));

  document.getElementById('historyList').innerHTML = hist.map(r => {
    const h = r.dayOff ? 0 : calcHours(r.inTime, r.outTime);
    const extra = r.dayOff ? 0 : calcExtraHours(h);
    return `<div class="list-item-col">
      <div class="flex justify-between"><strong>${escapeHtml(r.empCode)}</strong><span class="badge badge-slate">${escapeHtml(r.date)}</span></div>
      <div class="flex justify-between items-center mt-2" style="flex-wrap:wrap;gap:6px;">
        <div style="display:flex;gap:4px;flex-wrap:wrap;">
          ${r.dayOff ? '<span class="badge badge-amber">Día Libre</span>' : `
            <span class="badge badge-green">F1 ${r.inTime || '--'}</span>
            <span class="badge badge-amber">F4 ${r.outTime || '--'}</span>
            <span class="badge badge-blue">${formatHours(h)}</span>
            ${extra > 0 ? `<span class="badge badge-purple">Extra: ${formatHours(extra)}</span>` : ''}
          `}
        </div>
        <div class="flex gap-1">
          <button type="button" class="btn btn-sm btn-dark" onclick="openEditModal('${escapeHtml(r.id)}')">Editar</button>
          <button type="button" class="btn btn-sm btn-red" onclick="deleteRecord('${escapeHtml(r.id)}')">Borrar</button>
        </div>
      </div>
    </div>`;
  }).join('') || '<p class="text-sm text-muted text-center">Sin registros.</p>';

  document.getElementById('logCountBadge').textContent = String(auditLogs.length);
  document.getElementById('auditLogList').innerHTML = auditLogs.slice(0, 40).map(l => `<div class="list-item-col"><div class="flex justify-between"><span class="badge badge-blue">${escapeHtml(l.type)}</span><span class="text-xs text-muted">${escapeHtml(l.ts)}</span></div><div class="text-sm mt-2">${escapeHtml(l.detail)}</div></div>`).join('') || '<p class="text-sm text-muted text-center">Sin actividad.</p>';

  renderWeeklyReport();
}

window.addEventListener('load', () => {
  updateClock();
  setInterval(updateClock, 1000);
  document.getElementById('reportRefDate').value = getTodayISO();
  syncNow();
});
// ==================== CONEXIÓN SUPABASE ====================
const KEY_EMPLOYEES = 'p1_employees_v2';
const KEY_RECORDS   = 'p1_records_v2';
const KEY_LOGS      = 'p1_logs_v2';

const SUPABASE_URL = 'https://vgyhkvtzytfluulartkq.supabase.co';
const SUPABASE_ANON_KEY = 'PEGA_AQUI_TU_CLAVE_ANON_PUBLICA'; // <-- LÍNEA 7: pega aquí tu clave pública anon
const SUPABASE_TABLE = 'prueba1_state';
const SYNC_ROOM_KEY = 'RegistroHoras-Prueba1';

const JORNADA_BASE_HORAS = 6;

let employees = [];
let records = [];
let auditLogs = [];
let tempMarkPhoto = '';
let tempEmpPhoto = '';
let streams = { mark: null, emp: null };
let editingRecordId = null;

const pad2 = (n) => String(n).padStart(2, '0');
const getTodayISO = () => {
  const d = new Date();
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
};
const getNowHHMM = () => {
  const d = new Date();
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
};
const getNowHHMMSS = () => {
  const d = new Date();
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
};
const escapeHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, m => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[m]));

function calcHours(inT, outT) {
  if (!inT || !outT) return 0;
  const [h1, m1] = inT.split(':').map(Number);
  const [h2, m2] = outT.split(':').map(Number);
  const diff = (h2 * 60 + m2) - (h1 * 60 + m1);
  return diff > 0 ? diff / 60 : 0;
}

function calcExtraHours(totalHours) {
  return totalHours > JORNADA_BASE_HORAS ? (totalHours - JORNADA_BASE_HORAS) : 0;
}

function formatHours(hoursDec) {
  if (!hoursDec || hoursDec <= 0) return '0h 00m';
  const totalMin = Math.round(hoursDec * 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h + 'h ' + pad2(m) + 'm';
}

function showToast(msg, type = 'info') {
  const box = document.getElementById('toastBox');
  const el = document.createElement('div');
  el.className = 'toast toast-' + type;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

function loadLocal() {
  try {
    employees = JSON.parse(localStorage.getItem(KEY_EMPLOYEES) || '[]');
    records = JSON.parse(localStorage.getItem(KEY_RECORDS) || '[]');
    auditLogs = JSON.parse(localStorage.getItem(KEY_LOGS) || '[]');
    if (!Array.isArray(employees)) employees = [];
    if (!Array.isArray(records)) records = [];
    if (!Array.isArray(auditLogs)) auditLogs = [];
  } catch {
    employees = []; records = []; auditLogs = [];
  }
}

function saveLocal() {
  localStorage.setItem(KEY_EMPLOYEES, JSON.stringify(employees));
  localStorage.setItem(KEY_RECORDS, JSON.stringify(records));
  localStorage.setItem(KEY_LOGS, JSON.stringify(auditLogs));
}

function hasSupabaseConfig() {
  return Boolean(
    SUPABASE_URL &&
    SUPABASE_URL.startsWith('https://') &&
    SUPABASE_ANON_KEY &&
    !SUPABASE_ANON_KEY.includes('PEGA_AQUI')
  );
}

function supabaseHeaders() {
  return {
    'apikey': SUPABASE_ANON_KEY,
    'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
    'Content-Type': 'application/json',
    'Prefer': 'resolution=merge-duplicates,return=minimal'
  };
}

async function pushCloud() {
  if (!hasSupabaseConfig() || !navigator.onLine) return;
  try {
    const endpoint = `${SUPABASE_URL}/rest/v1/${SUPABASE_TABLE}?on_conflict=room_key`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: supabaseHeaders(),
      body: JSON.stringify([{
        room_key: SYNC_ROOM_KEY,
        employees,
        records,
        audit_logs: auditLogs,
        updated_at: new Date().toISOString()
      }])
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    document.getElementById('syncBadge').textContent = 'Sincronizado (Supabase) • Jornada 6h';
  } catch (err) {
    console.warn('Error al subir a Supabase:', err);
    document.getElementById('syncBadge').textContent = 'Cola local • Jornada 6h';
  }
}

async function syncNow() {
  loadLocal();
  if (!hasSupabaseConfig() || !navigator.onLine) {
    renderAll();
    showToast('Datos locales cargados.', 'info');
    return;
  }
  try {
    const endpoint = `${SUPABASE_URL}/rest/v1/${SUPABASE_TABLE}?room_key=eq.${encodeURIComponent(SYNC_ROOM_KEY)}&select=employees,records,audit_logs`;
    const res = await fetch(endpoint, {
      headers: supabaseHeaders(),
      cache: 'no-store'
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = await res.json();

    if (Array.isArray(rows) && rows.length > 0) {
      const row = rows[0];
      const remoteHasData =
        (Array.isArray(row.employees) && row.employees.length > 0) ||
        (Array.isArray(row.records) && row.records.length > 0);

      if (remoteHasData) {
        if (Array.isArray(row.employees)) employees = row.employees;
        if (Array.isArray(row.records)) records = row.records;
        if (Array.isArray(row.audit_logs)) auditLogs = row.audit_logs;
        saveLocal();
      } else if (employees.length > 0 || records.length > 0) {
        await pushCloud();
      }
    }

    document.getElementById('syncBadge').textContent = 'Sincronizado (Supabase) • Jornada 6h';
    showToast('Sincronizado con Supabase.', 'success');
  } catch (err) {
    console.warn('Error al sincronizar con Supabase:', err);
    document.getElementById('syncBadge').textContent = 'Sin conexión • Jornada 6h';
    showToast('No se pudo conectar con Supabase.', 'warning');
  }
  renderAll();
}

function persistData() {
  saveLocal();
  pushCloud();
}

function addAuditLog(type, detail) {
  auditLogs.unshift({ id: Date.now() + '_' + Math.random().toString(36).slice(2, 6), ts: getTodayISO() + ' ' + getNowHHMMSS(), type, detail });
  if (auditLogs.length > 500) auditLogs = auditLogs.slice(0, 500);
  persistData();
}

async function exportFileNativeSafe(filename, content, mimeType, isBase64 = false) {
  const cap = window.Capacitor;
  if (cap?.isNativePlatform?.() && cap.Plugins?.Filesystem) {
    try {
      const base64Data = isBase64 ? content : btoa(unescape(encodeURIComponent(content)));
      const saved = await cap.Plugins.Filesystem.writeFile({
        path: filename,
        data: base64Data,
        directory: 'CACHE'
      });
      if (cap.Plugins?.Share) {
        await cap.Plugins.Share.share({ title: filename, url: saved.uri });
      }
      showToast('Archivo listo para compartir/guardar: ' + filename, 'success');
      return;
    } catch (err) {
      console.warn('Filesystem/Share falló:', err);
    }
  }

  const blob = isBase64
    ? new Blob([Uint8Array.from(atob(content), c => c.charCodeAt(0))], { type: mimeType })
    : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function compressImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Error leyendo archivo'));
    reader.onload = (ev) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Imagen no válida'));
      img.onload = () => {
        const maxW = 280;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.72));
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  });
}

async function onEmpFileSelected(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  try {
    stopLiveCamera('emp');
    tempEmpPhoto = await compressImageFile(file);
    setPhotoPreview('emp', tempEmpPhoto);
    showToast('Foto de archivo cargada.', 'success');
  } catch {
    showToast('No se pudo procesar la imagen.', 'error');
  } finally {
    event.target.value = '';
  }
}

function setPhotoPreview(prefix, dataUrl) {
  const img = document.getElementById(prefix + 'PhotoImg');
  const ph = document.getElementById(prefix + 'PhotoPlaceholder');
  const clearBtn = document.getElementById(prefix + 'ClearPhotoBtn');
  if (dataUrl) {
    img.src = dataUrl; img.classList.remove('hidden'); ph.classList.add('hidden'); clearBtn.classList.remove('hidden');
  } else {
    img.src = ''; img.classList.add('hidden'); ph.classList.remove('hidden'); clearBtn.classList.add('hidden');
  }
}

async function startLiveCamera(prefix) {
  const video = document.getElementById(prefix + 'Video');
  const capBtn = document.getElementById(prefix + 'CaptureBtn');
  const stopBtn = document.getElementById(prefix + 'StopCamBtn');
  const status = document.getElementById(prefix + 'CamStatus');

  if (!navigator.mediaDevices?.getUserMedia) {
    showToast('Este dispositivo no permite cámara en vivo aquí.', 'error');
    return;
  }
  try {
    stopLiveCamera(prefix);
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'user' }, width: { ideal: 480 }, height: { ideal: 360 } },
      audio: false
    });
    streams[prefix] = stream;
    video.srcObject = stream;
    video.classList.remove('hidden');
    document.getElementById(prefix + 'PhotoImg').classList.add('hidden');
    document.getElementById(prefix + 'PhotoPlaceholder').classList.add('hidden');
    capBtn.classList.remove('hidden');
    stopBtn.classList.remove('hidden');
    if (status) status.textContent = 'Cámara frontal activa.';
  } catch (err) {
    showToast('Permiso de cámara denegado: ' + err.message, 'error');
  }
}

function stopLiveCamera(prefix) {
  if (streams[prefix]) {
    streams[prefix].getTracks().forEach(t => t.stop());
    streams[prefix] = null;
  }
  const video = document.getElementById(prefix + 'Video');
  const capBtn = document.getElementById(prefix + 'CaptureBtn');
  const stopBtn = document.getElementById(prefix + 'StopCamBtn');
  if (video) video.classList.add('hidden');
  if (capBtn) capBtn.classList.add('hidden');
  if (stopBtn) stopBtn.classList.add('hidden');
  setPhotoPreview(prefix, prefix === 'mark' ? tempMarkPhoto : tempEmpPhoto);
}

function captureLivePhoto(prefix) {
  const video = document.getElementById(prefix + 'Video');
  if (!streams[prefix] || video.readyState < 2) {
    showToast('Espera a que cargue la cámara.', 'warning');
    return;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 280; canvas.height = 210;
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
  if (prefix === 'mark') tempMarkPhoto = dataUrl; else tempEmpPhoto = dataUrl;
  stopLiveCamera(prefix);
  setPhotoPreview(prefix, dataUrl);
  showToast('Foto capturada.', 'success');
}

function clearMarkPhoto() { tempMarkPhoto = ''; setPhotoPreview('mark', ''); }
function clearEmpPhoto() { tempEmpPhoto = ''; setPhotoPreview('emp', ''); }

function switchTab(tabId) {
  if (tabId !== 'marcar') stopLiveCamera('mark');
  if (tabId !== 'empleados') stopLiveCamera('emp');
  ['marcar', 'empleados', 'historial', 'pdf', 'actividad'].forEach(t => {
    document.getElementById('tab-' + t).classList.toggle('hidden', t !== tabId);
  });
  document.querySelectorAll('.nav-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tabId));
  renderAll();
}

function updateClock() {
  const now = new Date();
  document.getElementById('liveClock').textContent = getNowHHMMSS();
  document.getElementById('liveDate').textContent = now.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

function generateEmpCode() {
  let n = employees.length + 1;
  let code = 'EMP' + String(n).padStart(3, '0');
  while (employees.some(e => e.code.toUpperCase() === code)) { n++; code = 'EMP' + String(n).padStart(3, '0'); }
  document.getElementById('empCode').value = code;
}

function saveEmployee(e) {
  e.preventDefault();
  const name = document.getElementById('empName').value.trim();
  const role = document.getElementById('empRole').value.trim();
  const code = document.getElementById('empCode').value.trim().toUpperCase();
  if (!name || !role || !code) {
    showToast('Completa nombre, cargo y código.', 'warning');
    return;
  }
  if (employees.some(x => x.code.toUpperCase() === code)) {
    showToast('Código duplicado.', 'error');
    return;
  }
  employees.push({ code, name, role, photo: tempEmpPhoto || '', createdAt: getTodayISO() });
  addAuditLog('EMPLEADO', `Alta: ${name} (${code})`);
  document.getElementById('empForm').reset();
  stopLiveCamera('emp');
  clearEmpPhoto();
  renderAll();
  showToast('Empleado guardado.', 'success');
}

function deleteEmployee(code) {
  employees = employees.filter(e => e.code !== code);
  addAuditLog('EMPLEADO', `Eliminado: ${code}`);
  renderAll();
  showToast('Empleado eliminado.', 'warning');
}

function findEmployeeByCode(raw) {
  const c = String(raw || '').trim().toUpperCase();
  return employees.find(e => e.code.toUpperCase() === c) || null;
}

function onCodeSearch() {
  const emp = findEmployeeByCode(document.getElementById('markCodeInput').value);
  const card = document.getElementById('markEmpPreview');
  if (!emp) { card.classList.add('hidden'); return; }
  const rec = records.find(r => r.empCode === emp.code && r.date === getTodayISO());
  document.getElementById('markEmpAvatarWrap').innerHTML = emp.photo ? `<img class="avatar" src="${emp.photo}" />` : `<div class="avatar">${escapeHtml(emp.name[0])}</div>`;
  document.getElementById('markEmpName').textContent = emp.name;
  document.getElementById('markEmpRole').textContent = emp.role;
  document.getElementById('markEmpCodeBadge').textContent = emp.code;
  document.getElementById('markEmpTodayBadge').textContent = rec ? `F1: ${rec.inTime || '--:--'} | F4: ${rec.outTime || '--:--'}` : 'Sin marcación hoy';
  card.classList.remove('hidden');
}

function registerMark(action) {
  const emp = findEmployeeByCode(document.getElementById('markCodeInput').value);
  if (!emp) { showToast('Ingresa un código de empleado válido.', 'warning'); return; }

  const today = getTodayISO();
  const nowTime = getNowHHMM();
  let rec = records.find(r => r.empCode === emp.code && r.date === today);

  if (action === 'F1') {
    if (!rec) {
      rec = { id: Date.now() + '_' + Math.random().toString(36).slice(2, 6), empCode: emp.code, date: today, inTime: nowTime, outTime: '', dayOff: false, photoIn: tempMarkPhoto || '', photoOut: '' };
      records.push(rec);
    } else if (!rec.inTime) {
      rec.inTime = nowTime;
      rec.dayOff = false;
      if (tempMarkPhoto) rec.photoIn = tempMarkPhoto;
    } else {
      showToast('Ya marcó F1 hoy (' + rec.inTime + ').', 'warning');
      document.getElementById('markCodeInput').value = '';
      document.getElementById('markEmpPreview').classList.add('hidden');
      clearMarkPhoto();
      return;
    }
  } else {
    if (!rec) {
      rec = { id: Date.now() + '_' + Math.random().toString(36).slice(2, 6), empCode: emp.code, date: today, inTime: '', outTime: nowTime, dayOff: false, photoIn: '', photoOut: tempMarkPhoto || '' };
      records.push(rec);
    } else {
      rec.outTime = nowTime;
      rec.dayOff = false;
      if (tempMarkPhoto) rec.photoOut = tempMarkPhoto;
    }
  }

  addAuditLog('MARCACION', `${action} ${emp.code} (${nowTime})`);
  document.getElementById('markCodeInput').value = '';
  document.getElementById('markEmpPreview').classList.add('hidden');
  stopLiveCamera('mark');
  clearMarkPhoto();
  renderAll();
  showToast(`${action} registrado para ${emp.name} (${nowTime}).`, 'success');
}

function openAddManualModal() {
  if (!employees.length) {
    showToast('Primero registra al menos un empleado.', 'warning');
    return;
  }
  editingRecordId = null;
  document.getElementById('editModalTitle').textContent = 'Nuevo Registro';
  document.getElementById('editEmpSelectWrap').classList.remove('hidden');
  document.getElementById('editDate').value = getTodayISO();
  document.getElementById('editDayOff').checked = false;
  document.getElementById('editInTime').value = '08:00';
  document.getElementById('editOutTime').value = '14:00';
  toggleEditDayOff();
  document.getElementById('editModal').classList.remove('hidden');
}

function openEditModal(id) {
  const r = records.find(x => x.id === id);
  if (!r) return;
  editingRecordId = id;
  document.getElementById('editModalTitle').textContent = 'Editar ' + r.empCode;
  document.getElementById('editEmpSelectWrap').classList.add('hidden');
  document.getElementById('editEmpCode').value = r.empCode;
  document.getElementById('editDate').value = r.date;
  document.getElementById('editDayOff').checked = !!r.dayOff;
  document.getElementById('editInTime').value = r.inTime || '';
  document.getElementById('editOutTime').value = r.outTime || '';
  toggleEditDayOff();
  document.getElementById('editModal').classList.remove('hidden');
}

function closeEditModal() { document.getElementById('editModal').classList.add('hidden'); }
function toggleEditDayOff() { document.getElementById('editTimesWrap').classList.toggle('hidden', document.getElementById('editDayOff').checked); }

function saveEditModal(e) {
  e.preventDefault();
  const date = document.getElementById('editDate').value;
  const dayOff = document.getElementById('editDayOff').checked;
  const inTime = dayOff ? '' : document.getElementById('editInTime').value;
  const outTime = dayOff ? '' : document.getElementById('editOutTime').value;

  if (editingRecordId) {
    const r = records.find(x => x.id === editingRecordId);
    if (r) { Object.assign(r, { date, dayOff, inTime, outTime }); }
  } else {
    const empCode = document.getElementById('editEmpSelect').value;
    const existing = records.find(x => x.empCode === empCode && x.date === date);
    if (existing) {
      Object.assign(existing, { dayOff, inTime, outTime });
    } else {
      records.push({ id: Date.now() + '_' + Math.random().toString(36).slice(2, 6), empCode, date, inTime, outTime, dayOff, photoIn: '', photoOut: '' });
    }
  }
  addAuditLog('EDICION', `Registro actualizado (${date})`);
  closeEditModal();
  renderAll();
  showToast('Cambios guardados.', 'success');
}

function deleteRecord(id) {
  records = records.filter(x => x.id !== id);
  addAuditLog('EDICION', `Registro eliminado (${id})`);
  renderAll();
  showToast('Registro eliminado.', 'warning');
}

function getWeekDays(refStr) {
  const [y, m, d] = (refStr || getTodayISO()).split('-').map(Number);
  const ref = new Date(y, m - 1, d);
  const diff = ref.getDay() === 0 ? -6 : 1 - ref.getDay();
  const monday = new Date(ref); monday.setDate(ref.getDate() + diff);
  const names = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
  return names.map((name, i) => {
    const cur = new Date(monday); cur.setDate(monday.getDate() + i);
    return { name, date: cur.getFullYear() + '-' + pad2(cur.getMonth() + 1) + '-' + pad2(cur.getDate()) };
  });
}

function renderWeeklyReport() {
  const refDate = document.getElementById('reportRefDate').value || getTodayISO();
  const empFilter = document.getElementById('reportEmpFilter').value;
  const days = getWeekDays(refDate);
  const list = empFilter ? employees.filter(e => e.code === empFilter) : employees;
  const wrap = document.getElementById('weeklyReportPreview');
  if (!list.length) { wrap.innerHTML = '<div class="card text-center text-muted">Sin empleados.</div>'; return; }

  let generalHours = 0;
  let generalExtra = 0;

  const cardsHtml = list.map(emp => {
    let total = 0;
    let totalExtra = 0;
    const rows = days.map(d => {
      const rec = records.find(r => r.empCode === emp.code && r.date === d.date);
      if (!rec || rec.dayOff || (!rec.inTime && !rec.outTime)) {
        return `<tr><td>${d.name}<br><span class="text-xs text-muted">${d.date}</span></td><td>-</td><td>-</td><td><span class="badge badge-amber">Día Libre</span></td><td>-</td></tr>`;
      }
      const h = calcHours(rec.inTime, rec.outTime);
      const extra = calcExtraHours(h);
      total += h;
      totalExtra += extra;
      const extraBadge = extra > 0
        ? `<span class="badge badge-purple">+${formatHours(extra)}</span>`
        : `<span class="text-xs text-muted">0h 00m</span>`;
      return `<tr>
        <td>${d.name}<br><span class="text-xs text-muted">${d.date}</span></td>
        <td>${rec.inTime || '--'}</td>
        <td>${rec.outTime || '--'}</td>
        <td><span class="badge badge-green">${formatHours(h)}</span></td>
        <td>${extraBadge}</td>
      </tr>`;
    }).join('');

    generalHours += total;
    generalExtra += totalExtra;

    return `<div class="card">
      <div class="card-title">
        <span>${escapeHtml(emp.name)} (${emp.code})</span>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <span class="badge badge-blue">Total: ${formatHours(total)}</span>
          <span class="badge badge-purple">Extras: ${formatHours(totalExtra)}</span>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Día</th><th>F1</th><th>F4</th><th>Horas</th><th>Extras (&gt;6h)</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>`;
  }).join('');

  const summaryHtml = list.length > 1
    ? `<div class="card">
        <div class="card-title"><span>Resumen General de la Semana</span></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <span class="badge badge-blue">Total horas: ${formatHours(generalHours)}</span>
          <span class="badge badge-purple">Total horas extras: ${formatHours(generalExtra)}</span>
        </div>
      </div>`
    : '';

  wrap.innerHTML = summaryHtml + cardsHtml;
}

async function downloadWeeklyPDF() {
  if (!window.jspdf?.jsPDF) { printWeeklyReport(); return; }
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const refDate = document.getElementById('reportRefDate').value || getTodayISO();
  const days = getWeekDays(refDate);
  let y = 16;

  doc.setFontSize(14);
  doc.text('Prueba 1 - Reporte Semanal (Jornada 6h)', 14, y);
  y += 6;
  doc.setFontSize(10);
  doc.text(`Semana del ${days[0].date} al ${days[6].date}`, 14, y);
  y += 10;

  employees.forEach(emp => {
    if (y > 220) { doc.addPage(); y = 16; }
    let total = 0;
    let totalExtra = 0;
    doc.setFontSize(11);
    doc.text(`${emp.name} (${emp.code})`, 14, y);
    y += 6;
    doc.setFontSize(9);

    days.forEach(d => {
      const rec = records.find(r => r.empCode === emp.code && r.date === d.date);
      if (!rec || rec.dayOff || (!rec.inTime && !rec.outTime)) {
        doc.text(`${d.name} ${d.date}: Dia Libre`, 18, y);
      } else {
        const h = calcHours(rec.inTime, rec.outTime);
        const extra = calcExtraHours(h);
        total += h;
        totalExtra += extra;
        doc.text(`${d.name} ${d.date} | ${rec.inTime || '--'} - ${rec.outTime || '--'} | Total: ${formatHours(h)} | Extras: ${formatHours(extra)}`, 18, y);
      }
      y += 5;
    });

    doc.setFontSize(10);
    doc.text(`TOTAL HORAS: ${formatHours(total)}   |   TOTAL HORAS EXTRAS: ${formatHours(totalExtra)}`, 18, y + 1);
    y += 10;
  });

  const dataUri = doc.output('datauristring');
  const base64 = dataUri.split(',')[1];
  await exportFileNativeSafe(`Asistencia_${refDate}.pdf`, base64, 'application/pdf', true);
}

function printWeeklyReport() {
  if (window.Capacitor?.isNativePlatform?.()) {
    const html = document.getElementById('weeklyReportPreview').innerHTML;
    exportFileNativeSafe(`Reporte_${getTodayISO()}.html`, `<html><body>${html}</body></html>`, 'text/html');
    return;
  }
  window.print();
}

function exportBackupJSON() {
  const payload = JSON.stringify({ employees, records, auditLogs, exportedAt: new Date().toISOString() }, null, 2);
  exportFileNativeSafe(`Respaldo_Prueba1_${getTodayISO()}.json`, payload, 'application/json');
}

function importBackupJSON(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = ev => {
    try {
      const data = JSON.parse(ev.target.result);
      if (!Array.isArray(data.employees) || !Array.isArray(data.records)) throw new Error();
      employees = data.employees; records = data.records; auditLogs = data.auditLogs || [];
      persistData(); renderAll(); showToast('Respaldo restaurado.', 'success');
    } catch { showToast('JSON inválido.', 'error'); }
    e.target.value = '';
  };
  reader.readAsText(file);
}

function renderAll() {
  const opts = '<option value="">Todos</option>' + employees.map(e => `<option value="${escapeHtml(e.code)}">${escapeHtml(e.name)} (${escapeHtml(e.code)})</option>`).join('');
  const hSel = document.getElementById('histFilterEmp');
  const rSel = document.getElementById('reportEmpFilter');
  const hv = hSel.value; const rv = rSel.value;
  hSel.innerHTML = opts; rSel.innerHTML = opts; hSel.value = hv; rSel.value = rv;
  document.getElementById('editEmpSelect').innerHTML = employees.map(e => `<option value="${escapeHtml(e.code)}">${escapeHtml(e.name)} (${escapeHtml(e.code)})</option>`).join('');

  const today = getTodayISO();
  const todayRecs = records.filter(r => r.date === today);
  document.getElementById('todayCountBadge').textContent = String(todayRecs.length);
  document.getElementById('todayMarksList').innerHTML = todayRecs.length ? todayRecs.map(r => {
    const h = r.dayOff ? 0 : calcHours(r.inTime, r.outTime);
    const extra = r.dayOff ? 0 : calcExtraHours(h);
    return `<div class="list-item">
      <div>
        <strong>${escapeHtml(r.empCode)}</strong>
        <div class="text-xs text-muted">${r.dayOff ? 'Día Libre' : `${formatHours(h)} ${extra > 0 ? '• Extras: ' + formatHours(extra) : ''}`}</div>
      </div>
      <div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end;">
        <span class="badge badge-green">F1 ${r.inTime || '--'}</span>
        <span class="badge badge-amber">F4 ${r.outTime || '--'}</span>
      </div>
    </div>`;
  }).join('') : '<p class="text-sm text-muted text-center">Sin marcaciones hoy.</p>';

  document.getElementById('empCountBadge').textContent = String(employees.length);
  document.getElementById('employeesList').innerHTML = employees.map(e => `<div class="list-item">
    <div class="flex items-center gap-2">
      ${e.photo ? `<img class="avatar avatar-sm" src="${e.photo}" />` : `<div class="avatar avatar-sm">${escapeHtml(e.name[0] || '?')}</div>`}
      <div><strong>${escapeHtml(e.name)}</strong><div class="text-xs text-muted">${escapeHtml(e.role)} &bull; ${escapeHtml(e.code)}</div></div>
    </div>
    <button type="button" class="btn btn-sm btn-red" onclick="deleteEmployee('${escapeHtml(e.code)}')">Eliminar</button>
  </div>`).join('') || '<p class="text-sm text-muted text-center">Sin empleados.</p>';

  const fDate = document.getElementById('histFilterDate').value;
  const fEmp = document.getElementById('histFilterEmp').value;
  const hist = records.filter(r => (!fDate || r.date === fDate) && (!fEmp || r.empCode === fEmp))
    .sort((a, b) => (b.date + (b.inTime || '')).localeCompare(a.date + (a.inTime || '')));

  document.getElementById('historyList').innerHTML = hist.map(r => {
    const h = r.dayOff ? 0 : calcHours(r.inTime, r.outTime);
    const extra = r.dayOff ? 0 : calcExtraHours(h);
    return `<div class="list-item-col">
      <div class="flex justify-between"><strong>${escapeHtml(r.empCode)}</strong><span class="badge badge-slate">${escapeHtml(r.date)}</span></div>
      <div class="flex justify-between items-center mt-2" style="flex-wrap:wrap;gap:6px;">
        <div style="display:flex;gap:4px;flex-wrap:wrap;">
          ${r.dayOff ? '<span class="badge badge-amber">Día Libre</span>' : `
            <span class="badge badge-green">F1 ${r.inTime || '--'}</span>
            <span class="badge badge-amber">F4 ${r.outTime || '--'}</span>
            <span class="badge badge-blue">${formatHours(h)}</span>
            ${extra > 0 ? `<span class="badge badge-purple">Extra: ${formatHours(extra)}</span>` : ''}
          `}
        </div>
        <div class="flex gap-1">
          <button type="button" class="btn btn-sm btn-dark" onclick="openEditModal('${escapeHtml(r.id)}')">Editar</button>
          <button type="button" class="btn btn-sm btn-red" onclick="deleteRecord('${escapeHtml(r.id)}')">Borrar</button>
        </div>
      </div>
    </div>`;
  }).join('') || '<p class="text-sm text-muted text-center">Sin registros.</p>';

  document.getElementById('logCountBadge').textContent = String(auditLogs.length);
  document.getElementById('auditLogList').innerHTML = auditLogs.slice(0, 40).map(l => `<div class="list-item-col"><div class="flex justify-between"><span class="badge badge-blue">${escapeHtml(l.type)}</span><span class="text-xs text-muted">${escapeHtml(l.ts)}</span></div><div class="text-sm mt-2">${escapeHtml(l.detail)}</div></div>`).join('') || '<p class="text-sm text-muted text-center">Sin actividad.</p>';

  renderWeeklyReport();
}

window.addEventListener('load', () => {
  updateClock();
  setInterval(updateClock, 1000);
  document.getElementById('reportRefDate').value = getTodayISO();
  syncNow();
});
