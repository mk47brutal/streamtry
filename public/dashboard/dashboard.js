// ---------- Appearance (light/dark) ----------
// Purely a local display preference - not the alert "theme" (pulse/slide/
// confetti) which is saved server-side via /api/theme below.
(function initAppearance() {
  const saved = localStorage.getItem('streamtry-appearance') || 'dark';
  document.documentElement.setAttribute('data-appearance', saved);
})();

function toggleAppearance() {
  const current = document.documentElement.getAttribute('data-appearance');
  const next = current === 'light' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-appearance', next);
  localStorage.setItem('streamtry-appearance', next);
  const btn = document.getElementById('appearance-toggle');
  if (btn) btn.textContent = next === 'light' ? '☾' : '☀';
}

const socket = io();
let currentUsername = null;

// Room membership is tied to a specific socket connection - it does NOT
// survive a disconnect/reconnect (server restart, laptop sleep, wifi
// blip all trigger one). Re-join on every 'connect', not just the first
// time, or chat/event delivery silently goes dead after any hiccup.
socket.on('connect', () => {
  if (currentUsername) socket.emit('join-dashboard', currentUsername);
});

(async function guardAuth() {
  const res = await fetch('/api/auth/me');
  const { username } = await res.json();
  if (!username) {
    window.location.href = '/login';
    return;
  }
  currentUsername = username;
  socket.emit('join-dashboard', username); // covers the case we're already connected
  renderAccountBar(username);
})();

(function wireAppearanceToggle() {
  const btn = document.getElementById('appearance-toggle');
  if (!btn) return;
  const current = document.documentElement.getAttribute('data-appearance');
  btn.textContent = current === 'light' ? '☾' : '☀';
  btn.addEventListener('click', toggleAppearance);
})();

function renderAccountBar(username) {
  const bar = document.getElementById('account-bar');
  if (!bar) return;
  bar.innerHTML = `
    <span class="account-name">@${username}</span>
    <button id="logout-btn" class="btn btn-ghost" style="padding:6px 12px; font-size:12px;">Log out</button>
  `;
  document.getElementById('logout-btn').addEventListener('click', async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    window.location.href = '/login';
  });
}

const overlayUrlInput = document.getElementById('overlay-url');
const settingsList = document.getElementById('settings-list');
const eventFeed = document.getElementById('event-feed');
const chatFeed = document.getElementById('chat-feed');

let currentSettings = {};

async function loadConfig() {
  const res = await fetch('/api/config');
  const data = await res.json();
  currentSettings = data.settings;
  renderOverlayUrl(data.overlayToken);
  renderSettings(data.settings);
}

function renderOverlayUrl(token) {
  const url = `${window.location.origin}/overlay?token=${token}`;
  overlayUrlInput.value = url;
  document.getElementById('goal-url').value = `${window.location.origin}/overlay/goal.html?token=${token}`;
}

function renderSettings(settings) {
  settingsList.innerHTML = '';
  Object.entries(settings).forEach(([type, cfg]) => {
    const row = document.createElement('div');
    row.className = 'setting-row';
    row.innerHTML = `
      <label>${type}</label>
      <input type="checkbox" data-field="enabled" data-type="${type}" ${cfg.enabled ? 'checked' : ''} />
      <input type="text" data-field="message" data-type="${type}" value="${cfg.message}" />
      <input type="number" data-field="duration" data-type="${type}" value="${cfg.duration}" step="500" />
    `;
    settingsList.appendChild(row);
  });
}

document.getElementById('save-settings').addEventListener('click', async () => {
  const updated = JSON.parse(JSON.stringify(currentSettings));
  settingsList.querySelectorAll('input').forEach((input) => {
    const { field, type } = input.dataset;
    if (field === 'enabled') updated[type].enabled = input.checked;
    if (field === 'message') updated[type].message = input.value;
    if (field === 'duration') updated[type].duration = Number(input.value);
  });
  await fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updated),
  });
  currentSettings = updated;
  alert('Settings saved!');
});

document.getElementById('copy-url').addEventListener('click', () => {
  overlayUrlInput.select();
  document.execCommand('copy');
});

