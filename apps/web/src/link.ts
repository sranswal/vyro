import { controllerTimeout, parseControl, type ControlFrame } from '../../../packages/protocol.ts';

export type LinkState = 'idle' | 'waiting' | 'connected' | 'lost' | 'expired' | 'unavailable';
type RoomInfo = { id: string; hostSecret: string; pairSecret: string; expires: number };

export function wire(origin: string) {
  const url = new URL('/wire', origin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return new WebSocket(url);
}

export class DesktopLink {
  url = '';
  state: LinkState = 'idle';
  frame?: ControlFrame;
  at = 0;
  onPause?: () => void;
  private cancel=new AbortController();
  private handshake?:number;
  private socket?: WebSocket;
  private retry?: number;
  private expiry?: number;
  private end = false;
  private paired = false;
  private openedAt = 0;
  private lastLoss?: number;
  private lastRecovery?: number;
  private arrivals:number[] = [];
  private gaps=0;
  private previousSequence?:number;
  private timer?:number;
  private probe?:{ sequence:number; at:number };
  private nextProbe=0;
  private rtts:number[]=[];

  get diagnostics(){
    const now=performance.now();
    const recent=this.arrivals.filter(time=>now-time<=2000);
    const span=recent.length>1?recent.at(-1)!-recent[0]:0;
    const sorted=[...this.rtts].sort((a,b)=>a-b);
    const p95=sorted[Math.floor((sorted.length-1)*.95)];
    return {messageHz:span>0?Math.round((recent.length-1)*1000/span):0,gaps:this.gaps,
      inputAgeMs:this.at?Math.round(now-this.at):undefined,reconnectionMs:this.lastRecovery,
      peerRttMs:this.rtts.at(-1),peerRttP95Ms:p95,peerRttSamples:sorted.length,
      transport:this.controllerOrigin.startsWith('https:')?'wss':'loopback-ws'};
  }

  constructor(private origin: string, private changed: () => void, private controllerOrigin = origin) {}

  async create() {
    try {
      const res = await fetch(new URL('/session', this.origin), { method: 'POST', cache: 'no-store', signal: AbortSignal.any([this.cancel.signal,AbortSignal.timeout(4500)]) });
      if (!res.ok) throw new Error('Pairing unavailable');
      const room = await res.json() as RoomInfo;
      if (this.end) return;
      const url = new URL('/controller.html', this.controllerOrigin);
      url.hash = new URLSearchParams({ id: room.id, pair: room.pairSecret }).toString();
      this.url = url.href;
      this.set('waiting');
      this.connect(room);
      this.expiry = window.setTimeout(() => {
        if (!this.paired && this.state !== 'unavailable') this.set('expired');
      }, Math.max(0, room.expires - Date.now()));
    } catch {
      if (!this.end) this.set('unavailable');
    }
  }

  get fresh() {
    return this.state === 'connected' && performance.now() - this.at < controllerTimeout ? this.frame : undefined;
  }

  get wasConnected() { return this.paired; }

  private set(state: LinkState) {
    if(state!=='connected'){
      this.probe=undefined;
      this.rtts=[];
    }
    this.state = state;
    this.changed();
  }

  private connect(room: RoomInfo) {
    const socket = this.socket = wire(this.origin);
    this.handshake=window.setTimeout(()=>socket.close(),4500);
    this.timer=window.setInterval(()=>{
      if(this.state!=='connected'||socket.readyState!==WebSocket.OPEN||socket.bufferedAmount>3000)return;
      this.probe={sequence:this.nextProbe++,at:performance.now()};
      socket.send(JSON.stringify({type:'peer-probe',sequence:this.probe.sequence}));
    },1400);
    socket.onopen = () => socket.send(JSON.stringify({ type: 'auth', role: 'desktop', id: room.id, secret: room.hostSecret }));
    socket.onmessage = event => {
      if (this.end) return;
      let data;
      try{data=JSON.parse(event.data);}catch{return;}
      if(!data||typeof data!=='object')return;
      if(data.type==='peer-probe-reply'){
        if(this.probe&&data.sequence===this.probe.sequence){
          this.rtts.push(Math.round(performance.now()-this.probe.at));
          if(this.rtts.length>16)this.rtts.shift();
          this.probe=undefined;
        }
        return;
      }
      if (data.type === 'ready' || data.type === 'peer') {
        clearTimeout(this.handshake);
        if(data.connected){
          if(this.lastLoss!==undefined)this.lastRecovery=Math.round(performance.now()-this.lastLoss);
          this.lastLoss=undefined;
          this.openedAt=performance.now();
        }else if(this.paired&&this.lastLoss===undefined){
          this.lastLoss=performance.now();
        }
        this.paired ||= data.connected === true;
        if (!data.connected) {
          this.frame = undefined;
          this.at = 0;
          this.previousSequence=undefined;
          this.arrivals=[];
        }
        this.set(data.connected ? 'connected' : this.paired ? 'lost' : this.state === 'expired' ? 'expired' : 'waiting');
      }
      const frame = parseControl(data);
      if (frame) {
        if(this.previousSequence!==undefined&&frame.sequence>this.previousSequence+1)this.gaps+=frame.sequence-this.previousSequence-1;
        this.previousSequence=frame.sequence;
        this.frame = frame;
        this.at = performance.now();
        this.arrivals.push(this.at);
        if(this.arrivals.length>80)this.arrivals.shift();
        if (frame.pause) this.onPause?.();
      }
    };
    socket.onclose = event => {
      clearInterval(this.timer);
      clearTimeout(this.handshake);
      if (this.end) return;
      this.frame = undefined;
      this.at=0;
      this.previousSequence=undefined;
      this.arrivals=[];
      if(this.openedAt&&this.lastLoss===undefined)this.lastLoss=performance.now();
      if (event.code === 4001 || event.code === 4004) return this.set('expired');
      this.set(this.paired ? 'lost' : 'unavailable');
      this.retry = window.setTimeout(() => {
        try{this.connect(room);}catch{this.set(this.paired?'lost':'unavailable');}
      },1100);
    };
  }

  close() {
    this.end = true;
    this.cancel.abort();
    clearTimeout(this.handshake);
    clearTimeout(this.retry);
    clearTimeout(this.expiry);
    clearInterval(this.timer);
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ type: 'end' }));
    this.socket?.close();
    this.frame = undefined;
    this.url = '';
  }
}
