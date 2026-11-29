# Mainframe Discord bridge

## Install and integrate

The module lives in `apps/server/src/discord/`, its tests in `apps/server/test/discord-bridge.test.ts`.
From the Mainframe repository root, install the only new runtime dependency:

```sh
npm install discord.js@^14.24.0 -w apps/server
npm run test -w apps/server -- src/discord/bridge.test.ts
npm run typecheck -w apps/server
```

Vitest is already a Mainframe development dependency. Tests fully mock discord.js;
they never authenticate or make network requests. Node 24 runs `bridge.ts` directly
using built-in TypeScript stripping. Relative imports must include `.ts`.

Import `createDiscordBridge` from `./discord/bridge.ts` where appropriate. Pass
`{ token, guildId, statusChannelId, chatChannelId }` from the application's private
settings, and `{ onChatFromDiscord, log }` as hooks. No Minecraft implementation
belongs in this module. The application supplies statuses, chat and event text;
it forwards callback text into Minecraft using its own integration.

## Developer Portal

1. Open https://discord.com/developers/applications and create an application.
2. Open **Bot** and create/configure the bot user. Obtain its bot token privately.
   Store it only in the server's secret settings and pass it through `config.token`.
   Never commit it, expose it to the frontend, or include it in logs/screenshots.
3. Under **Privileged Gateway Intents**, enable **Message Content Intent**.
   This is required for ordinary Discord messages to reach the callback.
   Server Members and Presence intents are unnecessary.
4. The code requests exactly `Guilds`, `GuildMessages`, and `MessageContent`.
5. Under **Installation** / **OAuth2 URL Generator**, select a **Guild Install**
   with the `bot` and `applications.commands` scopes. Invite the bot to the intended
   server. The slash commands (`/status`, `/online`, `/spielzeit`, `/stats`, `/top`,
   `/adresse`, `/version`, `/hilfe`) are registered per guild on every start, so they
   show up at once. Without `applications.commands` the bridge still runs and the
   Discord page shows a note.
6. Grant the channel permissions below, including any category/channel overrides.
   Administrator is unnecessary.

| Permission | Status text channel | Chat text channel | Commands / address channel (optional) |
| --- | --- | --- | --- |
| View Channel | Yes | Yes | Yes |
| Read Message History | Yes, required to discover pins | Yes | Yes, to find the info card again |
| Send Messages | Yes | Yes, for event lines | Yes |
| Embed Links | Yes | Yes, for event cards (falls back to plain text) | Yes |
| Attach Files | Yes, for the server icon (left out without it) | Not required | Not required |
| Pin Messages | Yes | Yes, for the info card | Yes, for the info card |
| Manage Webhooks | Not required | Yes, to find/create the webhook | Not required |

Info cards are pinned messages whose footer reads `Mainframe · Info · <key>`. The bridge
finds them again by that footer and edits them; it never posts a second one. A card
that cannot be pinned is deleted again, so a missing permission never leads to
duplicates. Moving a card to another channel leaves the old one in place.

Current Discord uses **Pin Messages** for pinning; older permission interfaces or
older v14 releases may expose pinning under **Manage Messages**. Check the bot's
effective permissions if pinning fails. Avoid granting broad server access.

## Obtain configuration IDs

In Discord, enable **User Settings → Advanced → Developer Mode**.
Right-click the server icon and choose **Copy Server ID** for `guildId`.
Right-click the status text channel and choose **Copy Channel ID** for
`statusChannelId`. Do the same for the bridge chat channel for `chatChannelId`.
These are server/channel IDs, not category IDs, message IDs, invite links or
webhook IDs. Enter the actual values only in private application settings.
Both channels must be normal guild text channels in the configured server.

## Lifecycle and delivery behavior

- Await `start()` before sending chat/events. Repeated or concurrent starts are
  serialized and idempotent. Readiness has a 30-second timeout.
- `setStatus()` accepts snapshots before start and while stopped. The latest
  snapshot is retained. When throttled, its promise resolves after accepting the
  update, before the delayed edit. Intermediate snapshots are coalesced.
- Startup searches pinned messages, including pagination, for a message authored
  by this bot. Use a dedicated status channel with one status pin from this bot.
  If none exists, the bot creates and pins one embed. Never unpin that message.
- Thereafter only that message is edited. Updates/attempts are at least ten seconds
  apart, including across stop/start on the same bridge object. Failed scheduled
  edits are logged generically and retried after ten seconds. A deleted remembered
  message is never silently replaced; restore the setup explicitly if needed.
