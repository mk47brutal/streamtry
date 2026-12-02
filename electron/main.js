const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { app, BrowserWindow, shell, ipcMain, safeStorage } = require('electron');
const WebSocket = require('ws');
const PORT = process.env.PORT || 3000;
let obsSocket = null, requestCounter = 0;
const pending = new Map();
let obsState = { connected:false, connecting:false, host:'127.0.0.1', port:4455, version:null, scenes:[], currentScene:null, inputs:[], stats:null, stream:{active:false}, recording:{active:false,paused:false}, studioMode:false, error:null };
const allowedRequests = new Set(['GetSceneList','GetInputList','GetInputMute','GetStreamStatus','GetRecordStatus','GetStats','GetStudioModeEnabled','SetCurrentProgramScene','StartStream','StopStream','StartRecord','StopRecord','PauseRecord','ResumeRecord','SetStudioModeEnabled','SetInputMute']);
function publishState(patch) { obsState={...obsState,...patch}; BrowserWindow.getAllWindows().forEach(w=>{if(!w.isDestroyed())w.webContents.send('obs:state',obsState);}); }
function rejectPending(message) { pending.forEach(p=>p.reject(new Error(message))); pending.clear(); }
function disconnectObs(reason=null) {
  const socket=obsSocket; obsSocket=null;
  if(socket && socket.readyState < WebSocket.CLOSING) socket.close();
  rejectPending(reason || 'OBS disconnected.');
  publishState({connected:false,connecting:false,scenes:[],currentScene:null,inputs:[],stats:null,stream:{active:false},recording:{active:false,paused:false},studioMode:false,error:reason});
}
function authHash(password,salt,challenge) {
  const secret=crypto.createHash('sha256').update(password+salt).digest('base64');
  return crypto.createHash('sha256').update(secret+challenge).digest('base64');
}
function requestObs(type,data={}) {
  return new Promise((resolve,reject)=>{
    if(!obsSocket || obsSocket.readyState!==WebSocket.OPEN || !obsState.connected) return reject(new Error('OBS is not connected.'));
    const requestId=String(++requestCounter), timer=setTimeout(()=>{pending.delete(requestId);reject(new Error('OBS request timed out.'));},8000);
    pending.set(requestId,{resolve:value=>{clearTimeout(timer);resolve(value);},reject:error=>{clearTimeout(timer);reject(error);}});
    obsSocket.send(JSON.stringify({op:6,d:{requestType:type,requestId,requestData:data}}));
  });
}
async function refreshObs() {
  const [scenes,inputResult,stream,recording,stats,studio]=await Promise.all(['GetSceneList','GetInputList','GetStreamStatus','GetRecordStatus','GetStats','GetStudioModeEnabled'].map(type=>requestObs(type)));
  const inputs=await Promise.all((inputResult.inputs||[]).map(async input=>{try{const mute=await requestObs('GetInputMute',{inputName:input.inputName});return {...input,inputMuted:!!mute.inputMuted};}catch{return input;}}));
  publishState({scenes:scenes.scenes||[],currentScene:scenes.currentProgramSceneName||null,inputs,stream:{...stream,active:!!stream.outputActive},recording:{...recording,active:!!recording.outputActive,paused:!!recording.outputPaused},stats,studioMode:!!studio.studioModeEnabled,error:null});
  return obsState;
}
function connectObs(config={}) {
  return new Promise((resolve,reject)=>{
    disconnectObs();
    const host=String(config.host||'127.0.0.1').trim(), port=Number(config.port||4455), password=String(config.password||'');
    if(!['127.0.0.1','localhost','::1'].includes(host)) return reject(new Error('For safety, OBS WebSocket connections are limited to this computer (localhost).'));
    if(!Number.isInteger(port)||port<1||port>65535||password.length>512) return reject(new Error('Invalid OBS connection settings.'));
    publishState({connecting:true,host,port,error:null});
    const ws=new WebSocket('ws://'+(host==='localhost'?'127.0.0.1':host)+':'+port); obsSocket=ws;
    let identified=false, settled=false;
    const timer=setTimeout(()=>{if(!identified){const e=new Error('OBS connection timed out. Check OBS WebSocket settings.');disconnectObs(e.message);if(!settled){settled=true;reject(e);}}},10000);
    ws.on('message',raw=>{
      let msg;try{msg=JSON.parse(raw.toString());}catch{return;}
      if(msg.op===0) {
        const authentication=msg.d.authentication;
        ws.send(JSON.stringify({op:1,d:{rpcVersion:1,eventSubscriptions:77,...(authentication?{authentication:authHash(password,authentication.salt,authentication.challenge)}:{})}}));
      } else if(msg.op===2) {
        identified=true;clearTimeout(timer);publishState({connected:true,connecting:false,version:msg.d.obsWebSocketVersion||null,error:null});
        if(!settled){settled=true;resolve(obsState);} refreshObs().catch(e=>publishState({error:e.message}));
      } else if(msg.op===7) {
        const p=pending.get(msg.d.requestId);if(!p)return;pending.delete(msg.d.requestId);
        if(msg.d.requestStatus?.result)p.resolve(msg.d.responseData||{});else p.reject(new Error(msg.d.requestStatus?.comment||'OBS rejected the request.'));
      } else if(msg.op===5) {
        const d=msg.d.eventData||{}, type=msg.d.eventType;
        if(type==='CurrentProgramSceneChanged')publishState({currentScene:d.sceneName});
        if(type==='StreamStateChanged')publishState({stream:{...obsState.stream,...d,active:!!d.outputActive}});
        if(type==='RecordStateChanged')publishState({recording:{...obsState.recording,...d,active:!!d.outputActive,paused:!!d.outputPaused}});
        if(type==='StudioModeStateChanged')publishState({studioMode:!!d.studioModeEnabled});
        if(type==='InputMuteStateChanged')publishState({inputs:obsState.inputs.map(i=>i.inputName===d.inputName?{...i,inputMuted:d.inputMuted}:i)});
      }
    });
    ws.on('error',e=>{clearTimeout(timer);const msg=e.message.includes('ECONNREFUSED')?'Cannot reach OBS. Enable WebSocket Server in OBS → Tools → WebSocket Server Settings.':e.message;publishState({connected:false,connecting:false,error:msg});if(!settled){settled=true;reject(new Error(msg));}});
    ws.on('close',()=>{clearTimeout(timer);if(obsSocket===ws){obsSocket=null;rejectPending('OBS disconnected.');publishState({connected:false,connecting:false,error:'OBS disconnected.'});}if(!settled){settled=true;reject(new Error('OBS closed the connection before completing its handshake. Check the WebSocket password.'));}});
  });
}
ipcMain.handle('obs:connect',async(_e,config)=>{
  try {
    const state=await connectObs(config);
    let saved=false;
    if(config?.remember && safeStorage.isEncryptionAvailable()) {
      const file=path.join(app.getPath('userData'),'obs-connection.bin');
      fs.writeFileSync(file,safeStorage.encryptString(JSON.stringify({host:state.host,port:state.port,password:config.password||''})));
      saved=true;
    }
    return {ok:true,state,saved};
  } catch(e) {return {ok:false,error:e.message};}
});
ipcMain.handle('obs:disconnect',()=>{disconnectObs();return {ok:true};});
ipcMain.handle('obs:refresh',async()=>{try{return {ok:true,state:await refreshObs()};}catch(e){return {ok:false,error:e.message};}});
ipcMain.handle('obs:get-state',()=>obsState);
ipcMain.handle('obs:get-saved',()=>{
  try { const file=path.join(app.getPath('userData'),'obs-connection.bin'); if(!fs.existsSync(file)||!safeStorage.isEncryptionAvailable())return {ok:false}; return {ok:true,config:JSON.parse(safeStorage.decryptString(fs.readFileSync(file)))}; }
  catch(e) { return {ok:false,error:'Saved OBS connection could not be read.'}; }
});
ipcMain.handle('obs:forget-saved',()=>{
  try { const file=path.join(app.getPath('userData'),'obs-connection.bin'); if(fs.existsSync(file))fs.unlinkSync(file); return {ok:true}; }
  catch(e) { return {ok:false,error:'Could not remove saved OBS connection.'}; }
});
ipcMain.handle('obs:request',async(_e,type,data)=>{
  if(!allowedRequests.has(type))return {ok:false,error:'OBS command is not permitted.'};
  try{return {ok:true,data:await requestObs(type,data||{})};}catch(e){return {ok:false,error:e.message};}
});
function isExternalAuthUrl(url){try{const {hostname}=new URL(url);return hostname.endsWith('accounts.google.com')||hostname.endsWith('id.kick.com');}catch{return false;}}
function createWindow(){
  const win=new BrowserWindow({width:1360,height:900,minWidth:960,minHeight:640,backgroundColor:'#0b0b13',autoHideMenuBar:true,show:false,webPreferences:{preload:path.join(__dirname,'..','preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  win.once('ready-to-show',()=>win.show());
  win.webContents.on('did-fail-load',(_e,code,description)=>{console.error('Dashboard failed to load ('+code+'): '+description);setTimeout(()=>win.loadURL('http://localhost:'+PORT+'/dashboard'),500);});
  win.webContents.on('will-navigate',(e,url)=>{if(isExternalAuthUrl(url)){e.preventDefault();shell.openExternal(url);}});
  win.webContents.on('will-redirect',(e,url)=>{if(isExternalAuthUrl(url)){e.preventDefault();shell.openExternal(url);}});
  win.webContents.setWindowOpenHandler(({url})=>{if(isExternalAuthUrl(url))shell.openExternal(url);return {action:'deny'};});
  win.loadURL('http://localhost:'+PORT+'/dashboard');
}
app.whenReady().then(()=>{
  const {server}=require('../server/index.js');server.on('error',e=>console.error('Server failed to start:',e));
  if(server.listening)createWindow();else server.once('listening',createWindow);
});
app.on('before-quit',()=>disconnectObs('StreamTry is closing.'));
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit();});
