import { loopbackFrameWindow } from '../../../packages/protocol.ts';
import type { SensingEvent } from '../../../packages/adaptive-engine.ts';

export type WebRuntime={relay:string;controller:string;capture?:string;captureMode?:'public'};
export type TransportStats=Omit<Extract<SensingEvent,{type:'transport'}>,'type'>;
export function processorEndpoint(value?:string){
  if(!value)return;
  try{
    const url=new URL(value);
    if(url.pathname!=='/'||url.search||url.hash||url.username||url.password)return;
    const remote=!['127.0.0.1','localhost'].includes(url.hostname);
    if(url.protocol==='https:'||!remote&&url.protocol==='http:')return {url,remote};
  }catch { /* A missing processor leaves gameplay available. */ }
}
export async function webConfig():Promise<WebRuntime>{
  try{
    const response=await fetch('./vyro-config.json',{signal:AbortSignal.timeout(2200)});
    if(response.ok)return await response.json();
  }catch { /* A static same-origin deployment needs no manifest. */ }
  return {relay:location.origin,controller:location.origin};
}

export class BrowserCamera{
  private stopped=false;
  private stream?:MediaStream;
  private socket?:WebSocket;
  private video=document.createElement('video');
  private canvas=document.createElement('canvas');
  private drawing:CanvasRenderingContext2D|null;
  private frameId=0;
  private pending=0;
  private last=0;
  private frameEpoch=performance.timeOrigin;
  private firstCallback?:number;
  private previousCallback?:number;
  private callbacks=0;
  private longestCallbackGap=0;
  private skipped=0;
  private deadline?:number;
  private cancel=new AbortController();
  private packing?:Worker;
  private packingPending=0;
  private encoding=false;
  private publish:(event:SensingEvent)=>void;
  constructor(publish:(event:SensingEvent)=>void,private format:'rgba-loopback'|'jpeg'='rgba-loopback') {
    this.publish=publish;
    this.video.muted=true;this.video.playsInline=true;
    this.canvas.width=640;this.canvas.height=480;
    this.drawing=this.canvas.getContext('2d',{alpha:false,willReadFrequently:format==='rgba-loopback'});
  }

