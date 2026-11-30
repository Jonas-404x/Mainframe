import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDiscordBridge } from '../src/discord/bridge.ts';
import type { DiscordBridge, DiscordConfig, DiscordStatus } from '../src/discord/bridge.ts';

const mock = vi.hoisted(() => ({
  instances: [] as any[], channels: new Map<string, any>(), loginFailure: false,
  ready: true, options: undefined as any, commandsSet: undefined as any,
  /** Alle Kanäle (guild.channels.fetch() ohne ID); undefined wie bisher. */
  list: undefined as Map<string, any> | undefined,
}));
vi.mock('discord.js', async () => {
  const { EventEmitter } = await import('node:events');
  return {
    ChannelType: { GuildText: 0 },
    GatewayIntentBits: { Guilds: 1, GuildMessages: 512, MessageContent: 32768 },
    Events: { ClientReady: 'clientReady', MessageCreate: 'messageCreate', InteractionCreate: 'interactionCreate', Error: 'error', ChannelCreate: 'channelCreate', ChannelUpdate: 'channelUpdate', ChannelDelete: 'channelDelete' },
    Client: class extends EventEmitter {
      user = { id: 'bot-placeholder' };
      guilds = { fetch: vi.fn(async () => ({ channels: {
        fetch: vi.fn(async (key?: string) => (key === undefined ? mock.list : mock.channels.get(key))),
      }, commands: { set: mock.commandsSet } })) };
      login = vi.fn(async () => {
        if (mock.loginFailure) throw new Error('private diagnostic');
        if (mock.ready) this.emit('clientReady');
      });
      destroy = vi.fn(async () => {});
      constructor(options: unknown) { super(); mock.options = options; mock.instances.push(this); }
    },
  };
});

const config: DiscordConfig = {
  token: 'token-placeholder', guildId: 'guild-placeholder',
  statusChannelId: 'status-placeholder', chatChannelId: 'chat-placeholder',
};
const status: DiscordStatus = {
  online: true, players: 1, max: 20, names: ['Player_Example'], version: 'test-version',
};
let bridge: DiscordBridge;
let statusChannel: any;
let chatChannel: any;
let message: any;
let webhook: any;
let onChat: ReturnType<typeof vi.fn>;
let log: ReturnType<typeof vi.fn>;
const incoming = (overrides = {}) => ({
  guildId: config.guildId, channelId: config.chatChannelId,
  author: { bot: false, username: 'Discord_Example', globalName: null },
  member: { displayName: 'Display_Example' }, content: 'hello', webhookId: null, system: false,
  ...overrides,
});
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));
  mock.instances = []; mock.channels.clear(); mock.loginFailure = false; mock.ready = true; mock.list = undefined;
  mock.commandsSet = vi.fn(async () => {});
  message = {
    id: 'message-placeholder', author: { id: 'bot-placeholder' }, pinned: true, webhookId: null,
    edit: vi.fn(async () => message),
    pin: vi.fn(async () => { message.pinned = true; }),
  };
  webhook = { name: 'Mainframe', owner: { id: 'bot-placeholder' }, token: 'webhook-placeholder',
    send: vi.fn(async () => {}) };
  statusChannel = { type: 0, guildId: config.guildId,
    permissionsFor: vi.fn(() => ({ has: () => true })),
    messages: { fetchPins: vi.fn(async () => ({ items: [{ message }], hasMore: false })),
      fetch: vi.fn(async () => message) }, send: vi.fn(async () => message) };
  chatChannel = { type: 0, guildId: config.guildId,
    permissionsFor: vi.fn(() => ({ has: () => true })),
    fetchWebhooks: vi.fn(async () => [webhook]),
    createWebhook: vi.fn(async () => webhook), send: vi.fn(async () => {}) };
  mock.channels.set(config.statusChannelId, statusChannel);
  mock.channels.set(config.chatChannelId, chatChannel);
  onChat = vi.fn(); log = vi.fn();
  bridge = createDiscordBridge(config, { onChatFromDiscord: onChat, log });
});
afterEach(async () => { await bridge.stop(); vi.useRealTimers(); });

