/**
 * Text in die Zwischenablage. Die moderne API gibt es nur auf https oder localhost;
 * Mainframe läuft im Heimnetz aber oft über http://<IP>. Dann bleibt der alte Weg über ein
 * kurz eingefügtes Textfeld und execCommand('copy'). true = hat geklappt.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // weiter mit dem alten Weg
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  const prev = document.activeElement as HTMLElement | null;
  area.focus();
  area.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
    prev?.focus?.();
  }
}
