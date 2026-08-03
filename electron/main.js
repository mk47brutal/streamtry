const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { app, BrowserWindow, shell } = require('electron');

const PORT = process.env.PORT || 3000;

// URLs that should always open in the user's real browser instead of
// inside the app window - the OAuth login pages themselves. Everything
// else (including the /auth/youtube and /auth/kick redirect routes,
// which live on our own localhost server) stays inside the app.
function isExternalAuthUrl(url) {
  try {
    const { hostname } = new URL(url);
    return (
      hostname.endsWith('accounts.google.com') ||
      hostname.endsWith('id.kick.com')
    );
  } catch (e) {
    return false;
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#0b0b13',
    autoHideMenuBar: true,
    show: false,
  });

  win.once('ready-to-show', () => win.show());

  win.webContents.on('did-fail-load', (_event, code, description) => {
    console.error(`Dashboard failed to load (${code}): ${description}. Retrying in 500ms...`);
    setTimeout(() => win.loadURL(`http://localhost:${PORT}/dashboard`), 500);
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (isExternalAuthUrl(url)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  win.webContents.on('will-redirect', (event, url) => {
    if (isExternalAuthUrl(url)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternalAuthUrl(url) || url.startsWith('http://localhost')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.loadURL(`http://localhost:${PORT}/dashboard`);
}

app.whenReady().then(() => {
  const { server } = require('../server/index.js');

  server.on('error', (err) => {
    console.error('Server failed to start:', err);
  });

  if (server.listening) {
    createWindow();
  } else {
    server.once('listening', createWindow);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});