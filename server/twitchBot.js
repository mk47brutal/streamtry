// Connects to Twitch chat and fires alert callbacks on cheers/subs/raids,
// and forwards chat messages for the dashboard's live chat feed.
//
// Needs a .env file with:
//   TWITCH_USERNAME=your_bot_account
//   TWITCH_OAUTH_TOKEN=oauth:xxxxxxxx   (get one at https://twitchtokengenerator.com/,
//     generate a "Bot Chat Token" - the old twitchapps.com/tmi generator was discontinued)
//   TWITCH_CHANNEL=your_channel_name
//
// Note: Twitch "follow" events are NOT available over chat (tmi.js) - Twitch
// removed follow webhooks from the old API. Real follow alerts require
// registering an EventSub subscription with a Twitch Developer app + a
// public HTTPS callback URL. This module stubs onFollow so the wiring is
// ready; hook up EventSub separately when you're ready to deploy publicly.

require('dotenv').config();
const tmi = require('tmi.js');

function startTwitchBot({ onFollow, onSub, onCheer, onRaid, onChatMessage }) {
  const { TWITCH_USERNAME, TWITCH_OAUTH_TOKEN, TWITCH_CHANNEL } = process.env;

  if (!TWITCH_USERNAME || !TWITCH_OAUTH_TOKEN || !TWITCH_CHANNEL) {
    console.log('[twitch] No credentials in .env - chat bot disabled. Test alerts still work from the dashboard.');
    return null;
  }

  const client = new tmi.Client({
    identity: { username: TWITCH_USERNAME, password: TWITCH_OAUTH_TOKEN },
    channels: [TWITCH_CHANNEL],
  });

  client.connect().catch((err) => console.error('[twitch] connect failed:', err.message));

  client.on('message', (channel, tags, message, self) => {
    if (self) return;
    onChatMessage?.(tags['display-name'] || tags.username, message);

    // Basic built-in commands
    if (message.trim() === '!uptime') {
      client.say(channel, `@${tags.username} the stream just started (uptime tracking not wired up yet).`);
    }
  });

  client.on('cheer', (channel, tags, message) => {
    onCheer?.(tags['display-name'] || tags.username, tags.bits);
  });

  client.on('subscription', (channel, username) => {
    onSub?.(username);
  });

  client.on('resub', (channel, username) => {
    onSub?.(username);
  });

  client.on('subgift', (channel, username, streakMonths, recipient) => {
    onSub?.(recipient);
  });

  client.on('raided', (channel, username, viewers) => {
    onRaid?.(username, viewers);
  });

  return client;
}

module.exports = { startTwitchBot };
