const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const WebSocket = require('ws');

class OBSManager {
  constructor(app, safeStorage, onUpdate = () => {}) {
    this.app = app;
    this.safeStorage = safeStorage;
    this.onUpdate = onUpdate;
    this.ws = null;
    this.connected = false;
    this.closing = false;
    this.pending = new Map();
    this.nextRequestId = 1;
    this.host = '127.0.0.1';
    this.port = 4455;
    this.obsVersion = null;
    this.obsWebSocketVersion = null;
    this.settingsPath = path.join(app.getPath('userData'), 'obs-connection.json');
    this.savedSettings = this.readSettings();
  }

  readSettings() {
    try {
      const saved = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8'));
      this.host = saved.host || this.host;
      this.port = Number(saved.port) || this.port;
      return saved;
    } catch {
      return {};
    }
  }

  getSettings() {
    return {
      host: this.host,
      port: this.port,
      passwordSaved: !!this.savedSettings.passwordEncrypted,
      encryptionAvailable: this.safeStorage.isEncryptionAvailable()
    };
  }

  saveSettings(host, port, password, rememberPassword) {
    const saved = { host, port: Number(port) };
    if (rememberPassword && password && this.safeStorage.isEncryptionAvailable()) {
      saved.passwordEncrypted = this.safeStorage.encryptString(password).toString('base64');
    }
    fs.mkdirSync(path.dirname(this.settingsPath), { recursive: true });
    fs.writeFileSync(this.settingsPath, JSON.stringify(saved, null, 2), { mode: 0o600 });
    this.savedSettings = saved;
    this.host = host;
    this.port = Number(port);
    return this.getSettings();
  }

  getStatus() {
    return {
      connected: this.connected,
      host: this.host,
      port: this.port,
      obsVersion: this.obsVersion,
      obsWebSocketVersion: this.obsWebSocketVersion
    };
  }

  emitUpdate(payload) {
    try {
      this.onUpdate({ ...payload, status: this.getStatus() });
    } catch {}
  }

  async connect({ host, port, password, rememberPassword = false } = {}) {
    const cleanHost = String(host || '127.0.0.1').trim();
    const cleanPort = Number(port || 4455);
    if (!/^[a-zA-Z0-9.-]{1,253}$/.test(cleanHost)) {
      throw new Error('Enter a valid OBS host name or IPv4 address.');
    }
    if (!Number.isInteger(cleanPort) || cleanPort < 1 || cleanPort > 65535) {
      throw new Error('OBS port must be between 1 and 65535.');
    }

    await this.disconnect();
    this.saveSettings(cleanHost, cleanPort, password || '', !!rememberPassword);
    const ws = new WebSocket('ws://' + cleanHost + ':' + cleanPort, {
      handshakeTimeout: 7000,
      perMessageDeflate: false
    });
    this.ws = ws;
    this.closing = false;
    this.host = cleanHost;
    this.port = cleanPort;

    return new Promise((resolve, reject) => {
      let identified = false;
      let settled = false;
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { ws.close(); } catch {}
        reject(new Error('Timed out connecting to OBS. Check that OBS WebSocket is enabled and the host/port are correct.'));
      }, 10000);

      const fail = (error) => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      };

      ws.on('message', (raw) => {
        let message;
        try { message = JSON.parse(raw.toString()); } catch { return; }
        const data = message.d || {};

        if (message.op === 0) {
          const auth = data.authentication;
          const identifyData = { rpcVersion: data.rpcVersion, eventSubscriptions: 0x7fffffff };
          if (auth) {
            if (!password) {
              fail(new Error('OBS requires a WebSocket password. Enter it in StreamTry and connect again.'));
              try { ws.close(); } catch {}
              return;
            }
            const secret = crypto.createHash('sha256')
              .update(String(password) + auth.salt)
              .digest('base64');
            identifyData.authentication = crypto.createHash('sha256')
              .update(secret + auth.challenge)
              .digest('base64');
          }
          ws.send(JSON.stringify({ op: 1, d: identifyData }));
          return;
        }

        if (message.op === 2) {
          identified = true;
          settled = true;
          clearTimeout(timeout);
          this.connected = true;
          this.obsVersion = this._helloVersion || null;
          this.obsWebSocketVersion = this._helloWebSocketVersion || null;
          this.emitUpdate({ type: 'connection', connected: true });
          resolve(this.getStatus());
          return;
        }

        if (message.op === 5) {
          this.emitUpdate({ type: 'obs-event', eventType: data.eventType, eventData: data.eventData || {} });
          return;
        }

        if (message.op === 7) {
          const entry = this.pending.get(data.requestId);
          if (!entry) return;
          clearTimeout(entry.timeout);
          this.pending.delete(data.requestId);
          if (data.requestStatus && data.requestStatus.result) {
            entry.resolve(data.responseData || {});
          } else {
            entry.reject(new Error((data.requestStatus && data.requestStatus.comment) || 'OBS request failed.'));
          }
        }
      });

      ws.on('open', () => {});
      ws.on('error', (error) => {
        if (!identified) fail(new Error('Could not connect to OBS: ' + error.message));
        this.handleSocketEnd(ws);
      });
      ws.on('close', () => {
        if (!identified) fail(new Error('OBS closed the WebSocket connection before authentication completed.'));
        this.handleSocketEnd(ws);
      });

