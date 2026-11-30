/** Was aus einer Zeile im Minecraft-Log für Discord interessant ist. */
export type McEvent =
  | { type: 'chat'; player: string; text: string }
  | { type: 'join' | 'leave'; player: string }
  | { type: 'death' | 'advancement'; player: string; text: string }
  | { type: 'start' | 'stop' };

// Vanilla/Fabric: „[19:22:01] [Server thread/INFO]: …“, Paper: „[19:22:01 INFO]: …“
const PREFIX = /^\[[^\]]+\](?: \[[^\]]*\/INFO\])?: (.*)$/;
// Java-Namen, dazu Bedrock über Floodgate mit Punkt davor.
const NAME = '([.]?[A-Za-z0-9_]{1,16})';
// Abzeichen als Team-Präfix (z. B. „[Admin] “) steht im Log vor dem Namen; zurück kommt immer der nackte Name.
const BADGE = '(?:\\[[^\\[\\]]{1,16}\\] )?';
// Minecraft 26 schreibt Systemmeldungen (Beitreten, Verlassen, Tode) mit „System chat: “ davor.
const SYSTEM = /^System chat: (.*)$/;
const CHAT = new RegExp(`^(?:\\[Not Secure\\] )?<${BADGE}${NAME}> (.+)$`);
const LEADING_BADGE = new RegExp(`^${BADGE}`);
const JOIN = new RegExp(`^${NAME} joined the game$`);
const LEAVE = new RegExp(`^${NAME} left the game$`);
const ADV = new RegExp(`^${NAME} has (?:made the advancement|completed the challenge|reached the goal) \\[(.+)\\]$`);
// Todesmeldungen sind viele; erkannt wird „Name <typisches Verb> …“, aber nur bei Spielern, die online sind.
const DEATH = /^ (?:(?:was|were) (?:slain|shot|killed|blown up|fireballed|pummeled|squashed|squished|impaled|skewered|stung|poked|pricked|obliterated|struck by lightning|frozen|roasted|doomed|burnt|knocked|squashed)|drowned|died|starved|suffocated|fell|hit the ground|burned to death|went up in flames|went off with a bang|blew up|withered away|froze to death|tried to swim in lava|walked into|discovered the floor was lava|experienced kinetic energy|didn't want to live|left the confines)\b/;

export function parseMcLine(line: string, online: ReadonlySet<string>): McEvent | null {
  const m = PREFIX.exec(line.trim());
  if (!m) return null;
  let r: RegExpExecArray | null;
  if ((r = CHAT.exec(m[1]))) return r[2].trim() ? { type: 'chat', player: r[1], text: r[2].trim() } : null;
  const sys = SYSTEM.exec(m[1]);
  // Das Abzeichen nur bei Systemmeldungen abschneiden: dort steht vorne immer ein Spielername.
  const msg = sys ? sys[1].replace(LEADING_BADGE, '') : m[1];
  if ((r = JOIN.exec(msg))) return { type: 'join', player: r[1] };
  if ((r = LEAVE.exec(msg))) return { type: 'leave', player: r[1] };
  if ((r = ADV.exec(msg))) return { type: 'advancement', player: r[1], text: r[2] };
  if (/^Done \([\d.]+s\)!/.test(msg)) return { type: 'start' };
  if (msg === 'Stopping server') return { type: 'stop' };
  const name = msg.split(' ', 1)[0];
  if (online.has(name) && DEATH.test(msg.slice(name.length))) return { type: 'death', player: name, text: msg };
  return null;
}

/** Text aus Discord für Minecraft: eine Zeile, ohne Farbcodes (§) und Steuerzeichen. */
const clean = (s: string, max: number) => {
  const t = s.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/§/g, '').replace(/ {2,}/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/** tellraw-Befehl mit blauem [Discord]-Abzeichen. JSON.stringify macht daraus sicheren Text. */
export function discordTellraw(author: string, text: string): string {
  const parts = [
    '',
    { text: '[Discord] ', color: '#5865F2', bold: true },
    { text: clean(author, 32) || 'Discord', color: 'aqua', bold: false },
    { text: `: ${clean(text, 256)}`, color: 'white', bold: false },
  ];
  return `tellraw @a ${JSON.stringify(parts)}`;
}

const ESC = String.fromCharCode(27);
// Minecraft-Farbcode → Discord-ANSI-Farbe (Discord kennt nur 8: grau, rot, grün, gelb, blau, pink, türkis, weiß).
const ANSI: Record<string, number> = {
  '0': 30, '1': 34, '2': 32, '3': 36, '4': 31, '5': 35, '6': 33, '7': 37,
  '8': 30, '9': 34, a: 32, b: 36, c: 31, d: 35, e: 33, f: 37,
};

/** Server-Beschreibung (mit §-Codes) als farbiger Text für einen ```ansi-Block in Discord. */
export function motdToAnsi(motd: string): string {
  const lines = motd.replace(/\r/g, '').split('\n').slice(0, 4);
  return lines
    .map((line) => {
      let out = '';
      let color = 37;
      let bold = false;
      let underline = false;
      const style = () => `${ESC}[${[0, ...(bold ? [1] : []), ...(underline ? [4] : []), color].join(';')}m`;
      let styled = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '§' && i + 1 < line.length) {
          const code = line[++i].toLowerCase();
          if (code in ANSI) { color = ANSI[code]; bold = false; underline = false; styled = true; }
          else if (code === 'l') { bold = true; styled = true; }
          else if (code === 'n') { underline = true; styled = true; }
          else if (code === 'r') { color = 37; bold = false; underline = false; styled = true; }
          // k (verwürfelt), m (durchgestrichen), o (kursiv), x (Hex-Farbe) kann Discord nicht: weglassen.
          continue;
        }
        if (ch === ESC || ch === '`' || ch < ' ') continue;
        if (styled) { out += style(); styled = false; }
        out += ch;
      }
      return out.trimEnd();
    })
    .filter((l) => l.replace(new RegExp(`${ESC}\[[0-9;]*m`, 'g'), '').trim() !== '')
    .join('\n');
}
