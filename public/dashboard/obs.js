(function(){
const api=window.streamtryObs,$=id=>document.getElementById(id),badge=$('obs-connection-badge'),message=$('obs-message'),connect=$('obs-connect'),disconnect=$('obs-disconnect');
if(!api){badge.textContent='Desktop app only';message.textContent='OBS remote control is available in the StreamTry desktop app. The browser dashboard and multistream relay still work.';return;}
let snapshot=null,poll=null;
function note(text,error=false){message.textContent=text;message.classList.toggle('error',error);}
async function cmd(type,data={}){const r=await api.request(type,data);if(!r.ok)throw Error(r.error||'OBS request failed');return r.data||{};}
function statsView(stats,stream,record){
const root=$('obs-stats');if(!stats){root.textContent='Waiting for OBS statistics.';return;}
const values=[['FPS',Number(stats.activeFps||0).toFixed(1)],['CPU',Number(stats.cpuUsage||0).toFixed(1)+'%'],['Render lag',Number(stats.renderSkippedFrames||0)+' frames'],['Encoder lag',Number(stats.outputSkippedFrames||0)+' frames'],['Stream',stream?.active?'LIVE':'OFFLINE'],['Recording',record?.active?(record.paused?'PAUSED':'ON'):'OFF']];
root.innerHTML=values.map(([k,v])=>'<div class="obs-stat"><strong>'+v+'</strong><span>'+k+'</span></div>').join('');
}
function render(s){
snapshot=s;const yes=!!s.connected;badge.textContent=s.connecting?'Connecting':yes?'OBS connected':'Not connected';badge.className='obs-connection-badge '+(s.connecting?'connecting':yes?'on':'off');connect.disabled=yes||s.connecting;disconnect.disabled=!yes;
const scene=$('obs-scene-select');['obs-scene-select','obs-studio-toggle','obs-stream-start','obs-stream-stop','obs-record-start','obs-record-stop'].forEach(id=>$(id).disabled=!yes);
if(yes){const current=s.currentScene||'';if(scene.dataset.current!==current||scene.options.length!==(s.scenes||[]).length){scene.innerHTML='';(s.scenes||[]).forEach(x=>{const o=document.createElement('option');o.value=x.sceneName;o.textContent=x.sceneName;scene.append(o);});scene.value=current;scene.dataset.current=current;}}
else{scene.innerHTML='<option>Connect to OBS first</option>';scene.dataset.current='';}
$('obs-studio-toggle').textContent=s.studioMode?'Disable Studio Mode':'Enable Studio Mode';$('obs-stream-start').disabled=!yes||!!s.stream?.active;$('obs-stream-stop').disabled=!yes||!s.stream?.active;$('obs-record-start').disabled=!yes||!!s.recording?.active;$('obs-record-stop').disabled=!yes||!s.recording?.active;
const audio=$('obs-audio-inputs');audio.innerHTML='';const inputs=(s.inputs||[]).filter(x=>x.inputKind&&/audio/i.test(x.inputKind)||/mic|audio|desktop/i.test(x.inputName||''));
if(!inputs.length)audio.textContent='No audio inputs reported by OBS.';
inputs.forEach(x=>{const row=document.createElement('div');row.className='obs-audio-input';const name=document.createElement('span');name.textContent=x.inputName;const b=document.createElement('button');b.className='btn btn-chip';b.textContent=x.inputMuted?'Unmute':'Mute';b.addEventListener('click',async()=>{b.disabled=true;try{await cmd('SetInputMute',{inputName:x.inputName,inputMuted:!x.inputMuted});await refresh();}catch(e){note(e.message,true);}finally{b.disabled=false;}});row.append(name,b);audio.append(row);});
statsView(s.stats,s.stream,s.recording);if(s.error)note(s.error,true);else if(yes)note('Connected to OBS '+(s.version||'WebSocket')+'.');
}
async function refresh(){try{await Promise.all(['GetSceneList','GetInputList','GetStreamStatus','GetRecordStatus','GetStats','GetStudioModeEnabled'].map(t=>cmd(t)));render(await api.getState());}catch(e){note(e.message,true);}}
async function act(type,data){try{await cmd(type,data);await refresh();}catch(e){note(e.message,true);}}
connect.addEventListener('click',async()=>{connect.disabled=true;note('Connecting to OBS…');const r=await api.connect({host:$('obs-host').value,port:$('obs-port').value,password:$('obs-password').value,remember:$('obs-remember').checked});if(!r.ok){note(r.error,true);connect.disabled=false;return;}$('obs-password').value='';render(r.state);if($('obs-remember').checked&&!r.saved)note('Connected, but secure credential storage is unavailable on this device.');if(!$('obs-remember').checked)await api.forgetSaved();if(poll)clearInterval(poll);poll=setInterval(refresh,3000);await refresh();});
disconnect.addEventListener('click',async()=>{await api.disconnect();if(poll)clearInterval(poll);render(await api.getState());note('Disconnected from OBS.');});
$('obs-scene-select').addEventListener('change',e=>act('SetCurrentProgramScene',{sceneName:e.target.value}));$('obs-studio-toggle').addEventListener('click',()=>act('SetStudioModeEnabled',{studioModeEnabled:!snapshot?.studioMode}));$('obs-stream-start').addEventListener('click',()=>act('StartStream'));$('obs-stream-stop').addEventListener('click',()=>act('StopStream'));$('obs-record-start').addEventListener('click',()=>act('StartRecord'));$('obs-record-stop').addEventListener('click',()=>act('StopRecord'));
api.onState(render);api.getState().then(render);api.getSaved().then(r=>{if(r.ok&&r.config){$('obs-host').value=r.config.host||'127.0.0.1';$('obs-port').value=r.config.port||4455;$('obs-password').value=r.config.password||'';$('obs-remember').checked=true;}});document.addEventListener('visibilitychange',()=>{if(!document.hidden&&snapshot?.connected)refresh();});
})();