document.getElementById('regen-url').addEventListener('click', async () => {
  const res = await fetch('/api/overlay-token/regenerate', { method: 'POST' });
  const data = await res.json();
  renderOverlayUrl(data.overlayToken);
});

document.querySelectorAll('.test-buttons button').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const type = btn.dataset.type;
    const payloads = {
      follow: { type: 'follow', user: 'TestFollower' },
      sub: { type: 'sub', user: 'TestSubscriber' },
      cheer: { type: 'cheer', user: 'TestCheerer', amount: 100 },
      donation: { type: 'donation', user: 'TestDonor', amount: 5 },
      raid: { type: 'raid', user: 'TestRaider', amount: 20 },
    };
    await fetch('/api/alert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payloads[type]),
    });
  });
});

socket.on('event', (event) => {
  const li = document.createElement('li');
  li.textContent = `[${event.type}] ${event.text}`;
  eventFeed.prepend(li);
});

const PLATFORM_CLASS = { YT: 'chat-youtube', Kick: 'chat-kick', Twitch: 'chat-twitch' };
const PLATFORM_LABEL = { YT: 'YT', Kick: 'Kick', Twitch: 'Twitch' };

socket.on('chat', ({ user, message, platform }) => {
  const li = document.createElement('li');
  if (platform && PLATFORM_CLASS[platform]) li.className = PLATFORM_CLASS[platform];
  const tag = platform ? `<span class="chat-tag">${PLATFORM_LABEL[platform] || platform}</span>` : '';
  const safeUser = escapeHtml(user);
  const safeMessage = escapeHtml(message);
  li.innerHTML = `${tag}<span class="chat-user">${safeUser}</span>: ${safeMessage}`;
  chatFeed.prepend(li);
});

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str ?? '';
  return div.innerHTML;
}

// ---------- Stream Info ----------
const titleInput = document.getElementById('stream-title');
const gameInput = document.getElementById('stream-game');
const descInput = document.getElementById('stream-description');

async function loadStreamInfo() {
  const res = await fetch('/api/stream-info');
  const info = await res.json();
  titleInput.value = info.title || '';
  gameInput.value = info.game || '';
  descInput.value = info.description || '';
}

document.getElementById('save-stream-info').addEventListener('click', async () => {
  const info = { title: titleInput.value, game: gameInput.value, description: descInput.value };
  await fetch('/api/stream-info', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(info),
  });
  alert('Stream info saved!');
});

loadStreamInfo();

// ---------- YouTube connect ----------
const youtubeConnectRow = document.getElementById('youtube-connect-row');

async function loadYoutubeStatus() {
  const res = await fetch('/api/youtube/status');
  const data = await res.json();
  renderYoutubeConnectRow(data);
}

function renderYoutubeConnectRow(data) {
  if (!data.configured) {
    youtubeConnectRow.innerHTML = `
      <span>YouTube auto-connect needs a one-time setup in your .env (see README).</span>
    `;
    return;
  }
  if (!data.connected) {
    youtubeConnectRow.innerHTML = `
      <span>Connect your YouTube account to auto-create a live broadcast from your Stream Info.</span>
      <button class="btn btn-primary" id="connect-youtube-btn">Connect YouTube</button>
    `;
    document.getElementById('connect-youtube-btn').addEventListener('click', () => {
      window.open('/auth/youtube', '_blank', 'width=520,height=650');
    });
  } else {
    const label = data.hasBroadcast ? 'Update Broadcast (Title/Category/Thumbnail)' : 'Create Broadcast from Stream Info';
    youtubeConnectRow.innerHTML = `
      <div class="connect-row-status">
        <span>YouTube connected.</span>
        <span id="youtube-live-badge" class="platform-live-badge off">Offline</span>
      </div>
      <div class="connect-row-actions">
        <button class="btn btn-chip" id="youtube-broadcast-btn">${label}</button>
      </div>
    `;
    pollYoutubeLiveStatus();
    document.getElementById('youtube-broadcast-btn').addEventListener('click', () => submitYoutubeBroadcast(data.hasBroadcast));
    renderYoutubeExtras(data.hasBroadcast);
  }
}

