/* global TrelloPowerUp, EpicCore, EpicAuth, EpicTodo, EpicPoints, EpicDropdown */
// Card-back section: priorities + "add to TO DO" buttons per assignee for every checklist item,
// and "＋ Cards" per checklist (one card with a checklist, or a card for each item, for anyone tagged in its items).
(function () {
  'use strict';
  var Core = EpicCore;
  var Todo = EpicTodo;
  var t = TrelloPowerUp.iframe(EpicAuth.iframeOptions());
  var root = document.getElementById('root');

  var WIDE = /[?&]wide=1/.test(location.search);
  if (WIDE) document.documentElement.classList.add('wide');
  if (WIDE) {
    // Trello focuses its own × when this window opens, which draws a blue ring around it: take the focus into the window.
    var grabFocus = function () {
      try { window.focus(); document.body.setAttribute('tabindex', '-1'); document.body.focus({ preventScroll: true }); } catch (e) {}
    };
    window.addEventListener('load', grabFocus);
    setTimeout(grabFocus, 300); setTimeout(grabFocus, 1000);
  }
  var ui = { mine: false, hideDone: false, busy: {}, error: null, menu: null, jobs: [], inflight: 0, want: {}, showDone: {},
    edit: null, editText: '', adding: null, addText: '', confirmDel: null, focus: null, adds: [],
    addParent: null, stepify: null, groupOpen: {}, editGroup: null };
  // Look options being tried out (the preview page switches them on; the release decides the defaults):
  //   labelsInMenu — the epic's labels for new cards live in the "＋ Cards" menus, not above the list
  //   foldDone     — done items fold into a "✓ N done" line at the bottom of their checklist; 100% done checklists fold
  //   hoverTools   — "Sort by priority" is an ↕ icon and an empty priority "—" is hidden, until the row is hovered
  //   shortNames   — chips show the person's name ("Olena S."), the @login goes to the tooltip
  //   autoRefresh  — no ⟳ button: the list refreshes itself (when the mouse comes back, the tab shows again, every minute)
  //   tagButton    — no "＋ Me": "＋ @" (tag anyone, me included) is the only one
  //   rowMode      — how a row's buttons show on hover, without moving anything: 'reserve' (they keep their place,
  //                  invisible until hover), 'bar' (＋ Me / ＋ @ / × float on the row's right; a click on a person opens
  //                  "Create TO DO card / Remove tag"), 'plus' (a quiet "＋" on a person without a card; the rest floats)
  //   barPlace     — where the 'bar' / 'plus' buttons go, so they don't cover the row's people: 'over' (over the
  //                  row's right end), 'col' (a column of their own on the right, small icons; text wraps before it),
  //                  'more' (one "⋯" where "×" is: Assign to me / Split into steps / Tag people / Delete)
  //                  'float' (a small icon plate over the row that never covers its people: in the middle of the
  //                  row or on the highest line whose right end is free of them — over the text is fine; when no line
  //                  is free, the person in its way starts a new line, measured when drawn, never on hover)
  //   plateStyle   — how the 'float' plate looks: 'outline' (white outlined buttons), 'pill' (one white pill with a
  //                  shadow), 'ghost' (bare icons on the row's grey), 'dark' (a dark toolbar), 'round' (separate round buttons),
  //                  'native' (like Trello's own checklist item: round light-grey buttons with thin icons, no plate, centred
  //                  on the row's height when nobody is there)
  //   plusMode     — the 'plus' "＋" on a person without a card: 'quiet' (always there, grey), 'slide' (hidden; slides
  //                  in over the end of the name when the mouse is on the person — the pill keeps its width), and, all
  //                  under the mouse and without changing the pill's width: 'at' ("@" turns into "＋"), 'atblue' (the same,
  //                  and the pill turns blue), 'corner' (a blue "＋" badge on the top-right corner), 'todo' (the pill reads
  //                  "＋ To do" instead of the name), 'bubble' (a small "＋ To do" bubble above the pill), 'tint' (the pill
  //                  gets a blue outline and the "＋" fades in at its end); and four Trello-styled takes on 'todo' — the
  //                  pill turns into a "+ To do" button: 'roll' (the name rolls up, the label rolls in, soft blue),
  //                  'wipe' (soft blue sweeps in from the left), 'solid' (Trello's blue button), 'subtle' (Trello's grey
  //                  button). Pills too short for the words show only the "+" (class tl-narrow, set after drawing).
  //   steps        — items written "Task: - step" show as one task with its steps under it: 'off', 'tree' (Excel-like
  //                  outline: [−] in the margin, steps indented on a guide line), 'accordion' (the task is one row with
  //                  "1/3 ▸"; steps open under it), 'band' (the task is a small header band, steps numbered under it)
  var OPT = { labelsInMenu: true, foldDone: false, hoverTools: false, shortNames: false, autoRefresh: true, tagButton: false, rowMode: 'plus', steps: 'off', barPlace: 'float', plateStyle: 'native', plusMode: 'roll' };   // 1 and 5 chosen on 07.12
  Object.keys(window.__OPT || {}).forEach(function (k) { OPT[k] = typeof OPT[k] === 'string' ? String(window.__OPT[k]) : !!window.__OPT[k]; });
  Object.keys(OPT).forEach(function (k) { if (OPT[k] === true) document.documentElement.classList.add('opt-' + k.toLowerCase()); });
  document.documentElement.classList.add('rm-' + OPT.rowMode, 'st-' + OPT.steps, 'bp-' + OPT.barPlace, 'ps-' + OPT.plateStyle, 'pm-' + OPT.plusMode);
  var ICON_PLUS = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.5v9M1.5 6h9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
  var ICON_ME = '<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><circle cx="6" cy="5" r="2.6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M1.5 13.5c.6-2.4 2.4-3.6 4.5-3.6s3.9 1.2 4.5 3.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M12.5 4.5v5M10 7h5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
  var data = null;

  // ---- Changes made here, shown at once and kept on screen until Trello has them ----
  // A click changes the page right away and the work runs in the background. Trello may re-render the section
  // meanwhile (or answer a moment later with what it had before), so every fresh load gets these changes put
  // back on top until it shows them itself, or 15 s after the work finished.
  var pending = {};
  function expect(key, apply) { pending[key] = { apply: apply, until: Infinity }; if (data) apply(data); }
  function settle(key) { if (pending[key]) pending[key].until = Date.now() + 15000; }
  function applyPending(d) {
    Object.keys(pending).forEach(function (k) {
      var p = pending[k];
      if (Date.now() > p.until) { delete pending[k]; return; }
      var had = p.apply(d);   // true when d already had the change
      if (had && p.until !== Infinity) delete pending[k];
    });
  }
  // Runs a change in the background; the section is loaded again only when all running changes are done.
  function background(key, promise) {
    ui.inflight++;
    return Promise.resolve(promise).then(function (v) { return v; }, function (e) { delete pending[key]; throw e; })
      .then(function () { settle(key); }, function (e) { handleError(e); })
      .then(function () { ui.inflight--; if (!ui.inflight) refresh(); });
  }

  function api(method, path, params) { return Todo.api(t, method, path, params); }

  // Hands REST calls to the connector (client.js), which stays loaded while the board is open,
  // so they finish even if the epic is closed right after the click. Without an answer from it
  // (e.g. an old cached version) the calls run here.
  var channel = null;
  try { channel = new BroadcastChannel('epic-tasks-addall'); } catch (e) { channel = null; }
  var pendingOps = {};
  if (channel) {
    channel.onmessage = function (ev) {
      var m = ev.data || {};
      var p = m.id && pendingOps[m.id];
      if (!p) return;
      if (m.type === 'ops-ack') p.acked = true;
      else if (m.type === 'ops-done') { delete pendingOps[m.id]; if (m.error) p.reject(new Error(m.error)); else p.resolve(); }
    };
  }

  function runOps(ops) {
    function here() {
      return ops.reduce(function (p, op) { return p.then(function () { return api(op.method, op.path, op.params); }); }, Promise.resolve());
    }
    if (!channel || !ops.length) return here();
    return new Promise(function (resolve, reject) {
      var id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      var p = pendingOps[id] = { acked: false, resolve: resolve, reject: reject };
      channel.postMessage({ type: 'ops', id: id, ops: ops });
      setTimeout(function () {
        if (p.acked || !pendingOps[id]) return;
        delete pendingOps[id];
        here().then(resolve, reject);
      }, 700);
    });
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtDate(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return '';
    return ('0' + d.getDate()).slice(-2) + '.' + ('0' + (d.getMonth() + 1)).slice(-2);
  }

  // On the card back Trello sizes the section to its content. The wide window has its own height and the page
  // scrolls inside it: sizing it to the content made Trello's window scroll instead, so the header couldn't stick.
  function resize() { return WIDE ? Promise.resolve() : t.sizeTo(document.body).catch(function () {}); }

  // ------------------------------------------------------------------ actions

  // The item gets the new emoji, and so do the cards made from it (Todo.itemPriorityOps: separate TO DO cards
  // and the item in people's checklist cards, not done yet; only the emoji changes, edited names keep the rest).
  // The change is shown at once and finished in the background (see runOps).
  function setPriority(itemId, level) {
    var f = Todo.findItem(data, itemId);
    if (!f) return Promise.resolve();
    var newName = Core.withPriority(f.item.name, level);
    var ops = [{ method: 'PUT', path: '/cards/' + data.card.id + '/checkItem/' + itemId, params: { name: newName } }]
      .concat(Todo.itemPriorityOps(data, f.item, level));
    expect('prio:' + itemId, function (d) {
      var g = Todo.findItem(d, itemId);
      if (!g) return true;
      var had = Core.parsePriority(g.item.name) === level;
      g.item.name = Core.withPriority(g.item.name, level);
      return had;
    });
    render();
    return runOps(ops);
  }

  // "＋ Me" (assign to me): only adds my @username to the item. Cards are made later with the chip or "＋ Cards".
  function assignToMe(itemId) {
    var f = Todo.findItem(data, itemId);
    if (!f || !data.me || !data.me.username) return Promise.resolve();
    var me = data.me.username, newName = f.item.name.replace(/\s+$/, '') + ' @' + me;
    expect('assign:' + itemId, function (d) {
      var g = Todo.findItem(d, itemId);
      if (!g) return true;
      if (g.item.name.indexOf('@' + me) !== -1) return true;
      g.item.name = g.item.name.replace(/\s+$/, '') + ' @' + me;
      return false;
    });
    render();
    return runOps([{ method: 'PUT', path: '/cards/' + data.card.id + '/checkItem/' + itemId, params: { name: newName } }]);
  }

  // ---- Editing the epic's checklists here: add, edit, delete an item; tag people ----
  var MENTION = /(^|[\s(,;])@([A-Za-z0-9_]{2,})/g;   // the same rule as Core's MENTION_RE
  function mentionsOf(name) { var o = [], m; MENTION.lastIndex = 0; while ((m = MENTION.exec(name))) o.push(m[2]); return o; }
  // "Task: - step" → { parent: 'Task', step: 'step' } (the priority emoji and @tags belong to the step)
  var STEP = /^(.+?):\s+-\s+(.+)$/;
  function splitStep(name) {
    if (OPT.steps === 'off') return null;
    var m = STEP.exec(Core.withPriority(String(name || ''), 0));
    return m ? { parent: m[1].trim(), step: m[2] } : null;
  }
  // Rename a task: every one of its steps gets the new "Task: - " in front
  function renameGroup(clId, oldParent, newParent) {
    newParent = String(newParent || '').replace(/\s+/g, ' ').replace(/:\s*$/, '').trim();
    var c = data.checklists.filter(function (x) { return x.id === clId; })[0];
    if (!c || !newParent || newParent === oldParent) return;
    c.checkItems.forEach(function (i) {
      var sp = splitStep(i.name);
      if (!sp || sp.parent !== oldParent) return;
      putName(i.id, '', Core.withPriority(newParent + ': - ' + sp.step, Core.parsePriority(i.name)));
    });
  }
  function putName(itemId, key, newName) {
    // One pending name per item: a newer change replaces the older one (each holds the whole new name).
    key = 'name:' + itemId;
    expect(key, function (d) {
      var g = Todo.findItem(d, itemId);
      if (!g) return true;
      var had = g.item.name === newName;
      g.item.name = newName;
      return had;
    });
    render();
    // Runs in the background under the same key, so the shown name is kept until Trello has it, then let go.
    return background(key, runOps([{ method: 'PUT', path: '/cards/' + data.card.id + '/checkItem/' + itemId, params: { name: newName } }]));
  }
  // Tag someone: their @username at the end of the item (as "＋ Me" does for me). No card is made.
  function tagPerson(itemId, username) {
    var f = Todo.findItem(data, itemId);
    if (!f || mentionsOf(f.item.name).indexOf(username) !== -1) return Promise.resolve();
    return putName(itemId, 'tag:' + itemId + ':' + username, f.item.name.replace(/\s+$/, '') + ' @' + username);
  }
  // Untag someone (me or anyone else): their @username leaves the item. Their TO DO card, if any, would lose its item,
  // so a person with a card can't be untagged here.
  function untagPerson(itemId, username) {
    var f = Todo.findItem(data, itemId);
    if (!f) return Promise.resolve();
    var re = new RegExp('(^|[\\s(,;])@' + username + '(?![A-Za-z0-9_])', 'g');
    return putName(itemId, 'untag:' + itemId + ':' + username, f.item.name.replace(re, '$1').replace(/\(\s*[,;]?\s*\)/g, '').replace(/\s{2,}/g, ' ').trim());   // "(@name)" leaves no empty "()"
  }
  // Edit the text: the priority and the @tags stay as they were (typed @tags are kept too, without doubles).
  function saveEdit(itemId, text) {
    var f = Todo.findItem(data, itemId);
    text = String(text || '').replace(/\s+/g, ' ').trim();
    if (!f || !text) return Promise.resolve();
    var level = Core.parsePriority(f.item.name), typed = mentionsOf(text);
    var keep = mentionsOf(f.item.name).filter(function (u) { return typed.indexOf(u) === -1; });
    var sp = splitStep(f.item.name);
    if (sp && !STEP.test(Core.withPriority(text, 0))) text = sp.parent + ': - ' + Core.withPriority(text, 0);   // a step keeps its task
    var newName = Core.withPriority(Core.withPriority(text, 0) + (keep.length ? ' @' + keep.join(' @') : ''), level);
    if (newName === f.item.name) return Promise.resolve();
    return putName(itemId, 'edit:' + itemId, newName);
  }
  // Add an item at the end of a checklist: shown at once (faded, nothing on it clickable) until Trello has it. It is
  // drawn from ui.adds, not put into data, so no action (＋ To do, ＋ Cards, sorting, editing) can reach an item that
  // has no Trello id yet. It is done when the checklist has a new item (an id not there before) with that name.
  var tmpSeq = 0;
  function addItem(clId, text, pos) {
    var name = String(text || '').replace(/\s+/g, ' ').trim();
    if (!name) return Promise.resolve();
    var c = data.checklists.filter(function (x) { return x.id === clId; })[0];
    if (!c) return Promise.resolve();
    var sp0 = splitStep(name);
    var add = { tmp: 'tmp' + (++tmpSeq), cl: clId, name: name, at: Date.now(), known: c.checkItems.map(function (i) { return i.id; }), parent: sp0 ? sp0.parent : null };
    ui.adds.push(add);
    render();
    return background('add:' + add.tmp, runOps([{ method: 'POST', path: '/checklists/' + clId + '/checkItems', params: { name: name, pos: pos || 'bottom' } }])
      .catch(function (e) { add.failed = true; throw e; }));
  }
  function addsDone() {
    ui.adds = ui.adds.filter(function (a) {
      if (a.failed || Date.now() - a.at > 60000) return false;
      var c = data && data.checklists.filter(function (x) { return x.id === a.cl; })[0];
      if (!c) return false;
      var got = c.checkItems.filter(function (i) { return i.name === a.name && a.known.indexOf(i.id) === -1; })[0];
      if (got) a.known.push(got.id);
      return !got;
    });
  }
  function addingHtml(cl, parent) {
    return ui.adds.filter(function (a) { return a.cl === cl.id && (parent ? a.parent === parent : !a.parent); }).map(function (a) {
      var p = Core.byLevel(Core.parsePriority(a.name)), sp = parent ? splitStep(a.name) : null;
      return '<li class="item pending' + (sp ? ' step' : '') + '" data-key="it-' + esc(a.tmp) + '" aria-busy="true"><span class="pbtn ph">' + (p ? p.emoji : '—') + '</span>' +
        '<div class="body"><div class="title">' + esc(Core.cleanTitle(sp ? sp.step : a.name)) + '</div><div class="chips">' +
        mentionsOf(a.name).map(function (u) { return '<span class="chip">@' + esc(u) + '</span>'; }).join('') + '</div></div></li>';
    }).join('');
  }
  // Delete: "×" on the right of the row asks first ("Delete …? Delete / Cancel" in its place, saying what goes with it);
  // then the item goes at once and is deleted in Trello, with the tasks made from it (Todo.deleteItemOps).
  function deleteItem(itemId) {
    ui.confirmDel = null;
    var f = Todo.findItem(data, itemId);
    var linked = f ? Todo.deleteItemOps(data, f.item).ops : [];
    expect('del:' + itemId, function (d) {
      var gone = true;
      d.checklists.forEach(function (c) {
        var n = c.checkItems.length;
        c.checkItems = c.checkItems.filter(function (i) { return i.id !== itemId; });
        if (c.checkItems.length !== n) gone = false;
      });
      return gone;
    });
    render();
    background('del:' + itemId, runOps(linked.concat([{ method: 'DELETE', path: '/cards/' + data.card.id + '/checkItem/' + itemId }])));
  }
  // Tag people: me first, then the board's members. A click tags or untags; someone with a TO DO card for the item
  // stays tagged (shown greyed, with the reason).
  function tagMenu(el, itemId) {
    var f = Todo.findItem(data, itemId);
    if (!f) return null;
    var tagged = mentionsOf(f.item.name), me = data.me;
    var row = function (m, label, note) {
      var on = tagged.indexOf(m.username) !== -1, card = on && !!Todo.linkInfo(data, itemId, m.id);
      if (card) return { text: label, checked: true, disabled: true, note: 'has a card', title: 'Has a TO DO card for this item: archive or delete the card first' };
      return { text: label, checked: on, note: on ? 'click to untag' : note,
        onPick: function () { if (on) untagPerson(itemId, m.username); else tagPerson(itemId, m.username); } };
    };
    var items = me ? [row(me, 'Me', '')] : [];
    (data.board.members || []).filter(function (m) { return !me || m.id !== me.id; })
      .sort(function (a, b) { return String(a.fullName || a.username).localeCompare(String(b.fullName || b.username)); })
      .forEach(function (m) { items.push(row(m, m.fullName || m.username, m.fullName && m.fullName !== m.username ? '@' + m.username : '')); });
    // Tags of people who aren't on the board (any more): listed too, so they can be removed
    tagged.filter(function (u) { return !(data.board.members || []).some(function (m) { return m.username === u; }); })
      .forEach(function (u) { items.push({ text: '@' + u, checked: true, note: 'not on the board · click to untag', onPick: function () { untagPerson(itemId, u); } }); });
    return EpicDropdown.open(el, { title: 'Tag people', resize: resize, items: items, filter: items.length > 8 ? 'Search people' : '' });
  }
  function startEdit(itemId) {
    var f = Todo.findItem(data, itemId);
    if (!f) return;
    ui.adding = null;
    ui.edit = itemId; ui.editText = Core.withPriority(f.item.name.replace(MENTION, '$1').replace(/\s{2,}/g, ' ').trim(), 0); ui.focus = 'edit';
    var sp = splitStep(ui.editText);
    if (sp) ui.editText = sp.step;
    render();
  }
  // ---- Drag an item to another place (in its checklist or into another one), as in Trello's own checklists ----
  function moveItem(itemId, toClId, beforeId) {
    var f = Todo.findItem(data, itemId), to = data.checklists.filter(function (c) { return c.id === toClId; })[0];
    if (!f || !to || itemId === beforeId) return;
    var rest = to.checkItems.filter(function (i) { return i.id !== itemId; });
    var k = beforeId ? rest.map(function (i) { return i.id; }).indexOf(beforeId) : rest.length;
    if (k === -1) k = rest.length;
    var prev = rest[k - 1], next = rest[k];
    var pos = next ? (prev ? (prev.pos + next.pos) / 2 : next.pos / 2) : (prev ? prev.pos + 1024 : 1024);
    expect('move:' + itemId, function (d) {
      var g = Todo.findItem(d, itemId), t2 = d.checklists.filter(function (c) { return c.id === toClId; })[0];
      if (!g || !t2) return true;
      var there = g.checklist.id === toClId && Math.abs(g.item.pos - pos) < 0.001;
      g.checklist.checkItems = g.checklist.checkItems.filter(function (i) { return i !== g.item; });
      g.item.pos = pos;
      var r2 = t2.checkItems.filter(function (i) { return i.id !== itemId; });
      var at = beforeId ? r2.map(function (i) { return i.id; }).indexOf(beforeId) : r2.length;
      r2.splice(at === -1 ? r2.length : at, 0, g.item);
      t2.checkItems = r2;
      return there;
    });
    render();
    var params = { pos: pos };
    if (f.checklist.id !== toClId) params.idChecklist = toClId;
    background('move:' + itemId, runOps([{ method: 'PUT', path: '/cards/' + data.card.id + '/checkItem/' + itemId, params: params }]));
  }
  var drag = null, swallowClick = false;
  root.addEventListener('pointerdown', function (e) {
    if (e.button !== 0 || ui.edit || ui.editGroup) return;
    var li = e.target.closest('li.item');
    if (!li || li.classList.contains('pending') || li.classList.contains('confirm-del') || e.target.closest('button, textarea, a, input')) return;
    var id = (li.getAttribute('data-key') || '').replace(/^it-/, '');
    if (!id || !Todo.findItem(data, id)) return;
    drag = { id: id, li: li, x: e.clientX, y: e.clientY, on: false };
  });
  document.addEventListener('pointermove', function (e) {
    if (!drag) return;
    if (!drag.on) {
      if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) < 6) return;
      drag.on = true;
      var r = drag.li.getBoundingClientRect();
      drag.dy = drag.y - r.top;
      drag.ghost = drag.li.cloneNode(true);
      drag.ghost.className += ' drag-ghost';
      drag.ghost.style.width = r.width + 'px';
      document.body.appendChild(drag.ghost);
      drag.li.classList.add('drag-src');
      drag.line = document.createElement('div'); drag.line.className = 'drop-line'; root.appendChild(drag.line);
      document.documentElement.classList.add('dragging');
      if (window.getSelection) try { window.getSelection().removeAllRanges(); } catch (x) {}
    }
    e.preventDefault();
    drag.ghost.style.transform = 'translate(' + (e.clientX - drag.x + drag.li.getBoundingClientRect().left) + 'px,' + (e.clientY - drag.dy) + 'px)';
    // where it would land: before the first row whose middle is below the pointer, in the checklist under the pointer
    var secs = [].slice.call(root.querySelectorAll('section.cl'));
    var sec = secs.filter(function (s2) { var b = s2.getBoundingClientRect(); return e.clientY >= b.top && e.clientY <= b.bottom; })[0] ||
      secs.reduce(function (best, s2) { var b = s2.getBoundingClientRect(), dd = Math.min(Math.abs(e.clientY - b.top), Math.abs(e.clientY - b.bottom)); return !best || dd < best.d ? { s: s2, d: dd } : best; }, null).s;
    if (!sec || sec.classList.contains('folded')) { drag.target = null; drag.line.style.display = 'none'; return; }
    var rows = [].slice.call(sec.querySelectorAll('ul > li.item:not(.pending):not(.drag-src)'));
    var before = rows.filter(function (r2) { var b = r2.getBoundingClientRect(); return e.clientY < b.top + b.height / 2; })[0];
    var rr = root.getBoundingClientRect(), y;
    if (before) y = before.getBoundingClientRect().top;
    else { var last = rows[rows.length - 1]; y = last ? last.getBoundingClientRect().bottom : sec.querySelector('.cl-head').getBoundingClientRect().bottom + 4; }
    drag.target = { cl: sec.getAttribute('data-cl'), before: before ? before.getAttribute('data-key').replace(/^it-/, '') : null };
    drag.line.style.display = 'block';
    drag.line.style.top = (y - rr.top - 1) + 'px';
    // the wide window scrolls itself: near its top or bottom edge, scroll
    if (WIDE) { if (e.clientY < 60) window.scrollBy(0, -12); else if (e.clientY > window.innerHeight - 40) window.scrollBy(0, 12); }
  }, { passive: false });
  function endDrag(drop) {
    if (!drag) return;
    var d0 = drag; drag = null;
    if (!d0.on) return;
    swallowClick = true; setTimeout(function () { swallowClick = false; }, 0);
    d0.ghost.remove(); d0.line.remove(); d0.li.classList.remove('drag-src');
    document.documentElement.classList.remove('dragging');
    if (drop && d0.target) moveItem(d0.id, d0.target.cl, d0.target.before);
  }
  document.addEventListener('pointerup', function () { endDrag(true); });
  document.addEventListener('pointercancel', function () { endDrag(false); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && drag) endDrag(false); });
  root.addEventListener('click', function (e) { if (swallowClick) { e.stopPropagation(); e.preventDefault(); } }, true);
  function makeTodo(tItem, tMember) {
    var key = tItem + ':' + tMember;
    if (ui.busy[key]) return;
    ui.busy[key] = 1; render();
    var freeKey = function () { delete ui.busy[key]; };
    background('todo:' + key, Todo.addToTodo(t, data, tItem, tMember)
      .then(freeKey, function (err) { freeKey(); throw err; }));
  }
  function sortChecklist(clId) {
    var cl = data.checklists.filter(function (c) { return c.id === clId; })[0];
    if (!cl) return Promise.resolve();
    var sorted = Core.sortByPriority(cl.checkItems);
    if (Core.sameOrder(sorted, cl.checkItems)) return Promise.resolve();
    // Shown sorted at once; a load that still has the old order gets it put back on top.
    var order = sorted.map(function (i) { return i.id; });
    expect('sort:' + clId, function (d) {
      var c = d.checklists.filter(function (x) { return x.id === clId; })[0];
      if (!c) return true;
      var had = c.checkItems.map(function (i) { return i.id; }).join() === order.join();
      c.checkItems = c.checkItems.slice().sort(function (a, b) {
        var ia = order.indexOf(a.id), ib = order.indexOf(b.id);
        return (ia === -1 ? 1e9 : ia) - (ib === -1 ? 1e9 : ib);
      });
      return had;
    });
    render();
    // Only the items out of place move, each straight to its new position (often one or two requests
    // instead of one per item).
    return runOps(Core.sortMoves(sorted).map(function (m) {
      return { method: 'PUT', path: '/cards/' + data.card.id + '/checkItem/' + m.id, params: { pos: m.pos } };
    }));
  }

  // ------------------------------------------------------------------ render

  // Statuses read like Trello's own words: "To do", "In progress", "Done" (list names in capitals are softened).
  function niceStatus(x) {
    x = String(x || '').trim();
    return x && x === x.toUpperCase() ? x.charAt(0) + x.slice(1).toLowerCase() : x;
  }

  function chipHtml(item, a) {
    // A key per person on the item, so a redraw updates this chip and doesn't reuse another one.
    var key = 'ch-' + esc(item.id) + '-' + esc(a.id || a.username);
    var chip = chipHtml0(item, a);
    // "×" on a tag (shows when the mouse is on the chip): removes the @tag from the item. Not for someone who has a
    // TO DO card for it (the card would lose its item), nor for a chip that is there only because of a card.
    var tagged = mentionsOf(item.name).indexOf(a.username) !== -1;
    var hasCard = !a.unknown && !!Todo.linkInfo(data, item.id, a.id);
    if (!tagged || hasCard || item.pending || ui.busy[item.id + ':' + a.id] || (OPT.rowMode === 'bar' && OPT.barPlace !== 'float')) return chip.replace(/^<(span|button) /, '<$1 data-key="' + key + '" ');
    return '<span class="chipw" data-key="' + key + '">' + chip +
      '<button type="button" class="chip-x" data-action="untag" data-item="' + esc(item.id) + '" data-user="' + esc(a.username) + '" aria-label="Remove @' + esc(a.username) + '" title="Remove @' + esc(a.username) + ' from this item">×</button></span>';
  }
  // "Olena Shevchenko" → "Olena S."; no full name → the login
  function shortName(a) {
    var w = String(a.fullName || '').trim().split(/\s+/).filter(Boolean);
    if (!w.length || w.join(' ') === a.username) return a.username;
    return w[0] + (w[1] ? ' ' + w[1].charAt(0) + '.' : '');
  }
  function chipHtml0(item, a) {
    var isMe = data.me && a.id === data.me.id;
    var cls = 'chip' + (isMe ? ' me' : '');
    var who = '@' + esc(a.username);
    if (OPT.shortNames && !a.unknown) who = '<span class="who" title="@' + esc(a.username) + '">' + esc(shortName(a)) + '</span>';
    if (a.unknown) {
      return '<span class="' + cls + ' unknown" title="Not a member of this board">' + who + '</span>';
    }
    var busyKey = item.id + ':' + a.id;
    var info = Todo.linkInfo(data, item.id, a.id);
    // A card being made right now: shown as made (a bit faded) until it is there.
    if (!info && ui.busy[busyKey]) {
      return '<span class="' + cls + ' linked pending" title="Creating the card…">' + who + ' <span class="st"><i class="dot"></i>' + esc(niceStatus(Core.statusName(todoName()) || 'TO DO')) + '</span></span>';
    }
    if (info) {
      // The person has a card: the chip shows its status; a click opens a menu to change it (anyone can).
      var st = Todo.statusOf(data, info);
      // A status just picked here is shown at once (faded while it is being saved) and kept until Trello has it.
      var want = ui.want[busyKey], pend = false;
      if (want) {
        if (st === want.st && !ui.busy[busyKey]) delete ui.want[busyKey];
        else if (ui.busy[busyKey] || Date.now() < want.until) { st = want.st; pend = !!ui.busy[busyKey]; }
        else delete ui.want[busyKey];
      }
      var kid = info.kind === 'kid';
      // The list's own name, as on the board ("In progress", "TO DO"), or DONE.
      var label = esc(niceStatus(st === 'done' ? 'DONE' : Core.statusName(data.listName[st === 'prog' ? Todo.progressListId(data) : st === 'todo' ? todoOf(info) : info.card.idList]) || 'TO DO'));
      // A checklist card moved out of Done with all its items still ticked: the chip says so (⚠).
      var left = kid && st === 'done' && cardLeftDone(info.card);
      return '<button class="' + cls + (st === 'done' ? ' done' : ' linked') + (st === 'prog' ? ' prog' : '') + (kid ? ' kid' : '') + (left ? ' warn' : '') + (pend ? ' pending' : '') + '" data-action="status" data-item="' + esc(item.id) +
        '" data-member="' + esc(a.id) + '" title="' + (left ? 'The card is not in Done any more, but all its tasks are still marked DONE' : 'Change status') + '">' + who +
        ' <span class="st"><i class="dot"></i>' + (kid ? '☰ ' : '') + label + (left ? ' ⚠' : '') + '</span></button>';
    }
    if (item.state === 'complete') return '<span class="' + cls + '">' + who + '</span>';
    if (OPT.rowMode === 'bar') return '<button class="' + cls + ' add solo" data-action="chipmenu" data-item="' + esc(item.id) + '" data-member="' + esc(a.id) +
      '" data-user="' + esc(a.username) + '" aria-haspopup="menu" title="@' + esc(a.username) + ': create a TO DO card, or remove the tag">' + who + '</button>';
    if (OPT.rowMode === 'plus') {
      // The "@" in its own span: some plusMode looks put the "＋" in its place.
      var whoP = OPT.shortNames ? who : '<span class="whop"><span class="at">@</span>' + esc(a.username) + '</span>';
      return '<button class="' + cls + ' add plus" data-action="todo" data-item="' + esc(item.id) + '" data-member="' + esc(a.id) +
        '" title="Create a TO DO card for @' + esc(a.username) + '">' + whoP + ' <span class="st">＋</span>' +
        '<span class="tl" aria-hidden="true">' + ICON_PLUS + '<span class="tl-t">To do</span></span></button>';
    }
    return '<button class="' + cls + ' add" data-action="todo" data-item="' + esc(item.id) + '" data-member="' + esc(a.id) +
      '" title="Create a TO DO card for @' + esc(a.username) + '">' + who + ' <span class="st">＋ To do</span></button>';
  }

  // Where new cards go: the epic's TO DO column by name ("TO DO SP48", even before it is made), else "TO DO".
  function todoName() {
    return data.listName[data.todo] || (data.sprint != null ? EpicCore.sprintTodoName(data.sprint) : 'TO DO');
  }

  function cardLeftDone(c) {
    var all = [];
    (c.checklists || []).forEach(function (cl) { all = all.concat(cl.checkItems || []); });
    var ticked = all.filter(function (it) { return it.state === 'complete'; }).length;
    return Core.leftDoneTicked({ listId: c.idList, lists: data.lists, cfg: data.cfg, total: all.length, checked: ticked });
  }

  // The TO DO column of a card: the one it is in, else the epic's ("TO DO SP48", maybe not made yet).
  function todoOf(info) { return Todo.isTodo(data, info.card.idList) ? info.card.idList : data.todo; }

  function statusLabel(st, info) {
    var up = function (x) { return niceStatus(String(x).toUpperCase()); };
    if (st === 'done') return 'Done';
    if (st === 'prog') return up(data.listName[Todo.progressListId(data)] || 'IN PROGRESS');
    if (st === 'todo') return up(Core.statusName(data.listName[todoOf(info)] || todoName()));
    return up(Core.statusName(data.listName[info.card.idList] || ''));
  }

  // A drop-down list like Trello's (js/dropdown.js), opening down from the chip: TO DO / IN PROGRESS / DONE.
  function statusMenu(el, itemId, memberId) {
    var info = Todo.linkInfo(data, itemId, memberId);
    if (!info) return null;
    var cur = Todo.statusOf(data, info), prog = Todo.progressListId(data);
    var opts = [['todo', statusLabel('todo', info)]].concat(prog ? [['prog', statusLabel('prog', info)]] : []).concat([['done', 'Done']]);
    return EpicDropdown.open(el, { title: 'Status', resize: resize, items: opts.map(function (o) {
      return { text: o[1], checked: cur === o[0], onPick: function () { if (cur !== o[0]) changeStatus(itemId, memberId, o[0]); } };
    }) });
  }

  function changeStatus(itemId, memberId, st) {
    var bkey = itemId + ':' + memberId;
    if (ui.busy[bkey]) return;
    ui.busy[bkey] = 1;
    ui.want[bkey] = { st: st, until: Infinity };
    render();
    var free = function () { delete ui.busy[bkey]; if (ui.want[bkey]) ui.want[bkey].until = Date.now() + 15000; render(); };
    background('st:' + bkey, Todo.setStatus(t, data, itemId, memberId, st).then(free, function (err) { free(); delete ui.want[bkey]; throw err; }));
  }

  function itemHtml(item, step) {
    if (typeof step !== 'string') step = null;
    // "×" was clicked: the row asks before the item is deleted.
    if (ui.confirmDel === item.id) {
      var dx = Todo.deleteItemOps(data, item), what = [];
      if (dx.cards) what.push(dx.cards === 1 ? 'its TO DO card is archived' : 'its ' + dx.cards + ' TO DO cards are archived');
      if (dx.kidItems) what.push(dx.kidItems === 1 ? 'it leaves a checklist card' : 'it leaves ' + dx.kidItems + ' checklist cards');
      var note = what.length ? what.join(', ') + ' too.' : '';
      if (dx.keptDone) note += (note ? ' ' : '') + (dx.keptDone === 1 ? 'A card in Done stays.' : dx.keptDone + ' cards in Done stay.');
      // The question takes the item's own place and height (measured when "×" was clicked): nothing below moves.
      var dh = ui.delH && ui.delH.id === item.id ? ui.delH.h : 0;
      var dStyle = dh ? ' style="height:' + dh + 'px;--del-lines:' + Math.max(1, Math.floor((dh - 12) / 18)) + '"' : '';
      return '<li class="item confirm-del' + (dh ? ' fixed-h' : '') + '" data-key="it-' + esc(item.id) + '"' + dStyle + '><span class="del-t">Delete “' + esc(Core.cleanTitle(item.name)) + '”?' +
        (note ? ' <span class="del-n">' + esc(note.charAt(0).toUpperCase() + note.slice(1)) + '</span>' : '') + '</span>' +
        '<button type="button" class="del-yes" data-action="confdel" data-item="' + esc(item.id) + '">Delete</button>' +
        '<button type="button" class="link" data-action="canceldel">Cancel</button></li>';
    }
    // Mentioned people + those who took the item via "Assign to me".
    var people = Core.allAssignees(item, data.board.members, data.alive);
    var mine = people.some(function (a) { return data.me && a.id === data.me.id; });
    if (ui.mine && !mine) return '';
    var done = item.state === 'complete';
    if (ui.hideDone && done) return '';
    var level = Core.parsePriority(item.name);

    var chips = people.map(function (a) { return chipHtml(item, a); }).join('');
    var floatActs = OPT.rowMode === 'bar' || OPT.rowMode === 'plus', chipsAll = chips;
    if (!OPT.tagButton && !mine && !done && data.me) {
      var bk = item.id + ':' + data.me.id;
      chips += ui.busy[bk] ? '<span class="chip busy">…</span>' :
        '<button class="chip ghost" data-action="assign" data-item="' + esc(item.id) + '"' +
        ' title="Assign to me: add @' + esc(data.me.username) + ' to this item (no TO DO card yet)">＋ Me</button>';
    }
    var due = item.due ? '<span class="due' + (!done && new Date(item.due) < new Date() ? ' overdue' : '') + '">' + fmtDate(item.due) + '</span>' : '';
    // "＋ @" (a quiet ghost on the hovered row, like "＋ Me"): tag or untag people
    if (OPT.steps !== 'off' && !step && !done && !item.pending)
      chips += '<button type="button" class="chip ghost stepb" data-action="stepify" data-item="' + esc(item.id) + '" title="Split into steps: this item becomes a task with steps under it">＋ Step</button>';
    if (!item.pending) chips += '<button type="button" class="chip ghost tag" data-action="tagmenu" data-item="' + esc(item.id) + '" aria-haspopup="menu" title="Tag people (or untag)">＋ @</button>';
    var delBtn = item.pending ? '' : '<button type="button" class="row-del" data-action="askdel" data-item="' + esc(item.id) + '" aria-label="Delete item" title="Delete item">×</button>';
    // 'bar' / 'plus': "＋ Me", "＋ @" and "×" float on the row's right (over it, like Trello's own hover buttons)
    if (floatActs && !item.pending && OPT.barPlace === 'more') {
      delBtn = '<button type="button" class="row-more" data-action="rowmore" data-item="' + esc(item.id) + '"' +
        (!OPT.tagButton && !mine && !done && data.me ? ' data-me="1"' : '') + (OPT.steps !== 'off' && !step && !done ? ' data-step="1"' : '') +
        ' aria-haspopup="menu" aria-label="More actions" title="More: assign, tag, delete">⋯</button>';
      chips = chipsAll;
    } else if (floatActs && !item.pending) {
      var acts = chips.slice(chipsAll.length);
      if (OPT.barPlace === 'col' || OPT.barPlace === 'float') acts = acts.replace('>＋ Me<', ' aria-label="Assign to me">' + ICON_ME + '<').replace('>＋ Step<', ' aria-label="Split into steps">↳<').replace('>＋ @<', ' aria-label="Tag people">@<');
      // 'float': a "⋯" kept in the plate for rows with too little room for it (placeActs shows only that one then)
      if (OPT.barPlace === 'float') acts = '<button type="button" class="row-more in-acts" data-action="rowmore" data-item="' + esc(item.id) + '"' +
        (!OPT.tagButton && !mine && !done && data.me ? ' data-me="1"' : '') + (OPT.steps !== 'off' && !step && !done ? ' data-step="1"' : '') +
        ' aria-haspopup="menu" aria-label="More actions" title="Assign, tag, delete">⋯</button>' + acts;
      delBtn = '<div class="row-acts">' + acts + delBtn + '</div>';
      chips = chipsAll;
    }
    var title = ui.edit === item.id
      ? '<div class="edit"><textarea class="edit-in" rows="1" data-item="' + esc(item.id) + '" aria-label="Item text">' + esc(ui.editText) + '</textarea>' +
        '<div class="edit-bar"><button type="button" class="my-btn save" data-action="editsave" data-item="' + esc(item.id) + '">Save</button>' +
        '<button type="button" class="link" data-action="editcancel">Cancel</button><span class="edit-hint">Enter to save · Esc to cancel</span></div></div>'
      : '<div class="title" data-action="edit" data-item="' + esc(item.id) + '" title="Click to edit">' + esc(Core.cleanTitle(step || item.name)) + due + '</div>';

    return '<li class="item' + (step ? ' step' : '') + (done ? ' done' : '') + (item.pending ? ' pending' : '') + (ui.edit === item.id ? ' editing' : '') + '" data-key="it-' + esc(item.id) + '">' +
      prioBtn('prio', 'data-item="' + esc(item.id) + '"', level) +
      '<div class="body">' + title +
      (ui.edit === item.id ? '' : '<div class="chips">' + chips + '</div>') + '</div>' + (ui.edit === item.id ? '' : delBtn) + '</li>';
  }

  function activeJob(j) { return j.state === 'wait' || j.state === 'run'; }
  function pct(j) { return j.total ? Math.round(j.n / j.total * 100) : 0; }

  // "＋ Cards (n) ▾": open items of this checklist without a card yet, for anyone tagged in them.
  // Anyone on the board can create the cards for any of these people (no separate "manager" role).
  // While cards are being made the button shows how far it got.
  function myCardsHtml(cl) {
    var act = ui.jobs.filter(function (j) { return j.clId === cl.id && activeJob(j); });
    if (act.length) {
      var run = act.filter(function (j) { return j.state === 'run'; })[0];
      return '<button class="my-btn" data-action="mymenu" data-cl="' + esc(cl.id) + '" aria-expanded="' + (ui.menu === cl.id) + '" title="Creating cards">' +
        'Creating… <span class="my-bprog"><span style="width:' + (run ? pct(run) : 0) + '%"></span></span></button>';
    }
    var n = Todo.pendingInChecklist(data, cl).length;
    // Nothing to make: still openable when the epic has labels, as they live in this menu ("＋ To do" on an NS item
    // still makes a card with them).
    var hasLabs = OPT.labelsInMenu && ((data.card && data.card.labels) || []).length;
    if (!n && hasLabs) return '<button class="my-btn quiet" data-action="mymenu" data-cl="' + esc(cl.id) + '" aria-expanded="' + (ui.menu === cl.id) + '" title="Every open item already has a card · labels for new cards">＋ Cards ▾</button>';
    if (!n) return '<button class="my-btn off" disabled title="Every open item already has a card">＋ Cards</button>';
    return '<button class="my-btn" data-action="mymenu" data-cl="' + esc(cl.id) + '" aria-expanded="' + (ui.menu === cl.id) + '"' +
      ' title="Create TO DO cards for the open items of this checklist">＋ Cards (' + n + ') ▾</button>';
  }

  function avatarHtml(m) {
    var ini = m.initials ? m.initials.slice(0, 2).toUpperCase()
      : ((m.fullName || m.username || '?').trim().split(/\s+/).map(function (w) { return w[0]; }).filter(Boolean).slice(0, 2).join('')).toUpperCase();
    var a = m.avatar || m.avatarUrl;
    if (a && /^https:\/\//.test(a)) {
      var src = /\.(png|jpe?g|gif|webp)(\?|$)/i.test(a) ? a : a.replace(/\/$/, '') + '/50.png';
      return '<img class="my-av" src="' + esc(src) + '" alt="' + esc(ini) + '">';
    }
    return '<span class="my-av">' + esc(ini) + '</span>';
  }

  function personRow(cl, label, av, count, member, extra) {
    var b = function (kind, text, title) {
      return '<button class="my-act" role="menuitem" data-action="' + kind + '" data-cl="' + esc(cl.id) + '" data-member="' + esc(member) + '" title="' + title + '">' + text + '</button>';
    };
    return '<div class="my-row' + (extra || '') + '">' + av + '<span class="my-name">' + label + '</span><span class="my-n">' + count + '</span>' +
      b('mykid', '☰ Checklist', 'One card “Epic / Checklist” with these items (added to the card if it exists)') +
      b('mysep', '▤ Each', 'A separate TO DO card for every item') + '</div>';
  }

  // A row of a job: waiting, a progress bar while the cards are made, then "✓ n added".
  function jobRow(j) {
    var what = j.kind === 'mykid' ? '☰' : '▤';
    var right;
    if (j.state === 'wait') right = '<span class="my-prog wait"><span></span></span><span class="my-pn">Waiting…</span>';
    else if (j.state === 'run') right = '<span class="my-prog"><span style="width:' + pct(j) + '%"></span></span><span class="my-pn">' + what + ' ' + j.n + ' / ' + j.total + '</span>';
    else if (j.state === 'ok') right = '<span class="my-ok">✓ ' + what + ' ' + (j.total === 1 ? '1 item' : j.total + ' items') + ' added</span>';
    else right = '<span class="my-pn">Failed</span>';
    return '<div class="my-row job' + (j.member === '*' ? ' all' : '') + '" data-job="' + j.id + '">' + j.av + '<span class="my-name">' + j.label + '</span>' + right + '</div>';
  }

  // The menu stays open while cards are made, so cards for several people can be started one after another
  // without reopening it; it closes with ×, Esc or a click anywhere else.
  // Rows keep the order they had when the menu was opened (ui.order): a person whose cards are being made, or
  // are done, stays in the same place — the list is not re-sorted. People who show up later go to the end.
  function myMenuHtml(cl) {
    if (ui.menu !== cl.id) return '';
    var people = peopleOf(cl);
    var jobs = ui.jobs.filter(function (j) { return j.clId === cl.id; });
    var allJob = jobs.filter(function (j) { return j.member === '*' && activeJob(j); })[0];
    var meId = data.me && data.me.id, total = 0, byId = {};
    people.forEach(function (p) { total += p.count; byId[p.member.id] = p; });
    var order = (ui.order || []).slice();
    var add = function (id) { if (order.indexOf(id) === -1) order.splice(order.indexOf('*') === -1 ? order.length : order.indexOf('*'), 0, id); };
    people.forEach(function (p) { add(p.member.id); });
    jobs.forEach(function (j) { if (j.member !== '*') add(j.member); });
    if (order.indexOf('*') === -1 && (people.length > 1 || jobs.some(function (j) { return j.member === '*'; }))) order.push('*');
    ui.order = order;
    // The job to show for a row: the running/waiting one, else the latest finished one.
    var jobFor = function (id) {
      var mine = jobs.filter(function (j) { return j.member === id; });
      return mine.filter(activeJob)[0] || mine[mine.length - 1] || null;
    };
    var rows = order.map(function (id) {
      var j = jobFor(id);
      if (id === '*') {
        if (j && (activeJob(j) || people.length <= 1)) return jobRow(j);
        return people.length > 1 ? personRow(cl, '<b>Everyone</b>', '<span class="my-av all">∗</span>', total, '*', ' all') : (j ? jobRow(j) : '');
      }
      var p = byId[id];
      if (j && (activeJob(j) || !p)) return jobRow(j);
      if (!p) return '';
      var nm = id === meId ? 'Me' : esc(p.member.fullName || p.member.username || 'Unknown');
      if (allJob) return '<div class="my-row">' + avatarHtml(p.member) + '<span class="my-name">' + nm + '</span><span class="my-pn">With everyone…</span></div>';
      return personRow(cl, nm, avatarHtml(p.member), p.count, id);
    }).join('');
    if (!rows) rows = '<div class="my-empty">Every open item has a card ✓</div>';
    var head = cl.id === ALL
      ? 'Open items without a card in this epic · ' + plural(pendingChecklists('*').length, 'checklist')
      : 'Open items without a card in “' + esc(Core.withPriority(cl.name, 0)) + '”';
    var foot = cl.id === ALL && people.length ? '<div class="my-foot">☰ Checklist: a card for every checklist, for each person · ▤ Each: a card for every item</div>' : '';
    return '<div class="my-menu' + (cl.id === ALL ? ' all-menu' : '') + '" role="menu">' +
      '<div class="my-menu-head">' + head +
      '<button class="my-x" data-action="myclose" aria-label="Close" title="Close">×</button></div>' + rows + titleEpicHtml(cl) + (OPT.labelsInMenu ? labelsMenuHtml() : '') + foot + '</div>';
  }

  // The epic's labels for new cards, in the "＋ Cards" menus (option labelsInMenu)
  function labelsMenuHtml() {
    var labs = labelsHtml(data);
    return labs ? '<div class="my-labs"><span class="my-labs-t">Labels for new cards</span>' + labs + '</div>' : '';
  }
  // "Epic name in titles": one checkbox per epic, shown in every "＋ Cards" menu, with the name a new card gets.
  function titleEpicHtml(cl) {
    var d = data, on = !!d.titleEpic;
    var lists = cl.id === ALL ? d.checklists : [cl], eg = null;
    lists.some(function (c) {
      var it = c.checkItems.filter(function (i) { return i.state !== 'complete'; })[0];
      if (it) eg = Todo.newCardName(d, { name: Core.withPriority(it.name, 0).replace(/\s*@\S+/g, '').trim() }, c);
      return !!it;
    });
    return '<button type="button" class="tt-ck' + (on ? ' on' : '') + '" data-action="titleepic" role="menuitemcheckbox" aria-checked="' + on + '"' +
      ' title="' + (on ? 'New cards end with “/ epic name”. Click to leave it out.' : 'Click to end new cards’ titles with “/ epic name”.') + '">' +
      '<span class="tt-box" aria-hidden="true">' + (on ? '✓' : '') + '</span><span class="tt-t">Epic name in titles</span>' +
      (eg ? '<span class="tt-eg">' + esc(eg) + '</span>' : '') + '</button>';
  }

  // ---- "＋ All cards": the same menu for the whole epic (every checklist at once) ----
  // ☰ Checklist makes a card per checklist for each person (as if "＋ Cards → ☰ Checklist" was pressed on
  // every checklist); ▤ Each makes a card per item. Items that already have a card are skipped.
  var ALL = 'ALL';
  var allCl = { id: ALL, name: '', checkItems: [] };
  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }

  // The checklists with open items without a card (for one person, or for anyone with '*').
  function pendingChecklists(member) {
    return data.checklists.filter(function (cl) {
      return Todo.pendingInChecklist(data, cl).some(function (j) { return member === '*' || j.memberId === member; });
    });
  }

  // People with items to add: in one checklist, or summed over the whole epic (me first, then by name).
  function peopleOf(cl) {
    if (cl.id !== ALL) return Todo.pendingPeople(data, cl);
    var by = {}, list = [];
    data.checklists.forEach(function (c) {
      Todo.pendingPeople(data, c).forEach(function (p) {
        if (!by[p.member.id]) { by[p.member.id] = { member: p.member, count: 0 }; list.push(by[p.member.id]); }
        by[p.member.id].count += p.count;
      });
    });
    var meId = data.me && data.me.id;
    var name = function (p) { return (p.member.fullName || p.member.username || '').toLowerCase(); };
    return list.sort(function (a, b) {
      if (a.member.id === meId) return -1;
      if (b.member.id === meId) return 1;
      return name(a) < name(b) ? -1 : name(a) > name(b) ? 1 : 0;
    });
  }

  function allCardsHtml() {
    if (data.checklists.length < 2) return '';
    var act = ui.jobs.filter(function (j) { return j.clId === ALL && activeJob(j); });
    var attrs = ' data-action="mymenu" data-cl="' + ALL + '" aria-expanded="' + (ui.menu === ALL) + '"';
    if (act.length) {
      var run = act.filter(function (j) { return j.state === 'run'; })[0];
      return '<button class="all-btn"' + attrs + ' title="Creating cards">Creating… <span class="my-bprog"><span style="width:' + (run ? pct(run) : 0) + '%"></span></span></button>';
    }
    var n = 0;
    data.checklists.forEach(function (cl) { n += Todo.pendingInChecklist(data, cl).length; });
    if (!n) return '<button class="all-btn off" disabled title="Every open item already has a card">＋ All cards</button>';
    return '<button class="all-btn"' + attrs + ' title="Create TO DO cards for the open items of every checklist">＋ All cards (' + n + ') ▾</button>';
  }

  // Runs a menu choice over every checklist, one after another, with one progress bar for all of them.
  function addAll(kind, member, tell) {
    var cls = pendingChecklists(member);
    var counts = cls.map(function (cl) {
      return Todo.pendingInChecklist(data, cl).filter(function (j) { return member === '*' || j.memberId === member; }).length;
    });
    var grand = counts.reduce(function (a, b) { return a + b; }, 0), base = 0;
    tell(0, grand);
    return cls.reduce(function (p, cl, i) {
      return p.then(function () {
        var step = function (n) { tell(Math.min(base + n, grand), grand); };
        var f = kind === 'mykid' ? Todo.addChecklistCards : Todo.addSeparateCards;
        return Promise.resolve(f(t, data, cl.id, member, step)).then(function () { base += counts[i]; tell(base, grand); });
      });
    }, Promise.resolve());
  }

  function closeMenu() {
    if (!ui.menu) return;
    ui.menu = null;
    ui.jobs = ui.jobs.filter(activeJob);
    render();
  }

  // Jobs from the menu run one after another (each rewrites the epic's Teamload data).
  var jobSeq = 0, pumping = false;
  function queueJob(kind, clId, member) {
    var cl = clId === ALL ? allCl : data.checklists.filter(function (x) { return x.id === clId; })[0];
    if (!cl) return;
    var label, av;
    if (member === '*') { label = '<b>Everyone</b>'; av = '<span class="my-av all">∗</span>'; }
    else {
      var m = (data.board.members || []).filter(function (x) { return x.id === member; })[0] || { id: member };
      label = data.me && member === data.me.id ? 'Me' : esc(m.fullName || m.username || 'Unknown');
      av = avatarHtml(m);
    }
    ui.jobs.push({ id: ++jobSeq, kind: kind, clId: clId, member: member, label: label, av: av, state: 'wait', n: 0, total: 0 });
    ui.busy['my:' + clId] = 1;
    render();
    pump();
  }

  function pump() {
    if (pumping) return;
    var j = ui.jobs.filter(function (x) { return x.state === 'wait'; })[0];
    if (!j) {
      Object.keys(ui.busy).forEach(function (k) { if (k.indexOf('my:') === 0) delete ui.busy[k]; });
      run(Promise.resolve()).then(render);
      return;
    }
    pumping = true;
    j.state = 'run';
    render();
    var tell = function (n, total) { j.n = n; j.total = total; render(); };
    var p = j.clId === ALL ? addAll(j.kind, j.member, tell)
      : j.kind === 'mykid' ? Todo.addChecklistCards(t, data, j.clId, j.member, tell) : Todo.addSeparateCards(t, data, j.clId, j.member, tell);
    Promise.resolve(p).then(function () {
      j.state = 'ok'; j.n = j.total;
    }, function (e) {
      j.state = 'err';
      ui.error = (e && e.message) || String(e);
    }).then(function () {
      pumping = false;
      pump();
    });
  }

  // Priority of a whole checklist (a task of the epic): the emoji at the start of the checklist name.
  function clPrioHtml(cl) {
    return prioBtn('clprio', 'data-cl="' + esc(cl.id) + '"', Core.parsePriority(cl.name));
  }

  // The priority as a narrow button (the emoji, or — when none); a click opens the list below it (js/dropdown.js).
  function prioBtn(action, attr, level) {
    var p = Core.byLevel(level);
    return '<button type="button" class="pbtn' + (action === 'clprio' ? ' cl-prio' : '') + '" data-action="' + action + '" ' + attr +
      ' data-level="' + (level || 0) + '" title="Priority: ' + (p ? p.short + ' · ' + p.title : 'none') + '">' +
      (p ? (p.level === 5 ? '<span class="ns">↪&#xFE0E;</span>' : p.emoji) : '—') + '<span class="pcv">▾</span></button>';   // NS: a quiet grey arrow, not the blue emoji square
  }
  function prioMenu(el) {
    var cur = Number(el.getAttribute('data-level')) || 0;
    var isCl = el.getAttribute('data-action') === 'clprio';
    var id = el.getAttribute(isCl ? 'data-cl' : 'data-item');
    var opts = [{ level: 0, text: '—  No priority' }].concat(Core.PRIORITIES.map(function (p) {
      return { level: p.level, text: p.emoji + '  ' + p.short + ' · ' + p.title };
    }));
    return EpicDropdown.open(el, { title: 'Priority', resize: resize, items: opts.map(function (o) {
      return { text: o.text, checked: o.level === cur, onPick: function () {
        if (o.level !== cur) background((isCl ? 'clprio:' : 'prio:') + id, isCl ? setChecklistPriority(id, o.level) : setPriority(id, o.level));
      } };
    }) });
  }

  function setChecklistPriority(clId, level) {
    var cl = data.checklists.filter(function (x) { return x.id === clId; })[0];
    if (!cl) return Promise.resolve();
    var name = Core.withPriority(cl.name, level);
    // The cards made from this checklist follow: their name, the checklist inside and the description line
    // (Todo.checklistPriorityOps; only the emoji changes).
    var ops = [{ method: 'PUT', path: '/checklists/' + clId, params: { name: name } }]
      .concat(Todo.checklistPriorityOps(data, cl, level));
    expect('clprio:' + clId, function (d) {
      var c = d.checklists.filter(function (x) { return x.id === clId; })[0];
      if (!c) return true;
      var had = Core.parsePriority(c.name) === level;
      c.name = Core.withPriority(c.name, level);
      return had;
    });
    render();
    return runOps(ops);
  }

  function checklistHtml(cl) {
    var total = cl.checkItems.length;
    var done = cl.checkItems.filter(function (i) { return i.state === 'complete'; }).length;
    var rows;
    if (OPT.foldDone && !ui.hideDone) {
      var openIt = cl.checkItems.filter(function (i) { return i.state !== 'complete'; });
      var doneIt = cl.checkItems.filter(function (i) { return i.state === 'complete'; });
      var showD = !!ui.showDone[cl.id];
      rows = openIt.map(itemHtml).join('') + (doneIt.length && !ui.mine ?
        '<li class="done-row" data-key="dr-' + esc(cl.id) + '"><button type="button" class="link done-tg" data-action="showdone" data-cl="' + esc(cl.id) + '" aria-expanded="' + showD + '">' +
        '✓ ' + doneIt.length + ' done <span class="dchev">' + (showD ? '▾' : '▸') + '</span></button></li>' + (showD ? doneIt.map(itemHtml).join('') : '') : '');
    } else rows = rowsHtml(cl, cl.checkItems);
    if (!rows && (ui.mine || ui.hideDone)) return '';
    var pct = total ? Math.round(done / total * 100) : 0;
    return '<section class="cl" data-cl="' + esc(cl.id) + '"><div class="cl-head">' +
      clPrioHtml(cl) +
      '<button class="cl-name" data-action="fold" data-cl="' + esc(cl.id) + '" title="Fold / unfold this checklist">' +
        '<span class="cl-chev">▾</span>' + esc(Core.withPriority(cl.name, 0)) + '<span class="cl-mini">' + done + '/' + total + '</span></button>' +
      '<span class="cl-actions">' +
      '<button class="link" data-action="sort" data-cl="' + esc(cl.id) + '" title="Sort items: P1 → P4, no priority, then NS">' + (OPT.hoverTools ? '↕' : '↕ Sort by priority') + '</button>' +
      myCardsHtml(cl) +
      '</span>' +
      // The header is one line (the count next to the name); the progress is a thin line along its bottom edge.
      '<span class="cl-line" role="progressbar" aria-label="Done" aria-valuemin="0" aria-valuemax="' + total + '" aria-valuenow="' + done + '">' +
      '<span style="width:' + pct + '%"></span></span>' +
      '</div>' + myMenuHtml(cl) + '<ul>' + rows + addingHtml(cl) + (ui.mine ? '' : addRowHtml(cl)) + '</ul></section>';
  }

  // ---- Tasks with steps ("Task: - step" items drawn as one task, its steps under it) ----
  function rowsHtml(cl, items) {
    if (OPT.steps === 'off') return items.map(function (i) { return itemHtml(i); }).join('');
    var seen = {}, out = '';
    items.forEach(function (it) {
      var sp = splitStep(it.name);
      if (!sp) { out += itemHtml(it) + (ui.stepify === it.id ? addStepRowHtml(cl, Core.cleanTitle(it.name), true) : ''); return; }
      if (seen[sp.parent]) return;
      seen[sp.parent] = 1;
      out += groupHtml(cl, sp.parent, items.filter(function (i) { var s2 = splitStep(i.name); return s2 && s2.parent === sp.parent; }));
    });
    return out;
  }
  function groupHtml(cl, parent, steps) {
    var key = cl.id + '|' + parent, look = OPT.steps;
    var n = steps.length, done = steps.filter(function (i) { return i.state === 'complete'; }).length, all = done === n;
    var open = ui.groupOpen[key] != null ? ui.groupOpen[key] : look !== 'accordion';
    var rowsIn = steps.map(function (i) { return itemHtml(i, splitStep(i.name).step); }).join('');
    if (!rowsIn && (ui.mine || ui.hideDone)) return '';
    // people on the open steps, for the folded task (accordion)
    var who = [];
    steps.forEach(function (i) { if (i.state !== 'complete') Core.allAssignees(i, data.board.members, data.alive).forEach(function (a) { if (who.indexOf(a.username) === -1) who.push(a.username); }); });
    var title = ui.editGroup === key
      ? '<div class="edit"><textarea class="edit-in" rows="1" aria-label="Task name">' + esc(ui.editText) + '</textarea>' +
        '<div class="edit-bar"><button type="button" class="my-btn save" data-action="editsave">Save</button><button type="button" class="link" data-action="editcancel">Cancel</button>' +
        '<span class="edit-hint">Renames the task in all its steps</span></div></div>'
      : '<span class="grp-t" data-action="grpedit" data-g="' + esc(key) + '" title="Click to rename the task (all its steps)">' + esc(parent) + '</span>';
    var head = '<li class="grp' + (all ? ' done' : '') + (open ? ' open' : '') + '" data-key="g-' + esc(key) + '">' +
      '<button type="button" class="grp-tg" data-action="grptoggle" data-g="' + esc(key) + '" aria-expanded="' + open + '" title="' + (open ? 'Fold the steps' : 'Show the steps') + '">' +
      (look === 'tree' ? (open ? '−' : '+') : (open ? '▾' : '▸')) + '</button>' +
      '<span class="grp-ic">' + (all ? '✓' : '') + '</span>' + title +
      (ui.editGroup === key ? '' : '<span class="grp-prog' + (all ? ' all' : '') + '">' + done + '/' + n + '</span>' +
        (!open && who.length ? '<span class="grp-who">' + who.map(function (u) { return '@' + esc(u); }).join(' ') + '</span>' : '')) + '</li>';
    if (!open) return head;
    return head + rowsIn + addingHtml(cl, parent) + (ui.mine ? '' : addStepRowHtml(cl, parent, false));
  }
  // "＋ Add a step" under a task (or, for "＋ Step" on a plain item, the box for its first step)
  function addStepRowHtml(cl, parent, first) {
    if (ui.adding === cl.id && ui.addParent === parent) {
      return '<li class="add-row step open" data-key="as-' + esc(cl.id + '|' + parent) + '"><div class="edit">' +
        '<textarea class="add-in" rows="1" placeholder="' + (first ? 'First step… (the item becomes a task with steps)' : 'Add a step… (@name to tag someone)') + '" aria-label="New step">' + esc(ui.addText) + '</textarea>' +
        '<div class="edit-bar"><button type="button" class="my-btn save" data-action="addsave">Add</button>' +
        '<button type="button" class="link" data-action="addcancel">Cancel</button><span class="edit-hint">Enter to add · Esc to close</span></div></div></li>';
    }
    if (first) return '';
    return '<li class="add-row step" data-key="as-' + esc(cl.id + '|' + parent) + '"><button type="button" class="link add-btn" data-action="stepadd" data-cl="' + esc(cl.id) + '" data-g="' + esc(parent) + '">＋ Add a step</button></li>';
  }

  // "＋ Add an item" at the end of a checklist; a click turns it into a text box (Enter adds and keeps it open)
  function addRowHtml(cl) {
    if (ui.adding !== cl.id || ui.addParent) {
      return '<li class="add-row" data-key="add-' + esc(cl.id) + '"><button type="button" class="link add-btn" data-action="addopen" data-cl="' + esc(cl.id) + '">＋ Add an item</button></li>';
    }
    return '<li class="add-row open" data-key="add-' + esc(cl.id) + '"><div class="edit">' +
      '<textarea class="add-in" rows="1" data-cl="' + esc(cl.id) + '" placeholder="Add an item… (@name to tag someone)" aria-label="New item">' + esc(ui.addText) + '</textarea>' +
      '<div class="edit-bar"><button type="button" class="my-btn save" data-action="addsave" data-cl="' + esc(cl.id) + '">Add</button>' +
      '<button type="button" class="link" data-action="addcancel">Cancel</button><span class="edit-hint">Enter to add · Esc to close</span></div></div></li>';
  }

  // The epic's labels: which of them new TO DO cards get (click to switch one off or on).
  // The epic's labels for new cards: the caption sits on the toolbar's line (left of the buttons, to save a line),
  // the labels themselves on the next line.
  function labelsHtml(d) {
    var labels = (d.card && d.card.labels) || [];
    if (!labels.length) return '';
    var on = Core.cardLabelIds(labels, d.labelsOff);
    return '<div class="lab-row">' + labels.map(function (l) {
      var c = Core.labelColors(l.color), isOn = on.indexOf(l.id) !== -1;
      return '<button type="button" class="lab-chip' + (isOn ? '' : ' off') + '" data-action="label" data-id="' + esc(l.id) + '"' +
        (isOn ? ' style="background:' + c[0] + ';color:' + c[1] + '"' : '') +
        ' title="' + (isOn ? 'New cards get this label. Click to switch it off.' : 'New cards don\'t get this label. Click to switch it on.') + '">' +
        (isOn ? '✓ ' : '') + esc(l.name || l.color || 'Label') + '</button>';
    }).join('') + '</div>';
  }

  function render() {
    if (!data) return;
    addsDone();
    var d = data;
    var openP1 = 0;
    d.checklists.forEach(function (cl) {
      cl.checkItems.forEach(function (i) { if (i.state !== 'complete' && Core.parsePriority(i.name) === 1) openP1++; });
    });
    // In the wide window each checklist's header stays at the top while its items scroll past (the toolbar scrolls
    // away: Trello's window above already shows the epic's name).
    var labs = OPT.labelsInMenu ? '' : labelsHtml(d);
    var html = '<div class="tb-wrap"><div class="toolbar">' +
      (labs ? '<span class="lab-cap">Labels for new cards:</span>' : '<span class="spacer"></span>') +
      (OPT.autoRefresh ? '' : '<button class="icon" data-action="refresh" title="Refresh">⟳</button>') +
      // Settings (board-wide, changed rarely): Power-Ups → Teamload → Settings, ⚙ in the board's story points bar, and
      // the "Open settings" link below while TO DO isn't chosen. No ⚙ here.

      (WIDE ? '' : '<button class="icon" data-action="wide" title="Open wide, in a window over the board">⤢</button>') + allCardsHtml() + '</div>' + myMenuHtml(allCl) + '</div>' + labs;
    if (ui.error) html += '<div class="error">' + esc(ui.error) + '</div>';

    if (Todo.todoListError(d)) {
      html += '<div class="notice">Choose the list for TO DO cards. ' +
        '<button class="link" data-action="settings">Open settings</button></div>';
    }
    var body = d.checklists.map(checklistHtml).join('');
    html += body || '<div class="muted">No items match the filter.</div>';
    // Only what changed is redrawn (js/morph.js): no flicker, hover and focus stay.
    // A text box with the cursor in it keeps it through the redraw (an item saved in the background redraws the list).
    var ae = document.activeElement, keep = ae && ae.matches && ae.matches('textarea.edit-in, textarea.add-in') ? { cls: ae.classList.contains('edit-in') ? 'edit' : 'add', a: ae.selectionStart, b: ae.selectionEnd } : null;
    root.style.minHeight = '';
    if (window.EpicMorph) EpicMorph.morph(root, html); else root.innerHTML = html;
    // An open drop-down stays open while its button is still on the page.
    if (window.EpicDropdown && EpicDropdown.isOpen() && !EpicDropdown.anchorAlive()) EpicDropdown.close();
    loneGhosts();
    placeActs();
    narrowPills();
    fit();
    // A text box that was just opened (or an item just added) gets the cursor, at the end of its text.
    root.querySelectorAll('textarea.edit-in, textarea.add-in').forEach(function (bx) {
      var want = bx.classList.contains('edit-in') ? ui.editText : ui.addText;
      if (bx.value !== want) bx.value = want;   // a typed-in box keeps its own value: set it to ours
      grow(bx);
    });
    if (keep && !ui.focus) {
      var kb = root.querySelector(keep.cls === 'edit' ? 'textarea.edit-in' : 'textarea.add-in');
      if (kb && document.activeElement !== kb) { kb.focus({ preventScroll: true }); try { kb.setSelectionRange(keep.a, keep.b); } catch (e) {} }
    }
    if (ui.focus === 'del') { var dy = root.querySelector('.del-yes'); if (dy) dy.focus({ preventScroll: true }); ui.focus = null; }
    if (ui.focus) {
      var box = root.querySelector(ui.focus === 'edit' ? 'textarea.edit-in' : 'textarea.add-in');
      if (box) { box.focus({ preventScroll: false }); box.setSelectionRange(box.value.length, box.value.length); }
      ui.focus = null;
    }
    roomForMenu();
    stickyTop();
    resize();
  }

  function stickyTop() {}

  // The "＋ Cards" menus float over the items (nothing below them moves): the page is made tall enough
  // for an open menu near the bottom.
  function roomForMenu() {
    var m = root.querySelector('.my-menu');
    if (!m) return;
    var need = Math.ceil(m.getBoundingClientRect().bottom - root.getBoundingClientRect().top) + 8;
    if (need > root.getBoundingClientRect().height) root.style.minHeight = need + 'px';
  }

  // ---- Folding checklists so the whole epic fits ----
  // Trello caps a card-back section at 1500 px and the rest is cut off (no scroll). When the epic is taller,
  // checklists fold to their header: first those with nothing left to do, then those with nothing left to
  // hand out, then from the bottom. A click on a checklist's name folds or opens it; what was opened by hand
  // stays open (the oldest of those folds again only if they don't fit together). Choices last for the page.
  // In the wide window (t.modal, ?wide=1) the page scrolls, so nothing folds there.
  var MAX_H = WIDE ? Infinity : 1480;
  ui.opened = [];   // checklist ids opened by hand, oldest first
  ui.closed = {};   // checklist ids folded by hand
  function height() { return Math.ceil(root.getBoundingClientRect().height) + 12; }
  // "＋ Me" that wrapped onto a line of its own would leave an empty line under the item (it's invisible until hover):
  // mark it, and CSS takes it out of the layout until the row is hovered.
  function loneGhosts() {
    if (OPT.rowMode !== 'now') return;
    var gs = [].slice.call(root.querySelectorAll('.chip.ghost'));
    gs.forEach(function (g) { g.classList.remove('lone'); });
    gs.forEach(function (g) {
      var prev = g.previousElementSibling || g.closest('.body').querySelector('.title');
      if (prev && g.getBoundingClientRect().top > prev.getBoundingClientRect().top + 6) g.classList.add('lone');
    });
  }
  // The height of an item's row, kept for its "Delete …?" question so the list doesn't jump.
  function measureDel(itemId) {
    var li = root.querySelector('li.item[data-key="it-' + itemId + '"]');
    ui.delH = li ? { id: itemId, h: Math.round(li.getBoundingClientRect().height) } : null;
  }
  // Pills too short for "+ To do" show only the "+" (the Trello-styled plusMode looks).
  function narrowPills() {
    if (OPT.rowMode !== 'plus') return;
    [].slice.call(root.querySelectorAll('.chip.add.plus')).forEach(function (c) {
      var tl = c.querySelector('.tl-t');
      c.classList.toggle('tl-narrow', !!tl && c.clientWidth < 74);
    });
  }
  // 'float': the icon plate goes on the highest line of the row whose right end has no person under it (the
  // item's text may be covered, people never: they stay clickable). Measured after every drawing and on resize,
  // never on hover, so nothing moves when the mouse comes. A row with people up to the right edge on every
  // line gets a strip of its own under them (class acts-below) and the plate sits there.
  function placeActs() {
    if (OPT.barPlace !== 'float' || (OPT.rowMode !== 'bar' && OPT.rowMode !== 'plus')) return;
    [].slice.call(root.querySelectorAll('.cl ul .item')).forEach(function (li) {
      [].slice.call(li.querySelectorAll('.acts-br')).forEach(function (br) { br.parentNode.removeChild(br); });
      placeOne(li, true);
    });
  }
  function placeOne(li, mayBreak) {
    var acts = li.querySelector(':scope > .row-acts');
    li.classList.remove('acts-below', 'acts-compact');
    if (!acts) return;
    var lr = li.getBoundingClientRect(), ar = acts.getBoundingClientRect();
    var els = [].slice.call(li.querySelectorAll('.chips > *:not(.acts-br)'));
    var people = els.map(function (el) { return el.getBoundingClientRect(); });
    var title = li.querySelector('.title'), tr = title ? title.getBoundingClientRect() : null;
    var tops = people.map(function (r) { return r.top; });
    if (tr) tops.push(tr.top);
    tops = tops.map(Math.round).sort(function (a, b) { return a - b; }).filter(function (v, i, a) { return !i || v - a[i - 1] > 4; });
    var free = function (left, right, y0) {   // no person under [left, right] × [y0, y0 + plate height] (3 px of edge may touch)
      return !people.some(function (r) { return r.bottom > y0 + 3 && r.top < y0 + ar.height - 3 && r.right > left - 6 && r.left < right; });
    };
    var right = ar.right, spot = null, i;
    // 0. Like Trello's own checklist items: in the middle of the row's height, if no one is there.
    var mid = lr.top + (lr.height - ar.height) / 2;
    if (free(right - ar.width, right, mid)) spot = mid;
    // 1. The whole plate on the right, on the highest line with no one under it (text may be under it).
    for (i = 0; i < tops.length && spot === null; i++) if (free(right - ar.width, right, tops[i] - 2)) spot = tops[i] - 2;
    // 2. No line is free on the right: the first person in the plate's way goes to a new line (when drawn, not on
    //    hover, so nothing moves under the mouse), and the plate takes the end of the line they left.
    if (spot === null && mayBreak) {
      var hit = null;
      els.forEach(function (el, k) {
        var r = people[k];
        if (r.right > right - ar.width - 6 && (!hit || r.top < hit.r.top - 4 || (Math.abs(r.top - hit.r.top) <= 4 && r.left < hit.r.left))) hit = { el: el, r: r };
      });
      if (hit) {
        var br = document.createElement('span');
        br.className = 'acts-br'; br.setAttribute('aria-hidden', 'true');
        hit.el.parentNode.insertBefore(br, hit.el);
        return placeOne(li, false);
      }
    }
    // 3. Only "⋯" (its menu has the same actions), wherever 28 px on the right are free.
    if (spot === null) {
      for (i = 0; i < tops.length && spot === null; i++) if (free(right - 30, right, tops[i] - 2)) spot = tops[i] - 2;
      if (spot !== null) li.classList.add('acts-compact');
    }
    // 4. Nothing free at all: a strip under the people.
    if (spot === null) {
      li.classList.add('acts-below');
      spot = Math.max.apply(null, people.map(function (r) { return r.bottom; }).concat([lr.top])) + 2;
    }
    li.style.setProperty('--acts-top', Math.max(2, Math.round(spot - lr.top)) + 'px');
  }
  window.addEventListener('resize', function () { if (root.firstChild) { loneGhosts(); placeActs(); } });
  // Widths change after the first drawing too (the font arriving, the frame being sized): place the plates again.
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { if (root.firstChild) placeActs(); });
  if (window.ResizeObserver) {
    var lastW = 0;
    new ResizeObserver(function () { var w = root.clientWidth; if (w !== lastW) { lastW = w; if (root.firstChild) placeActs(); } }).observe(root);
  }
  // The wide window going away (its ×, Esc, a click beside it) closes the epic too. The opener's modal callback does
  // the same; this is the backup for a Trello that doesn't call it (callbacks of modals opened from a card's section).
  if (WIDE) window.addEventListener('pagehide', function () { try { t.hideCard(); } catch (e) { /* not in this Trello */ } });

  // ---- The wide window's height ----
  // Trello puts its window 48 px from the top of the page, with a 32 px title bar; we leave GAP px under it.
  var WIDE_TOP = 80, GAP = 24;
  function toolbars() {   // the browser's toolbars (outerHeight − the page's height) learned for this window size
    try { return +(JSON.parse(localStorage.getItem('tl-toolbars') || '{}')[window.outerHeight] || 0); } catch (e) { return 0; }
  }
  function wideHeight() {
    var oh = window.outerHeight || (window.screen && window.screen.availHeight) || 900;
    return Math.max(420, oh - toolbars() - WIDE_TOP - GAP);
  }
  // In the wide window: see how much of it falls below the page (the toolbars we didn't know about) and shrink by that.
  // A frame from another site only sees itself, but IntersectionObserver clips it to the top page's viewport.
  function fitWideWindow() {
    if (!WIDE || !window.IntersectionObserver) return;
    var probe = document.createElement('div');   // exactly the frame's area
    probe.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;pointer-events:none;visibility:hidden';
    document.body.appendChild(probe);
    var io = new IntersectionObserver(function (es) {
      io.disconnect(); probe.remove();
      var e = es[0], cut = Math.round(e.boundingClientRect.height - e.intersectionRect.height);
      if (!e.intersectionRect.height || cut <= 2) return;
      try {
        var m = JSON.parse(localStorage.getItem('tl-toolbars') || '{}');
        m[window.outerHeight] = toolbars() + cut + GAP; localStorage.setItem('tl-toolbars', JSON.stringify(m));
      } catch (err) {}
      var box = document.createElement('div');
      box.style.cssText = 'position:absolute;left:0;top:0;width:1px;height:' + Math.max(300, window.innerHeight - cut - GAP) + 'px';
      document.body.appendChild(box);
      t.sizeTo(box).catch(function () {}).then(function () { box.remove(); });
    });
    io.observe(probe);
  }
  setTimeout(fitWideWindow, 300);
  function fit() {
    var secs = [].slice.call(root.querySelectorAll('section.cl'));
    var byId = {};
    secs.forEach(function (el) { byId[el.getAttribute('data-cl')] = el; el.classList.toggle('folded', !!ui.closed[el.getAttribute('data-cl')]); });
    if (OPT.foldDone) data.checklists.forEach(function (cl) {   // a checklist with everything done folds, until opened by hand
      if (byId[cl.id] && cl.checkItems.length && cl.checkItems.every(function (i) { return i.state === 'complete'; }) &&
          ui.opened.indexOf(cl.id) === -1 && ui.menu !== cl.id) byId[cl.id].classList.add('folded');
    });
    var auto = 0;
    if (height() > MAX_H) {
      var info = data.checklists.map(function (cl, i) {
        var open = cl.checkItems.filter(function (it) { return it.state !== 'complete'; }).length;
        return { id: cl.id, i: i, rank: !open ? 0 : !Todo.pendingInChecklist(data, cl).length ? 1 : 2 };
      }).filter(function (x) { return byId[x.id] && !ui.closed[x.id] && ui.opened.indexOf(x.id) === -1 && ui.menu !== x.id; });
      info.sort(function (a, b) { return a.rank - b.rank || b.i - a.i; });
      for (var k = 0; k < info.length && height() > MAX_H; k++) { byId[info[k].id].classList.add('folded'); auto++; }
      // Still too tall with everything else folded: fold the oldest checklists opened by hand.
      for (var j = 0; j < ui.opened.length - 1 && height() > MAX_H; j++) {
        if (byId[ui.opened[j]] && ui.menu !== ui.opened[j]) { byId[ui.opened[j]].classList.add('folded'); auto++; }
      }
    }
  }
  function toggleFold(id) {
    var el = root.querySelector('section.cl[data-cl="' + id + '"]');
    var folded = el && el.classList.contains('folded');
    ui.opened = ui.opened.filter(function (x) { return x !== id; });
    if (folded) { delete ui.closed[id]; ui.opened.push(id); } else { ui.closed[id] = 1; }
    render();
  }

  function renderAuth() {
    root.innerHTML = '<div class="auth"><p>To set priorities and add items to TO DO, ' +
      'connect Teamload to your Trello account. You only need to do this <b>once</b>.</p>' +
      '<button class="mod-primary" data-action="auth">Connect</button></div>';
    resize();
  }

  // Trello re-renders the section when Power-Up data changes, often right after our own refresh:
  // overlapping refreshes are merged into one more run after the current one.
  var refreshing = null;
  var refreshAgain = false;
  // Option autoRefresh: the list loads again when the mouse comes back to it, when the tab shows again and every minute
  // (at most every 15 s; the load is quiet: the page is morphed, nothing jumps).
  var lastLoad = Date.now();
  function autoRefresh() { if (OPT.autoRefresh && data && Date.now() - lastLoad > 15000 && document.visibilityState !== 'hidden') refresh(); }
  if (OPT.autoRefresh) {
    document.addEventListener('mouseenter', autoRefresh);
    document.addEventListener('visibilitychange', autoRefresh);
    setInterval(autoRefresh, 60000);
  }
  // Tests (and the preview page) load the list again through this, as the ⟳ button did.
  window.EpicSection = { refresh: function () { return refresh(); } };
  function refresh() {
    lastLoad = Date.now();
    // While changes are running here, Trello's re-renders wait: one load after the last change is enough.
    if (ui.inflight) { refreshAgain = true; return Promise.resolve(); }
    if (refreshing) { refreshAgain = true; return refreshing; }
    refreshing = doRefresh().then(function () {
      refreshing = null;
      if (refreshAgain) { refreshAgain = false; return refresh(); }
    });
    return refreshing;
  }

  function doRefresh() {
    return EpicAuth.isAuthorized(t).then(function (ok) {
      if (!ok) { data = null; renderAuth(); return; }
      return Todo.load(t).then(function (d) {
        applyPending(d);
        data = d;
        // Shown at once; then the epic and the cards are kept in step (new items into people's checklist cards,
        // priorities and dates into the cards, ticks both ways, see todo.js) and the section is drawn again
        // only if that changed something, so a list opened meanwhile stays open.
        render();
        var before = snapshot(d);
        // Repeating cards due in this epic's sprint, if its TO DO column is there (made earlier or by hand).
        if (window.EpicRepeat && d.sprint != null && d.todo) EpicRepeat.run(t, d.sprint, d.todo).catch(function () {});
        return Todo.sync(t, d).then(function () { if (data === d) { applyPending(d); if (snapshot(d) !== before) render(); } });
      });
    }).catch(handleError);
  }

  function snapshot(d) {
    try { return JSON.stringify([d.checklists, d.linked, d.kids, d.links, d.groups, d.todo, d.titleEpic, d.labelsOff]); } catch (e) { return String(Math.random()); }
  }

  function handleError(e) {
    if (e && e.isAuthError) { data = null; renderAuth(); return; }
    ui.error = (e && e.message) || String(e);
    if (data) render();
    else { root.innerHTML = '<div class="error">' + esc(ui.error) + '</div>'; resize(); }
  }

  function run(promise) {
    ui.error = null;
    return promise.then(refresh, function (e) { handleError(e); return refresh(); });
  }

  // ------------------------------------------------------------------ events

  root.addEventListener('click', function (e) {
    var el = e.target.closest('[data-action]');
    if (!el || el.tagName === 'SELECT' || el.type === 'checkbox') return;
    var a = el.getAttribute('data-action');
    // A mouse click leaves the toolbar button (⟳ ⚙ ⤢) focused, and Trello's CSS keeps it dark: let it go (the keyboard keeps it).
    if (e.detail && el.classList.contains('icon')) el.blur();
    if (a === 'auth') {
      EpicAuth.authorize(t).then(refresh).catch(handleError);
    } else if (a === 'refresh') {
      refresh();
    } else if (a === 'untag') {
      var ui1 = el.getAttribute('data-item'), uu = el.getAttribute('data-user');
      untagPerson(ui1, uu);
    } else if (a === 'rowmore') {
      var mI = el.getAttribute('data-item'), mEl = el;
      var mItems = [];
      if (el.getAttribute('data-me')) mItems.push({ text: 'Assign to me', onPick: function () { background('assign:' + mI, assignToMe(mI)); } });
      if (el.getAttribute('data-step')) mItems.push({ text: 'Split into steps', onPick: function () {
        var sf2 = Todo.findItem(data, mI);
        if (!sf2) return;
        ui.edit = null; ui.adding = sf2.checklist.id; ui.addParent = Core.cleanTitle(sf2.item.name); ui.stepify = sf2.item.id; ui.addText = ''; ui.focus = 'add'; render();
      } });
      mItems.push({ text: 'Tag people…', onPick: function () { setTimeout(function () { tagMenu(root.querySelector('[data-action=rowmore][data-item="' + mI + '"]') || mEl, mI); }, 0); } });
      mItems.push({ sep: true }, { text: 'Delete…', danger: true, onPick: function () { measureDel(mI); ui.confirmDel = mI; ui.focus = 'del'; render(); } });
      EpicDropdown.open(el, { title: 'Item', resize: resize, items: mItems });
    } else if (a === 'tagmenu') {
      tagMenu(el, el.getAttribute('data-item'));
    } else if (a === 'askdel') {
      measureDel(el.getAttribute('data-item')); ui.confirmDel = el.getAttribute('data-item'); ui.focus = 'del'; render();
    } else if (a === 'confdel') {
      deleteItem(el.getAttribute('data-item'));
    } else if (a === 'canceldel') {
      ui.confirmDel = null; render();
    } else if (a === 'edit') {
      if (window.getSelection && String(window.getSelection())) return;   // selecting text to copy is not a click to edit
      startEdit(el.getAttribute('data-item'));
    } else if (a === 'editsave') {
      finishEdit();
    } else if (a === 'editcancel') {
      ui.edit = null; ui.editGroup = null; render();
    } else if (a === 'addopen') {
      ui.edit = null; ui.adding = el.getAttribute('data-cl'); ui.addParent = null; ui.stepify = null; ui.addText = ''; ui.focus = 'add'; render();
    } else if (a === 'addsave') {
      submitAdd();
    } else if (a === 'addcancel') {
      closeAdd(); render();
    } else if (a === 'grptoggle') {
      var gk = el.getAttribute('data-g'); ui.groupOpen[gk] = el.getAttribute('aria-expanded') !== 'true'; render();
    } else if (a === 'grpedit') {
      var gk2 = el.getAttribute('data-g');
      ui.edit = null; ui.adding = null; ui.editGroup = gk2; ui.editText = gk2.slice(gk2.indexOf('|') + 1); ui.focus = 'edit'; render();
    } else if (a === 'stepadd') {
      ui.edit = null; ui.adding = el.getAttribute('data-cl'); ui.addParent = el.getAttribute('data-g'); ui.stepify = null; ui.addText = ''; ui.focus = 'add'; render();
    } else if (a === 'stepify') {
      var sf = Todo.findItem(data, el.getAttribute('data-item'));
      if (!sf) return;
      ui.edit = null; ui.adding = sf.checklist.id; ui.addParent = Core.cleanTitle(sf.item.name); ui.stepify = sf.item.id; ui.addText = ''; ui.focus = 'add'; render();
    } else if (a === 'showdone') {
      var sd = el.getAttribute('data-cl'); ui.showDone[sd] = !ui.showDone[sd]; render();
    } else if (a === 'settings') {
      t.popup({ title: 'Teamload — settings', url: './settings.html', height: 420, mouseEvent: e });
    } else if (a === 'open') {
      t.showCard(el.getAttribute('data-card'));
    } else if (a === 'todo') {
      // Read before render(): a redraw may reuse this button for something else.
      makeTodo(el.getAttribute('data-item'), el.getAttribute('data-member'));
    } else if (a === 'chipmenu') {
      var cI = el.getAttribute('data-item'), cM = el.getAttribute('data-member'), cU = el.getAttribute('data-user');
      var cF = Todo.findItem(data, cI), cTagged = cF && mentionsOf(cF.item.name).indexOf(cU) !== -1;
      EpicDropdown.open(el, { title: '@' + cU, resize: resize, items: [
        { text: 'Create TO DO card', onPick: function () { makeTodo(cI, cM); } }
      ].concat(cTagged ? [{ sep: true }, { text: 'Remove tag', danger: true, onPick: function () { untagPerson(cI, cU); } }] : []) });
    } else if (a === 'status') {
      var si = el.getAttribute('data-item'), sm = el.getAttribute('data-member');
      if (ui.menu) {
        // Close the "＋ Cards" menu first (the page shifts), then open the list under the chip where it is now.
        ui.menu = null; ui.jobs = ui.jobs.filter(activeJob); render();
        el = root.querySelector('[data-action=status][data-item="' + si + '"][data-member="' + sm + '"]');
        if (!el) return;
      }
      statusMenu(el, si, sm);
    } else if (a === 'assign') {
      var ak = el.getAttribute('data-item') + ':' + data.me.id;
      if (ui.busy[ak]) return;
      var aid = el.getAttribute('data-item');
      background('assign:' + aid, assignToMe(aid));
    } else if (a === 'prio' || a === 'clprio') {
      if (ui.menu) {
        // Close the "＋ Cards" menu first (the page shifts), then open the list where the button is now.
        var pa = a, pid = el.getAttribute(a === 'clprio' ? 'data-cl' : 'data-item');
        ui.menu = null; ui.jobs = ui.jobs.filter(activeJob); render();
        el = root.querySelector('[data-action="' + pa + '"][' + (pa === 'clprio' ? 'data-cl' : 'data-item') + '="' + pid + '"]');
        if (!el) return;
      }
      prioMenu(el);
    } else if (a === 'titleepic') {
      // Shown at once; only the epic's Power-Up data changes. Cards made before keep their names.
      var te = !data.titleEpic;
      expect('titleEpic', function (d) { var had = !!d.titleEpic === te; d.titleEpic = te; return had; });
      render();
      background('titleEpic', Todo.setTitleEpic(t, data, te));
    } else if (a === 'label') {
      // Shown at once; only the epic's Power-Up data changes, nothing to reload.
      var lid = el.getAttribute('data-id');
      var want = Todo.labelsOffAfter(data, lid);
      expect('label:' + lid, function (d) {
        var had = JSON.stringify((d.labelsOff || []).slice().sort()) === JSON.stringify(want.slice().sort());
        d.labelsOff = want.slice();
        return had;
      });
      render();
      background('label:' + lid, Todo.saveLabelsOff(t, want));
    } else if (a === 'wide') {
      // Trello's usual window width, as tall as the browser window allows: the page inside scrolls (not Trello's
      // window around it), so the checklists' headers can stay at the top. outerHeight is the browser window's (also
      // inside this frame) but includes the browser's toolbars; the wide window measures that once and remembers it.
      // Closing the wide window (its ×) closes the epic too: back to the board in one click.
      t.modal({ url: './section.html?wide=1', title: data.card.name, fullscreen: false, height: wideHeight(), accentColor: '#f1f2f4',
        callback: function () { try { t.hideCard(); } catch (e) { /* not in this Trello */ } } });
      // The window covers ⤢ while the mouse is still on it, so the card never hears the mouse leave and keeps ⤢ dark
      // (:hover): switch the hover look off until the mouse moves over the card again.
      root.classList.add('nohover');
      setTimeout(function () {
        document.addEventListener('mousemove', function back() { root.classList.remove('nohover'); document.removeEventListener('mousemove', back); });
      }, 500);
    } else if (a === 'fold') {
      toggleFold(el.getAttribute('data-cl'));
    } else if (a === 'sort') {
      var sc = el.getAttribute('data-cl');
      background('sort:' + sc, sortChecklist(sc));
    } else if (a === 'mymenu') {
      var mc = el.getAttribute('data-cl');
      if (ui.menu === mc) closeMenu();
      else { ui.menu = mc; ui.order = null; ui.jobs = ui.jobs.filter(activeJob); render(); }
    } else if (a === 'myclose') {
      closeMenu();
    } else if (a === 'mykid' || a === 'mysep') {
      queueJob(a, el.getAttribute('data-cl'), el.getAttribute('data-member') || data.me.id);
    }
  });

  // A click outside the "＋ Cards" menu, Esc, or a click outside the iframe (it loses focus) closes it.
  document.addEventListener('click', function (e) {
    // A click that redrew the menu (its button is gone from the page now) was inside it.
    if (ui.menu && e.target.isConnected && !e.target.closest('.my-menu, .my-btn, .all-btn')) closeMenu();
  });
  // The text boxes (edit an item, add an item): their text lives in ui, so a redraw keeps it.
  function closeAdd() { ui.adding = null; ui.addParent = null; ui.stepify = null; ui.addText = ''; }
  function finishEdit() {
    if (ui.editGroup) { var g = ui.editGroup, gt = ui.editText; ui.editGroup = null; render(); renameGroup(g.slice(0, g.indexOf('|')), g.slice(g.indexOf('|') + 1), gt); return; }
    var es = ui.edit, et = ui.editText; ui.edit = null; render();
    saveEdit(es, et);
  }
  function submitAdd() {
    var cl = ui.adding, txt = ui.addText.replace(/\s+/g, ' ').trim();
    if (!cl || !txt) return;
    ui.addText = ''; ui.focus = 'add';
    if (!ui.addParent) { addItem(cl, txt); return; }
    var parent = ui.addParent, lvl = Core.parsePriority(txt), stepTxt = Core.withPriority(txt, 0);
    if (ui.stepify) {
      // "＋ Step" on a plain item: the item itself becomes the first step (keeps its people, priority and cards)
      var f = Todo.findItem(data, ui.stepify);
      ui.stepify = null;
      if (!f) return;
      var keep = mentionsOf(f.item.name).filter(function (u) { return mentionsOf(stepTxt).indexOf(u) === -1; });
      putName(f.item.id, '', Core.withPriority(parent + ': - ' + stepTxt + (keep.length ? ' @' + keep.join(' @') : ''), lvl || Core.parsePriority(f.item.name)));
      render();
      return;
    }
    // a new step goes right after the task's last step (also in Trello's own list)
    var c = data.checklists.filter(function (x) { return x.id === cl; })[0];
    var its = (c ? c.checkItems : []).slice().sort(function (x, y) { return x.pos - y.pos; });
    var lastI = -1;
    its.forEach(function (i, k) { var sp = splitStep(i.name); if (sp && sp.parent === parent) lastI = k; });
    var pos = lastI === -1 ? 'bottom' : its[lastI + 1] ? (its[lastI].pos + its[lastI + 1].pos) / 2 : its[lastI].pos + 1024;
    addItem(cl, Core.withPriority(parent + ': - ' + stepTxt, lvl), pos);
  }
  function grow(el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; }
  root.addEventListener('input', function (e) {
    if (e.target.classList.contains('edit-in')) { ui.editText = e.target.value; grow(e.target); }
    if (e.target.classList.contains('add-in')) { ui.addText = e.target.value; grow(e.target); }
  });
  root.addEventListener('keydown', function (e) {
    var ed = e.target.classList.contains('edit-in'), ad = e.target.classList.contains('add-in');
    if (!ed && !ad) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (ed) { ui.edit = null; ui.editGroup = null; } else closeAdd(); render(); return; }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (ad) { submitAdd(); return; }
      finishEdit();
    }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && ui.confirmDel) { ui.confirmDel = null; render(); return; }
    if (e.key === 'Escape' && ui.menu) closeMenu();
  });
  window.addEventListener('blur', function () { if (ui.menu) closeMenu(); });

  root.addEventListener('change', function (e) {
    var el = e.target;
    var a = el.getAttribute('data-action');
    if (a === 'mine') {
      ui.mine = el.checked; render();
    } else if (a === 'hideDone') {
      ui.hideDone = el.checked; render();
    }
  });

  // Trello calls this on load and whenever pluginData/context changes. While cards are being created here,
  // Trello's calls are skipped: a refresh half-way would see a new card without its items yet and add them
  // again; the refresh after the job catches up.
  t.render(function () {
    if (Object.keys(ui.busy).length || ui.inflight) { refreshAgain = true; return null; }
    return refresh();
  });
})();
