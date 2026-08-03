const params = new URLSearchParams(window.location.search);
const token = params.get('token') || '';

const socket = io();
socket.emit('join-overlay', token);

const widget = document.getElementById('goal-widget');
const labelEl = document.getElementById('goal-label');
const fillEl = document.getElementById('goal-fill');
const numbersEl = document.getElementById('goal-numbers');

function render(goal) {
  if (!goal || !goal.enabled) {
    widget.classList.add('hidden');
    return;
  }
  widget.classList.remove('hidden');
  labelEl.textContent = goal.label || 'Goal';
  const pct = Math.max(0, Math.min(100, (goal.current / goal.target) * 100));
  fillEl.style.width = `${pct}%`;
  numbersEl.textContent = `${goal.current} / ${goal.target} ${goal.type}`;
}

async function loadGoal() {
  const res = await fetch(`/api/goal?token=${encodeURIComponent(token)}`);
  const goal = await res.json();
  render(goal);
}

socket.on('goal-update', render);

loadGoal();
