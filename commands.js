// The search box of the commands page: shows only what matches, as you type.
(function () {
  var search = document.getElementById('search');
  var groups = [].slice.call(document.querySelectorAll('.command-group'));
  function run() {
    var words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    var any = false;
    groups.forEach(function (group) {
      var title = group.querySelector('h2').textContent.toLowerCase();
      var shown = 0;
      [].forEach.call(group.querySelectorAll('li'), function (item) {
        var text = title + ' ' + item.textContent.toLowerCase();
        var fits = words.every(function (word) {
          return text.indexOf(word) >= 0;
        });
        item.hidden = !fits;
        if (fits) shown++;
      });
      group.hidden = !shown;
      if (shown) any = true;
    });
    document.getElementById('jump').hidden = words.length > 0;
    document.getElementById('none').hidden = any;
  }
  search.addEventListener('input', run);
  run(); // the browser may bring back what was typed before
})();