describe('Discord bridge', () => {
  it('uses the required intents and reuses the pinned bot message', async () => {
    await Promise.all([bridge.start(), bridge.start()]);
    expect(mock.instances).toHaveLength(1);
    expect(mock.options.intents).toEqual([1, 512, 32768]);
    expect(mock.options.allowedMentions).toEqual({ parse: [] });
    expect(statusChannel.messages.fetchPins).toHaveBeenCalledTimes(1);
    expect(statusChannel.send).not.toHaveBeenCalled();
    expect(message.edit.mock.calls[0][0].allowedMentions).toEqual({ parse: [] });
  });
  it('creates and pins exactly one status message', async () => {
    statusChannel.messages.fetchPins.mockResolvedValue({ items: [], hasMore: false });
    message.pinned = false;
    await bridge.setStatus(status);
    await bridge.start();
    expect(statusChannel.send).toHaveBeenCalledTimes(1);
    expect(message.pin).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(statusChannel.send.mock.calls[0][0].embeds[0])).toContain('1 / 20');
    expect(message.edit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(message.edit).toHaveBeenCalledTimes(1);
  });
  it('paginates pins and ignores other bots', async () => {
    const other = { ...message, author: { id: 'other-bot-placeholder' } };
    statusChannel.messages.fetchPins
      .mockResolvedValueOnce({ items: [{ message: other, pinnedAt: new Date(0) }], hasMore: true })
      .mockResolvedValueOnce({ items: [{ message }], hasMore: false });
    await bridge.start();
    expect(statusChannel.messages.fetchPins).toHaveBeenCalledTimes(2);
    expect(statusChannel.messages.fetchPins.mock.calls[1][0].before).toBe(new Date(0).toISOString());
    expect(statusChannel.send).not.toHaveBeenCalled();
  });
  it('coalesces rapid statuses and snapshots caller data', async () => {
    await bridge.start();
    const next = { ...status, names: ['Player_Example', 'Second_Example'] };
    const update = bridge.setStatus(next);
    next.names.push('Mutated_Example');
    await update;
    await vi.advanceTimersByTimeAsync(9_999);
    expect(message.edit).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(message.edit).toHaveBeenCalledTimes(2);
    const body = JSON.stringify(message.edit.mock.calls[1][0].embeds[0]);
    expect(body).toContain('Server ist online'); expect(body).toContain('Second_Example');
    expect(body).toContain('test-version'); expect(body).not.toContain('Mutated_Example');
    await bridge.setStatus({ ...status, players: 2 });
    await bridge.setStatus({ ...status, players: 3 });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(message.edit).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(message.edit.mock.calls[2][0].embeds[0])).toContain('3 / 20');
  });
  it('creates only an owned usable webhook and sends capped mention-safe chat', async () => {
    chatChannel.fetchWebhooks.mockResolvedValue([{ ...webhook, owner: { id: 'other-placeholder' } }]);
    await bridge.start();
    expect(chatChannel.createWebhook).toHaveBeenCalledWith({ name: 'Mainframe' });
    await bridge.postChat({ player: 'Player/Example', text: '@everyone ' + 'x'.repeat(2500) });
    const payload = webhook.send.mock.calls[0][0];
    expect(payload.content).toHaveLength(2000);
    expect(payload.allowedMentions).toEqual({ parse: [] });
    expect(payload.username).toBe('Player/Example');
    expect(payload.avatarURL).toBe('https://mc-heads.net/avatar/Player%2FExample/64');
    await bridge.postChat({ player: 'Player_Example', text: '  ' });
    expect(webhook.send).toHaveBeenCalledTimes(1);
    // Mit UUID: Kopf über die UUID, sonst liefert mc-heads oft Steve.
    await bridge.postChat({ player: 'Player_Example', uuid: 'A69F5D23-4BD0-4DB8-A416-D50D6F82BAA2', text: 'hi' });
    expect(webhook.send.mock.calls[1][0].avatarURL).toBe('https://mc-heads.net/avatar/a69f5d234bd04db8a416d50d6f82baa2/64');
    await bridge.postChat({ player: 'Player_Example', uuid: '../x', text: 'hi' });
    expect(webhook.send.mock.calls[2][0].avatarURL).toBe('https://mc-heads.net/avatar/Player_Example/64');
    // Badge steht vor dem Namen, der Kopf bleibt der des Spielers.
    await bridge.postChat({ player: 'Player_Example', badge: 'Admin', text: 'hi' });
    expect(webhook.send.mock.calls[3][0]).toMatchObject({ username: '[Admin] Player_Example', avatarURL: 'https://mc-heads.net/avatar/Player_Example/64' });
  });
  it('uses the uuid for event heads', async () => {
    await bridge.start();
    await bridge.postEvent({ kind: 'join', player: 'Player_Example', uuid: 'a69f5d23-4bd0-4db8-a416-d50d6f82baa2', text: 'x' });
    expect(chatChannel.send.mock.calls[0][0].embeds[0].author.icon_url).toBe('https://mc-heads.net/avatar/a69f5d234bd04db8a416d50d6f82baa2/64');
  });
  it('forwards only human text in the configured guild and channel', async () => {
    await bridge.start();
    const client = mock.instances[0];
    for (const item of [
      incoming({ channelId: 'other-channel-placeholder' }), incoming({ guildId: 'other-guild-placeholder' }),
      incoming({ author: { bot: true } }), incoming({ webhookId: 'webhook-placeholder' }),
      incoming({ content: ' ' }), incoming({ system: true }),
    ]) client.emit('messageCreate', item);
    expect(onChat).not.toHaveBeenCalled();
    client.emit('messageCreate', incoming({ content: 'x'.repeat(2500) }));
    expect(onChat).toHaveBeenCalledWith({ author: 'Display_Example', text: 'x'.repeat(1999) + '…' });
    onChat.mockImplementation(() => { throw new Error('callback diagnostic'); });
    expect(() => client.emit('messageCreate', incoming())).not.toThrow();
    expect(log).toHaveBeenCalledWith('Discord chat callback failed.');
  });
  it.each(['join', 'leave', 'death', 'advancement', 'start', 'stop'] as const)(
    'posts a single capped embed line for %s', async kind => {
      await bridge.start();
      await bridge.postEvent({ kind, player: 'Player_Example', text: '@everyone\n' + 'x'.repeat(2200) });
      const payload = chatChannel.send.mock.calls[0][0];
      const author = payload.embeds[0].author;
      expect(author.name.length).toBeLessThanOrEqual(256);
      expect(author.name).not.toContain('\n');
      expect(author.icon_url).toBe('https://mc-heads.net/avatar/Player_Example/64');
      expect(payload.content).toBeUndefined();
      expect(payload.allowedMentions).toEqual({ parse: [] });
    },
  );
  it('falls back to text and leaves the icon out when permissions are missing', async () => {
    chatChannel.permissionsFor = vi.fn(() => ({ has: (p: unknown) => p !== 'EmbedLinks' }));
    statusChannel.permissionsFor = vi.fn(() => ({ has: (p: unknown) => p !== 'AttachFiles' }));
    await bridge.setStatus({ ...status, icon: Buffer.from([0x89, 0x50]) });
    await bridge.start();
    const edit = message.edit.mock.calls.at(-1)[0];
    expect(edit.files).toBeUndefined();
    expect(edit.embeds[0].thumbnail).toBeUndefined();
    await bridge.postEvent({ kind: 'join', player: 'Player_Example', text: 'Player_Example ist beigetreten' });
    expect(chatChannel.send.mock.calls[0][0]).toEqual({ content: 'Player_Example ist beigetreten', allowedMentions: { parse: [] } });
  });
  it('only edits the status message when something changed and attaches the icon', async () => {
    await bridge.setStatus(status);
    await bridge.start();
    await vi.advanceTimersByTimeAsync(10_000);
    const edits = message.edit.mock.calls.length;
    await bridge.setStatus({ ...status });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(message.edit).toHaveBeenCalledTimes(edits);
    const icon = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    await bridge.setStatus({ ...status, icon });
    await vi.advanceTimersByTimeAsync(10_000);
    const last = message.edit.mock.calls.at(-1)[0];
    expect(last.files[0].name).toBe('server-icon.png');
    expect(last.embeds[0].thumbnail.url).toBe('attachment://server-icon.png');
  });
  it('stops timers, listeners and clients, then restarts without reposting', async () => {
    await bridge.start(); await bridge.setStatus(status);
    const first = mock.instances[0];
    await Promise.all([bridge.stop(), bridge.stop()]);
    expect(first.destroy).toHaveBeenCalledTimes(1);
    expect(first.listenerCount('messageCreate')).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    await expect(bridge.postChat({ player: 'Player_Example', text: 'hello' })).rejects.toThrow('not running');
    await expect(bridge.postEvent({ kind: 'start', text: 'hello' })).rejects.toThrow('not running');
    await bridge.start();
    expect(mock.instances).toHaveLength(2);
    expect(statusChannel.messages.fetch).toHaveBeenCalledWith(message.id);
    expect(statusChannel.messages.fetchPins).toHaveBeenCalledTimes(1);
    expect(statusChannel.send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(message.edit).toHaveBeenCalledTimes(2);
  });
  it('never replaces a deleted remembered status message', async () => {
    await bridge.start(); await bridge.stop();
    statusChannel.messages.fetch.mockRejectedValue(new Error('missing'));
    await expect(bridge.start()).rejects.toThrow('start failed');
    expect(statusChannel.send).not.toHaveBeenCalled();
    expect(mock.instances[1].destroy).toHaveBeenCalledTimes(1);
  });
  it('retains the created message if pinning fails', async () => {
    statusChannel.messages.fetchPins.mockResolvedValue({ items: [], hasMore: false });
    message.pinned = false;
    message.pin.mockRejectedValueOnce(new Error('permission'));
    await expect(bridge.start()).rejects.toThrow('start failed');
    await bridge.start();
    expect(statusChannel.send).toHaveBeenCalledTimes(1);
    expect(message.pin).toHaveBeenCalledTimes(2);
  });
  it('cleans up failed login and allows retry', async () => {
    mock.loginFailure = true;
    await expect(bridge.start()).rejects.toThrow('start failed');
    expect(mock.instances[0].destroy).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    mock.loginFailure = false;
    await bridge.start();
  });
  it('times out readiness and cleans up', async () => {
    mock.ready = false;
    const result = expect(bridge.start()).rejects.toThrow('start failed');
    await vi.advanceTimersByTimeAsync(30_000); await result;
    expect(mock.instances[0].destroy).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('rejects invalid channels without posting', async () => {
    chatChannel.type = 2;
    await expect(bridge.start()).rejects.toThrow('start failed');
    expect(statusChannel.send).not.toHaveBeenCalled();
  });
  it('refuses to create a duplicate when history permission is missing', async () => {
    statusChannel.permissionsFor.mockReturnValue({ has: () => false });
    await expect(bridge.start()).rejects.toThrow('start failed');
    expect(statusChannel.messages.fetchPins).not.toHaveBeenCalled();
    expect(statusChannel.send).not.toHaveBeenCalled();
  });
  it('waits for an in-flight status edit before stopping', async () => {
    await bridge.start();
    await vi.advanceTimersByTimeAsync(10_000);
    let finish!: () => void;
    message.edit.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const update = bridge.setStatus(status);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    const stopped = bridge.stop();
    expect(mock.instances[0].destroy).not.toHaveBeenCalled();
    finish();
    await Promise.all([update, stopped]);
    expect(mock.instances[0].destroy).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('returns generic send errors without leaking raw diagnostics', async () => {
    await bridge.start();
    webhook.send.mockRejectedValueOnce(new Error('private diagnostic'));
    chatChannel.send.mockRejectedValueOnce(new Error('private diagnostic'));
    await expect(bridge.postChat({ player: 'Player_Example', text: 'hello' }))
      .rejects.toThrow('Discord chat send failed.');
    await expect(bridge.postEvent({ kind: 'start', text: 'hello' }))
      .rejects.toThrow('Discord event send failed.');
  });
  it('retries timer edit errors without duplicates or unhandled rejections', async () => {
    await bridge.start(); await bridge.setStatus(status);
    message.edit.mockRejectedValueOnce(new Error('REST failure'));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(log).toHaveBeenCalledWith('Discord status update failed; retry scheduled.');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(message.edit).toHaveBeenCalledTimes(3);
    expect(statusChannel.send).not.toHaveBeenCalled();
  });
  it('caps the status embed and preserves Unicode boundaries', async () => {
    await bridge.setStatus({ ...status, names: ['😀'.repeat(2000)] });
    await bridge.start();
    const fields = message.edit.mock.calls[0][0].embeds[0].fields as { value: any }[];
    for (const f of fields) {
      expect(f.value.length).toBeLessThanOrEqual(1024);
      expect(f.value.isWellFormed()).toBe(true);
    }
  });

  describe('slash commands', () => {
    const interaction = (over: Record<string, unknown> = {}) => ({
      guildId: config.guildId, inGuild: () => true, isAutocomplete: () => false, isChatInputCommand: () => true,
      commandName: 'stats', user: { username: 'jonas' }, options: { data: [{ name: 'spieler', value: 'Steve\nX' }], getFocused: () => 'St' },
      deferReply: vi.fn(async () => {}), editReply: vi.fn(async (_body: any) => {}), respond: vi.fn(async (_list: any) => {}),
      ...over,
    });
    const run = async (i: any) => {
      mock.instances[0].emit('interactionCreate', i);
      await vi.advanceTimersByTimeAsync(0);
    };
    it('registers the commands for the guild and answers via the hook', async () => {
      const onCommand = vi.fn(async () => ({ title: 'Antwort' }));
      bridge = createDiscordBridge(config, { onChatFromDiscord: onChat, onCommand, log });
      await bridge.start();
      expect(mock.commandsSet).toHaveBeenCalledTimes(1);
      expect(mock.commandsSet.mock.calls[0][0].map((c: any) => c.name)).toEqual(['status', 'online', 'spielzeit', 'stats', 'top', 'bescheid', 'adresse', 'start', 'version', 'hilfe']);
      expect(bridge.notes()).toEqual([]);
      const i = interaction();
      await run(i);
      expect(i.deferReply).toHaveBeenCalled();
      expect(onCommand).toHaveBeenCalledWith({ name: 'stats', options: { spieler: 'Steve X' }, user: 'jonas' });
      expect(i.editReply).toHaveBeenCalledWith({ embeds: [{ title: 'Antwort' }], allowedMentions: { parse: [] } });
    });
    it('answers /status itself and every failure with an error embed', async () => {
      const onCommand = vi.fn(async () => { throw new Error('secret'); });
      bridge = createDiscordBridge(config, { onChatFromDiscord: onChat, onCommand, log });
      await bridge.setStatus(status);
      await bridge.start();
      const st = interaction({ commandName: 'status' });
      await run(st);
      expect(JSON.stringify(st.editReply.mock.calls[0][0].embeds[0])).toContain('1 / 20');
      const bad = interaction();
      await run(bad);
      const text = JSON.stringify(bad.editReply.mock.calls[0][0]);
      expect(text).toContain('Versuch es gleich nochmal');
      expect(text).not.toContain('secret');
    });
    it('answers autocomplete with nothing when the lookup is too slow', async () => {
      const onAutocomplete = vi.fn(() => new Promise<string[]>(() => {}));
      bridge = createDiscordBridge(config, { onChatFromDiscord: onChat, onAutocomplete, log });
      await bridge.start();
      const ac = interaction({ isAutocomplete: () => true });
      mock.instances[0].emit('interactionCreate', ac);
      await vi.advanceTimersByTimeAsync(2000);
      expect(ac.respond).toHaveBeenCalledWith([]);
    });
    it('ignores other guilds and suggests player names', async () => {
      const onCommand = vi.fn(async () => ({}));
      const onAutocomplete = vi.fn(async () => ['Steve', 'Stone']);
      bridge = createDiscordBridge(config, { onChatFromDiscord: onChat, onCommand, onAutocomplete, log });
      await bridge.start();
      await run(interaction({ guildId: 'other-guild-placeholder' }));
      expect(onCommand).not.toHaveBeenCalled();
      const ac = interaction({ isAutocomplete: () => true });
      await run(ac);
      expect(onAutocomplete).toHaveBeenCalledWith('St');
      expect(ac.respond).toHaveBeenCalledWith([{ name: 'Steve', value: 'Steve' }, { name: 'Stone', value: 'Stone' }]);
    });
    it('keeps running and leaves a note when commands cannot be registered', async () => {
      mock.commandsSet = vi.fn(async () => { throw new Error('Missing Access'); });
      await bridge.start();
      expect(bridge.notes()[0]).toContain('applications.commands');
      await bridge.setStatus(status);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(message.edit).toHaveBeenCalled();
    });
  });

  describe('info cards', () => {
    let infoChannel: any;
    let sent: any[];
    const card = (title: string) => ({ key: 'befehle' as const, channelId: 'info-placeholder', embed: { title, footer: { text: 'Mainframe · Info · befehle' } } });
    beforeEach(() => {
      sent = [];
      infoChannel = { type: 0, guildId: config.guildId,
        permissionsFor: vi.fn(() => ({ has: () => true })),
        messages: { fetchPins: vi.fn(async () => ({ items: [], hasMore: false })) },
        send: vi.fn(async (body: any) => {
          const m: any = { id: `card-${sent.length}`, channelId: 'info-placeholder', author: { id: 'bot-placeholder' }, embeds: body.embeds,
            pin: vi.fn(async () => {}), delete: vi.fn(async () => {}), edit: vi.fn(async (b: any) => ({ ...m, embeds: b.embeds })) };
          sent.push(m);
          return m;
        }) };
      mock.channels.set('info-placeholder', infoChannel);
    });
    it('reloads the channel list when a channel is created', async () => {
      const text = (id: string, name: string) => ({ id, name, type: 0, rawPosition: 1, permissionsFor: () => ({ has: () => true }) });
      mock.list = new Map([['a', text('a', 'regeln')]]);
      await bridge.start();
      expect(bridge.channels()?.map((c) => c.name)).toEqual(['regeln']);
      mock.list.set('b', text('b', '🏆𝗕𝗘𝗦𝗧𝗘𝗡𝗟𝗜𝗦𝗧𝗘'));
      mock.instances.at(-1).emit('channelCreate', { guildId: 'other-guild' });
      mock.instances.at(-1).emit('channelCreate', { guildId: config.guildId });
      await vi.advanceTimersByTimeAsync(2500);
      expect(bridge.channels()?.map((c) => c.name)).toEqual(['regeln', '🏆𝗕𝗘𝗦𝗧𝗘𝗡𝗟𝗜𝗦𝗧𝗘']);
    });
    it('posts and pins a card once, edits it only when it changes', async () => {
      await bridge.start();
      await bridge.setCards([card('A')]);
      expect(infoChannel.send).toHaveBeenCalledTimes(1);
      expect(sent[0].pin).toHaveBeenCalled();
      await bridge.setCards([card('A')]);
      expect(infoChannel.send).toHaveBeenCalledTimes(1);
      expect(sent[0].edit).not.toHaveBeenCalled();
      await bridge.setCards([card('B')]);
      expect(sent[0].edit).toHaveBeenCalledTimes(1);
      expect(infoChannel.send).toHaveBeenCalledTimes(1);
    });
    it('finds its pinned card again instead of posting a second one', async () => {
      const old: any = { channelId: 'info-placeholder', author: { id: 'bot-placeholder' }, embeds: [{ footer: { text: 'Mainframe · Info · befehle' } }],
        edit: vi.fn(async () => old) };
      infoChannel.messages.fetchPins.mockResolvedValue({ items: [{ message: old }], hasMore: false });
      await bridge.start();
      await bridge.setCards([card('A')]);
      expect(old.edit).toHaveBeenCalledTimes(1);
      expect(infoChannel.send).not.toHaveBeenCalled();
    });
    it('removes an unpinnable card, leaves a note and does not retry right away', async () => {
      infoChannel.send = vi.fn(async (body: any) => {
        const m: any = { embeds: body.embeds, pin: vi.fn(async () => { throw new Error('Missing Permissions'); }), delete: vi.fn(async () => {}) };
        sent.push(m);
        return m;
      });
      await bridge.start();
      await bridge.setCards([card('A')]);
      expect(sent[0].delete).toHaveBeenCalled();
      expect(bridge.notes().join(' ')).toContain('Befehle');
      await bridge.setCards([card('A')]);
      expect(infoChannel.send).toHaveBeenCalledTimes(1);
    });
    it('follows pin pages and refuses a channel without history permission', async () => {
      const old: any = { channelId: 'info-placeholder', author: { id: 'bot-placeholder' }, embeds: [{ footer: { text: 'Mainframe · Info · befehle' } }],
        edit: vi.fn(async () => old) };
      const other = { message: { author: { id: 'someone' }, embeds: [] }, pinnedAt: new Date('2029-01-01T00:00:00Z') };
      infoChannel.messages.fetchPins
        .mockResolvedValueOnce({ items: [other], hasMore: true })
        .mockResolvedValueOnce({ items: [{ message: old, pinnedAt: new Date('2028-01-01T00:00:00Z') }], hasMore: false });
      await bridge.start();
      await bridge.setCards([card('A')]);
      expect(infoChannel.messages.fetchPins.mock.calls[1][0]).toEqual({ limit: 50, before: '2029-01-01T00:00:00.000Z' });
      expect(old.edit).toHaveBeenCalledTimes(1);
      expect(infoChannel.send).not.toHaveBeenCalled();
      await bridge.stop();
      infoChannel.permissionsFor = vi.fn(() => ({ has: () => false }));
      bridge = createDiscordBridge(config, { onChatFromDiscord: onChat, log });
      await bridge.start();
      await bridge.setCards([card('A')]);
      expect(infoChannel.send).not.toHaveBeenCalled();
      expect(bridge.notes().join(' ')).toContain('Verlauf lesen');
    });
    it('removes cards that were switched off or moved, also after a restart', async () => {
      const rules: any = { id: 'old-rules', channelId: 'info-placeholder', author: { id: 'bot-placeholder' }, embeds: [{ footer: { text: 'Mainframe · Info · regeln' } }],
        delete: vi.fn(async () => {}) };
      const status: any = { id: 'status-like', channelId: 'info-placeholder', author: { id: 'bot-placeholder' }, embeds: [{ title: 'Status' }], delete: vi.fn(async () => {}) };
      infoChannel.messages.fetchPins.mockResolvedValue({ items: [{ message: rules }, { message: status }], hasMore: false });
      await bridge.start();
      await bridge.setCards([card('A')]);
      expect(rules.delete).toHaveBeenCalledTimes(1);
      expect(status.delete).not.toHaveBeenCalled();
      expect(infoChannel.send).toHaveBeenCalledTimes(1);
    });
    it('never mistakes an info card for the status message', async () => {
      const info = { ...message, id: 'info-msg', embeds: [{ footer: { text: 'Mainframe · Info · chat' } }] };
      statusChannel.messages.fetchPins.mockResolvedValue({ items: [{ message: info }], hasMore: false });
      await bridge.start();
      expect(statusChannel.send).toHaveBeenCalledTimes(1);
    });
  });
});
