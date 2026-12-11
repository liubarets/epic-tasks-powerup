/* global TrelloPowerUp */
// Repeating cards: a card marked "🔁 Repeat · every N weeks" gets a copy in the TO DO column of every N-th sprint
// ("TO DO SP<n>"; sprints are weekly, so a week is a sprint). The copy is made as soon as that sprint's TO DO column
// exists: when Teamload makes it for the first card of the sprint, or when someone opens the board or an epic later.
//
// Data
// - board / shared / "rep": { s: { <series id>: { c: card to copy (the newest copy), n: every n sprints,
//   s: the sprint it counts from, l: the last sprint a copy was made for, p: 't' | 'b' (top or bottom),
//   h: up to 3 earlier copies, copied instead if the newest one was deleted } } }
// - card / shared / "rs": the series id, on the card that was marked and on every copy (Trello copies a card's
//   Power-Up data with it). Any card of the series shows and changes its settings.
// The newest copy is the one copied next, so edits to the current card (checklist, description, labels, people,
// points) go on to the next sprints. A copy moving to Done and being archived doesn't stop the series: only
// "Don't repeat" in the card's Repeat settings does.
(function (root) {
  'use strict';

  var PERIODS = [1, 2, 3, 4, 5, 6, 8, 12];
  var SPRINT_TODO_RE = /^\s*to\s*-?\s*do\s*sp\s*(\d{1,4})\s*$/i;
  var SPRINT_RE = /^\s*sprint\s*(\d{1,4})\s*$/i;

  function num(re, name) { var m = re.exec(String(name || '')); return m ? Number(m[1]) : null; }
  function todoNumber(name) { return num(SPRINT_TODO_RE, name); }

  // The sprint a card counts from: its own TO DO SP column, else the newest sprint on the board.
  function startSprint(lists, cardListId) {
    var own = (lists || []).filter(function (l) { return l.id === cardListId; })[0];
    var n = own ? todoNumber(own.name) : null;
    if (n !== null) return n;
    var all = (lists || []).map(function (l) { return todoNumber(l.name) !== null ? todoNumber(l.name) : num(SPRINT_RE, l.name); })
      .filter(function (x) { return x !== null; });
    return all.length ? Math.max.apply(null, all) : null;
  }

  // Sprint numbers follow ISO weeks (SPRINT 49 = week 49) and start again from 1 in January, after week 52 or 53.
  // Weeks in the ISO year a late-year sprint belongs to (the year that ended or is ending now).
  function weeksInYear(y) {
    var jan1 = new Date(Date.UTC(y, 0, 1)).getUTCDay(), leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    return jan1 === 4 || (leap && jan1 === 3) ? 53 : 52;
  }
  function lastWeek(a, now) {
    now = now || new Date();
    var y = now.getUTCFullYear() - (now.getUTCMonth() < 6 ? 1 : 0);   // in spring, "52" was last year
    return Math.max(weeksInYear(y), a);
  }
  // Sprints from a forward to b; negative when b is older. Across New Year: 52 → 1 is 1 (or 2 when there was a 53).
  function dist(a, b, now) {
    var d = b - a;
    if (d < -26) return d + lastWeek(a, now);
    if (d > 26) return d - lastWeek(b, now);
    return d;
  }
  // The sprint after a, k sprints on (wraps after the year's last week).
  function stepSprint(a, k, now) {
    var v = a + k, w = lastWeek(a, now);
    while (v > w) { v -= w; w = 52; }
    return v;
  }

  // A copy is due in sprint n once n is at least `every` sprints after the last copy (or the start). "At least",
  // not "exactly": a sprint nobody opened the board in doesn't stop the series, the copy comes in the next one.
  function isDue(sr, n, now) {
    if (!sr || !(sr.n > 0) || n == null || sr.s == null) return false;
    var base = sr.l != null ? sr.l : sr.s;
    return dist(base, n, now) >= sr.n;
  }
  // The next sprints a copy is due in, after the last one made (or the start).
  function nextSprints(sr, count, after, now) {
    var out = [], from = after != null ? after : (sr.l != null ? sr.l : sr.s);
    for (var i = 1; i <= (count || 3); i++) out.push(stepSprint(from, i * sr.n, now));
    return out;
  }
  function label(n) { return n === 1 ? 'Every week' : 'Every ' + n + ' weeks'; }
  function short(n) { return n + 'w'; }
  function newId() { return Math.random().toString(36).slice(2, 8); }

  // The series as this page has them (for badges and display: no request).
  function readRep(t) {
    return Promise.resolve(t.get('board', 'shared', 'rep')).then(function (r) { return r && r.s ? r : { s: {} }; }).catch(function () { return { s: {} }; });
  }
  // The series as Trello has them now (REST), not the copy this page got when it opened: read before every write,
  // or a tab left open could write an old list back over series added or changed since. Falls back to the
  // page's copy without access.
  function readRepFresh(t) {
    var cached = function () { return readRep(t); };
    return Promise.resolve(t.board('id')).then(function (b) {
      return api(t, 'GET', '/boards/' + b.id + '/pluginData');
    }).then(function (rows) {
      var found = null, ours = false;
      (rows || []).forEach(function (row) {
        var v;
        try { v = JSON.parse((row && row.value) || '{}'); } catch (e) { return; }
        if (v && (v.rep || v.cfg)) { ours = true; if (v.rep && v.rep.s) found = v.rep; }
      });
      if (!ours) return cached();
      return found || { s: {} };
    }).catch(cached);
  }
  function writeRep(t, rep) { return Promise.resolve(t.set('board', 'shared', 'rep', rep)); }

  function api(t, method, path, params) { return root.EpicAuth.request(t, method, path, params); }

  // Cards of the series already in the list (Power-Up data on the card holds "rs":"<id>").
  function inList(cards, sid) {
    var needle = '"rs":"' + sid + '"';
    return (cards || []).filter(function (c) {
      return (c.pluginData || []).some(function (p) { return String(p.value || '').indexOf(needle) !== -1; });
    });
  }

  // Makes the copy of one series in the list: copy of its newest card, ticks cleared, marked with the series.
  // The card to copy: the newest copy, else an earlier one (h) if the newest was deleted rather than archived.
  function source(t, sr) {
    var ids = [sr.c].concat(sr.h || []).filter(Boolean);
    return ids.reduce(function (p, id) {
      return p.catch(function () { return api(t, 'GET', '/cards/' + id, { fields: 'id,name' }); });
    }, Promise.reject(new Error('no card')));
  }
  function copyOne(t, sid, sr, listId) {
    return source(t, sr).then(function (src) {
      return api(t, 'POST', '/cards', {
        idList: listId, idCardSource: src.id, name: src.name,
        keepFromSource: 'checklists,customFields,labels,members',
        pos: sr.p === 'b' ? 'bottom' : 'top',
      });
    }).then(function (made) {
      return Promise.all([
        Promise.resolve(t.set(made.id, 'shared', 'rs', sid)).catch(function () {}),
        // A copy starts with nothing ticked.
        api(t, 'GET', '/cards/' + made.id + '/checklists', { checkItem_fields: 'state' }).then(function (cls) {
          var done = [];
          (cls || []).forEach(function (cl) { (cl.checkItems || []).forEach(function (it) { if (it.state === 'complete') done.push(it.id); }); });
          return Promise.all(done.map(function (id) {
            return api(t, 'PUT', '/cards/' + made.id + '/checkItem/' + id, { state: 'incomplete' }).catch(function () {});
          }));
        }).catch(function () {}),
      ]).then(function () { return made; });
    });
  }

  // Makes every copy due in sprint n in its TO DO column (listId). Safe to call often and from several places:
  // a series counts as done for n once the list holds a card of it. opts.only: one series id.
  var running = {};
  function run(t, n, listId, opts) {
    opts = opts || {};
    if (n == null || !listId) return Promise.resolve(0);
    var key = n + ':' + listId + ':' + (opts.only || '');
    if (running[key]) return running[key];
    var listCards = function () { return api(t, 'GET', '/lists/' + listId + '/cards', { fields: 'id', pluginData: 'true' }); };
    running[key] = readRepFresh(t).then(function (rep) {
      var due = Object.keys(rep.s).filter(function (sid) { return (!opts.only || sid === opts.only) && isDue(rep.s[sid], n); });
      if (!due.length) return 0;
      // Several people's Trello can get here at the same moment (a new sprint column appears for everyone):
      // a short random wait, the list read again just before each copy, and a clean-up pass after (below).
      var mine = {};   // series id -> the copy made from this page
      return new Promise(function (r) { setTimeout(r, opts.now ? 0 : Math.floor(Math.random() * 1500)); }).then(listCards).then(function (cards) {
        var made = 0;
        return due.reduce(function (p, sid) {
          return p.then(function () {
            var sr = rep.s[sid];
            var have = inList(cards, sid);
            var step = have.length ? Promise.resolve(have[0]) : listCards().then(function (fresh) {
              cards = fresh;
              var again = inList(fresh, sid);
              if (again.length) return again[0];
              return copyOne(t, sid, sr, listId).then(function (c) { made++; mine[sid] = c.id; return c; });
            });
            return step.then(function (card) {
              sr.l = n;
              if (card.id !== sr.c) { sr.h = [sr.c].concat(sr.h || []).filter(Boolean).slice(0, 3); sr.c = card.id; }
            }, function () { /* the card to copy is gone or not reachable: try again next time */ });
          });
        }, Promise.resolve()).then(function () {
          // Two pages copied the same series at once: the oldest copy stays, a page archives only its own extra one.
          if (!Object.keys(mine).length) return null;
          return listCards().then(function (fresh) {
            return Promise.all(Object.keys(mine).map(function (sid) {
              var all = inList(fresh, sid).sort(function (a, b) { return a.id < b.id ? -1 : 1; });
              if (all.length < 2) return null;
              var keep = all[0];
              rep.s[sid].c = keep.id;
              if (keep.id === mine[sid]) return null;
              made--;
              return api(t, 'PUT', '/cards/' + mine[sid], { closed: 'true' }).catch(function () {});
            }));
          }).catch(function () {});
        }).then(function () {
          // Read again before writing: someone may have changed other series meanwhile.
          return readRepFresh(t).then(function (now) {
            due.forEach(function (sid) { if (now.s[sid] && rep.s[sid].l === n) { now.s[sid].l = n; now.s[sid].c = rep.s[sid].c; now.s[sid].h = rep.s[sid].h; } });
            return writeRep(t, now);
          }).then(function () { return made; });
        });
      });
    }).then(function (m) { delete running[key]; return m; }, function (e) { delete running[key]; throw e; });
    return running[key];
  }

  // The newest TO DO SP column on the board: { id, n } or null.
  function newestTodo(lists, now) {
    var best = null;
    (lists || []).forEach(function (l) {
      var n = todoNumber(l.name);
      if (n !== null && !l.closed && (!best || dist(best.n, n, now) > 0)) best = { id: l.id, n: n };
    });
    return best;
  }

  var api_ = {
    PERIODS: PERIODS,
    startSprint: startSprint,
    todoNumber: todoNumber,
    isDue: isDue,
    dist: dist,
    nextSprints: nextSprints,
    label: label,
    short: short,
    newId: newId,
    readRep: readRep,
    readRepFresh: readRepFresh,
    writeRep: writeRep,
    run: run,
    newestTodo: newestTodo,
    inList: inList,
  };
  root.EpicRepeat = api_;
  if (typeof module !== 'undefined' && module.exports) module.exports = api_;
})(typeof window !== 'undefined' ? window : globalThis);
