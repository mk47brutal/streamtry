export type ObsScene = { sceneName: string; sceneIndex: number };
export type ObsInput = { inputName: string; inputKind?: string; inputMuted?: boolean };
export type ObsSnapshot = { connected:boolean; connecting:boolean; version:string|null; scenes:ObsScene[]; currentScene:string|null; inputs:ObsInput[]; streamActive:boolean; recordingActive:boolean; recordingPaused:boolean; studioMode:boolean; error:string|null };
type Pending = { resolve:(value:any)=>void; reject:(error:Error)=>void; timer:number };
const initialState=():ObsSnapshot=>({connected:false,connecting:false,version:null,scenes:[],currentScene:null,inputs:[],streamActive:false,recordingActive:false,recordingPaused:false,studioMode:false,error:null});
function base64(bytes:Uint8Array){let binary="";bytes.forEach(b=>binary+=String.fromCharCode(b));return btoa(binary);}
async function hash(value:string){const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return base64(new Uint8Array(digest));}
export class ObsClient {
 private socket:WebSocket|null=null; private counter=0; private pending=new Map<string,Pending>(); private listeners=new Set<(state:ObsSnapshot)=>void>(); private snapshot=initialState();
 getState(){return this.snapshot;}
 subscribe(listener:(state:ObsSnapshot)=>void){this.listeners.add(listener);listener(this.snapshot);return()=>this.listeners.delete(listener);}
 private publish(patch:Partial<ObsSnapshot>){this.snapshot={...this.snapshot,...patch};this.listeners.forEach(listener=>listener(this.snapshot));}
 private rejectPending(message:string){this.pending.forEach(item=>{window.clearTimeout(item.timer);item.reject(new Error(message));});this.pending.clear();}
 disconnect(){const socket=this.socket;this.socket=null;this.rejectPending("OBS disconnected.");if(socket&&socket.readyState<WebSocket.CLOSING)socket.close();this.publish({...initialState()});}
 async connect(host:string,port:number,password:string){
  this.disconnect();
  if(!["127.0.0.1","localhost","::1"].includes(host.trim()))throw new Error("For safety, OBS connections are limited to this computer (localhost).");
  if(!Number.isInteger(port)||port<1||port>65535||password.length>512)throw new Error("Enter a valid localhost port and password.");
  this.publish({connecting:true,error:null});
  const socket=new WebSocket(`ws://${host.trim()==="localhost"?"127.0.0.1":host.trim()}:${port}`);this.socket=socket;
  await new Promise<void>((resolve,reject)=>{
   let settled=false;
   const timeout=window.setTimeout(()=>{if(settled)return;settled=true;socket.close();this.publish({connecting:false,error:"OBS connection timed out. Check OBS WebSocket settings."});reject(new Error("OBS connection timed out. Check OBS WebSocket settings."));},10000);
   const fail=(message:string)=>{window.clearTimeout(timeout);if(!settled){settled=true;reject(new Error(message));}this.publish({connected:false,connecting:false,error:message});};
   socket.onmessage=async event=>{
    let msg:any;try{msg=JSON.parse(String(event.data));}catch{return;}
    if(msg.op===0){try{const auth=msg.d?.authentication;const authentication=auth?await hash(await hash(password+auth.salt)+auth.challenge):undefined;socket.send(JSON.stringify({op:1,d:{rpcVersion:1,eventSubscriptions:77,...(authentication?{authentication}:{})}}));}catch{fail("Could not complete OBS WebSocket authentication.");}return;}
    if(msg.op===2){window.clearTimeout(timeout);this.publish({connected:true,connecting:false,version:msg.d?.obsWebSocketVersion??null,error:null});if(!settled){settled=true;resolve();}void this.refresh().catch(error=>this.publish({error:error.message}));return;}
    if(msg.op===7){const id=msg.d?.requestId as string;const item=this.pending.get(id);if(!item)return;this.pending.delete(id);window.clearTimeout(item.timer);if(msg.d?.requestStatus?.result)item.resolve(msg.d.responseData??{});else item.reject(new Error(msg.d?.requestStatus?.comment||"OBS rejected the request."));return;}
    if(msg.op===5)this.handleEvent(msg.d?.eventType,msg.d?.eventData??{});
   };
   socket.onerror=()=>fail("Cannot reach OBS. Enable WebSocket Server in OBS → Tools → WebSocket Server Settings.");
   socket.onclose=()=>{if(this.socket===socket){this.socket=null;this.rejectPending("OBS disconnected.");this.publish({connected:false,connecting:false,error:"OBS disconnected."});}if(!settled)fail("OBS closed the connection before completing its handshake. Check the WebSocket password.");};
  });
 }
 request<T=any>(requestType:string,requestData:Record<string,unknown>={}):Promise<T>{
  if(!this.socket||this.socket.readyState!==WebSocket.OPEN||!this.snapshot.connected)return Promise.reject(new Error("OBS is not connected."));
  const requestId=String(++this.counter);
  return new Promise<T>((resolve,reject)=>{const timer=window.setTimeout(()=>{this.pending.delete(requestId);reject(new Error("OBS request timed out."));},8000);this.pending.set(requestId,{resolve,reject,timer});this.socket?.send(JSON.stringify({op:6,d:{requestType,requestId,requestData}}));});
 }
 async refresh(){
  const [scenes,inputs,stream,recording,studio]=await Promise.all([this.request<any>("GetSceneList"),this.request<any>("GetInputList"),this.request<any>("GetStreamStatus"),this.request<any>("GetRecordStatus"),this.request<any>("GetStudioModeEnabled")]);
  const hydrated=await Promise.all((inputs.inputs??[]).map(async(input:ObsInput)=>{try{const mute=await this.request<any>("GetInputMute",{inputName:input.inputName});return{...input,inputMuted:Boolean(mute.inputMuted)};}catch{return input;}}));
  this.publish({scenes:scenes.scenes??[],currentScene:scenes.currentProgramSceneName??null,inputs:hydrated,streamActive:Boolean(stream.outputActive),recordingActive:Boolean(recording.outputActive),recordingPaused:Boolean(recording.outputPaused),studioMode:Boolean(studio.studioModeEnabled),error:null});return this.snapshot;
 }
 private handleEvent(type:string,data:any){
  if(type==="CurrentProgramSceneChanged")this.publish({currentScene:data.sceneName});
  if(type==="StreamStateChanged")this.publish({streamActive:Boolean(data.outputActive)});
  if(type==="RecordStateChanged")this.publish({recordingActive:Boolean(data.outputActive),recordingPaused:Boolean(data.outputPaused)});
  if(type==="StudioModeStateChanged")this.publish({studioMode:Boolean(data.studioModeEnabled)});
  if(type==="InputMuteStateChanged")this.publish({inputs:this.snapshot.inputs.map(input=>input.inputName===data.inputName?{...input,inputMuted:Boolean(data.inputMuted)}:input)});
 }
}