      // The Hello packet contains the OBS versions; capture them without exposing
      // any authentication material to the dashboard.
      const originalMessageHandler = ws.listeners('message')[0];
      ws.removeAllListeners('message');
      ws.on('message', (raw) => {
        try {
          const packet = JSON.parse(raw.toString());
          if (packet.op === 0) {
            this._helloVersion = packet.d && packet.d.obsStudioVersion;
            this._helloWebSocketVersion = packet.d && packet.d.obsWebSocketVersion;
          }
        } catch {}
        originalMessageHandler(raw);
      });
    });
  }

  handleSocketEnd(ws) {
    if (this.ws !== ws) return;
    this.connected = false;
    this.ws = null;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timeout);
      entry.reject(new Error('OBS connection closed.'));
    }
    this.pending.clear();
    this.emitUpdate({ type: 'connection', connected: false });
  }

  async disconnect() {
    const ws = this.ws;
    this.closing = true;
    this.connected = false;
    this.ws = null;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timeout);
      entry.reject(new Error('OBS disconnected.'));
    }
    this.pending.clear();
    if (ws && ws.readyState === WebSocket.OPEN) {
      try { ws.close(); } catch {}
    } else if (ws) {
      try { ws.terminate(); } catch {}
    }
    this.emitUpdate({ type: 'connection', connected: false });
    return this.getStatus();
  }

  request(requestType, requestData = {}) {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('Connect to OBS first.'));
    }
    const requestId = String(this.nextRequestId++);
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error('OBS did not respond to ' + requestType + '.'));
      }, 7000);
      this.pending.set(requestId, { resolve, reject, timeout });
      try {
        this.ws.send(JSON.stringify({
          op: 6,
          d: { requestType, requestId, requestData }
        }));
      } catch (error) {
        clearTimeout(timeout);
        this.pending.delete(requestId);
        reject(error);
      }
    });
  }

  async getSnapshot() {
    if (!this.connected) return { status: this.getStatus(), scenes: [], audioInputs: [] };
    const results = await Promise.allSettled([
      this.request('GetSceneList'),
      this.request('GetInputList'),
      this.request('GetStreamStatus'),
      this.request('GetRecordStatus'),
      this.request('GetStudioModeEnabled'),
      this.request('GetStats')
    ]);
    const value = (index) => results[index].status === 'fulfilled' ? results[index].value : {};
    const sceneData = value(0);
    const inputData = value(1);
    const stream = value(2);
    const record = value(3);
    const studio = value(4);
    const stats = value(5);
    const audioCandidates = (inputData.inputs || []).filter((input) =>
      /(audio|wasapi|pulse|coreaudio|alsa|jack)/i.test(input.inputKind || input.unversionedInputKind || '')
    );
    const audioInputs = await Promise.all(audioCandidates.map(async (input) => {
      try {
        const mute = await this.request('GetInputMute', { inputName: input.inputName });
        return { inputName: input.inputName, inputMuted: !!mute.inputMuted };
      } catch {
        return null;
      }
    }));
    return {
      status: this.getStatus(),
      scenes: (sceneData.scenes || []).map((scene) => scene.sceneName),
      currentProgramSceneName: sceneData.currentProgramSceneName || '',
      audioInputs: audioInputs.filter(Boolean),
      stream: {
        active: !!stream.outputActive,
        timecode: stream.outputTimecode || '',
        bytes: Number(stream.outputBytes || 0),
        congestion: Number(stream.outputCongestion || 0)
      },
      recording: {
        active: !!record.outputActive,
        paused: !!record.outputPaused,
        timecode: record.outputTimecode || '',
        bytes: Number(record.outputBytes || 0)
      },
      studioModeEnabled: !!studio.studioModeEnabled,
      stats: {
        activeFps: Number(stats.activeFps || 0),
        cpuUsage: Number(stats.cpuUsage || 0),
        memoryUsage: Number(stats.memoryUsage || 0),
        renderSkippedFrames: Number(stats.renderSkippedFrames || 0),
        outputSkippedFrames: Number(stats.outputSkippedFrames || 0),
        outputTotalFrames: Number(stats.outputTotalFrames || 0)
      }
    };
  }

  async perform(action, payload = {}) {
    switch (action) {
      case 'start-stream': return this.request('StartStream');
      case 'stop-stream': return this.request('StopStream');
      case 'start-recording': return this.request('StartRecord');
      case 'stop-recording': return this.request('StopRecord');
      case 'pause-recording': return this.request('PauseRecord');
      case 'resume-recording': return this.request('ResumeRecord');
      case 'toggle-studio-mode': {
        const current = await this.request('GetStudioModeEnabled');
        return this.request('SetStudioModeEnabled', { studioModeEnabled: !current.studioModeEnabled });
      }
      case 'set-scene': {
        if (typeof payload.sceneName !== 'string' || !payload.sceneName) throw new Error('Choose a scene first.');
        return this.request('SetCurrentProgramScene', { sceneName: payload.sceneName });
      }
      case 'set-mute': {
        if (typeof payload.inputName !== 'string' || typeof payload.inputMuted !== 'boolean') throw new Error('Invalid audio control request.');
        return this.request('SetInputMute', { inputName: payload.inputName, inputMuted: payload.inputMuted });
      }
      default: throw new Error('Unsupported OBS action.');
    }
  }
}

module.exports = OBSManager;
