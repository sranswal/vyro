import { useEffect, useRef, useState } from 'react';
import type { AdaptiveWorld, Kind } from '../../../packages/adaptive-engine.ts';

type Mode='streamer'|'telemetry'|'facecam'|'immersive'|'private';
type Corner='upper-left'|'upper-right'|'lower-left'|'lower-right';
type Layout={mode:Mode;corner:Corner;size:number;opacity:number;mirror:boolean;waveforms:boolean;pulse:boolean;breathing:boolean;collapsed:boolean};
const modes:Record<Mode,string>={streamer:'Streamer',telemetry:'Telemetry',facecam:'Facecam only',immersive:'Immersive',private:'Private'};
const initial:Layout={mode:'streamer',corner:'upper-right',size:248,opacity:.94,mirror:true,waveforms:true,pulse:true,breathing:true,collapsed:false};
type CachedSample={readings:Map<Kind,AdaptiveWorld['readings'][number]>;waves:Map<Kind,Trace>};
const emptySample:{readings:AdaptiveWorld['readings'];waves:Trace[]}={readings:[],waves:[]};
export type Trace={kind:Kind;points:number[];at:number};
function restore():Layout{
  const layout={...initial};
  try {
    const saved=JSON.parse(localStorage.getItem('vyro-livesync-layout')??'{}');
    if(saved.mode in modes&&saved.mode!=='private')layout.mode=saved.mode;
    if(['upper-left','upper-right','lower-left','lower-right'].includes(saved.corner))layout.corner=saved.corner;
    if(Number.isFinite(saved.size))layout.size=Math.max(192,Math.min(336,saved.size));
    if(Number.isFinite(saved.opacity))layout.opacity=Math.max(.7,Math.min(1,saved.opacity));
    for(const field of ['mirror','waveforms','pulse','breathing','collapsed'] as const)if(typeof saved[field]==='boolean')layout[field]=saved[field];
  }catch { /* Browser storage is optional. */ }
  return layout;
}
function Waveform({values,label,color}:{values:number[];label:string;color:string}){
  const canvas=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const ctx=canvas.current?.getContext('2d');
    if(!ctx||values.length<2)return;
    const width=canvas.current!.width,height=canvas.current!.height;
    ctx.clearRect(0,0,width,height);
    const min=Math.min(...values),max=Math.max(...values),scale=max-min||1;
    ctx.lineWidth=2;ctx.strokeStyle=color;ctx.beginPath();
    values.forEach((value,index)=>{
      const x=index*width/(values.length-1);
      const y=(max===min?.5:1-(value-min)/scale)*(height-8)+4;
      if(index)ctx.lineTo(x,y);else ctx.moveTo(x,y);
    });
    ctx.stroke();
  },[values,color]);
  return <canvas ref={canvas} width={216} height={37} role="img" aria-label={label} />;
}
export function LiveSync({stream,active,processing,view,trace,stop,observedSpacing,hint}:{stream?:MediaStream;active:boolean;processing:boolean;
  view:()=>AdaptiveWorld;trace:()=>Trace[];stop:()=>void;observedSpacing?:string;hint?:string}){
  const [layout,setLayout]=useState(restore);
  const [options,setOptions]=useState(false);
  const [sample,setSample]=useState<{readings:AdaptiveWorld['readings'];waves:Trace[]}>(emptySample);
  const video=useRef<HTMLVideoElement>(null);
  const optionsButton=useRef<HTMLButtonElement>(null);
  const cached=useRef<CachedSample>({readings:new Map(),waves:new Map()});
  const source=useRef({view,trace});
  source.current={view,trace};
  const showFace=layout.mode==='streamer'||layout.mode==='facecam';
  useEffect(()=>{
    try{localStorage.setItem('vyro-livesync-layout',JSON.stringify(layout));}catch{/* Storage is optional. */}
  },[layout]);
  useEffect(()=>{
    if(!active){
      cached.current.readings.clear();
      cached.current.waves.clear();
      setSample(emptySample);
      return;
    }
    const update=()=>{
      const world=source.current.view();
      const currentWaves=source.current.trace();
      const mergedReadings:AdaptiveWorld['readings']=[];
      for(const kind of ['pulse','breathing'] as const){
        const live=world.readings.find(item=>item.kind===kind);
        if(live?.valid){
          cached.current.readings.set(kind,live);
          mergedReadings.push(live);
        }else if(live&&live.count>0){
          cached.current.readings.set(kind,live);
          mergedReadings.push(live);
        }else{
          const previous=cached.current.readings.get(kind);
          if(previous)mergedReadings.push({...previous,valid:false});
        }
      }
      const mergedWaves:Trace[]=[];
      for(const kind of ['pulse','breathing'] as const){
        const liveWave=currentWaves.find(wave=>wave.kind===kind&&Date.now()-wave.at<2500);
        if(liveWave){
          cached.current.waves.set(kind,liveWave);
          mergedWaves.push(liveWave);
        }else{
          const previousWave=cached.current.waves.get(kind);
          if(previousWave)mergedWaves.push(previousWave);
        }
      }
      setSample({readings:mergedReadings,waves:mergedWaves});
    };
    update();
    const timer=window.setInterval(update,240);
    return ()=>clearInterval(timer);
  },[active]);
  useEffect(()=>{
    const preview=video.current;
    if(!preview)return;
    preview.srcObject=active&&showFace?stream??null:null;
    if(preview.srcObject)void preview.play().catch(()=>{});
    return ()=>{preview.srcObject=null;};
  },[stream,active,showFace]);
  if(!active)return null;
  const telemetry=(layout.mode==='streamer'||layout.mode==='telemetry')&&processing&&!layout.collapsed;
  const visible=layout.mode!=='immersive'&&layout.mode!=='private';
  const metrics=(['pulse','breathing'] as const).filter(kind=>layout[kind]);
  return <aside className={`live-sync live-${layout.corner}`} aria-label="LiveSync" onKeyDown={event=>{
    if(event.key==='Escape'&&options){event.stopPropagation();setOptions(false);optionsButton.current?.focus();}
  }} style={{width:layout.size, '--veil':layout.opacity} as React.CSSProperties}>
    <div className="live-sync-bar">
      <span className="live-identity"><i aria-hidden="true" /><strong>LiveSync</strong><small>{processing?'Camera + Human Sync':'Camera active'}</small></span>
      <button ref={optionsButton} onClick={()=>setOptions(open=>!open)} aria-expanded={options} aria-label="LiveSync options">⋯</button>
      <button onClick={stop} aria-label="Stop camera">■</button>
    </div>
    {visible&&showFace&&stream&&<div className="live-facecam"><video ref={video} muted playsInline aria-label="Local webcam preview" className={layout.mirror?'mirrored':''} /></div>}
    {telemetry&&(metrics.length>0||observedSpacing)&&<div className="live-measurements">
      {metrics.map(kind=>{
        const reading=sample.readings.find(item=>item.kind===kind);
        const wave=sample.waves.find(item=>item.kind===kind);
        const isPulse=kind==='pulse';
        return <div key={kind} className={`live-metric live-metric-${kind}${reading&&!reading.valid?' live-metric-held':''}`}>
          <span>{isPulse?'Pulse':'Breathing'}</span>
          {reading?<strong data-testid={'livesync-'+kind}>{Math.round(reading.value)} <small>{isPulse?'BPM':'/MIN'}{reading.valid?'':' · last'}</small></strong>:<small>Calibrating…</small>}
          {reading&&layout.waveforms&&wave&&<Waveform values={wave.points} label={isPulse?'Live relative pulse waveform':'Live chest motion waveform'} color={isPulse?'#ff9a8c':'#78dce3'} />}
        </div>;
      })}
      {observedSpacing&&<p role="status" data-testid="livesync-status">Traffic spacing adjusted</p>}
      {!observedSpacing&&hint&&<p role="status" data-testid="livesync-hint">{hint}</p>}
    </div>}
    {options&&<section className="live-options" aria-label="Overlay settings">
      <label>Display <select value={layout.mode} onChange={event=>{
        const mode=event.target.value as Mode;
        if(mode==='private'){stop();return;}
        setLayout({...layout,mode});
      }}>{Object.entries(modes).map(([mode,label])=><option key={mode} value={mode}>{label}</option>)}</select></label>
      <label>Corner <select value={layout.corner} onChange={event=>setLayout({...layout,corner:event.target.value as Corner})}>
        <option value="upper-right">Upper right</option><option value="upper-left">Upper left</option>
        <option value="lower-right">Lower right</option><option value="lower-left">Lower left</option></select></label>
      <label>Size <input type="range" min="192" max="336" value={layout.size} onChange={event=>setLayout({...layout,size:Number(event.target.value)})}/></label>
      <label>Opacity <input type="range" min=".7" max="1" step=".05" value={layout.opacity} onChange={event=>setLayout({...layout,opacity:Number(event.target.value)})}/></label>
      {([['mirror','Mirror preview'],['collapsed','Collapse metrics'],['waveforms','Show waveforms'],['pulse','Show pulse'],['breathing','Show breathing']] as const).map(([field,label])=>
        <label key={field}>{label}<input type="checkbox" checked={layout[field]} onChange={event=>setLayout({...layout,[field]:event.target.checked})}/></label>)}
      <button className="text-button" onClick={()=>setLayout(initial)}>Restore default layout</button>
    </section>}
  </aside>;
}
