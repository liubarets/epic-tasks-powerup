// Trello puts the focus on the × of its own popup or window when it opens one of our pages, and draws a blue
// ring around it. Each of our popup/window pages takes the focus into itself instead (on load, and again a
// little later, because Trello focuses its × once our page has started loading).
// A page that focuses something of its own (a search field) on open needs nothing more.
(function () {
  'use strict';
  function grab() {
    try {
      if (document.activeElement && document.activeElement !== document.body) return;  // our page already has it
      window.focus();
      document.body.setAttribute('tabindex', '-1');
      document.body.focus({ preventScroll: true });
    } catch (e) { /* not critical */ }
  }
  if (document.readyState === 'complete') grab(); else window.addEventListener('load', grab);
  setTimeout(grab, 300);
  setTimeout(grab, 1000);
})();
