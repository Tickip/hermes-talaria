// Dashboard tab for Talaria: a link to the phone app and how to install it.
(function () {
  "use strict";
  var SDK = window.__HERMES_PLUGIN_SDK__;
  if (!SDK || !window.__HERMES_PLUGINS__) return;
  var h = SDK.React.createElement;
  var base = (window.__HERMES_BASE_PATH__ || "").replace(/\/+$/, "");
  var url = location.origin + base + "/dashboard-plugins/talaria/app/index.html";

  function TalariaPage() {
    return h("div", { style: { maxWidth: 640, padding: 24, lineHeight: 1.6 } },
      h("h2", { style: { marginTop: 0 } }, "Talaria"),
      h("p", null, "A phone chat client for this Hermes. Open this address on your phone:"),
      h("p", null, h("a", { href: url, target: "_blank", rel: "noopener" }, url)),
      h("p", null, "On Android Chrome: menu ⋮ → Add to Home screen.")
    );
  }
  window.__HERMES_PLUGINS__.register("talaria", TalariaPage);
})();
