/** Was die Seite „Zuno“ über den Musikserver auf diesem Gerät zeigt. Nur Zahlen, nichts Persönliches. */
export interface ZunoStatus {
  /** Der Dienst zuno.service ist eingerichtet. */
  installed: boolean;
  service: {
    active: boolean;
    /** systemd: running, dead, failed, auto-restart … */
    state: string;
    /** Seit wann er läuft (ms), null wenn er nicht läuft. */
    since: number | null;
    memoryBytes: number | null;
  };
  /** Antwort von Zuno selbst; null, wenn er nicht antwortet. */
  health: { version: string; ms: number } | null;
  library: { songs: number; bytes: number; artists: number; albums: number; blocked: number; playlists: number; accounts: number } | null;
  plays: { today: number; week: number } | null;
  /** Wann zuletzt ein Song dazukam (ms). */
  lastSong: number | null;
  /** Die Platte mit der Musik. */
  disk: { free: number; total: number } | null;
  /** Nächtliche Sicherung der Datenbank. */
  backup: { last: number | null; count: number } | null;
}