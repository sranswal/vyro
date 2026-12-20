import type { Preferences } from './game-ui.tsx';
import type { Surface } from '../../../packages/aurelia-props.ts';

export class DriveAudio {
  private ctx = new AudioContext();
  private master = this.ctx.createGain();
  private vehicle = this.ctx.createGain();
  private environment = this.ctx.createGain();
  private wind = this.ctx.createBiquadFilter();
  private roadNoise = this.ctx.createBiquadFilter();
  private roadGain = this.ctx.createGain();
  private passing = this.ctx.createOscillator();
  private passingGain = this.ctx.createGain();
  private stereo = this.ctx.createStereoPanner();
  private motor: OscillatorNode[];
  private driveGain = this.ctx.createGain();
  private ambienceGain = this.ctx.createGain();
  private music = this.ctx.createGain();
  private ambienceLevel = 0;
  private nextChord = 0;
  private chord = 0;
  private config?: Preferences;
  private lastGear = 1;
  private lastRunning = false;
  private lastHit = false;
  private lastSurface:Surface='Asphalt';
  private lastShift=-Infinity;
  private engineFilter = this.ctx.createBiquadFilter();
  private noiseBuffer:AudioBuffer;

  constructor() {
    const ctx = this.ctx;
    this.master.connect(ctx.destination);
    for (const bus of [this.vehicle,this.environment,this.music]) bus.connect(this.master);
    this.driveGain.gain.value=0;
    this.ambienceGain.gain.value=0;
    this.driveGain.connect(this.engineFilter).connect(this.vehicle);
    this.engineFilter.type='lowpass';
    this.engineFilter.frequency.value=160;
    this.motor = (['sawtooth','triangle'] as const).map(type => {
      const osc=ctx.createOscillator();
      osc.type=type;osc.connect(this.driveGain);osc.start();
      return osc;
    });
    const buffer=this.noiseBuffer=ctx.createBuffer(1,ctx.sampleRate*3,ctx.sampleRate);
    const samples=buffer.getChannelData(0);
    for(let i=0;i<samples.length;i++) samples[i]=Math.random()*2-1;
    const noise=ctx.createBufferSource();
    noise.buffer=buffer;noise.loop=true;
    this.wind.type='lowpass';
    this.roadNoise.type='bandpass';
    this.roadNoise.Q.value=.8;
    this.roadGain.gain.value=0;
    noise.connect(this.wind).connect(this.ambienceGain).connect(this.environment);
    noise.connect(this.roadNoise).connect(this.roadGain).connect(this.vehicle);
    noise.start();
    this.passing.type='triangle';
    this.passingGain.gain.value=0;
    this.passing.connect(this.passingGain).connect(this.stereo).connect(this.environment);
    this.passing.start();
    void ctx.resume().catch(()=>{});
  }

  private contact(time:number,impact:number,kind:string){
    const metal=kind==='moving vehicle'||kind==='guardrail'||kind==='parked vehicle';
    const soft=kind==='tree';
    this.tone((soft?85:62)-impact*27,time,.1+impact*.19,.029+impact*.093,this.vehicle,'triangle');
    const noise=this.ctx.createBufferSource(),filter=this.ctx.createBiquadFilter(),gain=this.ctx.createGain();
    noise.buffer=this.noiseBuffer;
    filter.type='bandpass';
    filter.frequency.value=metal?1750:soft?450:850;
    filter.Q.value=metal?1.1:.58;
    const length=(metal?.22:.10)+impact*.17;
    noise.connect(filter).connect(gain).connect(this.vehicle);
    gain.gain.setValueAtTime(.035+impact*.14,time);
    gain.gain.exponentialRampToValueAtTime(.0001,time+length);
    noise.start(time);noise.stop(time+length);
  }

  private tone(hz:number,time:number,length:number,level:number,destination:AudioNode,type:OscillatorType='sine'){
    const osc=this.ctx.createOscillator(),gain=this.ctx.createGain();
    osc.type=type;osc.frequency.setValueAtTime(hz,time);osc.connect(gain).connect(destination);
    const fade=Math.min(.36,length*.52);
    gain.gain.setValueAtTime(.0001,time);
    gain.gain.exponentialRampToValueAtTime(Math.max(.00015,level),time+fade);
    gain.gain.exponentialRampToValueAtTime(.0001,time+length);
    osc.start(time);osc.stop(time+length+.015);
  }

