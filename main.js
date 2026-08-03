const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const ffmpegPath = require('ffmpeg-static');
const NodeMediaServer = require('node-media-server');

let win;
let nms;
let ffmpegProcess = null;
let localKey = crypto.randomBytes(6).toString('hex');

// --- Local RTMP ingest server (this runs on the USER'S machine, not a shared one) ---
// OBS points at rtmp://127.0.0.1:1935/live/<localKey> — every user runs their own copy.
const nmsConfig = {
  rtmp: {
    port: 1935,
    chunk_size: 60000,
    gop_cache: true,
    ping: 30,
    ping_timeout: 60
  },
  logType: 0
};

function startIngestServer() {
  nms = new NodeMediaServer(nmsConfig);
  nms.run();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#10131A',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    },
    titleBarStyle: 'hiddenInset',
    autoHideMenuBar: true
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  startIngestServer();
  createWindow();
});

app.on('window-all-closed', () => {
  if (ffmpegProcess) ffmpegProcess.kill('SIGINT');
  if (nms) nms.stop();
  if (process.platform !== 'darwin') app.quit();
});

// --- IPC: give the renderer the local ingest details to show in OBS setup instructions ---
ipcMain.handle('get-local-ingest', () => {
  return {
    url: 'rtmp://127.0.0.1:1935/live',
    key: localKey
  };
});

ipcMain.handle('regenerate-local-key', () => {
  localKey = crypto.randomBytes(6).toString('hex');
  return localKey;
});

// --- IPC: start relaying local ingest out to every enabled destination ---
// Uses ffmpeg's tee muxer with `-c copy` so the video is only decoded once and
// never re-encoded — keeps CPU load low on the user's own machine.
ipcMain.handle('go-live', (event, destinations) => {
  if (ffmpegProcess) return { ok: false, error: 'Already live.' };

  const enabled = destinations.filter(d => d.enabled && d.rtmpUrl && d.streamKey);
  if (enabled.length === 0) {
    return { ok: false, error: 'Add at least one destination with a stream key.' };
  }

  const teeTargets = enabled
    .map(d => `[f=flv]${d.rtmpUrl.replace(/\/$/, '')}/${d.streamKey}`)
    .join('|');

  const args = [
    '-i', `rtmp://127.0.0.1:1935/live/${localKey}`,
    '-c', 'copy',
    '-f', 'tee',
    teeTargets
  ];

  ffmpegProcess = spawn(ffmpegPath, args);

  ffmpegProcess.stderr.on('data', chunk => {
    const line = chunk.toString();
    win.webContents.send('relay-log', line);
    const match = line.match(/bitrate=\s*([\d.]+)kbits\/s/);
    if (match) {
      win.webContents.send('relay-bitrate', parseFloat(match[1]));
    }
  });

  ffmpegProcess.on('exit', (code) => {
    win.webContents.send('relay-stopped', code);
    ffmpegProcess = null;
  });

  return { ok: true };
});

ipcMain.handle('stop-live', () => {
  if (ffmpegProcess) {
    ffmpegProcess.kill('SIGINT');
    ffmpegProcess = null;
    return { ok: true };
  }
  return { ok: false, error: 'Not currently live.' };
});