- Pins provide discovery across process restarts. Run exactly one bridge instance
  per status channel. If an administrator deletes/unpins the message between
  process runs, no message identifier survives; a fresh process can create a new one.
- The chat webhook is named `Mainframe`. Only a usable webhook owned by this bot
  is reused; a missing or foreign-owned webhook causes creation of its own webhook.
  Minecraft chat uses the player name and URL-encoded mc-heads avatar URL.
- All outgoing message/edit payloads disable allowed mentions. Chat and event text
  are shortened to 2,000 UTF-16 units without splitting a surrogate pair. The status
  description is also capped at 2,000 units. Webhook names have Discord's 80-unit cap.
- Only human messages in the configured guild/chat channel reach the callback.
  Bots, webhooks, system messages, and empty/attachment-only messages are ignored.
  Callback text is capped at 2,000 units. Author is the member display name, then
  global name, then username. It is a display label, not an authenticated game identity.
- Events are plain single lines prefixed with their kind and optional player.
  Pass event text without repeating the player if using the `player` field.
- `stop()` drains previously queued REST work, cancels pending status timers,
  removes listeners and destroys the client. It does not post an offline status:
  Discord disconnection is not proof that Minecraft stopped. Supply actual server
  state through `setStatus`. Await `postEvent({ kind: 'stop', text: ... })` before
  stopping if the application wants a stop event. No background work survives stop.
- `start()` after `stop()` creates a fresh client and reuses the same message.
  Chat/events while stopped reject rather than being replayed later. Failed sends
  reject generically and are not retried automatically, avoiding duplicate chat.
- Logs intentionally exclude raw Discord errors, configuration and credentials.
  Keep application-level handling equally careful. Do not blindly turn Discord
  messages into server console commands.

## Observed server channel mapping

Observed in the Mainframe Discord desktop UI on 2026-11-29. Names below use plain
letters for readability; Discord displays stylized uppercase letters. Private
channels were explicitly marked private in the UI. Purposes other than the two
bridge channels are suggested settings labels based on the channel names.
No actual IDs are included, and no server settings were changed.

| Category | Channel | Visibility | Purpose / settings mapping |
| --- | --- | --- | --- |
| START | 👋WILLKOMMEN | Public | Welcome information; no bridge field |
| START | 📜REGELN | Public | Server rules; no bridge field |
| START | 📢UPDATES | Public | Announcements; no bridge field |
| MINECRAFT | 🌐SERVERADRESSE | Public | Connection information; no bridge field |
| MINECRAFT | 📡MC-STATUS | Public | `statusChannelId`: one edited Minecraft status embed |
| MINECRAFT | 💬MINECRAFT-CHAT | Public | `chatChannelId`: bidirectional chat and event lines |
| MINECRAFT | 🤖BEFEHLE | Public | Future command/help channel; no commands in this module |
| MINECRAFT | 📸SCREENSHOTS | Public | Player screenshots; no bridge field |
| VOICE | 🎮MINECRAFT | Public voice | Minecraft voice chat; no bridge field |
| VOICE | 🛋️LOUNGE | Public voice | General voice chat; no bridge field |
| MAINFRAME | 🟢SYSTEMSTATUS | Private | Host/app status; separate future integration |
| MAINFRAME | 📊LIVE-WERTE | Private | Host metrics; separate future integration |
| MAINFRAME | 🚨MELDUNGEN | Private | Operational alerts; separate future integration |
| MAINFRAME | 💬TEAM-CHAT | Private | Internal discussion; no bridge field |
| VERWALTUNG | 🎛️STEUERUNG | Private | Administrative controls; separate future integration |
| VERWALTUNG | 📋PROTOKOLL | Private | Administrative audit trail; separate future integration |

`guildId` selects the **Mainframe Discord server itself**. The exact public interface
has only two channel settings. Keep private host monitoring/admin channel mappings
outside `DiscordConfig`; do not extend the bridge interface for them. The settings
page needs a secret token field, server ID field, status channel selector, and chat
channel selector. Never use the public Minecraft bridge to disclose private host data.

## References

- https://docs.discord.com/developers/events/gateway#privileged-intents
- https://docs.discord.com/developers/resources/message#pin-message
- https://discord.js.org/docs/packages/discord.js/14.28.0/MessageManager:Class
