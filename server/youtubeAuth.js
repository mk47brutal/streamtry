// Handles Google OAuth (so each account can grant permission once) and then
// uses the YouTube Data API v3 to create a live broadcast + live stream on
// their behalf, returning the RTMP ingest URL + stream key automatically.
//
// Requires a one-time setup by the app owner in Google Cloud Console (see
// README) to get a Client ID + Secret - Google requires the app itself to
// be registered once; every individual user then just authorizes their own
// account through it, same as any other app using Google login.
//
// .env needed:
//   GOOGLE_CLIENT_ID=...
//   GOOGLE_CLIENT_SECRET=...
//   GOOGLE_REDIRECT_URI=http://localhost:3000/auth/youtube/callback

require('dotenv').config();
const { Readable } = require('stream');
const { google } = require('googleapis');
const db = require('./db');

function isConfigured() {
  return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

function getOAuthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI || 'http://localhost:3000/auth/youtube/callback'
  );
}

// `state` carries the username through Google's redirect round-trip, so the
// callback below knows which account's tokens to save.
function getAuthUrl(username) {
  const client = getOAuthClient();
  return client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent', // ensures a refresh_token is returned every time
    scope: ['https://www.googleapis.com/auth/youtube'],
    state: username,
  });
}

async function handleCallback(code, username) {
  const client = getOAuthClient();
  const { tokens } = await client.getToken(code);
  db.set(`users.${username}.youtubeTokens`, tokens).write();
  return tokens;
}

function isConnected(username) {
  return !!db.get(`users.${username}.youtubeTokens`).value();
}

function disconnect(username) {
  db.unset(`users.${username}.youtubeTokens`).write();
}

function getAuthedClient(username) {
  const tokens = db.get(`users.${username}.youtubeTokens`).value();
  if (!tokens) throw new Error('YouTube is not connected yet.');
  const client = getOAuthClient();
  client.setCredentials(tokens);
  // Persist refreshed tokens automatically
  client.on('tokens', (newTokens) => {
    db.set(`users.${username}.youtubeTokens`, { ...tokens, ...newTokens }).write();
  });
  return client;
}

// Creates a live broadcast + bound live stream using the current
// Stream Info (title/description), and returns the RTMP URL + key.
async function createBroadcastFromStreamInfo(username) {
  const auth = getAuthedClient(username);
  const youtube = google.youtube({ version: 'v3', auth });
  const info = db.get(`users.${username}.streamInfo`).value() || {};

  const broadcast = await youtube.liveBroadcasts.insert({
    part: ['snippet', 'status', 'contentDetails'],
    requestBody: {
      snippet: {
        title: info.title || 'Live Stream',
        description: info.description || '',
        scheduledStartTime: new Date().toISOString(),
      },
      status: { privacyStatus: 'public', selfDeclaredMadeForKids: false },
      contentDetails: { enableAutoStart: true, enableAutoStop: true },
    },
  });

  const stream = await youtube.liveStreams.insert({
    part: ['snippet', 'cdn'],
    requestBody: {
      snippet: { title: info.title || 'Live Stream' },
      cdn: { frameRate: 'variable', ingestionType: 'rtmp', resolution: 'variable' },
    },
  });

  await youtube.liveBroadcasts.bind({
    id: broadcast.data.id,
    part: ['id'],
    streamId: stream.data.id,
  });

  const ingest = stream.data.cdn.ingestionInfo;

  // Remember which broadcast is "current" so the thumbnail/category
  // changers below know which video to act on, and its live chat ID so
  // the chat reader below knows which chat to poll.
  db.set(`users.${username}.youtube.broadcastId`, broadcast.data.id).write();
  if (broadcast.data.snippet?.liveChatId) {
    db.set(`users.${username}.youtube.liveChatId`, broadcast.data.snippet.liveChatId).write();
  }

  return {
    rtmpUrl: ingest.ingestionAddress, // e.g. rtmp://a.rtmp.youtube.com/live2
    streamKey: ingest.streamName,
    broadcastId: broadcast.data.id,
    watchUrl: `https://youtube.com/watch?v=${broadcast.data.id}`,
  };
}

function getCurrentBroadcastId(username) {
  return db.get(`users.${username}.youtube.broadcastId`).value() || null;
}

// A live broadcast's video ID doubles as its regular video ID, so the
// standard Videos/Thumbnails endpoints work against it directly.
async function setThumbnail(username, base64Data, mimeType) {
  const videoId = getCurrentBroadcastId(username);
  if (!videoId) throw new Error('No broadcast yet - create one from Stream Info first.');

  const auth = getAuthedClient(username);
  const youtube = google.youtube({ version: 'v3', auth });
  const buffer = Buffer.from(base64Data, 'base64');

  await youtube.thumbnails.set({
    videoId,
    media: { mimeType, body: Readable.from(buffer) },
  });
  return { ok: true };
}

