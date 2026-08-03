// Handles Kick OAuth (2.1 with PKCE) so each account can grant permission
// once, then pushes stream title + category to their Kick channel via
// Kick's public API. Kick's API does NOT expose stream keys (that stays
// manual), but it DOES support updating title/category once connected.
//
// Requires a one-time setup by the app owner on Kick's Developer Portal
// (see README) to get a Client ID + Secret - same shared-app model as
// YouTube: registered once, every user authorizes their own account.
//
// .env needed:
//   KICK_CLIENT_ID=...
//   KICK_CLIENT_SECRET=...
//   KICK_REDIRECT_URI=http://localhost:3000/auth/kick/callback

require('dotenv').config();
const crypto = require('crypto');
const WebSocket = require('ws');
const db = require('./db');

const AUTH_BASE = 'https://id.kick.com';
const API_BASE = 'https://api.kick.com';

// Holds the PKCE verifier per username between the redirect and the
// callback. In-memory is fine - this is a local app and the window between
// redirect and callback is seconds long; keyed by username so two accounts
// mid-auth at once (unlikely, but possible) don't clobber each other.
const pendingVerifiers = {};

function isConfigured() {
  return !!(process.env.KICK_CLIENT_ID && process.env.KICK_CLIENT_SECRET);
}

function redirectUri() {
  return process.env.KICK_REDIRECT_URI || 'http://localhost:3000/auth/kick/callback';
}

function base64url(buffer) {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function getAuthUrl(username) {
  const verifier = base64url(crypto.randomBytes(32));
  const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
  pendingVerifiers[username] = verifier;

  const params = new URLSearchParams({
    client_id: process.env.KICK_CLIENT_ID,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: 'channel:read channel:write streamkey:read',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: username, // carries the account through the redirect round-trip
  });

  return `${AUTH_BASE}/oauth/authorize?${params.toString()}`;
}

async function handleCallback(code, username) {
  const verifier = pendingVerifiers[username];
  if (!verifier) throw new Error('No pending auth attempt - try clicking Connect Kick again.');

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: process.env.KICK_CLIENT_ID,
    client_secret: process.env.KICK_CLIENT_SECRET,
    redirect_uri: redirectUri(),
    code,
    code_verifier: verifier,
  });

  const res = await fetch(`${AUTH_BASE}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  delete pendingVerifiers[username];

  if (!res.ok) throw new Error(`Kick token exchange failed: ${res.status} ${await res.text()}`);
  const tokens = await res.json();
  db.set(`users.${username}.kickTokens`, tokens).write();
  return tokens;
}

function isConnected(username) {
  return !!db.get(`users.${username}.kickTokens`).value();
}

function disconnect(username) {
  db.unset(`users.${username}.kickTokens`).write();
}

function getAccessToken(username) {
  const tokens = db.get(`users.${username}.kickTokens`).value();
  if (!tokens) throw new Error('Kick is not connected yet.');
  return tokens.access_token;
}

async function findCategoryId(username, gameName) {
  if (!gameName) return null;
  const token = getAccessToken(username);
  const res = await fetch(`${API_BASE}/public/v2/categories?name=${encodeURIComponent(gameName)}&limit=1`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const data = await res.json();
  return data?.data?.[0]?.id || null;
}

async function searchCategories(username, query) {
  if (!query) return [];
  const token = getAccessToken(username);
  const res = await fetch(`${API_BASE}/public/v2/categories?name=${encodeURIComponent(query)}&limit=8`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return [];
  const data = await res.json();
  return (data?.data || []).map((c) => ({ id: c.id, name: c.name }));
}

async function setCategory(username, categoryId) {
  const token = getAccessToken(username);
  const res = await fetch(`${API_BASE}/public/v1/channels`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ category_id: categoryId }),
  });
  if (!res.ok) throw new Error(`Kick category update failed: ${res.status} ${await res.text()}`);
  return { ok: true };
}

// Pushes the current Stream Info (title/game) to the connected Kick channel.
async function pushStreamInfo(username) {
  const token = getAccessToken(username);
  const info = db.get(`users.${username}.streamInfo`).value() || {};

  const categoryId = await findCategoryId(username, info.game);

  const body = { stream_title: info.title || 'Live Stream' };
  if (categoryId) body.category_id = categoryId;

  const res = await fetch(`${API_BASE}/public/v1/channels`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) throw new Error(`Kick update failed: ${res.status} ${await res.text()}`);
  return { ok: true, categoryMatched: !!categoryId };
}

// Fetches this account's RTMP ingest URL + stream key from Kick, using the
// streamkey:read scope granted at connect time. Kick's docs site blocks
// automated access, so the exact response shape here is our best read of
// available references, not a docs-verified contract - logs the raw
// response on any shape mismatch so it can be corrected quickly if Kick's
// actual field names differ.
async function fetchStreamKey(username) {
  const token = getAccessToken(username);
  const res = await fetch(`${API_BASE}/public/v1/channels`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    throw new Error(`Kick stream key fetch failed: ${res.status} ${await res.text()}`);
  }

  const data = await res.json();
  const channel = data?.data?.[0];

  const streamKey = channel?.stream_key || channel?.streamKey || channel?.stream?.key;
  const rtmpUrl =
    channel?.rtmp_url || channel?.stream_url || 'rtmps://fa723fc1b171.global-contribute.live-video.net';

  if (!streamKey) {
    console.error('Kick channel response did not contain a recognizable stream key field:', JSON.stringify(data));
    throw new Error(
      "Kick didn't return a stream key in the expected field - check the server console log for the raw response and let's fix the field name."
    );
  }

  return { rtmpUrl, streamKey };
}

module.exports = {
  isConfigured,
  getAuthUrl,
  handleCallback,
  isConnected,
  disconnect,
  pushStreamInfo,
  fetchStreamKey,
  searchCategories,
  setCategory,
  startChatListener,
  stopChatListener,
  isChatActive,
  getLiveStatus,
};

// Kick's channel object carries live status under a `stream` sub-object
// when live (fields vary by API version) - same best-effort situation as
// fetchStreamKey/getChatroomId above: check the likely field names and log
// the raw response if none of them match, rather than guessing silently.
async function getLiveStatus(username) {
  const token = getAccessToken(username);
  const res = await fetch(`${API_BASE}/public/v1/channels`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Kick channel lookup failed: ${res.status} ${await res.text()}`);
  const data = await res.json();
  const channel = data?.data?.[0];

  const isLive = !!(
    channel?.stream?.is_live ??
    channel?.livestream?.is_live ??
    channel?.is_live ??
    false
  );

  if (channel && channel.stream === undefined && channel.livestream === undefined && channel.is_live === undefined) {
    console.error('Kick channel response had no recognizable live-status field:', JSON.stringify(channel));
  }

  return { isLive };
}

