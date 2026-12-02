const path = require('path');
const express = require('express');
const http = require('http');
const session = require('express-session');
const { Server } = require('socket.io');
const { nanoid } = require('nanoid');

const db = require('./db');
const auth = require('./auth');
const { startTwitchBot } = require('./twitchBot');
const { startMultistreamServer } = require('./multistream');
const youtubeAuth = require('./youtubeAuth');
const kickAuth = require('./kickAuth');

auth.ensureDefaults();

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json({ limit: '6mb' })); // headroom for base64 thumbnail uploads
const sessionMiddleware = session({
  secret: process.env.SESSION_SECRET || 'streamtry-dev-secret-change-me',
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, maxAge: 30 * 24 * 60 * 60 * 1000 }, // 30 days
});
app.use(sessionMiddleware);
io.use((socket, next) => sessionMiddleware(socket.request, {}, next));

// Login/signup page - unauthenticated
app.use('/login', express.static(path.join(__dirname, '..', 'public', 'login')));

// Dashboard - HTML page itself requires a session; static assets under it
// (css/js) are needed to even render the login redirect page cleanly, so
// only gate the page load below, not the whole static mount.
app.get('/dashboard', auth.requirePageAuth, (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'dashboard', 'index.html'));
});
app.use('/dashboard', auth.requirePageAuth, express.static(path.join(__dirname, '..', 'public', 'dashboard')));

app.use('/overlay', express.static(path.join(__dirname, '..', 'public', 'overlay')));