  cue(name:'select'|'intro'|'loading') {
    const t=this.ctx.currentTime,level=(this.config?.interface ?? .65)*.06;
    const frequencies=name==='intro'?[130.81,196,261.63]:name==='loading'?[246.94,329.63]:[367.5];
    frequencies.forEach((hz,i)=>this.tone(hz,t+i*.115,name==='intro'?.69:.16,level,this.master,'triangle'));
  }

  previewIgnition(pitch:number) {
    const time=this.ctx.currentTime;
    this.tone(pitch*.77,time,.27,.086,this.vehicle,'triangle');
    this.tone(pitch*1.54,time+.13,.32,.07,this.vehicle,'sawtooth');
    this.tone(pitch*1.16,time+.24,.63,.075,this.vehicle,'triangle');
  }

  update(speed:number,gear:number,throttle:number,active:boolean,pit:boolean,menu:boolean,pitchBase:number,pulses:number,surface:Surface,impact:number,
    settings:Preferences,rpm:number,slip:number,braking:number,impactKind:string,
    traffic?:{distance:number;pan:number;relativeSpeed:number;closing:number}) {
    this.config=settings;
    const t=this.ctx.currentTime;
    this.master.gain.setTargetAtTime(settings.master,t,.12);
    this.music.gain.setTargetAtTime(settings.music*(menu?1:pit?.35:.14),t,.65);
    this.vehicle.gain.setTargetAtTime(settings.engine,t,.2);
    this.environment.gain.setTargetAtTime(settings.ambient,t,.2);
    if(t>=this.nextChord){
      const chords=[[55,82.4,130.8],[49,73.4,110],[43.65,65.4,103.8],[48.99,73.4,116.5]];
      chords[this.chord++%chords.length].forEach((hz,i)=>this.tone(hz*(i===2?2:1),t+i*.19,4.8,.022,this.music));
      this.nextChord=t+3.95;
    }
    const magnitude=Math.abs(speed);
    const touring=pitchBase<35;
    const firing=Math.max(touring?35:54,rpm*pulses/60);
    const shifted=t-this.lastShift<.18;
    this.motor[0].frequency.setTargetAtTime(firing,t,shifted?.039:.10);
    this.motor[1].frequency.setTargetAtTime(firing*(touring?.5:1.5),t,.076);
    this.engineFilter.frequency.setTargetAtTime((126+pitchBase*2.6)+throttle*(touring?196:387)+magnitude*2,t,.11);
    this.driveGain.gain.setTargetAtTime(active?(shifted?.017:.028+throttle*.039):0,t,.11);
    if(active&&!this.lastRunning) this.tone(pitchBase*1.2,t,.32,.055,this.vehicle,'triangle');
    if(pit&&this.lastRunning)this.tone(pitchBase*.83,t,.54,.046,this.vehicle,'triangle');
    if(active&&gear!==this.lastGear){
      this.lastShift=t;
      this.tone(touring?53:83,t,.108,.042,this.vehicle,'triangle');
    }
    if(active&&impact>0&&!this.lastHit)this.contact(t,impact,impactKind);
    this.lastRunning=active;this.lastGear=gear;this.lastHit=impact>0;
    if(active&&surface==='Curb'&&this.lastSurface!==surface&&magnitude>2)this.tone(63,t,.16,Math.min(.08,magnitude*.005),this.vehicle,'triangle');
    this.lastSurface=surface;
    const texture={Asphalt:[.25,800],Gravel:[.85,1700],Grass:[.43,470],Sand:[.54,1030],Water:[.65,2300],Curb:[.8,510]}[surface];
    this.roadNoise.frequency.setTargetAtTime(texture[1]+Math.min(1200,slip*1100+braking*180),t,.13);
    this.roadGain.gain.setTargetAtTime(active?Math.min(.23,magnitude*.0038*texture[0]+slip*.064+braking*Math.min(.035,magnitude*.002)):0,t,.17);
    this.passingGain.gain.setTargetAtTime(active&&traffic?Math.max(0,1-traffic.distance/31)**2*.054:0,t,.19);
    if(traffic){
      this.stereo.pan.setTargetAtTime(traffic.pan,t,.14);
      this.passing.frequency.setTargetAtTime(85+Math.min(88,traffic.relativeSpeed*2)+traffic.closing*.44,t,.16);
    }
    this.wind.frequency.setTargetAtTime(pit?380:180+magnitude*24,t,.34);
    this.ambienceLevel=pit?.10:active?.023+Math.min(.13,magnitude*.0025):.018;
    this.ambienceGain.gain.setTargetAtTime(this.ambienceLevel,t,.56);
  }

  destroy() { void this.ctx.close().catch(()=>{}); }
}
