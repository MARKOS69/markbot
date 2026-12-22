// Keeps the address bar tidy: no .html, and the home page shows as /home.
(function () {
  var p = location.pathname;
  var n = p.replace(/\.html$/, '').replace(/\/(index)?$/, '/home');
  if (n !== p) history.replaceState(null, '', n + location.search + location.hash);
})();