// Single action: creates the broadcast if none exists yet, or updates the
// existing one if it does (works the same whether you're live or not) -
// then pushes whatever category/thumbnail are currently selected, all in
// one click instead of separate buttons for each.
async function submitYoutubeBroadcast(hasBroadcast) {
  const btn = document.getElementById('youtube-broadcast-btn');
  btn.disabled = true;
  btn.textContent = hasBroadcast ? 'Updating...' : 'Creating...';
  try {
    if (!hasBroadcast) {
      const res = await fetch('/api/youtube/create-broadcast', { method: 'POST' });
      const result = await res.json();
      if (!result.ok) throw new Error(result.error);
    } else {
      const title = document.getElementById('stream-title')?.value || '';
      const description = document.getElementById('stream-description')?.value || '';
      const res = await fetch('/api/youtube/update-info', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, description }),
      });
      const result = await res.json();
      if (!result.ok) throw new Error(result.error);
    }

    const catSelect = document.getElementById('youtube-category-select');
    if (catSelect && catSelect.value && !catSelect.disabled) {
      const catRes = await fetch('/api/youtube/category', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ categoryId: catSelect.value }),
      });
      const catResult = await catRes.json();
      if (!catResult.ok) throw new Error(`Category: ${catResult.error}`);
    }

    const fileInput = document.getElementById('youtube-thumbnail-input');
    if (fileInput && fileInput.files[0]) {
      const base64 = await fileToBase64(fileInput.files[0]);
      const thumbRes = await fetch('/api/youtube/thumbnail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64: base64, mimeType: fileInput.files[0].type }),
      });
      const thumbResult = await thumbRes.json();
      if (!thumbResult.ok) throw new Error(`Thumbnail: ${thumbResult.error}`);
    }

    alert(hasBroadcast ? 'Broadcast updated!' : 'Broadcast created - title, category, and thumbnail pushed.');
    loadMultistream();
    loadYoutubeStatus();
  } catch (err) {
    alert(`Failed: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = hasBroadcast ? 'Update Broadcast (Title/Category/Thumbnail)' : 'Create Broadcast from Stream Info';
  }
}

// ---------- YouTube live-status badge ----------
let youtubeLivePollTimer = null;
function pollYoutubeLiveStatus() {
  if (youtubeLivePollTimer) return; // already polling, don't stack intervals
  const check = async () => {
    const badge = document.getElementById('youtube-live-badge');
    if (!badge) { clearInterval(youtubeLivePollTimer); youtubeLivePollTimer = null; return; }
    try {
      const res = await fetch('/api/youtube/live-status');
      const data = await res.json();
      badge.textContent = data.ok && data.isLive ? 'Live' : 'Offline';
      badge.classList.toggle('off', !(data.ok && data.isLive));
      badge.classList.toggle('on', !!(data.ok && data.isLive));
    } catch {
      // transient network hiccup - leave the badge as-is, next tick retries
    }
  };
  check();
  youtubeLivePollTimer = setInterval(check, 20000);
}

// ---------- Kick live-status badge ----------
let kickLivePollTimer = null;
function pollKickLiveStatus() {
  if (kickLivePollTimer) return;
  const check = async () => {
    const badge = document.getElementById('kick-live-badge');
    if (!badge) { clearInterval(kickLivePollTimer); kickLivePollTimer = null; return; }
    try {
      const res = await fetch('/api/kick/live-status');
      const data = await res.json();
      badge.textContent = data.ok && data.isLive ? 'Live' : 'Offline';
      badge.classList.toggle('off', !(data.ok && data.isLive));
      badge.classList.toggle('on', !!(data.ok && data.isLive));
    } catch {
      // transient network hiccup - leave the badge as-is, next tick retries
    }
  };
  check();
  kickLivePollTimer = setInterval(check, 20000);
}

// ---------- YouTube thumbnail + category changers ----------
let youtubeExtrasState = null; // tracks last-rendered hasBroadcast value
function renderYoutubeExtras(hasBroadcast) {
  let extras = document.getElementById('youtube-extras');
  if (extras && youtubeExtrasState === hasBroadcast) {
    // Nothing actually changed - rebuilding here would wipe out a file the
    // user just picked (a focus event fires when the native file-picker
    // dialog closes, which would otherwise retrigger this via loadYoutubeStatus).
    return;
  }
  youtubeExtrasState = hasBroadcast;
  if (!extras) {
    extras = document.createElement('div');
    extras.id = 'youtube-extras';
    extras.className = 'extras-row';
    youtubeConnectRow.insertAdjacentElement('afterend', extras);
  }
  const lockedNote = hasBroadcast
    ? ''
    : `<p class="extras-note">Pick these now and they'll be pushed together when you create the broadcast above &mdash; or change them anytime after with the Update button.</p>`;
  extras.innerHTML = `
    ${lockedNote}
    <div class="extras-field">
      <label>Thumbnail (optional)</label>
      <input type="file" id="youtube-thumbnail-input" accept="image/jpeg,image/png" />
    </div>
    <div class="extras-field">
      <label>Category</label>
      <select id="youtube-category-select"><option>Loading...</option></select>
    </div>
    <div class="extras-field">
      <label>Chat</label>
      <div class="extras-control">
        <button class="btn btn-chip" id="youtube-chat-toggle" ${hasBroadcast ? '' : 'disabled'}>Read Chat Here</button>
      </div>
    </div>
  `;

  wireChatToggle('youtube-chat-toggle', '/api/youtube/chat/status', '/api/youtube/chat/start', '/api/youtube/chat/stop');
  loadYoutubeCategories();
}

async function loadYoutubeCategories() {
  const select = document.getElementById('youtube-category-select');
  if (!select) return;
  try {
    const res = await fetch('/api/youtube/categories');
    const data = await res.json();
    if (!data.ok) throw new Error(data.error);
    select.innerHTML = data.categories.map((c) => `<option value="${c.id}">${c.title}</option>`).join('');
    const gaming = data.categories.find((c) => c.title === 'Gaming');
    if (gaming) select.value = gaming.id;
  } catch (err) {
    select.innerHTML = `<option>Couldn't load categories</option>`;
  }
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// Shared by the YouTube and Kick extras rows - both just start/stop a
// server-side listener that relays into the same Live Chat feed via the
// existing 'chat' socket event, tagged with a platform label.
async function wireChatToggle(buttonId, statusUrl, startUrl, stopUrl) {
  const btn = document.getElementById(buttonId);
  if (!btn) return;

  async function refresh() {
    const res = await fetch(statusUrl);
    const data = await res.json();
    btn.textContent = data.active ? 'Stop Reading Chat' : 'Read Chat Here';
    btn.classList.toggle('btn-chip-active', !!data.active);
  }

  btn.addEventListener('click', async () => {
    const isActive = btn.textContent === 'Stop Reading Chat';
    const res = await fetch(isActive ? stopUrl : startUrl, { method: 'POST' });
    const result = await res.json();
    if (!result.ok) { alert(`Failed: ${result.error}`); }
    refresh();
  });

  refresh();
}

window.addEventListener('focus', loadYoutubeStatus);
loadYoutubeStatus();

// ---------- Kick connect ----------
const kickConnectRow = document.getElementById('kick-connect-row');

async function loadKickStatus() {
  const res = await fetch('/api/kick/status');
  const data = await res.json();
  renderKickConnectRow(data);
}

function renderKickConnectRow(data) {
  if (!data.configured) {
    kickConnectRow.innerHTML = `
      <span>Kick auto title/category push needs a one-time setup in your .env (see README). Stream key stays manual either way.</span>
    `;
    return;
  }
  if (!data.connected) {
    kickConnectRow.innerHTML = `
      <span>Connect Kick to auto-push your title/game and fetch your stream key.</span>
      <button class="btn btn-primary" id="connect-kick-btn">Connect Kick</button>
    `;
    document.getElementById('connect-kick-btn').addEventListener('click', () => {
      window.open('/auth/kick', '_blank', 'width=520,height=650');
    });
  } else {
    kickConnectRow.innerHTML = `
      <div class="connect-row-status">
        <span>Kick connected.</span>
        <span id="kick-live-badge" class="platform-live-badge off">Offline</span>
      </div>
      <div class="connect-row-actions">
        <button class="btn btn-chip" id="push-kick-btn">Push Title/Game to Kick</button>
        <button class="btn btn-chip" id="fetch-kick-key-btn">Fetch Stream Key from Kick</button>
        <button class="btn btn-ghost" id="disconnect-kick-btn">Disconnect</button>
      </div>
    `;
    document.getElementById('push-kick-btn').addEventListener('click', async () => {
      const btn = document.getElementById('push-kick-btn');
      btn.textContent = 'Pushing...';
      const res = await fetch('/api/kick/push-stream-info', { method: 'POST' });
      const result = await res.json();
      btn.textContent = 'Push Title/Game to Kick';
      if (result.ok) {
        alert(result.categoryMatched ? 'Title and category pushed to Kick!' : 'Title pushed to Kick (game name had no exact category match, so category was left as-is).');
      } else {
        alert(`Failed: ${result.error}`);
      }
    });
    document.getElementById('fetch-kick-key-btn').addEventListener('click', async () => {
      const btn = document.getElementById('fetch-kick-key-btn');
      btn.textContent = 'Fetching...';
      const res = await fetch('/api/kick/fetch-stream-key', { method: 'POST' });
      const result = await res.json();
      btn.textContent = 'Fetch Stream Key from Kick';
      if (result.ok) {
        alert('Kick destination filled in automatically.');
        loadMultistream();
      } else {
        alert(`Failed: ${result.error}`);
      }
    });
    document.getElementById('disconnect-kick-btn').addEventListener('click', async () => {
      await fetch('/api/kick/disconnect', { method: 'POST' });
      loadKickStatus();
    });
    renderKickExtras();
    pollKickLiveStatus();
  }
}

// ---------- Kick category changer ----------
let kickExtrasRendered = false;
function renderKickExtras() {
  let extras = document.getElementById('kick-extras');
  if (extras && kickExtrasRendered) return; // don't wipe an in-progress search on background refresh
  kickExtrasRendered = true;
  if (!extras) {
    extras = document.createElement('div');
    extras.id = 'kick-extras';
    extras.className = 'extras-row';
    kickConnectRow.insertAdjacentElement('afterend', extras);
  }
  extras.innerHTML = `
    <div class="extras-field">
      <label>Category</label>
      <div class="extras-control">
        <input type="text" id="kick-category-search" placeholder="Search a game..." autocomplete="off" />
        <select id="kick-category-select"><option>Type to search</option></select>
        <button class="btn btn-chip" id="kick-category-btn">Set Category</button>
      </div>
    </div>
    <div class="extras-field">
      <label>Chat</label>
      <div class="extras-control">
        <button class="btn btn-chip" id="kick-chat-toggle">Read Chat Here</button>
      </div>
    </div>
  `;

  wireChatToggle('kick-chat-toggle', '/api/kick/chat/status', '/api/kick/chat/start', '/api/kick/chat/stop');

  const searchInput = document.getElementById('kick-category-search');
  const select = document.getElementById('kick-category-select');
  let debounceTimer;
  searchInput.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(async () => {
      const q = searchInput.value.trim();
      if (!q) { select.innerHTML = '<option>Type to search</option>'; return; }
      select.innerHTML = '<option>Searching...</option>';
      const res = await fetch(`/api/kick/categories?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (!data.ok || !data.categories.length) {
        select.innerHTML = '<option>No matches</option>';
        return;
      }
      select.innerHTML = data.categories.map((c) => `<option value="${c.id}">${c.name}</option>`).join('');
    }, 350);
  });

  document.getElementById('kick-category-btn').addEventListener('click', async () => {
    if (!select.value || Number.isNaN(Number(select.value))) { alert('Search and pick a category first.'); return; }
    const btn = document.getElementById('kick-category-btn');
    btn.textContent = 'Setting...';
    const res = await fetch('/api/kick/category', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ categoryId: select.value }),
    });
    const result = await res.json();
    btn.textContent = 'Set Category';
    alert(result.ok ? 'Category updated!' : `Failed: ${result.error}`);
  });
}

window.addEventListener('focus', loadKickStatus);
loadKickStatus();

// ---------- Multistream ----------
const destinationsGrid = document.getElementById('destinations-grid');
const livePill = document.getElementById('live-pill');
const livePillText = document.getElementById('live-pill-text');
let currentDestinations = [];

const ICONS = { YouTube: '▶', Kick: '⚡' };

async function loadMultistream() {
  const res = await fetch('/api/multistream/status');
  const data = await res.json();
  currentDestinations = data.destinations;
  renderDestinations(data.destinations);
  setLivePill(data.isLive);
}

function setLivePill(isLive) {
  livePillText.textContent = isLive ? 'Live' : 'Offline';
  livePill.className = `live-pill ${isLive ? 'on' : 'off'}`;
}

function renderDestinations(destinations) {
  destinationsGrid.innerHTML = '';
  destinations.forEach((dest, i) => {
    const card = document.createElement('div');
    card.className = `dest-card ${dest.enabled ? 'enabled' : ''}`;
    const iconClass = dest.name.toLowerCase();
    const connected = !!dest.streamKey;
    card.innerHTML = `
      <div class="dest-card-top">
        <div class="dest-identity">
          <div class="dest-icon ${iconClass}">${ICONS[dest.name] || '●'}</div>
          <div>
            <div class="dest-name">${dest.name}</div>
            <div class="dest-status ${connected ? 'connected' : ''}">${connected ? 'Key set' : 'Not connected'}</div>
          </div>
        </div>
        <label class="switch">
          <input type="checkbox" data-field="enabled" data-index="${i}" ${dest.enabled ? 'checked' : ''} />
          <span class="switch-track"></span>
        </label>
      </div>
      <div class="dest-field">
        <label>RTMP URL</label>
        <input type="text" data-field="rtmpUrl" data-index="${i}" value="${dest.rtmpUrl}" />
      </div>
      <div class="dest-field">
        <label>Stream Key</label>
        <input type="text" data-field="streamKey" data-index="${i}" value="${dest.streamKey}" placeholder="Paste your stream key" />
      </div>
    `;
    destinationsGrid.appendChild(card);
  });
}

destinationsGrid.addEventListener('change', async () => {
  const updated = JSON.parse(JSON.stringify(currentDestinations));
  destinationsGrid.querySelectorAll('input').forEach((input) => {
    const { field, index } = input.dataset;
    if (field === 'enabled') updated[index].enabled = input.checked;
    else updated[index][field] = input.value;
  });
  currentDestinations = updated;
  renderDestinations(updated);
  await fetch('/api/multistream/destinations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updated),
  });
});

socket.on('multistream-status', (status) => {
  setLivePill(status.isLive);
  if (status.error) alert(status.error);
});

loadConfig();
loadMultistream();

// ---------- Theme ----------
const themeSelect = document.getElementById('theme-select');

async function loadTheme() {
  const res = await fetch('/api/theme');
  const data = await res.json();
  themeSelect.value = data.theme || 'pulse';
}

themeSelect.addEventListener('change', async () => {
  await fetch('/api/theme', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ theme: themeSelect.value }),
  });
});

loadTheme();

// ---------- Goal Bar ----------
const goalEnabled = document.getElementById('goal-enabled');
const goalType = document.getElementById('goal-type');
const goalLabelInput = document.getElementById('goal-label-input');
const goalCurrent = document.getElementById('goal-current');
const goalTarget = document.getElementById('goal-target');

document.getElementById('copy-goal-url').addEventListener('click', () => {
  const input = document.getElementById('goal-url');
  input.select();
  document.execCommand('copy');
});

async function loadGoal() {
  const res = await fetch('/api/goal');
  const goal = await res.json();
  goalEnabled.checked = goal.enabled;
  goalType.value = goal.type;
  goalLabelInput.value = goal.label || '';
  goalCurrent.value = goal.current || 0;
  goalTarget.value = goal.target || 100;
}

document.getElementById('save-goal').addEventListener('click', async () => {
  const goal = {
    enabled: goalEnabled.checked,
    type: goalType.value,
    label: goalLabelInput.value,
    current: goalCurrent.value,
    target: goalTarget.value,
  };
  await fetch('/api/goal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(goal),
  });
  alert('Goal saved!');
});

loadGoal();
