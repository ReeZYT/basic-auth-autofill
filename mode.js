// Läuft vor dem ersten Rendern, damit nichts flackert.
if (new URLSearchParams(location.search).get("mode") === "window") {
  document.documentElement.classList.add("is-window");
} else {
  // Erst anzeigen, wenn feststeht, dass kein eigenes Fenster aufgehen soll
  document.documentElement.classList.add("is-booting");
}
