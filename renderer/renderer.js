const PLATFORM_PRESETS = {
  custom:  { url: '' },
  twitch:  { url: 'rtmp://live.twitch.tv/app' },
  youtube: { url: 'rtmp://a.rtmp.youtube.com/live2' },
  kick:    { url: '' } // Kick's ingest URL is shown on their own dashboard — paste it here.
};

const destList = document.getElementById('destList');
const template = document.getElementById('destRowTemplate');
const tallyStrip = document.getElementById('tallyStrip');
const goLiveBtn = document.getElementById('goLiveBtn');
const tallyLabel = document.getElementById('tallyLabel');
const bitrateReadout = document.getElementById('bitrateReadout');
const meterFill = document.getElementById('meterFill');
const logConsole = document.getElementById('logConsole');

let isLive = false;

function log(line, cls) {
  const el = document.createElement('div');
  if (cls) el.className = cls;
  el.textContent = line;
  logConsole.appendChild(el);
  logConsole.scrollTop = logConsole.scrollHeight;
}

// ---------- Local ingest (OBS side) ----------
async function loadIngest() {
  const { url, key } = await window.relay.getLocalIngest();
  document.getElementById('ingestUrl').value = url;
  document.getElementById('ingestKey').value = key;
}
loadIngest();

document.getElementById('revealKey').addEventListener('click', (e) => {
  const input = document.getElementById('ingestKey');
  const showing = input.type === 'text';
  input.type = showing ? 'password' : 'text';
  e.target.textContent = showing ? 'Show' : 'Hide';
});

document.getElementById('regenKey').addEventListener('click', async () => {
  const key = await window.relay.regenerateKey();
  document.getElementById('ingestKey').value = key;
  log('Local stream key regenerated — update OBS with the new key.');
});

document.querySelectorAll('.btn-copy').forEach(btn => {
  btn.addEventListener('click', () => {
    const target = document.getElementById(btn.dataset.copy);
    navigator.clipboard.writeText(target.value);
    const original = btn.textContent;
    btn.textContent = 'Copied';
    setTimeout(() => (btn.textContent = original), 1200);
  });
});

// ---------- Destinations (OBS -> platforms) ----------
function addDestRow(platform = 'custom') {
  const node = template.content.cloneNode(true);
  const row = node.querySelector('.dest-row');
  const select = row.querySelector('.dest-platform');
  const urlInput = row.querySelector('.dest-url');
  const keyInput = row.querySelector('.dest-key');
  const enabledBox = row.querySelector('.dest-enabled');
  const removeBtn = row.querySelector('.dest-remove');
  const dot = row.querySelector('.dest-dot');

  select.value = platform;
  urlInput.value = PLATFORM_PRESETS[platform].url;
  dot.classList.toggle('enabled', enabledBox.checked);

  select.addEventListener('change', () => {
    urlInput.value = PLATFORM_PRESETS[select.value].url;
  });
  enabledBox.addEventListener('change', () => {
    dot.classList.toggle('enabled', enabledBox.checked);
  });
  removeBtn.addEventListener('click', () => row.remove());

  destList.appendChild(row);
}

document.getElementById('addDest').addEventListener('click', () => addDestRow());
// Seed with one row so the app isn't empty on first launch.
addDestRow('twitch');

function collectDestinations() {
  return [...destList.querySelectorAll('.dest-row')].map(row => ({
    rtmpUrl: row.querySelector('.dest-url').value.trim(),
    streamKey: row.querySelector('.dest-key').value.trim(),
    enabled: row.querySelector('.dest-enabled').checked
  }));
}

// ---------- Go live / stop ----------
function setState(state) {
  tallyStrip.dataset.state = state;
  document.body.dataset.state = state; // shared ancestor so sidebar dest-dots can react too
}

goLiveBtn.addEventListener('click', async () => {
  if (!isLive) {
    setState('connecting');
    tallyLabel.textContent = 'CONNECTING…';
    const destinations = collectDestinations();
    const result = await window.relay.goLive(destinations);
    if (!result.ok) {
      log(`✕ ${result.error}`);
      setState('idle');
      tallyLabel.textContent = 'GO LIVE';
      return;
    }
    isLive = true;
    setState('live');
    tallyLabel.textContent = 'STOP';
    log('▸ Relay started.');
  } else {
    await window.relay.stopLive();
    isLive = false;
    setState('idle');
    tallyLabel.textContent = 'GO LIVE';
    meterFill.style.width = '0%';
    bitrateReadout.textContent = '0 kb/s';
    log('▸ Relay stopped.');
  }
});

window.relay.onLog((line) => log(line.trim()));

window.relay.onBitrate((kbps) => {
  bitrateReadout.textContent = `${Math.round(kbps)} kb/s`;
  // Scale meter against a rough 8000kb/s ceiling just for a visual sense of headroom.
  const pct = Math.min(100, (kbps / 8000) * 100);
  meterFill.style.width = `${pct}%`;
});

window.relay.onStopped((code) => {
  isLive = false;
  setState('idle');
  tallyLabel.textContent = 'GO LIVE';
  log(`▸ Relay process exited (code ${code}).`);
});
