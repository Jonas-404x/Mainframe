/**
 * Die Zurück- und Vor-Tasten der Maus. Ein Browser kann das selbst, die Desktop-App (Electron)
 * nicht: dort gehen sie hier einen Schritt im Verlauf zurück oder vor.
 */
export function installMouseNavigation(win: Window = window): () => void {
  if (!/\bElectron\//.test(win.navigator.userAgent)) return () => {};
  const onUp = (e: MouseEvent) => {
    if (e.button !== 3 && e.button !== 4) return;
    e.preventDefault();
    if (e.button === 3) win.history.back();
    else win.history.forward();
  };
  // Sonst markiert die Taste manchmal Text oder klickt etwas an.
  const onDown = (e: MouseEvent) => { if (e.button === 3 || e.button === 4) e.preventDefault(); };
  win.addEventListener('mouseup', onUp);
  win.addEventListener('mousedown', onDown);
  return () => {
    win.removeEventListener('mouseup', onUp);
    win.removeEventListener('mousedown', onDown);
  };
}
