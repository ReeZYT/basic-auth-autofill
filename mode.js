// Läuft vor dem ersten Rendern, damit das Fenster-Layout nicht flackert.
if (new URLSearchParams(location.search).get("mode") === "window") {
  document.documentElement.classList.add("is-window");
}
