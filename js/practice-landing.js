/**
 * Public published landing: crawler HTML already has the visitor button.
 * Signed-in members see Listen now. Never loads audio on this page.
 */
(function () {
  var root = document.querySelector("[data-practice-landing]");
  if (!root) return;
  var slug = root.getAttribute("data-practice-slug") || "";
  var link = root.querySelector("[data-practice-listen]");
  if (!slug || !link || !window.CSLAuthApi || !window.CSLAuthApi.getMe) return;

  window.CSLAuthApi.getMe()
    .then(function (me) {
      var signedIn = !!(me && me.ok && me.data && me.data.signed_in);
      if (!signedIn) return;
      link.textContent = "Listen now";
      link.setAttribute("href", "/app/practices/player/?slug=" + encodeURIComponent(slug));
    })
    .catch(function () {
      /* keep visitor button */
    });
})();
