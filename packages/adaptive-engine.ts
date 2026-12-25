import { clamp } from './protocol.ts';

export const profiles = {
  standard: { title:'Standard', description:'Drive with the selected traffic profile.' },
  adaptive: { title:'Human Adaptive', description:'Valid readings can gradually increase NPC following distance.' },
} as const;
export type Profile = keyof typeof profiles;
export type Kind = 'pulse' | 'breathing';
type Subject = 'missing' | 'multiple';
export type Signal = { id?:string; kind:Kind; value:number; confidence:number; stable:boolean;
  source?:'smartspectra-camera'|'smartspectra-custom-input'; sampledAt?:number; intervalMs?:number;
  timestampBasis?:'sdk-epoch'|'sdk-packet-relative' };
export type ObservationKind='rmssd'|'sdnn'|'abdomen'|'eda'|'blink'|'talking';
export type SensingEvent = {type:'observation';kind:ObservationKind;value:number}| {type:'signal';signal:Signal}|{type:'smile'}|{type:'capture';phase:'running'}|{type:'processor';phase:'connected'}|{type:'frame-ack'}|
  {type:'wave';trace:{kind:Kind;points:number[];at:number}}|
  {type:'transport';frames:number;rejected:number;bytes:number;durationMs:number;meanIngestMs:number;forwarded:number;dropped:number;
    format:'RGBA'|'RGB';workerCpuMs:number;workerRssBytes:number;
    cameraModeFps?:number;cameraCallbackFps?:number;cameraGapMs?:number;browserSkipped?:number}|
  {type:'metric-quality';kind:Kind;text:string;invalidate?:boolean}|
  {type:'quality';text:string}|{type:'status';text:string;valid:boolean;failed?:boolean;failure?:'camera'|'processor';code?:number;blocked?:Kind;subject?:Subject};
export type SpacingDecision = { id:string; measurementId:string; sampledAt:number; at:number; target:number };
export const standardGap = 12;
const maxExtraGap = 8;
type Track = {
  baseline:Array<{at:number;value:number}>; locked?:number; at:number; mean:number; signal:Signal;
  low:number; high:number; count:number; firstAcceptedMs:number; intervals:number[];
};
export const signalFreshMs = 8000;
const baselineWindowMs=30000;
const median = (values:number[]) => {
  if (!values.length) return undefined;
  const sorted=[...values].sort((a,b)=>a-b), index=Math.floor(sorted.length/2);
  return (sorted[index]+sorted[Math.floor((sorted.length-1)/2)])/2;
};

export class AdaptiveWorld {
  private tracks = new Map<Kind,Track>();
  private eligible = false;
  private validationAt = -Infinity;
  private blocked?:Kind;
  private checked = false;
  private poorQuality = new Set<Kind>();
  private readonly invalidSince = new Map<Kind,number>();
  private filtered = 0;
  private target = 0;
  private previousDecision = -Infinity;
  private previousProfile:Profile = 'adaptive';
  private elapsed = 0;
  private sealed = false;
  private decision?:SpacingDecision;
  private baselineReadyAt?:number;
  private baselinePulseCount=0;
  private faceLostAt?:number;
  private readonly startedAt:number;
  private readonly now:()=>number;
  private readonly wallNow:()=>number;
  available = false;
  activeSeconds = 0;
  presentSeconds = 0;
  observedSeconds = 0;
  interruptions = 0;
  peakExtraGap = 0;
  decisions:number = 0;
  reason = 'Awaiting baseline';
  acceptedPulse?:{id:string;at:number;sampledAt:number;source?:Signal['source']};
  get currentDecision() { return this.decision; }

  constructor(now=()=>performance.now(),wallNow=()=>Date.now()) {
    this.now=now;
    this.wallNow=wallNow;
    this.startedAt=now();
  }

  private age(track:Track) {
    const local=this.now()-track.at;
    return track.signal.sampledAt===undefined?local:Math.max(local,this.wallNow()-track.signal.sampledAt);
  }

  private fresh(track:Track) { return this.eligible&&track.signal.kind!==this.blocked&&!this.poorQuality.has(track.signal.kind)&&
    track.at>=this.validationAt&&this.age(track)<=signalFreshMs; }
  private baselineSamples(track:Track) {
    const cutoff=this.now()-baselineWindowMs;
    return track.baseline.filter(sample=>sample.at>=cutoff);
  }