// ---------- Auth API ----------
app.post('/api/auth/signup', (req, res) => {
  try {
    const { username, password } = req.body;
    auth.signup(username, password);
    req.session.username = username;
    auth.setActiveUser(username);
    res.json({ ok: true, username });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/auth/login', (req, res) => {
  try {
    const { username, password } = req.body;
    auth.verifyLogin(username, password);
    req.session.username = username;
    auth.setActiveUser(username);
    res.json({ ok: true, username });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/auth/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.get('/api/auth/me', (req, res) => {
  res.json({ username: req.session.username || null });
});

// ---------- REST API (all scoped to the logged-in account below) ----------

app.get('/api/config', auth.requireAuth, (req, res) => {
  res.json({
    overlayToken: db.get(auth.userPath(req, 'overlayToken')).value(),
    settings: db.get(auth.userPath(req, 'settings')).value(),
  });
});

app.post('/api/settings', auth.requireAuth, (req, res) => {
  db.set(auth.userPath(req, 'settings'), req.body).write();
  res.json({ ok: true });
});

app.post('/api/overlay-token/regenerate', auth.requireAuth, (req, res) => {
  const token = nanoid(12);
  db.set(auth.userPath(req, 'overlayToken'), token).write();
  res.json({ overlayToken: token });
});

app.post('/api/alert', auth.requireAuth, (req, res) => {
  const { type, user, amount, message } = req.body;
  const event = fireAlert(req.session.username, { type, user, amount, message });
  res.json({ ok: true, event });
});

app.get('/api/events', auth.requireAuth, (req, res) => {
  res.json(db.get(auth.userPath(req, 'events')).take(50).value());
});

// ---------- YouTube OAuth ----------
app.get('/auth/youtube', auth.requirePageAuth, (req, res) => {
  if (!youtubeAuth.isConfigured()) {
    return res.status(400).send('YouTube isn\'t configured yet - add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to your .env file first (see README).');
  }
  res.redirect(youtubeAuth.getAuthUrl(req.session.username));
});

app.get('/auth/youtube/callback', async (req, res) => {
  try {
    await youtubeAuth.handleCallback(req.query.code, req.query.state);
    res.send('<h2>YouTube connected!</h2><p>You can close this tab and go back to the dashboard.</p><script>setTimeout(() => window.close(), 1500)</script>');
  } catch (err) {
    res.status(500).send(`YouTube connection failed: ${err.message}`);
  }
});

app.get('/api/youtube/status', auth.requireAuth, (req, res) => {
  res.json({
    configured: youtubeAuth.isConfigured(),
    connected: youtubeAuth.isConnected(req.session.username),
    hasBroadcast: !!youtubeAuth.getCurrentBroadcastId(req.session.username),
  });
});

app.post('/api/youtube/disconnect', auth.requireAuth, (req, res) => {
  youtubeAuth.stopChatPolling(req.session.username);
  youtubeAuth.disconnect(req.session.username);
  res.json({ ok: true });
});

app.post('/api/youtube/create-broadcast', auth.requireAuth, async (req, res) => {
  try {
    const result = await youtubeAuth.createBroadcastFromStreamInfo(req.session.username);
    const destinations = db.get(auth.userPath(req, 'multistream.destinations')).value();
    const yt = destinations.find((d) => d.name === 'YouTube');
    if (yt) {
      yt.rtmpUrl = result.rtmpUrl;
      yt.streamKey = result.streamKey;
      yt.enabled = true;
      db.set(auth.userPath(req, 'multistream.destinations'), destinations).write();
    }
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/youtube/update-info', auth.requireAuth, async (req, res) => {
  try {
    const { title, description } = req.body;
    const result = await youtubeAuth.updateTitleAndDescription(req.session.username, title, description);
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/youtube/categories', auth.requireAuth, async (req, res) => {
  try {
    const categories = await youtubeAuth.getVideoCategories(req.session.username);
    res.json({ ok: true, categories });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/youtube/category', auth.requireAuth, async (req, res) => {
  try {
    const { categoryId } = req.body;
    const result = await youtubeAuth.updateCategory(req.session.username, categoryId);
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/youtube/thumbnail', auth.requireAuth, async (req, res) => {
  try {
    const { imageBase64, mimeType } = req.body;
    if (!imageBase64) throw new Error('No image provided.');
    const result = await youtubeAuth.setThumbnail(req.session.username, imageBase64, mimeType || 'image/jpeg');
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/youtube/live-status', auth.requireAuth, async (req, res) => {
  try {
    const result = await youtubeAuth.getLiveStatus(req.session.username);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/youtube/chat/status', auth.requireAuth, (req, res) => {
  res.json({ active: youtubeAuth.isChatActive(req.session.username) });
});

app.post('/api/youtube/chat/start', auth.requireAuth, async (req, res) => {
  try {
    const username = req.session.username;
    await youtubeAuth.startChatPolling(username, (msg) => {
      io.to(`dashboard:${username}`).emit('chat', { ...msg, platform: 'YT' });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/youtube/chat/stop', auth.requireAuth, (req, res) => {
  youtubeAuth.stopChatPolling(req.session.username);
  res.json({ ok: true });
});

// ---------- Kick OAuth ----------
app.get('/auth/kick', auth.requirePageAuth, (req, res) => {
  if (!kickAuth.isConfigured()) {
    return res.status(400).send('Kick isn\'t configured yet - add KICK_CLIENT_ID and KICK_CLIENT_SECRET to your .env file first (see README).');
  }
  res.redirect(kickAuth.getAuthUrl(req.session.username));
});

app.get('/auth/kick/callback', async (req, res) => {
  try {
    await kickAuth.handleCallback(req.query.code, req.query.state);
    res.send('<h2>Kick connected!</h2><p>You can close this tab and go back to the dashboard.</p><script>setTimeout(() => window.close(), 1500)</script>');
  } catch (err) {
    res.status(500).send(`Kick connection failed: ${err.message}`);
  }
});

app.get('/api/kick/status', auth.requireAuth, (req, res) => {
  res.json({
    configured: kickAuth.isConfigured(),
    connected: kickAuth.isConnected(req.session.username),
  });
});

app.post('/api/kick/disconnect', auth.requireAuth, (req, res) => {
  kickAuth.stopChatListener(req.session.username);
  kickAuth.disconnect(req.session.username);
  res.json({ ok: true });
});

app.post('/api/kick/push-stream-info', auth.requireAuth, async (req, res) => {
  try {
    const result = await kickAuth.pushStreamInfo(req.session.username);
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/kick/fetch-stream-key', auth.requireAuth, async (req, res) => {
  try {
    const result = await kickAuth.fetchStreamKey(req.session.username);
    const destinations = db.get(auth.userPath(req, 'multistream.destinations')).value();
    const kick = destinations.find((d) => d.name === 'Kick');
    if (kick) {
      kick.rtmpUrl = result.rtmpUrl;
      kick.streamKey = result.streamKey;
      kick.enabled = true;
      db.set(auth.userPath(req, 'multistream.destinations'), destinations).write();
    }
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/kick/categories', auth.requireAuth, async (req, res) => {
  try {
    const categories = await kickAuth.searchCategories(req.session.username, req.query.q || '');
    res.json({ ok: true, categories });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/kick/category', auth.requireAuth, async (req, res) => {
  try {
    const { categoryId } = req.body;
    const result = await kickAuth.setCategory(req.session.username, categoryId);
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/kick/live-status', auth.requireAuth, async (req, res) => {
  try {
    const result = await kickAuth.getLiveStatus(req.session.username);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/kick/chat/status', auth.requireAuth, (req, res) => {
  res.json({ active: kickAuth.isChatActive(req.session.username) });
});

app.post('/api/kick/chat/start', auth.requireAuth, async (req, res) => {
  try {
    const username = req.session.username;
    await kickAuth.startChatListener(username, (msg) => {
      io.to(`dashboard:${username}`).emit('chat', { ...msg, platform: 'Kick' });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/kick/chat/stop', auth.requireAuth, (req, res) => {
  kickAuth.stopChatListener(req.session.username);
  res.json({ ok: true });
});

// ---------- Stream Info ----------
app.get('/api/stream-info', auth.requireAuth, (req, res) => {
  res.json(db.get(auth.userPath(req, 'streamInfo')).value());
});

app.post('/api/stream-info', auth.requireAuth, (req, res) => {
  const { title, game, description } = req.body;
  const info = { title: title || '', game: game || '', description: description || '' };
  db.set(auth.userPath(req, 'streamInfo'), info).write();
  const token = db.get(auth.userPath(req, 'overlayToken')).value();
  io.to(`overlay:${token}`).emit('stream-info', info);
  res.json({ ok: true, info });
});

// ---------- Theme - overlay reads this by token, not session ----------
app.get('/api/theme', (req, res) => {
  const username = auth.findUserByOverlayToken(req.query.token);
  if (!username) return res.json({ theme: 'pulse' });
  res.json({ theme: db.get(`users.${username}.theme`).value() });
});

app.post('/api/theme', auth.requireAuth, (req, res) => {
  const { theme } = req.body;
  db.set(auth.userPath(req, 'theme'), theme).write();
  const token = db.get(auth.userPath(req, 'overlayToken')).value();
  io.to(`overlay:${token}`).emit('theme-update', { theme });
  res.json({ ok: true, theme });
});

// ---------- Goal bar - overlay reads this by token, not session ----------
app.get('/api/goal', (req, res) => {
  const username = auth.findUserByOverlayToken(req.query.token);
  if (!username) return res.json({ enabled: false });
  res.json(db.get(`users.${username}.goal`).value());
});

app.post('/api/goal', auth.requireAuth, (req, res) => {
  const goal = {
    enabled: !!req.body.enabled,
    type: req.body.type || 'followers',
    label: req.body.label || '',
    current: Number(req.body.current) || 0,
    target: Number(req.body.target) || 1,
  };
  db.set(auth.userPath(req, 'goal'), goal).write();
  const token = db.get(auth.userPath(req, 'overlayToken')).value();
  io.to(`overlay:${token}`).emit('goal-update', goal);
  res.json({ ok: true, goal });
});

// ---------- Multistream API ----------
app.get('/api/multistream/status', auth.requireAuth, (req, res) => {
  res.json({
    ...multistream.getStatus(),
    destinations: db.get(auth.userPath(req, 'multistream.destinations')).value(),
    isActiveUser: auth.getActiveUser() === req.session.username,
  });
});

app.post('/api/multistream/destinations', auth.requireAuth, (req, res) => {
  db.set(auth.userPath(req, 'multistream.destinations'), req.body).write();
  res.json({ ok: true });
});

// Fires an alert for a specific account - writes to that account's event
// log and pushes only to that account's dashboard + overlay connections.
function fireAlert(username, { type, user, amount, message }) {
  const settingsPath = `users.${username}.settings`;
  const settings = db.get(settingsPath).value() || {};
  const cfg = settings[type] || {};
  if (cfg.enabled === false) return null;

  const template = message || cfg.message || '{user}';
  const text = template
    .replace('{user}', user || 'Someone')
    .replace('{amount}', amount != null ? amount : '');

  const event = {
    id: nanoid(8),
    type,
    user,
    amount,
    text,
    duration: cfg.duration || 6000,
    at: Date.now(),
  };

  db.get(`users.${username}.events`).unshift(event).write();

  const token = db.get(`users.${username}.overlayToken`).value();
  io.to(`overlay:${token}`).emit('alert', event);
  io.to(`dashboard:${username}`).emit('event', event);
  return event;
}

// ---------- Socket.io rooms ----------
io.on('connection', (socket) => {
  socket.on('join-overlay', (token) => {
    if (typeof token === 'string' && auth.findUserByOverlayToken(token)) socket.join(`overlay:${token}`);
  });
  // Bind dashboard rooms to the authenticated Express session, never a client-supplied username.
  socket.on('join-dashboard', () => {
    const username = socket.request.session?.username;
    if (username) socket.join(`dashboard:${username}`);
  });
});

// ---------- Twitch chat bot (optional, needs .env credentials) ----------
// Single bot instance per install, acting on behalf of whoever is currently
// the "active" account (see auth.js header note on this limitation).
startTwitchBot({
  onFollow: (user) => { const u = auth.getActiveUser(); if (u) fireAlert(u, { type: 'follow', user }); },
  onSub: (user) => { const u = auth.getActiveUser(); if (u) fireAlert(u, { type: 'sub', user }); },
  onCheer: (user, amount) => { const u = auth.getActiveUser(); if (u) fireAlert(u, { type: 'cheer', user, amount }); },
  onRaid: (user, amount) => { const u = auth.getActiveUser(); if (u) fireAlert(u, { type: 'raid', user, amount }); },
  onChatMessage: (user, message) => {
    const u = auth.getActiveUser();
    if (u) io.to(`dashboard:${u}`).emit('chat', { user, message, platform: 'Twitch', at: Date.now() });
  },
});

// Local RTMP server OBS connects to - relays out to the ACTIVE account's
// saved destinations when OBS starts publishing (see auth.js header note).
const multistream = startMultistreamServer(
  (status) => {
    const u = auth.getActiveUser();
    if (u) io.to(`dashboard:${u}`).emit('multistream-status', status);
  },
  () => {
    const u = auth.getActiveUser();
    return u ? (db.get(`users.${u}.multistream.destinations`).value() || []) : [];
  }
);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`\nStreamTry running on http://localhost:${PORT}`);
  console.log(`Dashboard: http://localhost:${PORT}/dashboard (log in or sign up first)\n`);
});

// Exported so electron/main.js can wait for the 'listening' event (and hear
// about 'error', e.g. port already in use) instead of loading the dashboard
// URL on a fixed guess of when the server is ready.
module.exports = { server };
