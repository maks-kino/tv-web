(function () {
  "use strict";

  function el(id) {
    return document.getElementById(id);
  }

  function runSearch() {
    var goBtn = el("go");
    if (!goBtn) {
      return;
    }
    if (typeof goBtn.click === "function") {
      goBtn.click();
    } else if (typeof goBtn.onclick === "function") {
      goBtn.onclick();
    }
  }

  function bindEnterInInput() {
    var inp = el("q");
    if (!inp || inp.getAttribute("data-enter-bound") === "1") {
      return;
    }
    inp.setAttribute("data-enter-bound", "1");
    inp.addEventListener("keydown", function (evt) {
      if (!evt) {
        return;
      }
      var code = evt.keyCode || evt.which;
      if (code === 13 || evt.key === "Enter") {
        if (typeof evt.preventDefault === "function") {
          evt.preventDefault();
        }
        runSearch();
      }
    }, false);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindEnterInInput);
  } else {
    bindEnterInInput();
  }
})();