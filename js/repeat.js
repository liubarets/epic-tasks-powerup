/* global TrelloPowerUp */
// Repeating cards: a card marked "🔁 Repeat · every N weeks" gets a copy in the TO DO column of every N-th sprint
// ("TO DO SP<n>"; sprints are weekly, so a week is a sprint). The copy is made as soon as that sprint's TO DO column
// exists: when Teamload makes it for the first card of the sprint, or when someone opens the board or an epic later.
//
// Data
// - board / shared / "rep": { s: { <series id>: { c: card to copy (the newest copy), n: every n sprints,
//   s: the sprint it counts from, l: the last sprint a copy was made for, p: 't' | 'b' (top or bottom) } } }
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

  function isDue(sr, n) {
    if (!sr || !(sr.n > 0) || n == null || sr.s == null) return false;
    return n > sr.s && (n - sr.s) % sr.n === 0 && !(sr.l >= n);
  }
  // The next sprints a copy is due in, after `after` (default: the last one made or the start).
  function nextSprints(sr, count, after) {
    var out = [], from = after != null ? after : Math.max(sr.s, sr.l || 0);
    var k = Math.floor((from - sr.s) / sr.n) + 1;
    for (var i = 0; i < (count || 3); i++) out.push(sr.s + (k + i) * sr.n);
    return out;
  }
  function label(n) { return n === 1 ? 'Every week' : 'Every ' + n + ' weeks'; }
  function short(n) { return n + 'w'; }
  function newId() { return Math.random().toString(36).slice(2, 8); }

  function readRep(t) {
    return Promise.resolve(t.get('board', 'shared', 'rep')).then(function (r) { return r && r.s ? r : { s: {} }; }).catch(function () { return { s: {} }; });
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
  function copyOne(t, sid, sr, listId) {
    return api(t, 'GET', '/cards/' + sr.c, { fields: 'name,idMembers' }).then(function (src) {
      return api(t, 'POST', '/cards', {
        idList: listId, idCardSource: sr.c, name: src.name,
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
    running[key] = readRep(t).then(function (rep) {
      var due = Object.keys(rep.s).filter(function (sid) { return (!opts.only || sid === opts.only) && isDue(rep.s[sid], n); });
      if (!due.length) return 0;
      return api(t, 'GET', '/lists/' + listId + '/cards', { fields: 'id', pluginData: 'true' }).then(function (cards) {
        var made = 0;
        return due.reduce(function (p, sid) {
          return p.then(function () {
            var sr = rep.s[sid];
            var have = inList(cards, sid);
            var step = have.length ? Promise.resolve(have[0]) : copyOne(t, sid, sr, listId).then(function (c) { made++; return c; });
            return step.then(function (card) {
              sr.l = n;
              sr.c = card.id;
            }, function () { /* the card to copy is gone or not reachable: try again next time */ });
          });
        }, Promise.resolve()).then(function () {
          // Read again before writing: someone may have changed other series meanwhile.
          return readRep(t).then(function (now) {
            due.forEach(function (sid) { if (now.s[sid] && rep.s[sid].l === n) { now.s[sid].l = n; now.s[sid].c = rep.s[sid].c; } });
            return writeRep(t, now);
          }).then(function () { return made; });
        });
      });
    }).then(function (m) { delete running[key]; return m; }, function (e) { delete running[key]; throw e; });
    return running[key];
  }

  // The newest TO DO SP column on the board: { id, n } or null.
  function newestTodo(lists) {
    var best = null;
    (lists || []).forEach(function (l) {
      var n = todoNumber(l.name);
      if (n !== null && !l.closed && (!best || n > best.n)) best = { id: l.id, n: n };
    });
    return best;
  }

  var api_ = {
    PERIODS: PERIODS,
    startSprint: startSprint,
    todoNumber: todoNumber,
    isDue: isDue,
    nextSprints: nextSprints,
    label: label,
    short: short,
    newId: newId,
    readRep: readRep,
    writeRep: writeRep,
    run: run,
    newestTodo: newestTodo,
    inList: inList,
  };
  root.EpicRepeat = api_;
  if (typeof module !== 'undefined' && module.exports) module.exports = api_;
})(typeof window !== 'undefined' ? window : globalThis);
