// Runs a local RTMP server that OBS streams to, then re-broadcasts
// (fans out) that incoming stream to multiple platforms via ffmpeg,
// using -c copy so there's no re-encoding - just network relay.
//
// ffmpeg is BUNDLED via ffmpeg-static - nobody installing this app needs
// ffmpeg on their system or PATH. That's the whole point of packaging
// this as a desktop app instead of a manual Node project.
//
// OBS setup:
//   Server:     rtmp://localhost:1935/live
//   Stream Key: stream
//
// Destinations come from whichever account is currently "active" (see
// auth.js) - passed in via getDestinations(), since this relay is a
// single-process singleton and doesn't know about individual sessions.

const NodeMediaServer = require('node-media-server');
const { spawn } = require('child_process');
let ffmpegPath = require('ffmpeg-static');
if (ffmpegPath.includes('app.asar') && !ffmpegPath.includes('app.asar.unpacked')) {
  ffmpegPath = ffmpegPath.replace('app.asar', 'app.asar.unpacked');
}

const STREAM_KEY = 'stream';
const RTMP_PORT = 1935;
const MAX_CONSECUTIVE_FAILURES = 8; // give up and report an error past this
const HEALTHY_UPTIME_MS = 30000;    // a relay that ran this long resets its failure count

let nms = null;
let ffmpegProcs = {}; // destinationName -> { proc, attempt, connectedAt, reconnectTimer }
let isLive = false;

function backoffDelay(attempt) {
  // 2s, 4s, 8s, 16s, then capped at 30s - fast enough to recover from a
  // blip, slow enough not to hammer YouTube/Kick's ingest if it's actually
  // down.
  return Math.min(30000, 2000 * Math.pow(2, attempt));
}

function startRelay(destination, onStatusChange, attempt = 0) {
  let cleanUrl = destination.rtmpUrl.replace(/\/+$/, ''); // strip trailing slash(es)

  // Kick's ingest servers (built on Amazon IVS) require an /app path
  // segment in the URL. People often paste just the bare host, so add
  // it automatically if it's missing - only for Kick, not other platforms.
  const looksLikeKick = destination.name === 'Kick' || cleanUrl.includes('live-video.net');
  if (looksLikeKick && !/\/app$/.test(cleanUrl)) {
    cleanUrl = `${cleanUrl}/app`;
  }

  const target = `${cleanUrl}/${destination.streamKey}`;
  const source = `rtmp://127.0.0.1:${RTMP_PORT}/live/${STREAM_KEY}`;

  const args = [
    '-i', source,
    '-c:v', 'copy',
    '-c:a', 'copy',
    '-f', 'flv',
    target,
  ];

  const proc = spawn(ffmpegPath, args);
  const connectedAt = Date.now();
  ffmpegProcs[destination.name] = { proc, attempt, connectedAt, reconnectTimer: null };

  proc.stderr.on('data', (data) => {
    console.log(`[ffmpeg:${destination.name}] ${data}`);
  });

  proc.on('exit', (code) => {
    const wasHealthy = Date.now() - connectedAt >= HEALTHY_UPTIME_MS;
    const nextAttempt = wasHealthy ? 0 : attempt + 1;
    console.log(`[multistream] ${destination.name} relay exited (code ${code}), was live for ${Date.now() - connectedAt}ms`);

    // Only reconnect if OBS is still actively streaming - otherwise this
    // would spawn a zombie ffmpeg pushing to the platform after the
    // broadcaster has already stopped.
    if (!isLive) {
      delete ffmpegProcs[destination.name];
      return;
    }

    if (nextAttempt >= MAX_CONSECUTIVE_FAILURES) {
      console.error(`[multistream] ${destination.name} relay failed ${nextAttempt} times in a row - giving up. Check the stream key/URL.`);
      delete ffmpegProcs[destination.name];
      onStatusChange?.({ isLive, error: `${destination.name} relay kept failing and has stopped retrying - check its stream key/URL.` });
      return;
    }

    const delay = backoffDelay(nextAttempt);
    console.log(`[multistream] Reconnecting ${destination.name} in ${delay}ms (attempt ${nextAttempt + 1}/${MAX_CONSECUTIVE_FAILURES})`);
    const reconnectTimer = setTimeout(() => {
      if (isLive) startRelay(destination, onStatusChange, nextAttempt);
    }, delay);
    ffmpegProcs[destination.name] = { proc: null, attempt: nextAttempt, connectedAt: null, reconnectTimer };
  });

  proc.on('error', (err) => {
    console.error(`[multistream] ${destination.name} relay failed to start:`, err.message);
    onStatusChange?.({ isLive, error: `${destination.name} relay failed to start: ${err.message}` });
    // 'exit' still fires after 'error' for a spawn failure, so the
    // reconnect scheduling above handles retry/give-up - nothing to
    // duplicate here.
  });

  console.log(`[multistream] Relaying to ${destination.name} -> ${destination.rtmpUrl}/****`);
}

function stopAllRelays() {
  Object.values(ffmpegProcs).forEach((entry) => {
    if (entry.reconnectTimer) clearTimeout(entry.reconnectTimer);
    if (entry.proc) entry.proc.kill('SIGKILL');
  });
  ffmpegProcs = {};
}

function startMultistreamServer(onStatusChange, getDestinations) {
  nms = new NodeMediaServer({
    rtmp: {
      port: RTMP_PORT,
      chunk_size: 60000,
      gop_cache: true,
      ping: 30,
      ping_timeout: 60,
    },
    logType: 1,
  });

  nms.on('postPublish', () => {
    console.log('[multistream] OBS started streaming - fanning out to enabled destinations');
    isLive = true;
    onStatusChange?.({ isLive });

    const destinations = (getDestinations?.() || []).filter((d) => d.enabled && d.streamKey);
    if (destinations.length === 0) {
      console.log('[multistream] No enabled destinations with a stream key set - nothing to relay to.');
      return;
    }
    destinations.forEach((d) => startRelay(d, onStatusChange));
  });

  nms.on('donePublish', () => {
    console.log('[multistream] OBS stopped streaming - stopping all relays');
    isLive = false;
    onStatusChange?.({ isLive });
    stopAllRelays();
  });

  nms.run();
  console.log(`[multistream] RTMP server listening on rtmp://localhost:${RTMP_PORT}/live`);
  console.log(`[multistream] In OBS: Server = rtmp://localhost:${RTMP_PORT}/live, Stream Key = ${STREAM_KEY}`);

  return {
    getStatus: () => ({ isLive, streamKey: STREAM_KEY, rtmpPort: RTMP_PORT }),
  };
}

module.exports = { startMultistreamServer };

