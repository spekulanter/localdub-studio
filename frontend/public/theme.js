// Set the theme before the first paint so there is no light flash in dark mode.
// A file of its own: the server's content policy allows no inline scripts.
try {
  var pref = localStorage.getItem("localdub.theme");
  var dark = pref === "dark" || (pref !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
} catch (e) {}
