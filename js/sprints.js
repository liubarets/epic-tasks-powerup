/* global TrelloPowerUp, EpicAuth */
// "Sprint column" popup of the story points panel: the TO DO SP columns, newest first, with points.
// Our own page rather than Trello's item list, so that no blue focus ring shows around Trello's × (js/focus.js).
// The panel passes the rows in args: cols [{ id, name, points }], current, newest.
(function () {
  'use strict';
  var t = TrelloPowerUp.iframe(EpicAuth.iframeOptions());
  var root = document.getElementById('root');
  var cols = t.arg('cols') || [];
  var current = t.arg('current');
  var newest = t.arg('newest');
  var channel = null;
  try { channel = new BroadcastChannel('epic-tasks-sp'); } catch (e) { channel = null; }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  root.innerHTML = cols.map(function (c) {
    var on = c.id === current;
    return '<li><button type="button" class="pop-item' + (on ? ' on' : '') + '" data-id="' + esc(c.id) + '">' +
      '<span class="pop-check">' + (on ? '✓' : '') + '</span><span class="pop-name">' + esc(c.name) + '</span>' +
      '<span class="pop-val">⚡ ' + esc(c.points) + '</span></button></li>';
  }).join('');

  root.addEventListener('click', function (e) {
    var b = e.target.closest('button.pop-item');
    if (!b) return;
    var id = b.getAttribute('data-id');
    // Remembered with the newest column of the moment: when a newer sprint appears, the panel goes back to it.
    Promise.resolve(t.set('member', 'private', 'spList', { id: id, newest: newest })).then(function () {
      if (channel) channel.postMessage({ type: 'person' });  // the panel reloads on this message
      return t.closePopup();
    });
  });
})();
