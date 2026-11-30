import { Client, ChannelType, Events, GatewayIntentBits, MessageFlags } from 'discord.js';
import type { Guild, Interaction, Message, TextChannel, Webhook } from 'discord.js';
import { createHash } from 'node:crypto';
import { eventEmbed, headUrl, ICON_NAME, statusEmbed, uptimeText, type StatusView } from './embeds.ts';
import { COMMAND_DEFS, errorEmbed, INFO_FOOTER, infoFooter, type Channel, type CommandCall, type Embed, type InfoCard } from './commands.ts';

export interface DiscordConfig {
  token: string; guildId: string; statusChannelId: string; chatChannelId: string;
}
export interface DiscordStatus extends StatusView {
  /** Server-Icon (PNG). Wird nur hochgeladen, wenn es sich geändert hat. */
  icon?: Buffer | null;
}
export interface DiscordBridge {
  start(): Promise<void>;
  stop(): Promise<void>;
  setStatus(s: DiscordStatus): Promise<void>;
  postChat(m: { player: string; uuid?: string; text: string; /** Badge-Text wie Admin, steht als [Admin] vor dem Namen. */ badge?: string }): Promise<void>;
  postEvent(e: { kind: 'join' | 'leave' | 'death' | 'advancement' | 'start' | 'stop';
    player?: string; uuid?: string; text: string }): Promise<void>;
  /** Info-Karten je Kanal. Bearbeitet nur, wenn sich etwas geändert hat. */
  setCards(cards: InfoCard[]): Promise<void>;
  /** Hinweise für die Einstellungsseite, z. B. fehlende Rechte. Nie Token oder Interna. */
  notes(): string[];
  /** Textkanäle des Servers, die der Bot sehen kann (für die Auswahl der Info-Karten). null = noch nicht bekannt. */
  channels(): Channel[] | null;
  /** Direktnachricht an ein Mitglied des Servers. false, wenn es nicht ging (DMs aus, nicht mehr im Server). */
  dm?(userId: string, embed: Embed): Promise<boolean>;
  /** Neue Nachricht in einen Kanal (Meldungen, Protokoll). */
  postTo?(channelId: string, embed: Embed): Promise<void>;
}

export interface DiscordHooks {
  onChatFromDiscord: (m: { author: string; text: string }) => void;
  /** Antwort auf einen Slash-Befehl (außer /status, den kennt die Brücke selbst). */
  onCommand?: (c: CommandCall) => Promise<Embed>;
  /** Spielernamen für die Vorschläge beim Tippen. */
  onAutocomplete?: (query: string) => Promise<string[]>;
  log?: (line: string) => void;
}

const CARD_LABEL: Record<InfoCard['key'], string> = {
  status: 'Server-Status', chat: 'Minecraft-Chat', befehle: 'Befehle', adresse: 'Serveradresse',
  willkommen: 'Willkommen', regeln: 'Regeln', updates: 'Updates', screenshots: 'Screenshots', bestenliste: 'Bestenliste',
  systemstatus: 'Systemstatus', livewerte: 'Live-Werte', meldungen: 'Meldungen', protokoll: 'Protokoll',
};
const CARD_RETRY = 10 * 60 * 1000;
const isInfo = (m: Message) => !!m.embeds?.[0]?.footer?.text?.startsWith(INFO_FOOTER);

const interval = 10_000;
const mentions = () => ({ parse: [] as never[] });
const shorten = (text: string, limit = 2000) => {
  if (text.length <= limit) return text;
  return text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '') + '…';
};
const line = (text: string) => text.replace(/[\r\n\u2028\u2029]+/g, ' ');

