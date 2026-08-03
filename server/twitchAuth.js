// Twitch OAuth (Authorization Code flow) so the user can grant permission
// once, then this fetches their actual stream key via Twitch's Helix API -
// unlike Kick, Twitch's API does expose this, so full auto-connect works.
//
// .env needed (separate from the TWITCH_USERNAME/OAUTH_TOKEN pair used by
// the chat bot - those are for reading chat, these are for the dashboard's
// "Connect Twitch" button):
//   TWITCH_CLIENT_ID=...
//   TWITCH_CLIENT_SECRET=...
//   TWITCH_REDIRECT_URI=http://localhost:3000/auth/twitch/callback
//
// Tokens are stored per-account (users.<id>.twitchTokens), since each
// person who logs into this install can connect their own Twitch channel.

require('dotenv').config();
const db = require('./db');

const AUTH_BASE = 'https://id.twitch.tv/oauth2';
const API_BASE = 'https://api.twitch.tv/helix';

function isConfigured() {
  return !!(process.env.TWITCH_CLIENT_ID && process.env.TWITCH_CLIENT_SECRET);
}

function redirectUri() {
  return process.env.TWITCH_REDIRECT_URI || 'http://localhost:3000/auth/twitch/callback';
}

function getAuthUrl() {
  const params = new URLSearchParams({
    client_id: process.env.TWITCH_CLIENT_ID,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: 'channel:read:stream_key',
  });
  return `${AUTH_BASE}/authorize?${params.toString()}`;
}

async function handleCallback(code, userId) {
  const body = new URLSearchParams({
    client_id: process.env.TWITCH_CLIENT_ID,
    client_secret: process.env.TWITCH_CLIENT_SECRET,
    code,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri(),
  });

  const res = await fetch(`${AUTH_BASE}/token`, { method: 'POST', body });
  if (!res.ok) throw new Error(`Twitch token exchange failed: ${res.status} ${await res.text()}`);
  const tokens = await res.json();
  db.set(`users.${userId}.twitchTokens`, tokens).write();
  return tokens;
}

function isConnected(userId) {
  return !!db.get(`users.${userId}.twitchTokens`).value();
}

function disconnect(userId) {
  db.unset(`users.${userId}.twitchTokens`).write();
}

function getAccessToken(userId) {
  const tokens = db.get(`users.${userId}.twitchTokens`).value();
  if (!tokens) throw new Error('Twitch is not connected yet.');
  return tokens.access_token;
}

async function helixFetch(path, userId) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: {
      Authorization: `Bearer ${getAccessToken(userId)}`,
      'Client-Id': process.env.TWITCH_CLIENT_ID,
    },
  });
  if (!res.ok) throw new Error(`Twitch API error: ${res.status} ${await res.text()}`);
  return res.json();
}

// Fetches the stream key and fills in the Twitch destination automatically.
async function fetchStreamKey(userId) {
  const usersRes = await helixFetch('/users', userId);
  const broadcasterId = usersRes.data?.[0]?.id;
  if (!broadcasterId) throw new Error('Could not determine your Twitch user ID.');

  const keyRes = await helixFetch(`/streams/key?broadcaster_id=${broadcasterId}`, userId);
  const streamKey = keyRes.data?.[0]?.stream_key;
  if (!streamKey) throw new Error('Twitch did not return a stream key.');

  return { rtmpUrl: 'rtmp://live.twitch.tv/app', streamKey };
}

module.exports = {
  isConfigured,
  getAuthUrl,
  handleCallback,
  isConnected,
  disconnect,
  fetchStreamKey,
};
