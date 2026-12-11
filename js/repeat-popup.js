/* global TrelloPowerUp, EpicAuth, EpicRepeat */
// Card back → "Repeat" badge → this popup: how often the card gets a copy in the sprints' TO DO columns.
// The settings belong to the series (js/repeat.js), so any card of it — the one marked or a copy — shows them.
(function () {
  'use strict';
  var t = TrelloPowerUp.iframe(EpicAuth.iframeOptions());
  var R = EpicRepeat;
  var root = document.getElementById('root');
  var d = null;
  var pick = null;   // the period being chosen (sprints), 0 = don't repeat
  var pos = 't';
  var busy = false;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function initials(m) {
    var parts = String(m.fullName || m.username || '?').trim().split(/\s+/);
    return ((parts[0] || '?')[0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  }

  function load() {
    return Promise.all([
      t.card('id', 'name', 'idList', 'members'),
      t.lists('id', 'name'),
      R.readRep(t),
      t.get('card', 'shared', 'rs'),
      t.board('members'),
    ]).then(function (r) {
      var rep = r[2], sid = r[3] && rep.s[r[3]] ? r[3] : null;
      // The card's people (from the board's members when Trello gives only their ids).
      if (!(r[0].members || []).length && (r[0].idMembers || []).length) {
        var all = (r[4] || {}).members || [];
        r[0].members = r[0].idMembers.map(function (id) { return all.filter(function (m) { return m.id === id; })[0]; }).filter(Boolean);
      }
      d = { card: r[0], lists: r[1] || [], rep: rep, sid: sid, sr: sid ? rep.s[sid] : null };
      pick = d.sr ? d.sr.n : 0;
      pos = d.sr && d.sr.p === 'b' ? 'b' : 't';
      render();
    });
  }

  // The series as it would be saved now: kept start when the period stays, else counted from this card's sprint.
  // Earlier copies (fallbacks if the newest is deleted) stay with the series.
  function withH(sr) { if (d.sr && d.sr.h && d.sr.h.length) sr.h = d.sr.h; return sr; }
  function draft() {
    if (!pick) return null;
    var start = R.startSprint(d.lists, d.card.idList);
    // The card copied next stays the series' newest one; a new series starts from this card.
    var c = d.sr ? d.sr.c : d.card.id;
    if (d.sr && d.sr.n === pick) return withH({ c: c, n: pick, s: d.sr.s, l: d.sr.l, p: pos });
    // A new period counts from this card's sprint; copies already made are not made again.
    var last = d.sr && d.sr.l != null && R.dist(start, d.sr.l) > 0 ? d.sr.l : start;
    return start === null ? null : withH({ c: c, n: pick, s: start, l: last, p: pos });
  }

  function render(msg) {
    var members = d.card.members || [];
    var sr = draft();
    var next = sr ? R.nextSprints(sr, 3) : [];
    // A copy already made for a later sprint (its column was there when the series was saved): say so, else SP3 looks skipped.
    var own = R.startSprint(d.lists, d.card.idList), made = sr && sr.l != null ? sr.l : -1;
    if (own == null) own = Infinity;
    var names = members.map(function (m) { return m.fullName || m.username; }).join(', ');
    root.innerHTML =
      '<div class="rp">' +
        '<div class="rp-head"><span class="rp-sec">Repeat every</span><span class="rp-val">' + (pick ? R.label(pick).replace(/^Every /, '') : 'Off') + '</span></div>' +
        '<div class="rp-seg rp-periods">' +
          '<button type="button" class="rp-opt rp-off' + (!pick ? ' on' : '') + '" data-n="0" title="Don’t repeat">Off</button>' +
          R.PERIODS.map(function (n) {
            return '<button type="button" class="rp-opt' + (pick === n ? ' on' : '') + '" data-n="' + n + '" title="' + esc(R.label(n)) + '">' + n + '</button>';
          }).join('') +
        '</div>' +
        '<div class="rp-unit">weeks · one week = one sprint</div>' +
        '<div class="rp-head"><span class="rp-sec">For</span></div>' +
        '<div class="rp-who">' + (members.length
          ? members.map(function (m) { return '<span class="rp-av" title="' + esc(m.fullName || m.username) + '">' + esc(initials(m)) + '</span>'; }).join('') +
            '<span class="rp-names">' + esc(names) + '</span>'
          : '<span class="rp-names muted-i">No members yet: copies get the card’s members</span>') + '</div>' +
        '<div class="rp-head"><span class="rp-sec">Position in the list</span></div>' +
        '<div class="rp-seg rp-pos"><button type="button" class="' + (pos === 't' ? 'on' : '') + '" data-pos="t">Top</button>' +
          '<button type="button" class="' + (pos === 'b' ? 'on' : '') + '" data-pos="b">Bottom</button></div>' +
        (pick ? '<div class="rp-next">' + (sr
          ? (made !== -1 && own !== Infinity && R.dist(own, made) > 0 ? 'Already copied to <b>TO DO SP' + made + '</b>. ' : '') +
            'Next copy in <b>TO DO SP' + next[0] + '</b>, then SP' + next[1] + ', SP' + next[2] + '. It appears with the first card of that sprint.'
          : 'There are no sprint columns (TO DO SP…) or SPRINT lists on this board yet, so there is nothing to count from.') + '</div>' : '') +
        (msg ? '<p class="msg error">' + esc(msg) + '</p>' : '') +
        '<button type="button" class="rp-save" data-action="save"' + (busy || (pick && !sr) ? ' disabled' : '') + '>' + (busy ? 'Saving…' : 'Save') + '</button>' +
        '<p class="rp-note">Copies keep the name, description, checklist (unticked), labels, members and points of the latest copy. ' +
          'Done or archived copies don’t stop the series: only “Off” does.</p>' +
      '</div>';
    return t.sizeTo('#root');
  }

  function save() {
    busy = true; render();
    var sr = draft();
    return R.readRepFresh(t).then(function (rep) {
      var sid = d.sid;
      if (!sr) {
        if (sid) delete rep.s[sid];
        return R.writeRep(t, rep).then(function () { return sid ? t.remove('card', 'shared', 'rs') : null; }).then(function () { return null; });
      }
      sid = sid || R.newId();
      rep.s[sid] = sr;
      return R.writeRep(t, rep).then(function () { return t.set('card', 'shared', 'rs', sid); }).then(function () { return { sid: sid, sr: sr }; });
    }).then(function (saved) {
      if (!saved) return null;
      // The next sprint's TO DO column may already be there: the copy is made at once.
      var due = R.nextSprints(saved.sr, 1)[0];
      var col = d.lists.filter(function (l) { return R.todoNumber(l.name) === due; })[0];
      return col ? R.run(t, due, col.id, { only: saved.sid }).catch(function () {}) : null;
    }).then(function () { return t.closePopup(); }, function (e) {
      busy = false; render((e && e.message) || 'Could not save. Try again.');
    });
  }

  root.addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b || busy) return;
    if (b.hasAttribute('data-n')) { pick = Number(b.getAttribute('data-n')); render(); }
    else if (b.hasAttribute('data-pos')) { pos = b.getAttribute('data-pos'); render(); }
    else if (b.getAttribute('data-action') === 'save') save();
  });

  load().catch(function () { root.innerHTML = '<p class="msg error">Could not load. Close and open again.</p>'; t.sizeTo('#root'); });
})();