export function createDiscordBridge(
  config: DiscordConfig,
  hooks: DiscordHooks,
): DiscordBridge {
  const settings = { ...config };
  let client: Client | undefined;
  let chat: TextChannel | undefined;
  let webhook: Webhook | undefined;
  let message: Message | undefined;
  let guild: Guild | undefined;
  let commandNote: string | null = null;
  let cards: InfoCard[] = [];
  let sentCards = '';
  // Pro Karte, was zuletzt geschickt wurde: die Live-Werte ändern sich oft, die anderen Karten nicht.
  const sentEach = new Map<string, string>();
  let cardsFailedAt = -Infinity;
  let cardsFailedKey = '';
  let cardNotes: string[] = [];
  let channelList: Channel[] | null = null;
  const cardMsgs = new Map<InfoCard['key'], Message>();
  let active = false;
  let latest: DiscordStatus = { online: false, players: 0, max: 0, names: [] };
  let dirty = true;
  let lastEdit = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let tail = Promise.resolve();
  const log = (text: string) => { try { hooks.log?.(text); } catch { /* Keep lifecycle intact. */ } };
  // Serialize lifecycle and REST calls, including timer work.
  const queue = (work: () => Promise<void>) => {
    const result = tail.then(work);
    tail = result.catch(() => {});
    return result;
  };
  // Was zuletzt wirklich in Discord steht: ohne Änderung kein neues Bearbeiten.
  let sentKey = '';
  let sentIcon: string | null = null;
  const iconHash = () => (latest.icon ? createHash('sha1').update(latest.icon).digest('hex') : null);
  // Mit der gerundeten Laufzeit: ändert sie sich, wird die Nachricht beim nächsten Takt bearbeitet.
  const statusKey = () => JSON.stringify({ ...latest, icon: iconHash(), up: latest.startedAt ? uptimeText(Date.now() - latest.startedAt) : null });
  const avatar = () => {
    try { return client?.user?.displayAvatarURL?.({ size: 64, extension: 'png' }); } catch { return undefined; }
  };
  // Rechte zur Laufzeit prüfen: fehlt eines, lieber ohne Icon bzw. als Text senden als gar nicht.
  let statusCh: TextChannel | undefined;
  const can = (ch: TextChannel | undefined, perm: 'AttachFiles' | 'EmbedLinks') => {
    try { return !!client?.user && !!ch?.permissionsFor(client.user)?.has(perm); } catch { return false; }
  };
  const payload = () => {
    const hash = can(statusCh, 'AttachFiles') ? iconHash() : null;
    const embed = statusEmbed({ ...latest, names: latest.names.map(line), hasIcon: hash !== null }, avatar());
    // Icon bei jedem Bearbeiten neu anhängen (alte Anhänge ersetzen): attachment:// zeigt sicher auf das richtige Bild.
    // Bearbeitet wird ohnehin nur, wenn sich etwas geändert hat.
    const files = hash !== null ? { files: [{ attachment: latest.icon!, name: ICON_NAME }], attachments: [] } :
      sentIcon !== null ? { attachments: [] } : {};
    return { allowedMentions: mentions(), embeds: [embed], ...files };
  };
  const markSent = () => { sentKey = statusKey(); sentIcon = iconHash(); };
  const schedule = (delay: number) => {
    if (timer || !active) return;
    timer = setTimeout(() => {
      timer = undefined;
      void queue(flush).catch(() => {
        log('Discord status update failed; retry scheduled.');
        schedule(interval);
      });
    }, delay);
    timer.unref?.();
  };
  async function flush() {
    if (!active || !dirty || !message) return;
    if (statusKey() === sentKey) { dirty = false; return; }
    const remaining = lastEdit + interval - Date.now();
    if (remaining > 0) { schedule(remaining); return; }
    // Failed attempts also count towards the throttle.
    lastEdit = Date.now();
    await message.edit(payload());
    markSent();
    lastEdit = Date.now();
    dirty = false;
  }
  const receive = (m: Message) => {
    if (!active || m.guildId !== settings.guildId || m.channelId !== settings.chatChannelId ||
      m.author.bot || m.webhookId || m.system || !m.content.trim()) return;
    try {
      hooks.onChatFromDiscord({
        author: shorten(line(m.member?.displayName ?? m.author.globalName ?? m.author.username), 80),
        text: shorten(m.content),
      });
    } catch { log('Discord chat callback failed.'); }
  };
  async function loadChannels(c: Client) {
    if (!guild) return;
    try {
      const all = await guild.channels.fetch();
      channelList = [...all.values()]
        .filter((ch): ch is TextChannel => ch?.type === ChannelType.GuildText && !!c.user && !!ch.permissionsFor(c.user)?.has('ViewChannel'))
        .sort((a, b) => a.rawPosition - b.rawPosition)
        .map((ch) => ({ id: ch.id, name: ch.name }));
    } catch {
      channelList = null;
    }
  }
  let channelTimer: ReturnType<typeof setTimeout> | undefined;
  // Mehrere Änderungen auf einmal (Kategorie verschoben) nur einmal laden.
  const channelsChanged = (ch: object | null) => {
    if (!active || !client || !ch || !('guildId' in ch) || ch.guildId !== settings.guildId) return;
    clearTimeout(channelTimer);
    const c = client;
    channelTimer = setTimeout(() => void loadChannels(c).catch(() => {}), 2000);
    channelTimer.unref?.();
  };
  // Slash-Befehle: zuerst „denkt nach …“ (Discord gibt nur 3 Sekunden), dann die Antwort. Jeder Fehler endet in einer Antwort.
  const interact = (i: Interaction) => {
    if (!active || !i.inGuild() || i.guildId !== settings.guildId) return;
    if (i.isAutocomplete()) {
      void (async () => {
        let names: string[] = [];
        // Vorschläge lassen sich nicht aufschieben: nach 2 Sekunden lieber leer antworten als zu spät.
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<string[]>((resolve) => { timer = setTimeout(() => resolve([]), 2000); });
        try {
          names = await Promise.race([hooks.onAutocomplete?.(String(i.options.getFocused() ?? '').slice(0, 16)) ?? Promise.resolve([]), late]);
        } catch { /* keine Vorschläge */ } finally { clearTimeout(timer); }
        await i.respond(names.slice(0, 25).map((n) => ({ name: n, value: n }))).catch(() => {});
      })();
      return;
    }
    if (!i.isChatInputCommand()) return;
    void (async () => {
      // /bescheid ist privat: nur der, der fragt, sieht die Antwort.
      try { await i.deferReply(i.commandName === 'bescheid' ? { flags: MessageFlags.Ephemeral } : undefined); } catch { return; }
      let embed: Embed;
      try {
        if (i.commandName === 'status') {
          embed = statusEmbed({ ...latest, names: latest.names.map(line), hasIcon: false }, avatar());
        } else {
          const options: Record<string, string | undefined> = {};
          for (const o of i.options.data) if (typeof o.value === 'string') options[o.name] = shorten(line(o.value), 100);
          embed = (await hooks.onCommand?.({ name: i.commandName, options, user: i.user?.username ? shorten(line(i.user.username), 40) : undefined, ...(i.user?.id ? { userId: i.user.id } : {}) })) ?? errorEmbed('Diesen Befehl kenne ich nicht.');
        }
      } catch {
        embed = errorEmbed('Das ging gerade nicht. Versuch es gleich nochmal.');
      }
      await i.editReply({ embeds: [embed], allowedMentions: mentions() }).catch(() => log('Discord command reply failed.'));
    })();
  };
  // Eigene Info-Karten aus den Pins, einmal pro Start gesucht: so lassen sich alte Karten wiederfinden und
  // abgeschaltete oder verschobene Karten aufräumen, auch nach einem Neustart.
  let found: Message[] = [];
  const scanned = new Set<string>();
  let cardsSet = false;
  async function textChannel(id: string): Promise<TextChannel> {
    if (!guild || !client?.user) throw new Error('no guild');
    const ch = await guild.channels.fetch(id);
    if (ch?.type !== ChannelType.GuildText || ch.guildId !== settings.guildId) throw new Error('not a text channel');
    return ch;
  }
  async function ownInfoPins(ch: TextChannel): Promise<Message[]> {
    const out: Message[] = [];
    let before: string | undefined;
    for (;;) {
      const pins = await ch.messages.fetchPins({ limit: 50, ...(before ? { before } : {}) });
      for (const p of pins.items) if (p.message.author.id === client?.user?.id && isInfo(p.message)) out.push(p.message);
      if (!pins.hasMore || !pins.items.length) return out;
      before = pins.items[pins.items.length - 1]!.pinnedAt.toISOString();
    }
  }
  async function scan(): Promise<Message[]> {
    const ids = new Set([...(channelList ?? []).map((c) => c.id), ...cards.map((c) => c.channelId), settings.statusChannelId, settings.chatChannelId]);
    const all: Message[] = [];
    for (const id of ids) {
      if (scanned.has(id)) continue;
      scanned.add(id);
      try {
        const ch = await textChannel(id);
        // Ohne Verlauf-Recht liefert Discord eine leere Pin-Liste: dort nichts annehmen.
        if (!client?.user || !ch.permissionsFor(client.user)?.has(['ViewChannel', 'ReadMessageHistory'])) continue;
        all.push(...await ownInfoPins(ch));
      } catch { /* Kanal nicht lesbar: dort weder finden noch aufräumen */ }
    }
    return all;
  }
  const footerOf = (m: Message) => m.embeds?.[0]?.footer?.text;
  async function syncCard(c: InfoCard, pinned: Message[]) {
    const ch = await textChannel(c.channelId);
    if (!client?.user || !ch.permissionsFor(client.user)?.has(['ViewChannel', 'ReadMessageHistory', 'SendMessages', 'EmbedLinks'])) throw new Error('missing permissions');
    const body = { embeds: [c.embed], allowedMentions: mentions() };
    const footer = infoFooter(c.key);
    let msg = cardMsgs.get(c.key);
    if (msg && msg.channelId !== c.channelId) msg = undefined;
    msg ??= pinned.find((m) => m.channelId === c.channelId && footerOf(m) === footer);
    if (msg) {
      try {
        cardMsgs.set(c.key, await msg.edit(body));
        return;
      } catch (err) {
        // Nur wenn die Karte gelöscht wurde, neu schicken; sonst nicht doppelt posten.
        if ((err as { code?: number }).code !== 10008) throw err;
        cardMsgs.delete(c.key);
      }
    }
    const sent = await ch.send(body);
    try {
      await sent.pin();
    } catch (err) {
      // Ohne Anheften fände die Brücke die Karte beim nächsten Start nicht wieder und würde sie doppelt posten.
      await sent.delete().catch(() => {});
      throw err;
    }
    cardMsgs.set(c.key, sent);
  }
  async function syncCards() {
    if (!active || !cardsSet) return;
    const key = JSON.stringify(cards);
    if (key === sentCards) return;
    if (key === cardsFailedKey && Date.now() - cardsFailedAt < CARD_RETRY) return;
    found = [...found, ...await scan()];
    const failedCards: InfoCard['key'][] = [];
    for (const c of cards) {
      const each = JSON.stringify(c);
      if (sentEach.get(c.key) === each && cardMsgs.has(c.key)) continue;
      try { await syncCard(c, found); sentEach.set(c.key, each); } catch { failedCards.push(c.key); }
    }
    // Aufräumen: eigene Karten, die nicht mehr gewollt sind (abgeschaltet, verschoben, doppelt). Nie bei einem Fehler für denselben Schlüssel.
    const keep = new Set(cards.flatMap((c) => { const m = cardMsgs.get(c.key); return m ? [m.id] : []; }));
    for (const k of [...cardMsgs.keys()]) if (!cards.some((c) => c.key === k)) cardMsgs.delete(k);
    const stale = found.filter((m) => !keep.has(m.id) && !failedCards.some((k) => footerOf(m) === infoFooter(k)));
    for (const m of stale) await m.delete().catch(() => log('Discord info card cleanup failed.'));
    found = found.filter((m) => keep.has(m.id));
    cardNotes = failedCards.map((k) => `Info-Karte „${CARD_LABEL[k]}“ ging nicht. Der Bot braucht in dem Kanal: ansehen, Verlauf lesen, senden, Links einbetten, Nachrichten anheften.`);
    if (failedCards.length) {
      cardsFailedKey = key;
      cardsFailedAt = Date.now();
      log('Discord info card failed.');
    } else {
      sentCards = key;
    }
  }
  async function cleanup() {
    active = false;
    if (timer) clearTimeout(timer);
    timer = undefined;
    const previous = client;
    client = undefined;
    chat = undefined;
    webhook = undefined;
    if (previous) {
      previous.off(Events.MessageCreate, receive);
      previous.off(Events.InteractionCreate, interact);
      previous.off(Events.ChannelCreate, channelsChanged);
      previous.off(Events.ChannelUpdate, channelsChanged);
      previous.off(Events.ChannelDelete, channelsChanged);
      clearTimeout(channelTimer);
      try { await previous.destroy(); } finally { previous.removeAllListeners(); }
    }
  }
  return {
    start: () => queue(async () => {
      if (active) return;
      const next = new Client({
        intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
        allowedMentions: mentions(),
      });
      client = next;
      next.on(Events.Error, () => log('Discord client error.'));
      let readyTimer: ReturnType<typeof setTimeout> | undefined;
      let readyListener: () => void = () => {};
      try {
        const ready = new Promise<void>((resolve, reject) => {
          readyListener = resolve;
          next.once(Events.ClientReady, readyListener);
          readyTimer = setTimeout(() => reject(new Error('Discord ready timeout.')), 30_000);
        });
        await Promise.all([ready, next.login(settings.token)]);
        clearTimeout(readyTimer);
        guild = await next.guilds.fetch(settings.guildId);
        // Kanalliste für die Info-Karten; geht das nicht, bleiben nur die fest eingestellten Kanäle.
        await loadChannels(next);
        const [statusChannel, chatChannel] = await Promise.all([
          guild.channels.fetch(settings.statusChannelId), guild.channels.fetch(settings.chatChannelId),
        ]);
        if (statusChannel?.type !== ChannelType.GuildText || chatChannel?.type !== ChannelType.GuildText ||
          statusChannel.guildId !== settings.guildId || chatChannel.guildId !== settings.guildId) {
          throw new Error('Discord channels must be guild text channels.');
        }
        // Missing history permission can make pin discovery return an empty page.
        if (!next.user || !statusChannel.permissionsFor(next.user)?.has(['ViewChannel', 'ReadMessageHistory']) ||
          !chatChannel.permissionsFor(next.user)?.has(['ViewChannel', 'ReadMessageHistory'])) {
          throw new Error('Discord channel history permission is required.');
        }
        chat = chatChannel;
        statusCh = statusChannel;
        const webhooks = await chat.fetchWebhooks();
        webhook = webhooks.find(w => w.name === 'Mainframe' && w.owner?.id === next.user?.id && !!w.token)
          ?? await chat.createWebhook({ name: 'Mainframe' });
        if (message) {
          // Never replace a remembered message, even if deleted remotely.
          message = await statusChannel.messages.fetch(message.id);
        } else {
          let before: string | undefined;
          do {
            const pins = await statusChannel.messages.fetchPins({ limit: 50, ...(before ? { before } : {}) });
            message = pins.items.find(p => p.message.author.id === next.user?.id && !p.message.webhookId && !isInfo(p.message))?.message;
            if (message || !pins.hasMore || !pins.items.length) break;
            before = pins.items[pins.items.length - 1]!.pinnedAt.toISOString();
          } while (!message);
        }
        if (!message) {
          message = await statusChannel.send(payload());
          markSent();
          lastEdit = Date.now();
          dirty = false;
        }
        if (!message.pinned) await message.pin();
        active = true;
        dirty = true;
        // Nach dem Start einmal sicher bearbeiten (Aussehen kann sich mit einer neuen Version geändert haben).
        sentKey = '';
        next.on(Events.MessageCreate, receive);
        next.on(Events.InteractionCreate, interact);
        // Neuer, umbenannter oder gelöschter Kanal: Liste neu laden, beim nächsten Takt kommen die Karten.
        next.on(Events.ChannelCreate, channelsChanged);
        next.on(Events.ChannelUpdate, channelsChanged);
        next.on(Events.ChannelDelete, channelsChanged);
        // Befehle pro Server anmelden: sofort sichtbar. Geht es nicht (Bot ohne „applications.commands“), läuft der Rest trotzdem.
        try {
          await guild.commands.set(COMMAND_DEFS);
          commandNote = null;
        } catch {
          commandNote = 'Die Befehle sind nicht angemeldet. Lad den Bot mit den Scopes „bot“ und „applications.commands“ neu ein.';
          log('Discord commands could not be registered.');
        }
        sentCards = '';
        sentEach.clear();
        cardsFailedKey = '';
        found = [];
        scanned.clear();
        await flush();
        await syncCards();
        log('Discord bridge started.');
      } catch {
        await cleanup();
        throw new Error('Discord bridge start failed. Check configuration, intents and permissions.');
      } finally {
        if (readyTimer) clearTimeout(readyTimer);
        next.off(Events.ClientReady, readyListener);
      }
    }),
    stop: () => queue(async () => {
      await cleanup();
      log('Discord bridge stopped.');
    }),
    setStatus: s => {
      const snapshot = { ...s, names: [...s.names], icon: s.icon ? Buffer.from(s.icon) : null };
      return queue(async () => { latest = snapshot; dirty = true; await flush(); });
    },
    postChat: m => {
      const snapshot = { ...m };
      return queue(async () => {
        if (!active || !webhook) throw new Error('Discord bridge is not running.');
        if (!snapshot.text.trim()) return;
        try {
          await webhook.send({
            content: shorten(snapshot.text), username: shorten(`${snapshot.badge ? `[${line(snapshot.badge).trim()}] ` : ''}${line(snapshot.player).trim() || 'Player'}`, 80),
            avatarURL: headUrl(snapshot.player, snapshot.uuid),
            allowedMentions: mentions(),
          });
        } catch { throw new Error('Discord chat send failed.'); }
      });
    },
    setCards: c => {
      const snapshot = c.map((x) => ({ ...x, embed: structuredClone(x.embed) }));
      return queue(async () => { cards = snapshot; cardsSet = true; await syncCards(); });
    },
    notes: () => (active ? [...(commandNote ? [commandNote] : []), ...cardNotes] : []),
    channels: () => (active && channelList ? channelList.map((c) => ({ ...c })) : null),
    postTo(channelId, embed) {
      const snapshot = { ...embed };
      return queue(async () => {
        if (!active) throw new Error('Discord bridge is not running.');
        const ch = await textChannel(channelId);
        if (!client?.user || !ch.permissionsFor(client.user)?.has(['ViewChannel', 'SendMessages', 'EmbedLinks'])) throw new Error('missing permissions');
        await ch.send({ embeds: [snapshot], allowedMentions: mentions() });
      });
    },
    async dm(userId, embed) {
      if (!active || !client || !guild || !/^\d{15,22}$/.test(userId)) return false;
      try {
        // Nur Mitglieder dieses Servers: wer ihn verlassen hat, bekommt nichts mehr.
        const member = await guild.members.fetch(userId);
        await member.send({ embeds: [embed], allowedMentions: mentions() });
        return true;
      } catch {
        return false;
      }
    },
    postEvent: e => {
      const snapshot = { ...e };
      return queue(async () => {
        if (!active || !chat) throw new Error('Discord bridge is not running.');
        try {
          const text = shorten(line(snapshot.text));
          await chat.send(can(chat, 'EmbedLinks')
            ? { embeds: [eventEmbed({ kind: snapshot.kind, player: snapshot.player ? line(snapshot.player) : undefined, uuid: snapshot.uuid, text }, avatar())], allowedMentions: mentions() }
            : { content: text, allowedMentions: mentions() });
        } catch { throw new Error('Discord event send failed.'); }
      });
    },
  };
}
