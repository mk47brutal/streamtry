const params = new URLSearchParams(window.location.search);
const token = params.get('token') || 'default';

const socket = io();
socket.emit('join-overlay', token);

const box = document.getElementById('alert-box');
const iconEl = document.getElementById('alert-icon');
const textEl = document.getElementById('alert-text');

const ICONS = {
  follow: '💜',
  sub: '⭐',
  cheer: '💎',
  donation: '💰',
  raid: '⚔️',
};

let currentTheme = 'pulse';

function applyTheme(theme) {
  currentTheme = theme || 'pulse';
  box.classList.remove('theme-pulse', 'theme-slide', 'theme-confetti', 'theme-neon', 'theme-bounce');
  box.classList.add(`theme-${currentTheme}`);
}

async function loadTheme() {
  try {
    const res = await fetch(`/api/theme?token=${encodeURIComponent(token)}`);
    const data = await res.json();
    applyTheme(data.theme);
  } catch {
    applyTheme('pulse');
  }
}

socket.on('theme-update', (data) => applyTheme(data.theme));

let queue = [];
let showing = false;

socket.on('alert', (event) => {
  queue.push(event);
  processQueue();
});

function processQueue() {
  if (showing || queue.length === 0) return;
  showing = true;
  const event = queue.shift();

  iconEl.textContent = ICONS[event.type] || '🎉';
  textEl.textContent = event.text;
  box.classList.remove('hidden');
  requestAnimationFrame(() => box.classList.add('show'));

  // optional: play a sound here per event.type

  setTimeout(() => {
    box.classList.remove('show');
    box.classList.add('hidden');
    setTimeout(() => {
      showing = false;
      processQueue();
    }, 400);
  }, event.duration || 6000);
}

loadTheme();