// ---------- Live chat reader ----------
// Kick's public developer API doesn't expose a "read chat" endpoint, so
// this connects to the same real-time channel kick.com's own web player
// uses: a Pusher WebSocket, subscribed to the channel's chatroom. The app
// key/cluster below and the chatroom-lookup endpoint are not part of
// Kick's documented public API - this is the same best-effort situation
// as fetchStreamKey above, and may need adjusting if Kick changes it.
const PUSHER_URL = 'wss://ws-us2.pusher.com/app/32cbd69e4b950bf97679?protocol=7&client=js&version=7.6.0';
const activeSockets = {};

async function getChatroomId(username) {
  const token = getAccessToken(username);
  const res = await fetch(`${API_BASE}/public/v1/channels`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Kick channel lookup failed: ${res.status} ${await res.text()}`);
  const data = await res.json();
  const slug = data?.data?.[0]?.slug;
  if (!slug) throw new Error("Kick didn't return a channel slug - can't find the chatroom.");

  const v2 = await fetch(`https://kick.com/api/v2/channels/${slug}`);
  if (!v2.ok) throw new Error(`Kick chatroom lookup failed: ${v2.status}`);
  const v2Data = await v2.json();
  const chatroomId = v2Data?.chatroom?.id;
  if (!chatroomId) {
    console.error('Kick channel response did not contain a chatroom id:', JSON.stringify(v2Data));
    throw new Error("Kick didn't return a chatroom id in the expected field - check the server console log.");
  }
  return chatroomId;
}

function isChatActive(username) {
  return !!activeSockets[username];
}

async function startChatListener(username, onMessage) {
  if (activeSockets[username]) return; // already running
  const chatroomId = await getChatroomId(username);

  const ws = new WebSocket(PUSHER_URL);
  activeSockets[username] = ws;

  ws.on('open', () => {
    ws.send(JSON.stringify({
      event: 'pusher:subscribe',
      data: { channel: `chatrooms.${chatroomId}.v2` },
    }));
  });

  ws.on('message', (raw) => {
    try {
      const frame = JSON.parse(raw.toString());
      if (frame.event !== 'App\\Events\\ChatMessageEvent') return;
      const payload = JSON.parse(frame.data);
      onMessage({
        user: payload.sender?.username || 'Someone',
        message: payload.content || '',
      });
    } catch (err) {
      // Malformed or unrelated frame - ignore rather than crash the listener.
    }
  });

  ws.on('error', (err) => console.error('Kick chat socket error:', err.message));
  ws.on('close', () => { delete activeSockets[username]; });
}

function stopChatListener(username) {
  const ws = activeSockets[username];
  if (!ws) return;
  ws.removeAllListeners();
  ws.close();
  delete activeSockets[username];
}
