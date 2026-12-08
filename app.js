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
  const projectById = (id) => db.projects.find((p) => p.id === id);
  const projectColor = (id) => projectById(id)?.color || '#555b66';
  const projectName = (id) => projectById(id)?.name || 'ไม่มีโปรเจกต์';

  // ---------- UI state ----------
  const state = {
    view: 'all',        // all | today | calendar | project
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

  function renderNav() {
    const today = todayISO();
    $('countAll').textContent = db.notes.length || '';
    $('countToday').textContent = db.notes.filter((n) => n.date === today).length || '';
    document.querySelectorAll('.nav-item[data-view]').forEach((b) => {
      b.classList.toggle('active', b.dataset.view === state.view);
    });
    $('projectList').innerHTML = db.projects.map((p) => {
      const count = db.notes.filter((n) => n.projectId === p.id).length;
      const active = state.view === 'project' && state.projectId === p.id ? ' active' : '';
      return `<button class="nav-item${active}" data-project="${p.id}">
        <span class="dot" style="background:${esc(p.color)}"></span>
        <span>${esc(p.name)}</span>
        <span class="count">${count || ''}</span>
        <span class="edit" data-edit="${p.id}" title="แก้ไข">✎</span>
      </button>`;
    }).join('');
  }

  function filteredNotes() {
    const q = state.query.trim().toLowerCase();
    return db.notes.filter((n) => {
      if (state.view === 'today' && n.date !== todayISO()) return false;
      if (state.view === 'project' && n.projectId !== state.projectId) return false;
      if (state.date && n.date !== state.date) return false;
      if (q && !(`${n.title}\n${n.body}\n${projectName(n.projectId)}`.toLowerCase().includes(q))) return false;
      return true;
    }).sort((a, b) => (b.date.localeCompare(a.date)) || (b.updatedAt - a.updatedAt));
  }

  function renderList() {
    let title = { all: 'โน้ตทั้งหมด', today: 'วันนี้' }[state.view] || '';
    if (state.view === 'project') {
      const p = projectById(state.projectId);
      title = `<span class="dot" style="background:${esc(p?.color || '#555')}"></span>${esc(p?.name || '')}`;
    }
    if (state.date) title += ` · ${esc(fmtDate(state.date))} <button class="ghost small clear" id="clearDate">✕</button>`;
    $('listTitle').innerHTML = title;

    const notes = filteredNotes();
    if (!notes.length) {
      $('noteList').innerHTML = `<div class="empty-list">ยังไม่มีโน้ต</div>`;
      return;
    }
    let html = '';
    let lastDate = null;
    for (const n of notes) {
      if (n.date !== lastDate) {
        html += `<div class="date-header">${esc(fmtDate(n.date))}</div>`;
        lastDate = n.date;
      }
      const preview = n.body.split('\n').find((l) => l.trim()) || '';
      html += `<div class="note-item${n.id === state.selectedId ? ' active' : ''}" data-note="${n.id}">
        <div class="t">${esc(n.title || 'ไม่มีหัวข้อ')}</div>
        <div class="p">${esc(preview)}</div>
        <span class="tag"><span class="dot" style="background:${esc(projectColor(n.projectId))}"></span>${esc(projectName(n.projectId))}</span>
      </div>`;
    }
    $('noteList').innerHTML = html;
  }

  function renderEditor() {
    const note = db.notes.find((n) => n.id === state.selectedId);
    $('emptyEditor').classList.toggle('hidden', !!note);
    $('editorForm').classList.toggle('hidden', !note);
    if (!note) return;
    $('noteProject').innerHTML = `<option value="${NONE}">— ไม่มีโปรเจกต์ —</option>` +
      db.projects.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
    // Only overwrite inputs when switching notes, so typing isn't interrupted.
    const form = $('editorForm');
    if (form.dataset.noteId !== note.id) {
      form.dataset.noteId = note.id;
      $('noteTitle').value = note.title;
      $('noteBody').value = note.body;
      $('noteDate').value = note.date;
      $('saveState').textContent = lastEdited(note);
    }
    $('noteProject').value = note.projectId || NONE;
  }

  const lastEdited = (n) => `แก้ไขล่าสุด ${new Date(n.updatedAt).toLocaleString('th-TH')}`;

  function renderCalendar() {
    const y = state.month.getFullYear();
    const m = state.month.getMonth();
    $('monthLabel').textContent = `${TH_MONTHS[m]} ${y + 543}`;

    const byDate = {};
    for (const n of db.notes) (byDate[n.date] ||= []).push(n);

    const start = new Date(y, m, 1 - new Date(y, m, 1).getDay());
    const today = todayISO();
    let html = TH_DOW.map((d) => `<div class="cal-dow">${d}</div>`).join('');
    for (let i = 0; i < 42; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      if (i >= 35 && d.getMonth() !== m) break; // skip an empty 6th row
      const iso = toISO(d);
      const notes = byDate[iso] || [];
      // one chip per project used that day
      const projects = [...new Set(notes.map((n) => n.projectId || NONE))];
      const chips = projects.slice(0, 3).map((pid) => {
        const c = notes.filter((n) => (n.projectId || NONE) === pid).length;
        return `<div class="chip" style="background:${esc(projectColor(pid))}">${esc(projectName(pid))}${c > 1 ? ` ×${c}` : ''}</div>`;
      }).join('') + (projects.length > 3 ? `<div class="muted">+${projects.length - 3}</div>` : '');
      const cls = ['cal-day', d.getMonth() !== m ? 'other' : '', iso === today ? 'today' : ''].join(' ');
      html += `<div class="${cls}" data-date="${iso}">
        <div class="num">${d.getDate()}${notes.length ? `<span class="n">${notes.length} โน้ต</span>` : ''}</div>${chips}</div>`;
    }
    $('calGrid').innerHTML = html;

    // monthly summary per project
    const prefix = `${y}-${pad(m + 1)}-`;
    const monthNotes = db.notes.filter((n) => n.date.startsWith(prefix));
    const counts = {};
    for (const n of monthNotes) counts[n.projectId || NONE] = (counts[n.projectId || NONE] || 0) + 1;
    const days = new Set(monthNotes.map((n) => n.date)).size;
    $('calSummary').innerHTML = monthNotes.length
      ? `<span class="muted" style="align-self:center">เดือนนี้: ${monthNotes.length} โน้ต ใน ${days} วัน —</span>` +
        Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([pid, c]) =>
          `<span class="tag"><span class="dot" style="background:${esc(projectColor(pid))}"></span>${esc(projectName(pid))}: ${c}</span>`).join('')
      : '<span class="muted">เดือนนี้ยังไม่มีโน้ต</span>';
  }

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
    $('saveState').textContent = 'บันทึกแล้ว ✓';
    renderNav();
    renderList();
  }

  let projectEditingId = null;
  function openProjectDialog(id) {
    projectEditingId = id || null;
    const p = id ? projectById(id) : null;
    $('projectDialogTitle').textContent = p ? 'แก้ไขโปรเจกต์' : 'โปรเจกต์ใหม่';
    $('projectName').value = p ? p.name : '';
    $('projectColor').value = p ? p.color : DEFAULT_COLORS[db.projects.length % DEFAULT_COLORS.length];
    $('deleteProjectBtn').classList.toggle('hidden', !p);
    $('projectDialog').showModal();
  }

  // ---------- events ----------
  $('newNoteBtn').onclick = () => newNote();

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

  $('projectForm').addEventListener('submit', (e) => {
    if (e.submitter?.value !== 'ok') return;
    const name = $('projectName').value.trim();
    if (!name) { e.preventDefault(); return; }
    const color = $('projectColor').value;
    if (projectEditingId) Object.assign(projectById(projectEditingId), { name, color });
    else db.projects.push({ id: uid(), name, color });
    save();
    render();
  });
  $('deleteProjectBtn').onclick = () => {
    const p = projectById(projectEditingId);
    const used = db.notes.filter((n) => n.projectId === p.id).length;
    if (!confirm(`ลบโปรเจกต์ "${p.name}"?${used ? `\nโน้ต ${used} รายการจะถูกย้ายไป "ไม่มีโปรเจกต์" (โน้ตไม่ถูกลบ)` : ''}`)) return;
    db.notes.forEach((n) => { if (n.projectId === p.id) n.projectId = NONE; });
    db.projects = db.projects.filter((x) => x.id !== p.id);
    if (state.projectId === p.id) { state.view = 'all'; state.projectId = null; }
    save();
    $('projectDialog').close();
    render();
  };

  $('search').oninput = (e) => { state.query = e.target.value; renderList(); };

  $('noteList').onclick = (e) => {
    const item = e.target.closest('[data-note]');
    if (!item) return;
    state.selectedId = item.dataset.note;
    renderList();
    renderEditor();
  };
  $('listTitle').onclick = (e) => {
    if (e.target.id === 'clearDate') { state.date = null; renderList(); }
  };

  $('noteTitle').oninput = (e) => updateCurrent({ title: e.target.value });
  $('noteBody').oninput = (e) => updateCurrent({ body: e.target.value });
  $('noteDate').onchange = (e) => { if (e.target.value) updateCurrent({ date: e.target.value }); };
  $('noteProject').onchange = (e) => updateCurrent({ projectId: e.target.value });
  $('editorForm').onsubmit = (e) => e.preventDefault();

  $('deleteNoteBtn').onclick = () => {
    if (!confirm('ลบโน้ตนี้?')) return;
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
  $('exportBtn').onclick = () => {
    const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `daily-notes-backup-${todayISO()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  $('importInput').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data.notes) || !Array.isArray(data.projects)) throw new Error('bad format');
      if (!confirm(`นำเข้าโน้ต ${data.notes.length} รายการ และโปรเจกต์ ${data.projects.length} รายการ?\nข้อมูลที่มี id ซ้ำจะถูกแทนที่ด้วยไฟล์นำเข้า`)) return;
      const merge = (cur, inc) => [...cur.filter((x) => !inc.some((y) => y.id === x.id)), ...inc];
      db = { projects: merge(db.projects, data.projects), notes: merge(db.notes, data.notes) };
      save();
      render();
    } catch (err) {
      alert('ไฟล์ไม่ถูกต้อง: ' + err.message);
    }
  };

  // keyboard shortcut: Ctrl/Cmd + Alt + N → new note
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.altKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newNote(); }
  });

  render();
})();