async function getVideoCategories(username, regionCode = 'US') {
  const auth = getAuthedClient(username);
  const youtube = google.youtube({ version: 'v3', auth });
  const res = await youtube.videoCategories.list({ part: ['snippet'], regionCode });
  return (res.data.items || [])
    .filter((c) => c.snippet && c.snippet.assignable)
    .map((c) => ({ id: c.id, title: c.snippet.title }));
}

async function updateCategory(username, categoryId) {
  const videoId = getCurrentBroadcastId(username);
  if (!videoId) throw new Error('No broadcast yet - create one from Stream Info first.');

  const auth = getAuthedClient(username);
  const youtube = google.youtube({ version: 'v3', auth });

  // videos.update replaces the whole snippet part, so fetch the current one
  // first and only change categoryId within it.
  const existing = await youtube.videos.list({ part: ['snippet'], id: [videoId] });
  const snippet = existing.data.items?.[0]?.snippet;
  if (!snippet) throw new Error('Could not load the current broadcast to update its category.');

  await youtube.videos.update({
    part: ['snippet'],
    requestBody: { id: videoId, snippet: { ...snippet, categoryId } },
  });
  return { ok: true };
}

// ---------- Live chat reader ----------
// One poller per username, keyed in-memory - polls on the interval YouTube
// itself recommends (returned in each response) rather than a fixed guess,
// so we don't burn quota faster than necessary.
const activeChatPollers = {};

function isChatActive(username) {
  return !!activeChatPollers[username];
}

async function startChatPolling(username, onMessage) {
  if (activeChatPollers[username]) return; // already running

  const liveChatId = db.get(`users.${username}.youtube.liveChatId`).value();
  if (!liveChatId) throw new Error('No active live chat - create a broadcast from Stream Info first.');

  const auth = getAuthedClient(username);
  const youtube = google.youtube({ version: 'v3', auth });
  const state = { pageToken: undefined, timer: null, stopped: false };
  activeChatPollers[username] = state;

  async function poll() {
    if (state.stopped) return;
    try {
      const res = await youtube.liveChatMessages.list({
        liveChatId,
        part: ['snippet', 'authorDetails'],
        pageToken: state.pageToken,
      });
      state.pageToken = res.data.nextPageToken;
      (res.data.items || []).forEach((item) => {
        onMessage({
          user: item.authorDetails?.displayName || 'Someone',
          message: item.snippet?.displayMessage || '',
        });
      });
      const delay = Math.max(res.data.pollingIntervalMillis || 5000, 2000);
      state.timer = setTimeout(poll, delay);
    } catch (err) {
      console.error('YouTube chat poll failed:', err.message);
      state.timer = setTimeout(poll, 8000); // back off and keep trying
    }
  }

  poll();
}

function stopChatPolling(username) {
  const state = activeChatPollers[username];
  if (!state) return;
  state.stopped = true;
  if (state.timer) clearTimeout(state.timer);
  delete activeChatPollers[username];
}

// Checks the ACTUAL live status of the current broadcast on YouTube's side
// (lifeCycleStatus), not just whether OBS is pushing video - YouTube only
// flips a broadcast to "live" once it's actually received and started
// processing the incoming stream.
async function getLiveStatus(username) {
  const broadcastId = getCurrentBroadcastId(username);
  if (!broadcastId) return { isLive: false, status: 'none' };

  const auth = getAuthedClient(username);
  const youtube = google.youtube({ version: 'v3', auth });
  const res = await youtube.liveBroadcasts.list({ part: ['status'], id: [broadcastId] });
  const lifeCycleStatus = res.data.items?.[0]?.status?.lifeCycleStatus || 'none';
  return { isLive: lifeCycleStatus === 'live', status: lifeCycleStatus };
}

// Updates title/description on the EXISTING broadcast - unlike
// createBroadcastFromStreamInfo, this never creates a new one. Used by the
// "Update Broadcast" action so editing Stream Info after going live pushes
// to the same broadcast instead of spawning a duplicate.
async function updateTitleAndDescription(username, title, description) {
  const videoId = getCurrentBroadcastId(username);
  if (!videoId) throw new Error('No broadcast yet - create one first.');

  const auth = getAuthedClient(username);
  const youtube = google.youtube({ version: 'v3', auth });

  const existing = await youtube.videos.list({ part: ['snippet'], id: [videoId] });
  const snippet = existing.data.items?.[0]?.snippet;
  if (!snippet) throw new Error('Could not load the current broadcast to update it.');

  await youtube.videos.update({
    part: ['snippet'],
    requestBody: {
      id: videoId,
      snippet: {
        ...snippet,
        title: title || snippet.title,
        description: description ?? snippet.description,
      },
    },
  });
  return { ok: true };
}

module.exports = {
  isConfigured,
  getAuthUrl,
  handleCallback,
  isConnected,
  disconnect,
  createBroadcastFromStreamInfo,
  updateTitleAndDescription,
  getCurrentBroadcastId,
  setThumbnail,
  getVideoCategories,
  updateCategory,
  startChatPolling,
  stopChatPolling,
  isChatActive,
  getLiveStatus,
};