  private baselineProgressFor(samples:Track['baseline']) {
    const span=(samples.at(-1)?.at??0)-(samples[0]?.at??0);
    return Math.min(samples.length/6,span/8000,1);
  }

  get readings() {
    return Array.from(this.tracks.values(),track=>{
      const samples=this.baselineSamples(track);
      return {
      kind:track.signal.kind, value:track.signal.value, confidence:track.signal.confidence,
      baseline:track.locked??median(samples.map(sample=>sample.value)), valid:this.fresh(track), ageMs:this.age(track), source:track.signal.source,
      sampledAt:track.signal.sampledAt, timestampBasis:track.signal.timestampBasis, intervalMs:track.signal.intervalMs, low:track.low, high:track.high,
      baselineSamples:samples.length, spanMs:(samples.at(-1)?.at??0)-(samples[0]?.at??0),
      calibrated:track.locked!==undefined||(!this.sealed&&this.baselineProgressFor(samples)>=1), count:track.count,
      firstAcceptedMs:track.firstAcceptedMs, medianIntervalMs:median(track.intervals),
      };
    });
  }

  get baselineProgress() {
    const pulse=this.tracks.get('pulse');
    return pulse?this.baselineProgressFor(this.baselineSamples(pulse)):0;
  }

  get progress() {
    if(this.sealed)return 1;
    const track=this.tracks.get('pulse');
    return track&&this.fresh(track)?this.baselineProgress:0;
  }

  get baselineState() {
    const track=this.tracks.get('pulse');
    if(this.baselineReadyAt!==undefined)
      return track&&this.fresh(track)?track.count>this.baselinePulseCount?'Live measurement available':'Baseline ready':
        'Measurement temporarily unavailable';
    if(this.progress>=1)return 'Baseline ready';
    if(this.checked&&(!this.eligible||this.blocked==='pulse'||(track!==undefined&&this.poorQuality.has('pulse'))))return 'Signal quality insufficient';
    return 'Baseline acquisition';
  }

  setValid(valid:boolean,blocked?:Kind,subject?:Subject) {
    if(subject==='missing')this.faceLostAt??=this.now();
    if(subject==='multiple')this.clearCalibration();
    this.expireCalibration();
    if(valid)this.faceLostAt=undefined;
    if((this.eligible&&!valid)||(blocked&&blocked!==this.blocked)){
      for(const kind of ['pulse','breathing'] as const){
        if(valid&&kind!==blocked)continue;
        this.invalidateMetric(kind);
      }
    }
    if(valid&&!this.eligible)this.validationAt=this.now();
    this.checked=true;
    this.eligible=valid;
    this.blocked=blocked;
  }

  private clearCalibration() {
    this.tracks.clear();
    for(const kind of ['pulse','breathing'] as const)this.invalidSince.set(kind,this.wallNow());
    this.sealed=false;
    this.baselineReadyAt=undefined;
    this.baselinePulseCount=0;
    this.acceptedPulse=undefined;
    this.available=false;
    this.target=0;
    this.decision=undefined;
  }

  private expireCalibration() {
    if(this.faceLostAt===undefined||this.now()-this.faceLostAt<=signalFreshMs)return;
    this.clearCalibration();
    this.faceLostAt=undefined;
  }

  invalidateMetric(kind:Kind) {
    this.poorQuality.add(kind);
    this.invalidSince.set(kind,this.wallNow());
    const track=this.tracks.get(kind);
    if(track)track.at=-Infinity;
  }

  stop() {
    this.setValid(false);
    this.available=false;
    this.target=0;
    this.decision=undefined;
  }

  sealBaseline() {
    if(this.sealed)return true;
    if(this.progress<1)return false;
    for(const track of this.tracks.values()){
      const samples=this.baselineSamples(track);
      if(this.fresh(track)&&this.baselineProgressFor(samples)>=1)track.locked=median(samples.map(sample=>sample.value));
    }
    this.sealed=true;
    this.baselineReadyAt=this.wallNow();
    this.baselinePulseCount=this.tracks.get('pulse')!.count;
    return true;
  }

