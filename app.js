// Daily Notes — static note app. All data lives in the browser's localStorage.
(() => {
  'use strict';

  const STORE_KEY = 'daily-notes-v1';
  const TH_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
    'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
  const TH_DOW = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
  const DEFAULT_COLORS = ['#4f8cff', '#2fbf71', '#f5a524', '#e5534b', '#a371f7', '#22b8cf', '#f778ba', '#8b949e'];
  const NONE = ''; // project id for "no project"

  const $ = (id) => document.getElementById(id);
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const pad = (n) => String(n).padStart(2, '0');
  const toISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const todayISO = () => toISO(new Date());
  const fmtDate = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    const dow = new Date(y, m - 1, d).getDay();
    return `วัน${['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'][dow]}ที่ ${d} ${TH_MONTHS[m - 1]} ${y + 543}`;
  };
  // reminder helpers: note.remind = { at: 'YYYY-MM-DDTHH:MM' (local time), done: bool, notified: bool }
  const nowLocal = () => { const d = new Date(); return `${toISO(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const isDue = (n) => n.remind && !n.remind.done && n.remind.at <= nowLocal();
  const fmtRemind = (at) => {
    const [date, time] = at.split('T');
    const [y, m, d] = date.split('-').map(Number);
    return `${d} ${TH_MONTHS[m - 1].slice(0, 3)}${y === new Date().getFullYear() ? '' : ` ${y + 543}`} ${time} น.`;
  };
  // pending tasks: note.tasks = [{ id, text, done: bool, doneAt: ms|null, createdAt: ms }]
  const openTasks = (n) => (n.tasks || []).filter((t) => !t.done);
  const daysAgo = (iso) => Math.round((Date.parse(todayISO()) - Date.parse(iso)) / 864e5);
  const shortDate = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    return `${d} ${TH_MONTHS[m - 1].slice(0, 3)}${y === new Date().getFullYear() ? '' : ` ${y + 543}`}`;
  };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- data ----------
  let db = load();
  function load() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORE_KEY));
      if (raw && Array.isArray(raw.notes) && Array.isArray(raw.projects)) return raw;
    } catch (_) { /* fall through */ }
    return {
      projects: [{ id: uid(), name: 'งานทั่วไป', color: DEFAULT_COLORS[0] }],
      notes: [],
    };
  }
  function save() { localStorage.setItem(STORE_KEY, JSON.stringify(db)); }
  // ---------- images (stored in IndexedDB; localStorage is too small for pictures) ----------
  // note.images = [imageId, ...]; the image Blob is kept in IndexedDB under that id.
  const IMG_MAX_SIDE = 2000;      // px; bigger pictures are scaled down when added
  const IMG_KEEP_BYTES = 400e3;   // files smaller than this are kept as-is (no re-encode)
  let idbPromise = null;
  function idb() {
    return idbPromise ||= new Promise((resolve, reject) => {
      const req = indexedDB.open('daily-notes-images', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('images');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function idbDo(mode, fn) {
    const store = (await idb()).transaction('images', mode).objectStore('images');
    return new Promise((resolve, reject) => {
      const req = fn(store);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  const imgGet = (id) => idbDo('readonly', (s) => s.get(id));
  const imgPut = (id, blob) => idbDo('readwrite', (s) => s.put(blob, id));
  const imgDel = (id) => idbDo('readwrite', (s) => s.delete(id));
  const imgUrls = new Map(); // id -> object URL (cached while the page is open)
  async function imgUrl(id) {
    if (imgUrls.has(id)) return imgUrls.get(id);
    const blob = await imgGet(id);
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    imgUrls.set(id, url);
    return url;
  }
  function forgetImage(id) {
    if (imgUrls.has(id)) { URL.revokeObjectURL(imgUrls.get(id)); imgUrls.delete(id); }
    return imgDel(id).catch(() => {});
  }

  // Shrink very large pictures (e.g. phone photos) so storage doesn't fill up.
  async function prepareImage(file) {
    if (file.type === 'image/gif' || file.type === 'image/svg+xml') return file; // keep animation / vector
    let bmp;
    try { bmp = await createImageBitmap(file); } catch (_) { return file; }
    const scale = Math.min(1, IMG_MAX_SIDE / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size <= IMG_KEEP_BYTES) { bmp.close?.(); return file; }
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close?.();
    const out = await new Promise((r) => canvas.toBlob(r, 'image/webp', 0.88));
    return out && out.size < file.size ? out : file;
  }

  const blobToDataURL = (blob) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
  const dataURLToBlob = async (url) => (await fetch(url)).blob();

  const projectById = (id) => db.projects.find((p) => p.id === id);
  const projectColor = (id) => projectById(id)?.color || '#555b66';
  const projectName = (id) => projectById(id)?.name || 'ไม่มีโปรเจกต์';

  // ---------- UI state ----------
  const state = {
    view: 'all',        // all | today | reminders | tasks | calendar | project
    showDone: false,    // tasks view: also list finished tasks
    projectId: null,    // when view === 'project'
    date: null,         // optional date filter (from calendar click)
    query: '',
    selectedId: null,
    month: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  };

  // ---------- rendering ----------
  function render() {
    renderNav();
    const cal = state.view === 'calendar';
    document.querySelector('.app').classList.toggle('cal-mode', cal);
    $('listPane').classList.toggle('hidden', cal);
    $('editorPane').classList.toggle('hidden', cal);
    $('calendarPane').classList.toggle('hidden', !cal);
    if (cal) renderCalendar(); else { renderList(); renderEditor(); }
  }

  const icon = (name, cls = 'ic') => `<svg class="${cls}"><use href="#i-${name}"/></svg>`;

  function renderNav() {
    const today = todayISO();
    $('brandDate').textContent = fmtDate(today);
    $('countAll').textContent = db.notes.length || '';
    $('countToday').textContent = db.notes.filter((n) => n.date === today).length || '';
    const pending = db.notes.filter((n) => n.remind && !n.remind.done);
    const due = pending.filter(isDue).length;
    $('countRemind').textContent = due || pending.length || '';
    $('countRemind').classList.toggle('alert', !!due);
    $('countTasks').textContent = db.notes.reduce((s, n) => s + openTasks(n).length, 0) || '';
    document.querySelectorAll('.nav-item[data-view]').forEach((b) => {
      b.classList.toggle('active', b.dataset.view === state.view);
    });
    $('projectList').innerHTML = db.projects.map((p) => {
      const count = db.notes.filter((n) => n.projectId === p.id).length;
      const active = state.view === 'project' && state.projectId === p.id ? ' active' : '';
      return `<button class="nav-item${active}" data-project="${p.id}">
        <span class="dot" style="background:${esc(p.color)}"></span>
        <span class="name">${esc(p.name)}</span>
        <span class="count">${count || ''}</span>
        <span class="edit" data-edit="${p.id}" title="แก้ไข">${icon('edit')}</span>
      </button>`;
    }).join('') || `<div class="muted" style="padding:4px 12px">กด + เพื่อเพิ่มโปรเจกต์</div>`;
  }

  function filteredNotes() {
    const q = state.query.trim().toLowerCase();
    return db.notes.filter((n) => {
      if (state.view === 'today' && n.date !== todayISO()) return false;
      if (state.view === 'reminders' && !n.remind) return false;
      if (state.view === 'project' && n.projectId !== state.projectId) return false;
      if (state.date && n.date !== state.date) return false;
      if (q && !(`${n.title}\n${n.body}\n${projectName(n.projectId)}\n${(n.tasks || []).map((t) => t.text).join('\n')}`.toLowerCase().includes(q))) return false;
      return true;
    }).sort(state.view === 'reminders'
      ? (a, b) => (a.remind.done - b.remind.done) || a.remind.at.localeCompare(b.remind.at)
      : (a, b) => (b.date.localeCompare(a.date)) || (b.updatedAt - a.updatedAt));
  }

  // group header for a note in the list
  function groupOf(n) {
    if (state.view !== 'reminders') return n.date === todayISO() ? `วันนี้ · ${fmtDate(n.date)}` : fmtDate(n.date);
    if (n.remind.done) return '✓ ทำแล้ว';
    return isDue(n) ? '🔴 ถึงกำหนด / เลยกำหนด' : 'กำลังจะถึง';
  }

  function remindBadge(n) {
    if (!n.remind) return '';
    const cls = n.remind.done ? 'done' : isDue(n) ? 'due' : '';
    return `<span class="remind-badge ${cls}">${icon('bell')} ${esc(fmtRemind(n.remind.at))}</span>`;
  }

  function taskBadge(n) {
    const total = n.tasks?.length;
    if (!total) return '';
    const open = openTasks(n).length;
    return open
      ? `<span class="task-badge" title="งานค้าง ${open} จาก ${total} งาน">${icon('tasks')} ค้าง ${open}/${total}</span>`
      : `<span class="task-badge done" title="ทำครบแล้ว">${icon('check')} ${total}/${total}</span>`;
  }

  // "งานค้าง" view: every task across all notes, grouped by project, oldest first
  function renderTaskList() {
    const q = state.query.trim().toLowerCase();
    const rows = [];
    let doneCount = 0;
    for (const n of db.notes) {
      for (const t of n.tasks || []) {
        if (t.done) doneCount++;
        if (t.done && !state.showDone) continue;
        if (q && !`${t.text}\n${n.title}\n${projectName(n.projectId)}`.toLowerCase().includes(q)) continue;
        rows.push({ n, t });
      }
    }
    const order = [...db.projects.map((p) => p.id), NONE];
    const rank = (pid) => { const i = order.indexOf(pid || NONE); return i < 0 ? order.length : i; };
    rows.sort((a, b) => (rank(a.n.projectId) - rank(b.n.projectId)) || (a.t.done - b.t.done) ||
      a.n.date.localeCompare(b.n.date) || (a.t.createdAt || 0) - (b.t.createdAt || 0));
    const open = rows.filter((r) => !r.t.done).length;

    $('listTitle').innerHTML = `งานค้าง <span class="sub">${open} รายการ</span>` +
      (doneCount ? `<button class="ghost small clear" id="toggleDone">${state.showDone ? 'ซ่อน' : 'แสดง'}ที่เสร็จแล้ว (${doneCount})</button>` : '');

    if (!rows.length) {
      const msg = q ? `ไม่พบงานที่ตรงกับ “${esc(state.query)}”`
        : 'ไม่มีงานค้าง 🎉<br>เปิดโน้ตแล้วพิมพ์ในช่อง <b>เพิ่มงานค้าง</b>';
      $('noteList').innerHTML = `<div class="empty-list">${icon('tasks')}<div>${msg}</div></div>`;
      lastListKey = null;
      return;
    }
    let html = '';
    let lastGroup = null;
    rows.forEach(({ n, t }, i) => {
      const pid = n.projectId || NONE;
      if (pid !== lastGroup) {
        const c = rows.filter((r) => (r.n.projectId || NONE) === pid && !r.t.done).length;
        html += `<div class="date-header task-group"><span class="dot" style="background:${esc(projectColor(pid))}"></span>${esc(projectName(pid))}${c ? ` · ค้าง ${c}` : ''}</div>`;
        lastGroup = pid;
      }
      const age = daysAgo(n.date);
      const ageTxt = t.done ? `✓ เสร็จ${t.doneAt ? ` ${shortDate(toISO(new Date(t.doneAt)))}` : ''}`
        : age > 0 ? `ค้าง ${age} วัน` : age === 0 ? 'วันนี้' : `อีก ${-age} วัน`;
      const ageCls = t.done ? 'done' : age >= 7 ? 'old' : age >= 3 ? 'warn' : '';
      html += `<div class="note-item task-item${t.done ? ' done' : ''}${n.id === state.selectedId ? ' active' : ''}" data-note="${n.id}" style="--pc:${esc(projectColor(n.projectId))};animation-delay:${Math.min(i, 12) * 20}ms">
        <label class="chk" title="${t.done ? 'ยังไม่เสร็จ' : 'ทำเสร็จแล้ว'}"><input type="checkbox" data-task="${t.id}" data-tnote="${n.id}"${t.done ? ' checked' : ''}><span>${icon('check')}</span></label>
        <div class="tx"><div class="t">${esc(t.text || 'ไม่มีชื่องาน')}</div>
        <div class="p">${esc(n.title || 'ไม่มีหัวข้อ')} · ${esc(shortDate(n.date))} <span class="age ${ageCls}">${esc(ageTxt)}</span></div></div>
      </div>`;
    });
    const key = ['tasks', state.query, state.showDone].join('|');
    $('noteList').classList.toggle('animate', key !== lastListKey);
    lastListKey = key;
    $('noteList').innerHTML = html;
  }

  function renderList() {
    if (state.view === 'tasks') { renderTaskList(); return; }
    const titles = { all: 'โน้ตทั้งหมด', today: 'วันนี้', reminders: 'การเตือน' };
    let title = titles[state.view] || '';
    if (state.view === 'project') {
      const p = projectById(state.projectId);
      title = `<span class="dot" style="background:${esc(p?.color || '#888')}"></span>${esc(p?.name || '')}`;
    }
    const notes = filteredNotes();
    title += ` <span class="sub">${notes.length} รายการ</span>`;
    if (state.date) title += `<button class="ghost small clear" id="clearDate">${esc(fmtDate(state.date))} ${icon('x')}</button>`;
    $('listTitle').innerHTML = title;

    if (!notes.length) {
      const msg = state.query ? `ไม่พบโน้ตที่ตรงกับ “${esc(state.query)}”`
        : state.view === 'reminders' ? 'ยังไม่มีการเตือน<br>เปิดโน้ตแล้วกด <b>ตั้งเตือน</b>'
        : 'ยังไม่มีโน้ต<br>กด <b>โน้ตใหม่</b> เพื่อเริ่มจด';
      $('noteList').innerHTML = `<div class="empty-list">${icon(state.view === 'reminders' ? 'bell' : 'notes')}<div>${msg}</div></div>`;
      return;
    }
    let html = '';
    let lastGroup = null;
    notes.forEach((n, i) => {
      const group = groupOf(n);
      if (group !== lastGroup) {
        html += `<div class="date-header">${esc(group)}</div>`;
        lastGroup = group;
      }
      const preview = n.body.split('\n').find((l) => l.trim()) || (n.images?.length ? `🖼 รูปภาพ ${n.images.length} รูป` : 'ยังไม่มีเนื้อหา');
      html += `<div class="note-item${n.id === state.selectedId ? ' active' : ''}" data-note="${n.id}" style="--pc:${esc(projectColor(n.projectId))};animation-delay:${Math.min(i, 12) * 20}ms">
        <div class="t">${esc(n.title || 'ไม่มีหัวข้อ')}</div>
        <div class="p">${esc(preview)}</div>
        <div class="meta"><span class="tag"><span class="dot" style="background:${esc(projectColor(n.projectId))}"></span>${esc(projectName(n.projectId))}</span>${remindBadge(n)}${taskBadge(n)}${n.images?.length ? `<span class="img-badge">${icon('image')} ${n.images.length}</span>` : ''}</div>
      </div>`;
    });
    // animate cards only when the list itself changes (not on every keystroke while editing)
    const key = [state.view, state.projectId, state.date, state.query].join('|');
    $('noteList').classList.toggle('animate', key !== lastListKey);
    lastListKey = key;
    $('noteList').innerHTML = html;
  }
  let lastListKey = null;

  function renderEditor() {
    const note = db.notes.find((n) => n.id === state.selectedId);
    $('emptyEditor').classList.toggle('hidden', !!note);
    $('editorForm').classList.toggle('hidden', !note);
    if (!note) return;
    $('noteProject').innerHTML = `<option value="${NONE}">ไม่มีโปรเจกต์</option>` +
      db.projects.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
    // Only overwrite inputs when switching notes, so typing isn't interrupted.
    const form = $('editorForm');
    if (form.dataset.noteId !== note.id) {
      form.dataset.noteId = note.id;
      $('noteTitle').value = note.title;
      $('noteBody').value = note.body;
      $('noteDate').value = note.date;
      $('saveState').textContent = lastEdited(note);
      $('saveState').classList.remove('save-ok');
      renderImages(note);
    }
    // redraw the checklist unless the user is typing in one of its rows
    if (form.dataset.tasksFor !== note.id || !$('taskList').contains(document.activeElement)) { form.dataset.tasksFor = note.id; renderTasks(note); }
    $('noteProject').value = note.projectId || NONE;
    $('projectDot').style.background = projectColor(note.projectId);
    renderRemindFields(note);
  }

  // checklist of pending tasks inside the open note
  function renderTasks(note) {
    const tasks = note.tasks || [];
    const open = openTasks(note).length;
    $('taskCount').textContent = tasks.length ? (open ? `ค้าง ${open} / ${tasks.length}` : `✓ ครบ ${tasks.length} งาน`) : '';
    $('taskCount').classList.toggle('all-done', !!tasks.length && !open);
    $('taskList').innerHTML = tasks.map((t) => `<div class="task${t.done ? ' done' : ''}" data-id="${t.id}">
      <label class="chk" title="${t.done ? 'ยังไม่เสร็จ' : 'ทำเสร็จแล้ว'}"><input type="checkbox"${t.done ? ' checked' : ''}><span>${icon('check')}</span></label>
      <input class="task-text" value="${esc(t.text)}" maxlength="300" aria-label="ชื่องาน">
      <button type="button" class="icon-btn sm del" title="ลบงานนี้">${icon('x')}</button>
    </div>`).join('');
  }

  // change one task (done / text) or remove it (patch === null), then refresh what shows it
  function changeTask(noteId, taskId, patch, { rerenderEditor = true } = {}) {
    const note = db.notes.find((n) => n.id === noteId);
    const t = note?.tasks?.find((x) => x.id === taskId);
    if (!t) return;
    if (patch === null) note.tasks = note.tasks.filter((x) => x !== t);
    else {
      if ('done' in patch && patch.done !== t.done) patch.doneAt = patch.done ? Date.now() : null;
      Object.assign(t, patch);
    }
    note.updatedAt = Date.now();
    save();
    renderNav();
    if (state.view === 'calendar') renderCalendar(); else renderList();
    if (rerenderEditor && note.id === state.selectedId) renderTasks(note);
  }

  function addTask(text) {
    const note = db.notes.find((n) => n.id === state.selectedId);
    text = text.trim();
    if (!note || !text) return;
    (note.tasks ||= []).push({ id: uid(), text, done: false, doneAt: null, createdAt: Date.now() });
    note.updatedAt = Date.now();
    save();
    renderNav();
    renderList();
    renderTasks(note);
    $('saveState').textContent = '✓ เพิ่มงานค้างแล้ว';
    $('saveState').classList.add('save-ok');
  }

  async function renderImages(note) {
    const box = $('noteImages');
    const ids = note.images || [];
    box.classList.toggle('hidden', !ids.length && !pendingImages);
    const thumbs = await Promise.all(ids.map(async (id, i) => {
      const url = await imgUrl(id).catch(() => null);
      if (!url) return '';
      return `<button type="button" class="thumb" data-img="${i}" title="คลิกเพื่อดูรูปเต็ม"><img src="${url}" alt="รูปที่ ${i + 1}" loading="lazy"><span class="del" data-del="${i}" title="ลบรูป">${icon('x')}</span></button>`;
    }));
    if ($('editorForm').dataset.noteId !== note.id) return; // user switched notes meanwhile
    box.innerHTML = thumbs.join('') + (pendingImages ? `<div class="thumb loading">กำลังเพิ่มรูป...</div>` : '');
  }

  let pendingImages = 0;
  async function addImages(files) {
    const note = db.notes.find((n) => n.id === state.selectedId);
    files = [...files].filter((f) => f && f.type.startsWith('image/'));
    if (!note || !files.length) return;
    pendingImages += files.length;
    renderImages(note);
    const added = [];
    for (const f of files) {
      try {
        const blob = await prepareImage(f);
        const id = uid();
        await imgPut(id, blob);
        added.push(id);
      } catch (err) {
        notify({ title: 'เพิ่มรูปไม่สำเร็จ', sub: err?.message || String(err), tone: 'err' });
      }
      pendingImages--;
    }
    if (added.length) {
      // the note may have changed while we were working, so append to its latest list
      note.images = [...(note.images || []), ...added];
      note.updatedAt = Date.now();
      save();
      if (note.id === state.selectedId) {
        $('saveState').textContent = `✓ เพิ่มรูปแล้ว ${added.length} รูป`;
        $('saveState').classList.add('save-ok');
      }
      renderNav();
      renderList();
      navigator.storage?.persist?.().catch(() => {}); // ask the browser not to auto-clear our storage
    }
    if (note.id === state.selectedId) renderImages(note);
  }

  async function removeImage(note, index) {
    const id = note.images?.[index];
    if (!id) return;
    const yes = await modal({ title: 'ลบรูปนี้?', message: 'รูปจะถูกลบออกจากโน้ตถาวร', ok: 'ลบรูป', tone: 'danger', danger: true });
    if (!yes) return;
    note.images = note.images.filter((x) => x !== id);
    note.updatedAt = Date.now();
    save();
    forgetImage(id);
    if ($('imageViewer').open) closeViewer();
    renderNav();
    renderList();
    renderImages(note);
  }

  // full-size viewer
  let viewerIndex = 0;
  async function openViewer(index) {
    const note = db.notes.find((n) => n.id === state.selectedId);
    const ids = note?.images || [];
    if (!ids.length) return;
    viewerIndex = (index + ids.length) % ids.length;
    const url = await imgUrl(ids[viewerIndex]);
    if (!url) return;
    $('viewerImg').src = url;
    $('viewerInfo').textContent = `รูปที่ ${viewerIndex + 1} / ${ids.length}`;
    $('viewerPrev').classList.toggle('hidden', ids.length < 2);
    $('viewerNext').classList.toggle('hidden', ids.length < 2);
    if (!$('imageViewer').open) $('imageViewer').showModal();
  }
  function closeViewer() { $('imageViewer').close(); $('viewerImg').removeAttribute('src'); }

  function renderRemindFields(note) {
    const has = !!note.remind;
    $('addRemindBtn').classList.toggle('hidden', has);
    $('remindFields').classList.toggle('hidden', !has);
    if (has) {
      if (document.activeElement !== $('noteRemind')) $('noteRemind').value = note.remind.at;
      $('remindDone').checked = !!note.remind.done;
      $('remindFields').classList.toggle('done', !!note.remind.done);
      $('remindFields').classList.toggle('due', isDue(note));
    }
    $('notifyHint').textContent = has && notifyState() === 'denied'
      ? '🔕 การแจ้งเตือนของระบบถูกปิดในเบราว์เซอร์ จะเห็นแค่กล่องเตือนในแอป' : '';
  }

  const lastEdited = (n) => `แก้ไขล่าสุด ${new Date(n.updatedAt).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' })}`;

  function renderCalendar() {
    const y = state.month.getFullYear();
    const m = state.month.getMonth();
    $('monthLabel').innerHTML = `${TH_MONTHS[m]}<span class="yr">${y + 543}</span>`;

    const byDate = {};
    for (const n of db.notes) (byDate[n.date] ||= []).push(n);
    const remindByDate = {};
    for (const n of db.notes) if (n.remind) (remindByDate[n.remind.at.slice(0, 10)] ||= []).push(n);

    const start = new Date(y, m, 1 - new Date(y, m, 1).getDay());
    const today = todayISO();
    let html = TH_DOW.map((d, i) => `<div class="cal-dow${i === 0 || i === 6 ? ' we' : ''}">${d}</div>`).join('');
    for (let i = 0; i < 42; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      if (i >= 35 && d.getMonth() !== m) break; // skip an empty 6th row
      const iso = toISO(d);
      const notes = byDate[iso] || [];
      // one chip per project used that day
      const projects = [...new Set(notes.map((n) => n.projectId || NONE))];
      const chips = projects.slice(0, 3).map((pid) => {
        const c = notes.filter((n) => (n.projectId || NONE) === pid).length;
        return `<div class="chip" style="--pc:${esc(projectColor(pid))}">${esc(projectName(pid))}${c > 1 ? ` ×${c}` : ''}</div>`;
      }).join('') + (projects.length > 3 ? `<div class="muted">+${projects.length - 3}</div>` : '');
      const reminds = (remindByDate[iso] || []).sort((a, b) => a.remind.at.localeCompare(b.remind.at));
      const remindChips = reminds.slice(0, 2).map((n) =>
        `<div class="chip remind${n.remind.done ? ' done' : ''}" data-note="${n.id}" title="${esc(n.title)}">⏰ ${esc(n.remind.at.slice(11))} ${esc(n.title || 'ไม่มีหัวข้อ')}</div>`).join('') +
        (reminds.length > 2 ? `<div class="muted">⏰ +${reminds.length - 2}</div>` : '');
      const pending = notes.reduce((s, n) => s + openTasks(n).length, 0);
      const taskChip = pending ? `<div class="chip task" title="งานค้าง ${pending} งาน">☐ ค้าง ${pending}</div>` : '';
      const heat = notes.length ? `heat-${Math.min(notes.length, 3)}` : '';
      const cls = ['cal-day', heat, d.getMonth() !== m ? 'other' : '', iso === today ? 'today' : ''].join(' ');
      html += `<div class="${cls}" data-date="${iso}">
        <div class="num"><span class="d">${d.getDate()}</span>${notes.length ? `<span class="n">${notes.length} โน้ต</span>` : `<span class="add">${icon('plus')}</span>`}</div>${remindChips}${taskChip}${chips}</div>`;
    }
    $('calGrid').innerHTML = html;

    // monthly summary per project
    const prefix = `${y}-${pad(m + 1)}-`;
    const monthNotes = db.notes.filter((n) => n.date.startsWith(prefix));
    const counts = {};
    for (const n of monthNotes) counts[n.projectId || NONE] = (counts[n.projectId || NONE] || 0) + 1;
    const days = new Set(monthNotes.map((n) => n.date)).size;
    const monthTasks = monthNotes.reduce((s, n) => s + openTasks(n).length, 0);
    const monthReminds = db.notes.filter((n) => n.remind && n.remind.at.startsWith(prefix) && !n.remind.done).length;
    $('calSummary').innerHTML =
      `<div class="stat-card"><b>${monthNotes.length}</b><span>โน้ตเดือนนี้</span></div>
       <div class="stat-card"><b>${days}</b><span>วันที่จดโน้ต</span></div>
       <div class="stat-card"><b>${monthReminds}</b><span>การเตือนที่ค้างอยู่</span></div>
       <button type="button" class="stat-card link" id="calTasks" title="ดูงานค้างทั้งหมด"><b>${monthTasks}</b><span>งานค้างของเดือนนี้</span></button>` +
      (monthNotes.length ? '<span class="sep"></span>' + Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([pid, c]) =>
        `<span class="tag"><span class="dot" style="background:${esc(projectColor(pid))}"></span>${esc(projectName(pid))} · ${c}</span>`).join('') : '');
  }

  // ---------- modal (replaces native confirm/alert) ----------
  const MODAL_ICONS = { danger: 'trash', warn: 'alert', info: 'info', ok: 'check' };
  function modal({ title, message = '', ok = 'ตกลง', cancel = 'ยกเลิก', tone = 'info', danger = false }) {
    return new Promise((resolve) => {
      const dlg = $('modal');
      $('modalTitle').textContent = title;
      $('modalMsg').innerHTML = message;
      $('modalIcon').className = `modal-icon ${tone}`;
      $('modalIcon').innerHTML = icon(MODAL_ICONS[tone] || 'info');
      $('modalOk').textContent = ok;
      $('modalOk').className = `primary${danger ? ' danger' : ''}`;
      $('modalCancel').textContent = cancel || '';
      $('modalCancel').classList.toggle('hidden', !cancel);
      dlg.onclose = () => resolve(dlg.returnValue === 'ok');
      dlg.returnValue = '';
      dlg.showModal();
      $('modalOk').focus();
    });
  }
  // animate dialogs out instead of vanishing
  document.querySelectorAll('dialog.modal').forEach((dlg) => {
    dlg.addEventListener('submit', (e) => {
      if (e.defaultPrevented || dlg.classList.contains('closing')) return;
      e.preventDefault();
      const value = e.submitter?.value || '';
      if (value === 'ok' && dlg.id === 'projectDialog' && !$('projectName').value.trim()) { $('projectName').focus(); return; }
      dlg.dispatchEvent(new CustomEvent('confirm-close', { detail: value }));
      closeDialog(dlg, value);
    });
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); closeDialog(dlg, 'cancel'); });
    dlg.addEventListener('click', (e) => { if (e.target === dlg) closeDialog(dlg, 'cancel'); }); // click on backdrop
  });
  function closeDialog(dlg, value) {
    dlg.classList.add('closing');
    setTimeout(() => { dlg.classList.remove('closing'); dlg.close(value); }, 140);
  }

  // ---------- toasts ----------
  function notify({ title, sub = '', tone = 'info', duration = 3500 }) {
    const el = document.createElement('div');
    el.className = `toast ${tone}`;
    el.innerHTML = `<div class="t-icon">${icon({ ok: 'check', err: 'alert' }[tone] || 'info')}</div>
      <div class="t-body"><div class="tt">${esc(title)}</div>${sub ? `<div class="ts">${esc(sub)}</div>` : ''}</div>
      <button class="x" title="ปิด">${icon('x')}</button>
      <div class="bar" style="animation-duration:${duration}ms"></div>`;
    const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 250); };
    el.onclick = close;
    setTimeout(close, duration);
    $('toasts').appendChild(el);
  }

  // ---------- theme ----------
  function applyTheme(t) {
    document.documentElement.dataset.theme = t;
    localStorage.setItem('daily-notes-theme', t);
    $('themeBtn').setAttribute('aria-checked', String(t === 'dark'));
    $('themeBtn').title = t === 'dark' ? 'โหมดมืด (กดเพื่อเปลี่ยนเป็นโหมดสว่าง)' : 'โหมดสว่าง (กดเพื่อเปลี่ยนเป็นโหมดมืด)';
    document.querySelector('meta[name=theme-color]').content = t === 'dark' ? '#0b0d12' : '#f3f5fa';
  }
  $('themeBtn').onclick = () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  applyTheme(document.documentElement.dataset.theme || 'dark');

  // ---------- actions ----------
  function newNote(date) {
    const projectId = state.view === 'project' ? state.projectId : (db.projects[0]?.id || NONE);
    const note = { id: uid(), title: '', body: '', date: date || state.date || todayISO(), projectId, createdAt: Date.now(), updatedAt: Date.now() };
    db.notes.push(note);
    save();
    if (state.view === 'calendar' || state.view === 'today' && note.date !== todayISO()) state.view = 'all';
    state.selectedId = note.id;
    $('editorForm').dataset.noteId = '';
    render();
    $('noteTitle').focus();
  }

  function updateCurrent(fields) {
    const note = db.notes.find((n) => n.id === state.selectedId);
    if (!note) return;
    Object.assign(note, fields, { updatedAt: Date.now() });
    save();
    $('saveState').textContent = '✓ บันทึกแล้ว';
    $('saveState').classList.add('save-ok');
    renderNav();
    renderList();
  }

  let projectEditingId = null;
  function openProjectDialog(id) {
    projectEditingId = id || null;
    const p = id ? projectById(id) : null;
    $('projectDialogTitle').textContent = p ? 'แก้ไขโปรเจกต์' : 'โปรเจกต์ใหม่';
    $('projectName').value = p ? p.name : '';
    setSwatch(p ? p.color : DEFAULT_COLORS[db.projects.length % DEFAULT_COLORS.length]);
    $('deleteProjectBtn').classList.toggle('hidden', !p);
    $('projectDialog').showModal();
  }

  function setSwatch(color) {
    $('projectColor').value = color;
    const custom = !DEFAULT_COLORS.includes(color.toLowerCase());
    $('swatches').innerHTML = DEFAULT_COLORS.map((c) =>
      `<button type="button" class="swatch${c === color.toLowerCase() ? ' sel' : ''}" style="--c:${c}" data-color="${c}">${icon('check')}</button>`).join('') +
      `<label class="swatch custom${custom ? ' sel' : ''}" style="--c:${custom ? esc(color) : '#888'}" title="เลือกสีเอง"><input type="color" value="${esc(color)}"></label>`;
    $('projectIcon').style.background = color;
    $('projectIcon').style.color = '#fff';
  }
  $('swatches').onclick = (e) => { const b = e.target.closest('[data-color]'); if (b) setSwatch(b.dataset.color); };
  $('swatches').oninput = (e) => { if (e.target.type === 'color') setSwatch(e.target.value); };

  // ---------- events ----------
  $('newNoteBtn').onclick = () => newNote();
  $('emptyNewBtn').onclick = () => newNote();

  document.querySelectorAll('.nav-item[data-view]').forEach((b) => {
    b.onclick = () => { state.view = b.dataset.view; state.projectId = null; state.date = null; render(); };
  });

  $('projectList').onclick = (e) => {
    const edit = e.target.closest('[data-edit]');
    if (edit) { e.stopPropagation(); openProjectDialog(edit.dataset.edit); return; }
    const btn = e.target.closest('[data-project]');
    if (btn) { state.view = 'project'; state.projectId = btn.dataset.project; state.date = null; render(); }
  };
  $('addProjectBtn').onclick = () => openProjectDialog();

  $('projectDialog').addEventListener('confirm-close', (e) => {
    if (e.detail !== 'ok') return;
    const name = $('projectName').value.trim();
    const color = $('projectColor').value;
    if (projectEditingId) Object.assign(projectById(projectEditingId), { name, color });
    else db.projects.push({ id: uid(), name, color });
    save();
    render();
    notify({ title: projectEditingId ? 'แก้ไขโปรเจกต์แล้ว' : 'เพิ่มโปรเจกต์แล้ว', sub: name, tone: 'ok' });
  });
  $('deleteProjectBtn').onclick = async () => {
    const p = projectById(projectEditingId);
    const used = db.notes.filter((n) => n.projectId === p.id).length;
    closeDialog($('projectDialog'), 'cancel');
    const yes = await modal({
      title: `ลบโปรเจกต์ “${p.name}”?`,
      message: used ? `โน้ต <b>${used} รายการ</b> ในโปรเจกต์นี้จะถูกย้ายไป “ไม่มีโปรเจกต์”\nตัวโน้ตจะไม่ถูกลบ` : 'โปรเจกต์นี้ยังไม่มีโน้ต',
      ok: 'ลบโปรเจกต์', tone: 'danger', danger: true,
    });
    if (!yes) return;
    db.notes.forEach((n) => { if (n.projectId === p.id) n.projectId = NONE; });
    db.projects = db.projects.filter((x) => x.id !== p.id);
    if (state.projectId === p.id) { state.view = 'all'; state.projectId = null; }
    save();
    render();
    notify({ title: 'ลบโปรเจกต์แล้ว', sub: p.name, tone: 'ok' });
  };

  $('calSummary').onclick = (e) => {
    if (e.target.closest('#calTasks')) { state.view = 'tasks'; state.projectId = null; state.date = null; render(); }
  };

  // tasks inside the editor
  $('taskInput').onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); addTask(e.target.value); e.target.value = ''; }
  };
  $('taskInput').onblur = (e) => { if (e.target.value.trim()) { addTask(e.target.value); e.target.value = ''; } };
  const taskIdOf = (el) => el.closest('.task')?.dataset.id;
  $('taskList').onchange = (e) => {
    const id = taskIdOf(e.target);
    if (!id) return;
    if (e.target.type === 'checkbox') changeTask(state.selectedId, id, { done: e.target.checked });
    else if (e.target.classList.contains('task-text') && !e.target.value.trim()) changeTask(state.selectedId, id, null); // emptied: remove
  };
  $('taskList').oninput = (e) => {
    if (!e.target.classList.contains('task-text')) return;
    const text = e.target.value;
    if (text.trim()) changeTask(state.selectedId, taskIdOf(e.target), { text }, { rerenderEditor: false });
  };
  $('taskList').onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing && e.target.classList.contains('task-text')) { e.preventDefault(); $('taskInput').focus(); }
  };
  $('taskList').onclick = (e) => {
    const del = e.target.closest('.del');
    if (del) changeTask(state.selectedId, taskIdOf(del), null);
  };

  // tick a task straight from the "งานค้าง" list
  $('noteList').onchange = (e) => {
    const cb = e.target.closest('[data-task]');
    if (cb) changeTask(cb.dataset.tnote, cb.dataset.task, { done: cb.checked });
  };

  $('search').oninput = (e) => { state.query = e.target.value; renderList(); };

  $('noteList').onclick = (e) => {
    if (e.target.closest('.chk')) return; // handled by onchange
    const item = e.target.closest('[data-note]');
    if (!item) return;
    state.selectedId = item.dataset.note;
    renderList();
    renderEditor();
  };
  $('listTitle').onclick = (e) => {
    if (e.target.closest('#clearDate')) { state.date = null; renderList(); }
    if (e.target.closest('#toggleDone')) { state.showDone = !state.showDone; renderList(); }
  };

  $('noteTitle').oninput = (e) => updateCurrent({ title: e.target.value });
  $('noteBody').oninput = (e) => updateCurrent({ body: e.target.value });
  $('noteDate').onchange = (e) => { if (e.target.value) updateCurrent({ date: e.target.value }); };
  $('noteProject').onchange = (e) => { updateCurrent({ projectId: e.target.value }); $('projectDot').style.background = projectColor(e.target.value); };
  $('editorForm').onsubmit = (e) => e.preventDefault();

  // paste a picture (screenshot, copied image) anywhere in the open note
  $('editorForm').addEventListener('paste', (e) => {
    const dt = e.clipboardData;
    if (!dt) return;
    const files = [...dt.items].filter((it) => it.kind === 'file' && it.type.startsWith('image/')).map((it) => it.getAsFile());
    // copying from Excel/Word puts both text and a picture on the clipboard: keep the text in that case
    if (!files.length || dt.types.includes('text/plain')) return;
    e.preventDefault();
    addImages(files);
  });
  // drag & drop picture files onto the note
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  let dragDepth = 0;
  $('editorForm').addEventListener('dragenter', (e) => { if (hasFiles(e)) { dragDepth++; $('editorForm').classList.add('dropping'); } });
  $('editorForm').addEventListener('dragleave', (e) => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; $('editorForm').classList.remove('dropping'); } });
  $('editorForm').addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  $('editorForm').addEventListener('drop', (e) => {
    dragDepth = 0;
    $('editorForm').classList.remove('dropping');
    if (!hasFiles(e)) return;
    e.preventDefault();
    addImages(e.dataTransfer.files);
  });
  $('imageInput').onchange = (e) => { addImages(e.target.files); e.target.value = ''; };
  $('noteImages').onclick = (e) => {
    const note = db.notes.find((n) => n.id === state.selectedId);
    if (!note) return;
    const del = e.target.closest('[data-del]');
    if (del) { e.stopPropagation(); removeImage(note, Number(del.dataset.del)); return; }
    const t = e.target.closest('[data-img]');
    if (t) openViewer(Number(t.dataset.img));
  };
  $('viewerPrev').onclick = () => openViewer(viewerIndex - 1);
  $('viewerNext').onclick = () => openViewer(viewerIndex + 1);
  $('viewerClose').onclick = closeViewer;
  $('imageViewer').addEventListener('click', (e) => { if (e.target === $('imageViewer')) closeViewer(); });
  $('imageViewer').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') openViewer(viewerIndex - 1);
    if (e.key === 'ArrowRight') openViewer(viewerIndex + 1);
  });
  $('viewerDelete').onclick = () => {
    const note = db.notes.find((n) => n.id === state.selectedId);
    if (note) { closeViewer(); removeImage(note, viewerIndex); }
  };
  $('viewerDownload').onclick = async () => {
    const note = db.notes.find((n) => n.id === state.selectedId);
    const id = note?.images?.[viewerIndex];
    const blob = id && await imgGet(id);
    if (!blob) return;
    const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace('svg+xml', 'svg');
    const a = document.createElement('a');
    a.href = imgUrls.get(id) || URL.createObjectURL(blob);
    a.download = `${(note.title || 'note').replace(/[\\/:*?"<>|]/g, '_')}-${viewerIndex + 1}.${ext}`;
    a.click();
  };

  $('deleteNoteBtn').onclick = async () => {
    const note = db.notes.find((n) => n.id === state.selectedId);
    const yes = await modal({
      title: 'ลบโน้ตนี้?',
      message: `“<b>${esc(note?.title || 'ไม่มีหัวข้อ')}</b>” จะถูกลบถาวร กู้คืนไม่ได้`,
      ok: 'ลบโน้ต', tone: 'danger', danger: true,
    });
    if (!yes) return;
    (note?.images || []).forEach(forgetImage);
    db.notes = db.notes.filter((n) => n.id !== state.selectedId);
    state.selectedId = null;
    save();
    render();
  };

  // calendar
  $('prevMonth').onclick = () => { state.month = new Date(state.month.getFullYear(), state.month.getMonth() - 1, 1); renderCalendar(); };
  $('nextMonth').onclick = () => { state.month = new Date(state.month.getFullYear(), state.month.getMonth() + 1, 1); renderCalendar(); };
  $('thisMonth').onclick = () => { const t = new Date(); state.month = new Date(t.getFullYear(), t.getMonth(), 1); renderCalendar(); };
  $('calGrid').onclick = (e) => {
    const chip = e.target.closest('[data-note]');
    if (chip) { openNote(chip.dataset.note); return; }
    const day = e.target.closest('[data-date]');
    if (!day) return;
    const iso = day.dataset.date;
    const notes = db.notes.filter((n) => n.date === iso);
    if (!notes.length) { newNote(iso); return; } // empty day: start a note for it
    state.view = 'all';
    state.date = iso;
    state.selectedId = notes[0].id;
    render();
  };

  // backup / restore
  $('exportBtn').onclick = async () => {
    // pictures are embedded in the backup file so a restore brings them back too
    const images = {};
    for (const id of db.notes.flatMap((n) => n.images || [])) {
      try { const b = await imgGet(id); if (b) images[id] = await blobToDataURL(b); } catch (_) { /* skip missing */ }
    }
    const nImages = Object.keys(images).length;
    const blob = new Blob([JSON.stringify(nImages ? { ...db, images } : db, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `daily-notes-backup-${todayISO()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    const nTasks = db.notes.reduce((s, n) => s + (n.tasks?.length || 0), 0);
    notify({ title: 'ดาวน์โหลดไฟล์สำรองแล้ว', sub: `${db.notes.length} โน้ต · ${db.projects.length} โปรเจกต์${nTasks ? ` · ${nTasks} งาน` : ''}${nImages ? ` · ${nImages} รูป` : ''}`, tone: 'ok' });
  };
  $('importInput').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data.notes) || !Array.isArray(data.projects)) throw new Error('รูปแบบไฟล์ไม่ใช่ไฟล์สำรองของ Daily Notes');
      const yes = await modal({
        title: 'นำเข้าข้อมูล?',
        message: `พบโน้ต <b>${data.notes.length} รายการ</b> และโปรเจกต์ <b>${data.projects.length} รายการ</b>\nรายการที่ซ้ำกับของเดิมจะถูกแทนที่ด้วยข้อมูลจากไฟล์`,
        ok: 'นำเข้า', tone: 'warn',
      });
      if (!yes) return;
      for (const [id, url] of Object.entries(data.images || {})) {
        try { await imgPut(id, await dataURLToBlob(url)); imgUrls.delete(id); } catch (_) { /* skip broken image */ }
      }
      delete data.images;
      const merge = (cur, inc) => [...cur.filter((x) => !inc.some((y) => y.id === x.id)), ...inc];
      db = { projects: merge(db.projects, data.projects), notes: merge(db.notes, data.notes) };
      save();
      render();
      notify({ title: 'นำเข้าสำเร็จ', sub: `${data.notes.length} โน้ต`, tone: 'ok' });
    } catch (err) {
      modal({ title: 'เปิดไฟล์ไม่ได้', message: esc(err.message), cancel: '', tone: 'danger' });
    }
  };

  // ---------- reminders ----------
  function openNote(id) {
    if (!db.notes.some((n) => n.id === id)) return;
    state.view = 'reminders'; state.projectId = null; state.date = null; state.query = ''; $('search').value = '';
    state.selectedId = id;
    render();
  }

  const notifyState = () => ('Notification' in window ? Notification.permission : 'unsupported');
  async function askNotifyPermission() {
    if (notifyState() === 'default') { try { await Notification.requestPermission(); } catch (_) { /* ignore */ } }
  }

  $('addRemindBtn').onclick = () => {
    const note = db.notes.find((n) => n.id === state.selectedId);
    if (!note) return;
    // default: 09:00 on the note's date, or one hour from now if that's already past
    let at = `${note.date}T09:00`;
    if (at <= nowLocal()) { const d = new Date(Date.now() + 3600e3); at = `${toISO(d)}T${pad(d.getHours())}:00`; }
    updateCurrent({ remind: { at, done: false, notified: false } });
    renderEditor();
    askNotifyPermission().then(() => renderEditor());
    $('noteRemind').focus();
  };
  $('noteRemind').onchange = (e) => {
    const note = db.notes.find((n) => n.id === state.selectedId);
    if (!e.target.value || note?.remind?.at === e.target.value) return;
    updateCurrent({ remind: { at: e.target.value, done: false, notified: false } });
    renderEditor();
    checkReminders();
  };
  $('remindDone').onchange = (e) => {
    const note = db.notes.find((n) => n.id === state.selectedId);
    if (note?.remind) { updateCurrent({ remind: { ...note.remind, done: e.target.checked } }); renderEditor(); }
  };
  $('clearRemindBtn').onclick = () => { updateCurrent({ remind: null }); renderEditor(); };

  // .ics file so the OS calendar (Outlook / Windows Calendar / iPhone) can remind even when this app is closed
  $('icsBtn').onclick = () => {
    const n = db.notes.find((x) => x.id === state.selectedId);
    if (!n?.remind) return;
    const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const start = new Date(n.remind.at);
    const end = new Date(start.getTime() + 30 * 60e3);
    const icsText = (t) => String(t).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, (c) => '\\' + c);
    const ics = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Daily Notes//TH', 'CALSCALE:GREGORIAN',
      'BEGIN:VEVENT', `UID:${n.id}@daily-notes`, `DTSTAMP:${stamp(new Date())}`,
      `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`,
      `SUMMARY:${icsText(n.title || 'Daily Notes')}`,
      `DESCRIPTION:${icsText(`[${projectName(n.projectId)}] ${n.body}`.slice(0, 1000))}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(n.title || 'Daily Notes')}`, 'TRIGGER:PT0M', 'END:VALARM',
      'END:VEVENT', 'END:VCALENDAR',
    ].join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
    a.download = `${(n.title || 'reminder').replace(/[\\/:*?"<>|]/g, '_')}.ics`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  function toast(n) {
    const el = document.createElement('div');
    el.className = 'toast alarm';
    el.innerHTML = `<div class="t-icon">${icon('bell')}</div>
      <div class="t-body">
        <div class="tt">${esc(n.title || 'ถึงเวลาแล้ว')}</div>
        <div class="ts"><span class="dot" style="background:${esc(projectColor(n.projectId))}"></span> ${esc(projectName(n.projectId))} · ${esc(fmtRemind(n.remind.at))}</div>
        <div class="actions"><button class="primary" data-act="done">${icon('check')} ทำแล้ว</button><button class="ghost small" data-act="open">เปิดโน้ต</button></div>
      </div>
      <button class="x" data-act="close" title="ปิด">${icon('x')}</button>`;
    el.onclick = (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act || 'open';
      if (act === 'done') {
        const x = db.notes.find((y) => y.id === n.id);
        if (x?.remind) { x.remind.done = true; save(); render(); }
      } else if (act === 'open') openNote(n.id);
      el.classList.add('out');
      setTimeout(() => el.remove(), 250);
    };
    $('toasts').appendChild(el);
  }


  async function systemNotify(n) {
    if (notifyState() !== 'granted') return;
    const title = `⏰ ${n.title || 'ถึงเวลาแล้ว'}`;
    const options = { body: `${projectName(n.projectId)} · ${fmtRemind(n.remind.at)}`, tag: n.id, icon: 'icons/icon-192.png', requireInteraction: true, data: { noteId: n.id } };
    try {
      const reg = 'serviceWorker' in navigator && await navigator.serviceWorker.getRegistration();
      if (reg) { await reg.showNotification(title, options); return; }
    } catch (_) { /* fall back below */ }
    const notif = new Notification(title, options);
    notif.onclick = () => { window.focus(); openNote(n.id); notif.close(); };
  }

  function checkReminders() {
    let changed = false;
    for (const n of db.notes) {
      if (isDue(n) && !n.remind.notified) {
        n.remind.notified = true;
        changed = true;
        toast(n);
        systemNotify(n);
      }
    }
    if (changed) save();
    renderNav();
    if (state.view === 'reminders' || state.view === 'calendar') { state.view === 'calendar' ? renderCalendar() : renderList(); }
  }
  setInterval(checkReminders, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkReminders(); });

  // notification click (handled by the service worker) asks us to open a note
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.openNote) openNote(e.data.openNote); });
  }
  const openParam = new URLSearchParams(location.search).get('note');

  // keyboard shortcut: Ctrl/Cmd + Alt + N → new note
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.altKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newNote(); }
  });

  render();
  if (openParam) { openNote(openParam); history.replaceState(null, '', location.pathname); }
  checkReminders();
})();