  async start(device:string,processor:string|undefined,expressions:boolean,waves:boolean,onStream:(stream:MediaStream)=>void,
    upload?:{invite?:string;adult:true;uploadConsent:true},extended=false){
    const endpoint=processorEndpoint(processor);
    if(processor&&!endpoint||endpoint?.remote&&(!upload?.adult||!upload.uploadConsent||this.format!=='jpeg'))
      throw Error('Remote Human Sync requires explicit upload consent.');
    const origin=endpoint?.url;
    const reserve=async()=>{
      const session=await fetch(new URL('/consent',origin),{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({consent:true,expressions,waves,extended,format:this.format,...upload}),
        credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.any([this.cancel.signal,AbortSignal.timeout(6000)])});
      if(!session.ok)throw Error(session.status===429?'The processor is at capacity.':'The processor could not authorize this session.');
      const result=await session.json();
      if(typeof result.token!=='string'||!/^[A-Za-z0-9_-]{8,64}$/.test(result.token))throw Error('The processor returned invalid session details.');
      // Preserve frame intervals, but express remote timestamps on the worker clock.
      if(endpoint?.remote&&Number.isSafeInteger(result.serverTimeMs)&&result.serverTimeMs>0)
        this.frameEpoch=result.serverTimeMs-performance.now();
      return result.token as string;
    };
    if(endpoint?.remote&&upload?.invite!==undefined){
      if(!/^[A-Za-z0-9_-]{32,96}$/.test(upload.invite))throw Error('Enter a valid pilot invitation.');
    }
    let stream:MediaStream;
    if(!isSecureContext||!navigator.mediaDevices?.getUserMedia)throw Error('Camera permission requires a trusted browser origin.');
    try{
      stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{
        ...(device?{deviceId:{exact:device}}:{facingMode:'user'}),width:{ideal:640},height:{ideal:480},
        frameRate:processor?{min:25,ideal:30,max:30}:{ideal:30,max:30},
      }});
    }catch(error){
      if(error instanceof DOMException&&error.name==='OverconstrainedError')
        throw Error('The selected camera cannot supply the requested capture format. Try another camera or Facecam only.');
      throw Error(error instanceof DOMException&&error.name==='NotAllowedError'?'Camera permission was denied.':'The selected camera did not start.');
    }
    if(this.stopped){stream.getTracks().forEach(track=>track.stop());return;}
    this.stream=stream;
    for(const track of stream.getTracks())track.onended=()=>this.fail('The camera was disconnected.','camera');
    onStream(stream);
    this.publish({type:'capture',phase:'running'});
    if(!origin)return;
    if(typeof this.video.requestVideoFrameCallback!=='function')throw Error('This browser cannot time camera frames. Use facecam only or try Chrome or Edge.');
    this.video.srcObject=stream;
    await this.video.play();
    const token=await reserve();
    if(this.stopped)return;
    const url=new URL('/capture',origin);
    url.protocol=url.protocol==='https:'?'wss:':'ws:';
    const socket=this.socket=new WebSocket(url);
    if(typeof VideoFrame==='function'&&typeof OffscreenCanvas==='function'){
      try{
        const packing=new Worker(new URL('./camera-packing.worker.ts',import.meta.url),{type:'module'});
        this.packing=packing;
        packing.onmessage=({data})=>{
          if(this.stopped||socket.readyState!==WebSocket.OPEN)return;
          this.packingPending--;
          if(data instanceof ArrayBuffer)socket.send(data);
          else{
            this.pending=Math.max(0,this.pending-1);
            if(!data?.dropped)this.usePackingFallback();
          }
        };
        packing.onerror=()=>this.usePackingFallback();
      }catch { /* Keep the existing main-thread packing fallback. */ }
    }
    this.deadline=window.setTimeout(()=>this.fail('The processor did not become ready.'),20000);
    let initialized=false;
    socket.onopen=()=>socket.send(token);
    socket.onerror=()=>this.fail('Could not connect to the processor.');
    socket.onclose=event=>{
      const message=event.reason==='No valid frames received'?'The sensing server stopped receiving valid camera frames.':
        event.reason==='Session time limit'?'The sensing session reached its time limit.':
        event.code===1009?'A camera frame exceeded the sensing server size limit.':
        event.code===1006?'The connection to the sensing server was interrupted.':
        'The processing session ended.';
      this.fail(message);
    };
    socket.onmessage=event=>{
      if(this.stopped||typeof event.data!=='string')return;
      let payload;
      try{payload=JSON.parse(event.data);}catch{return;}
      if(payload.type==='initialized'){
        if(initialized)return;
        initialized=true;
        clearTimeout(this.deadline);
        this.publish({type:'processor',phase:'connected'});
        this.pump(socket);
      }else if(payload.type==='frame-ack') this.pending=Math.max(0,this.pending-1);
      else if(payload.type==='transport'){
        const elapsed=(this.previousCallback??0)-(this.firstCallback??0);
        this.publish({...payload,cameraModeFps:this.stream?.getVideoTracks()[0]?.getSettings().frameRate,
          cameraCallbackFps:elapsed>0?(this.callbacks-1)*1000/elapsed:undefined,
          cameraGapMs:this.longestCallbackGap,browserSkipped:this.skipped});
        this.longestCallbackGap=0;
      }else if(payload.type==='signal'&&Number.isFinite(payload.signal?.sampledAt)){
        const sampledAt=Math.round(payload.signal.sampledAt+performance.timeOrigin-this.frameEpoch);
        this.publish({...payload,signal:{...payload.signal,sampledAt}});
      }else if(payload.type==='wave'&&Number.isFinite(payload.trace?.at)){
        const at=Math.round(payload.trace.at+performance.timeOrigin-this.frameEpoch);
        this.publish({...payload,trace:{...payload.trace,at}});
      }else this.publish(payload);
    };
  }

  private pump(socket:WebSocket) {
    if(this.stopped)return;
    const encode=(now:number,metadata:VideoFrameCallbackMetadata)=>{
      if(this.stopped)return;
      this.pump(socket);
      // Video callbacks follow camera frames, not the display cadence. A 29 ms throttle
      // discards valid 30 FPS frames when compositor callbacks alternate short/long intervals.
      // Processing and packing can span multiple camera intervals. Bound the local
      // in-flight window consistently with the relay to absorb transient delays.
      this.firstCallback??=now;
      if(this.previousCallback!==undefined)this.longestCallbackGap=Math.max(this.longestCallbackGap,now-this.previousCallback);
      this.previousCallback=now;
      this.callbacks++;
      const raw=this.format==='rgba-loopback';
      if(this.pending>=(raw?loopbackFrameWindow:4)||(!raw&&(this.packingPending>0||this.encoding))||(!raw&&now-this.last<12)||socket.readyState!==WebSocket.OPEN||
        socket.bufferedAmount>(raw?640*480*4+8:150*1024)){this.skipped++;return;}
      const {videoWidth:w,videoHeight:h}=this.video;
      if(!w||!h)return;
      const timestamp=Math.round((this.frameEpoch+(metadata.captureTime??metadata.presentationTime??now))*1000);
      if(this.packing){
        let frame:VideoFrame|undefined;
        try{
          frame=new VideoFrame(this.video,{timestamp});
          this.packing.postMessage({frame,timestamp,raw},[frame]);
          this.last=now;
          this.pending++;
          this.packingPending++;
          return;
        }catch{
          frame?.close();
          this.usePackingFallback();
        }
      }
      if(!this.drawing)return;
      const regionWidth=Math.min(w,h*4/3),regionHeight=Math.min(h,w*3/4);
      this.drawing.drawImage(this.video,(w-regionWidth)/2,(h-regionHeight)/2,regionWidth,regionHeight,0,0,640,480);
      const header=new DataView(new ArrayBuffer(8));
      header.setBigUint64(0,BigInt(timestamp),false);
      this.last=now;this.pending++;
      if(raw){
        try{socket.send(new Blob([header.buffer,this.drawing.getImageData(0,0,640,480).data.buffer as ArrayBuffer]));}
        catch{this.fail('The browser could not submit a camera frame.');}
        return;
      }
      this.encoding=true;
      this.canvas.toBlob(blob=>{
        this.encoding=false;
        if(this.stopped||socket.readyState!==WebSocket.OPEN)return;
        if(!blob||blob.size>150*1024-8){this.pending--;return;}
        socket.send(new Blob([header.buffer,blob]));
      },'image/jpeg',.82);
    };
    this.frameId=this.video.requestVideoFrameCallback(encode);
  }
  private usePackingFallback(){
    this.packing?.terminate();
    this.packing=undefined;
    this.pending=Math.max(0,this.pending-this.packingPending);
    this.packingPending=0;
  }
  private fail(text:string,failure:'processor'|'camera'='processor'){
    if(this.stopped)return;
    this.stop();
    this.publish({type:'status',valid:false,failed:true,text,failure});
  }
  stop(){
    if(this.stopped)return;
    this.stopped=true;
    this.cancel.abort();
    clearTimeout(this.deadline);
    this.video.cancelVideoFrameCallback?.(this.frameId);
    this.video.pause();this.video.srcObject=null;
    this.stream?.getTracks().forEach(track=>{track.onended=null;track.stop();});
    this.stream=undefined;
    this.socket?.close();this.socket=undefined;
    this.usePackingFallback();
    this.canvas.width=1;this.canvas.height=1;
  }
}