  ingest(sample:Signal,calibrating:boolean) {
    if(!this.eligible||sample.kind===this.blocked||sample.stable!==true||!Number.isFinite(sample.confidence)||sample.confidence<.55||sample.confidence>1||
       !Number.isFinite(sample.value)||sample.value<=0)return false;
    const time=this.now();
    if(sample.sampledAt!==undefined&&(!Number.isFinite(sample.sampledAt)||this.wallNow()-sample.sampledAt>signalFreshMs||
      sample.sampledAt-this.wallNow()>1000||sample.sampledAt<(this.invalidSince.get(sample.kind)??-Infinity)))return false;
    const track=this.tracks.get(sample.kind)??{
      baseline:[],at:time-1000,mean:sample.value,signal:sample,
      low:sample.value,high:sample.value,count:0,firstAcceptedMs:time-this.startedAt,intervals:[],
    };
    if(track.count>0&&sample.sampledAt!==undefined&&track.signal.sampledAt!==undefined&&sample.sampledAt<=track.signal.sampledAt)return false;
    if(calibrating&&!this.sealed&&time-(track.baseline.at(-1)?.at??-Infinity)>=750){
      track.baseline=this.baselineSamples(track);
      track.baseline.push({at:time,value:sample.value});
    }
    if(sample.intervalMs!==undefined&&sample.intervalMs>0&&Number.isFinite(sample.intervalMs)){
      if(track.intervals.length===120)track.intervals.shift();
      track.intervals.push(sample.intervalMs);
    }
    track.mean+=(sample.value-track.mean)*(1-Math.exp(-Math.max(0,(time-track.at)/1000)/3));
    track.at=time;
    track.signal=sample;
    track.low=Math.min(track.low,sample.value);
    track.high=Math.max(track.high,sample.value);
    track.count++;
    this.tracks.set(sample.kind,track);
    this.poorQuality.delete(sample.kind);
    if(sample.kind==='pulse'&&sample.id&&sample.sampledAt!==undefined)
      this.acceptedPulse={id:sample.id,sampledAt:sample.sampledAt,at:this.wallNow(),source:sample.source};
    return true;
  }

  observe(dt:number) {
    const hasSignal=Array.from(this.tracks.values()).some(track=>this.fresh(track));
    if(hasSignal)this.presentSeconds+=dt;
    if(!hasSignal&&this.lastObserved)this.interruptions++;
    this.observedSeconds+=dt;
    this.lastObserved=hasSignal;
  }

  private lastObserved=false;

  step(dt:number,profile:Profile='adaptive') {
    this.expireCalibration();
    const pulse=this.tracks.get('pulse');
    this.elapsed+=dt;
    this.available=profile==='adaptive'&&pulse?.locked!==undefined&&pulse.count>this.baselinePulseCount&&this.fresh(pulse);
    if(this.available)this.activeSeconds+=dt;
    let reason=profile==='standard'?'Standard profile':
      pulse?.locked===undefined?'Pulse baseline required':
      pulse.count<=this.baselinePulseCount?'Waiting for a post-baseline pulse':
      this.available?'Within baseline band':'Post-baseline pulse unavailable';
    if(profile!==this.previousProfile){
      this.filtered=0;this.target=0;this.previousDecision=-Infinity;
      this.decision=undefined;
    }
    this.previousProfile=profile;
    if(this.available&&pulse?.locked!==undefined){
      const above=pulse.mean/pulse.locked-1;
      const offset=above>(this.target>0?.025:.045)?Math.max(0,above-.025):0;
      const requested=clamp(offset*4.2,0,1);
      if(this.elapsed-this.previousDecision>=2.5&&Math.abs(requested-this.target)>=.045){
        this.target=requested;
        this.previousDecision=this.elapsed;
        this.decisions++;
        const {id,sampledAt}=pulse.signal;
        this.decision=id&&sampledAt!==undefined?{id:`${id}/${this.decisions}`,measurementId:id,sampledAt,
          at:this.wallNow(),target:standardGap+maxExtraGap*requested}:undefined;
      }
      if(this.target>.02)reason='Above personal baseline · easing traffic';
    }else{
      this.target=0;
      this.decision=undefined;
      if(this.filtered>.02&&profile==='adaptive')reason='Signal unavailable · restoring traffic';
    }
    this.filtered+=(this.target-this.filtered)*(1-Math.exp(-dt*(this.target>this.filtered?.34:.50)));
    const extraGap=maxExtraGap*this.filtered;
    this.peakExtraGap=Math.max(this.peakExtraGap,extraGap);
    this.reason=reason;
    return {spacing:{gap:standardGap+extraGap,decision:this.decision}};
  }
}
