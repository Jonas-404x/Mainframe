// In der Desktop-App soll sich die Oberfläche wie eine App anfühlen: kein blaues Markieren
// beim Ziehen oder Doppelklick. Eingaben, Konsole und Code bleiben markierbar;
// Kopier-Knöpfe (z. B. Minecraft-IP) nutzen die Zwischenablage und gehen weiter.
const NO_SELECT_CSS = `
body { -webkit-user-select: none; user-select: none; }
input, textarea, [contenteditable], [contenteditable] *, pre, pre *, code {
  -webkit-user-select: text; user-select: text;
}
`;

module.exports = { NO_SELECT_CSS };
