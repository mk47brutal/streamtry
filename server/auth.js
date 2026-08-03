// Real account system: username + password (hashed), signed session cookies.
// Each account gets its own isolated slice of data.json under users.<username> -
// separate settings, keys, OAuth tokens, everything. One person's saved
// destinations never leak into another's.
//
// Note on scope: this app still relays through ONE local RTMP server on
// ONE machine. Multiple accounts means multiple people can each save their
// own settings on this install - it does not mean multiple people can
// stream simultaneously through it. Whoever is "active" (last logged in
// and pointed OBS at this install) is whose destinations get used when
// OBS starts publishing. That's a hosting limit, not an auth limit.

const bcrypt = require('bcryptjs');
const db = require('./db');

const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;

function ensureDefaults() {
  if (!db.has('users').value()) db.set('users', {}).write();
}

function defaultUserData() {
  return {
    settings: {
      follow: { enabled: true, duration: 6000, message: '{user} just followed!' },
      sub: { enabled: true, duration: 8000, message: '{user} subscribed!' },
      cheer: { enabled: true, duration: 8000, message: '{user} cheered {amount} bits!' },
      donation: { enabled: true, duration: 8000, message: '{user} donated ${amount}!' },
      raid: { enabled: true, duration: 8000, message: '{user} raided with {amount} viewers!' },
    },
    events: [],
    streamInfo: { title: '', game: '', description: '' },
    theme: 'pulse',
    goal: { enabled: false, type: 'followers', label: 'Follower Goal', current: 0, target: 100 },
    overlayToken: require('nanoid').nanoid(12),
    multistream: {
      destinations: [
        { name: 'YouTube', rtmpUrl: 'rtmp://a.rtmp.youtube.com/live2', streamKey: '', enabled: false },
        { name: 'Kick', rtmpUrl: 'rtmp://ingest.kick.com/live', streamKey: '', enabled: false },
      ],
    },
    youtubeTokens: null,
    kickTokens: null,
  };
}

function signup(username, password) {
  ensureDefaults();
  if (!USERNAME_RE.test(username || '')) {
    throw new Error('Username must be 3-20 characters: letters, numbers, underscore only.');
  }
  if (!password || password.length < 8) {
    throw new Error('Password must be at least 8 characters.');
  }
  if (db.get(`users.${username}`).value()) {
    throw new Error('That username is already taken.');
  }
  const passwordHash = bcrypt.hashSync(password, 12);
  const record = { passwordHash, ...defaultUserData() };
  db.set(`users.${username}`, record).write();
  return username;
}

function verifyLogin(username, password) {
  ensureDefaults();
  const record = db.get(`users.${username}`).value();
  if (!record) throw new Error('Incorrect username or password.');
  const ok = bcrypt.compareSync(password || '', record.passwordHash);
  if (!ok) throw new Error('Incorrect username or password.');
  return username;
}

// Middleware: protects API routes. Returns 401 JSON instead of redirecting,
// since these are fetch() calls from the dashboard's JS, not page loads.
function requireAuth(req, res, next) {
  if (req.session && req.session.username) return next();
  return res.status(401).json({ ok: false, error: 'Not logged in.' });
}

// Middleware: protects the dashboard HTML page itself.
function requirePageAuth(req, res, next) {
  if (req.session && req.session.username) return next();
  return res.redirect('/login');
}

// Path helper - every route uses this instead of touching db.get('...') directly,
// so per-user scoping can't accidentally be forgotten in a new route later.
function userPath(req, subPath) {
  return `users.${req.session.username}.${subPath}`;
}

// Overlay pages (OBS Browser Sources) don't log in - they're identified by
// the overlay token in their URL instead. This resolves that token back to
// the account it belongs to.
function findUserByOverlayToken(token) {
  ensureDefaults();
  const users = db.get('users').value() || {};
  return Object.keys(users).find((u) => users[u].overlayToken === token) || null;
}

// The Twitch bot and the local RTMP relay are both single-process singletons
// (one bot, one RTMP server per install) - they act on whichever account was
// last logged in via the dashboard, since that's who pointed OBS at this
// install. This is a hosting limit, documented in the module header above.
function setActiveUser(username) {
  db.set('activeUser', username).write();
}

function getActiveUser() {
  return db.get('activeUser').value() || null;
}

module.exports = {
  ensureDefaults,
  signup,
  verifyLogin,
  requireAuth,
  requirePageAuth,
  userPath,
  findUserByOverlayToken,
  setActiveUser,
  getActiveUser,
};
