(() => {
  if (location.protocol !== "https:" && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") {
    document.body.classList.add("app-insecure");
    const note = document.createElement("p");
    note.className = "app-note";
    note.textContent = "This member shell is intended for HTTPS only.";
    const main = document.getElementById("app-main");
    if (main) main.prepend(note);
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register(new URL("sw.js", window.location.origin + "/app/"), { scope: "/app/" }).catch(function () {});
  }

  var installBtn = document.querySelector("[data-install-app]");
  var iosHint = document.querySelector("[data-ios-hint]");
  var deferred;
  window.addEventListener("beforeinstallprompt", function (event) {
    event.preventDefault();
    deferred = event;
    if (installBtn) installBtn.hidden = false;
  });
  if (installBtn) {
    installBtn.addEventListener("click", function () {
      if (!deferred) return;
      deferred.prompt();
      deferred.userChoice.finally(function () { deferred = null; installBtn.hidden = true; });
    });
  }
  var isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  var isStandalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone;
  if (iosHint && isIos && !isStandalone) iosHint.hidden = false;
})();
