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
const CHAT = new RegExp(`^(?:\\[Not Secure\\] )?<${NAME}> (.+)$`);
const JOIN = new RegExp(`^${NAME} joined the game$`);
const LEAVE = new RegExp(`^${NAME} left the game$`);
const ADV = new RegExp(`^${NAME} has (?:made the advancement|completed the challenge|reached the goal) \\[(.+)\\]$`);
// Todesmeldungen sind viele; erkannt wird „Name <typisches Verb> …“, aber nur bei Spielern, die online sind.
const DEATH = / (?:was |were )?(?:slain|shot|killed|blown up|fireballed|pummeled|squashed|squished|impaled|skewered|stung|poked|pricked|obliterated|struck by lightning|frozen|roasted|doomed|burnt|burned|knocked)\b| (?:drowned|died|starved|suffocated|fell|hit the ground|burned to death|went up in flames|went off with a bang|blew up|withered away|froze to death|tried to swim in lava|walked into|discovered the floor was lava|experienced kinetic energy|didn't want to live|left the confines|was killed)\b/;

export function parseMcLine(line: string, online: ReadonlySet<string>): McEvent | null {
  const m = PREFIX.exec(line.trim());
  if (!m) return null;
  const msg = m[1];
  let r: RegExpExecArray | null;
  if ((r = CHAT.exec(msg))) return r[2].trim() ? { type: 'chat', player: r[1], text: r[2].trim() } : null;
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
