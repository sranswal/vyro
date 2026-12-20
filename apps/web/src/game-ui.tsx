import { useEffect, useMemo, useRef } from 'react';
import { aurelia, type RoadWorld, type Place } from '../../../packages/aurelia.ts';
import {playAreaBoundary,worldGeometry} from '../../../packages/worlds.ts';
import {atmospheres,type Atmosphere} from './atmosphere.ts';
import { clamp } from '../../../packages/protocol.ts';
import { profiles, type Profile } from '../../../packages/adaptive-engine.ts';
import {trafficProfiles,type TrafficProfile} from '../../../packages/traffic-network.ts';

export type Preferences = {
  profile:Profile;
  atmosphere:Record<'aurelia'|'neon',Atmosphere>;
  lamps:'auto'|'on'|'off';
  trafficProfile:TrafficProfile;
  preset:'low'|'medium'|'high';
  quality: boolean; reduced: boolean; fps: number; resolution: number; shake: number; camera: number; steering: number; fov:number;
  intensity: number; hud: boolean; master: number; music: number; engine: number; ambient: number; interface: number;
};
export const defaults: Preferences = {
  profile:'adaptive',
  atmosphere:{aurelia:'daylight',neon:'sunset'},lamps:'auto',
  trafficProfile:'standard',
  preset:'medium',
  quality: true, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches, fps: 60, resolution: 1, shake: .35, camera: .6,fov:61,
  steering: 1, intensity: .56, hud: true, master: .72, music: .46, engine: .8, ambient: .66, interface: .7
};
export function readSettings(): Preferences {
  const settings = { ...defaults };
  try {
    const saved = JSON.parse(localStorage.getItem('vyro-preferences') ?? '{}');
    for(const world of ['aurelia','neon'] as const){
      const value=saved.atmosphere?.[world];
      if(atmospheres.includes(value))settings.atmosphere={...settings.atmosphere,[world]:value};
    }
    if(['auto','on','off'].includes(saved.lamps))settings.lamps=saved.lamps;
    if (saved.profile==='standard'||saved.profile==='adaptive')settings.profile=saved.profile;
    if(saved.profile==='scenic'){settings.profile='standard';settings.trafficProfile='scenic';}
    if(typeof saved.trafficProfile==='string'&&Object.hasOwn(trafficProfiles,saved.trafficProfile))settings.trafficProfile=saved.trafficProfile;
    if(saved.preset==='low'||saved.preset==='medium'||saved.preset==='high')settings.preset=saved.preset;
    else if(saved.quality===false)settings.preset='low';
    for (const key of ['quality','reduced','hud'] as const) if (typeof saved[key] === 'boolean') settings[key] = saved[key];
    for (const key of ['shake','camera','intensity','master','music','engine','ambient','interface'] as const) {
      if (Number.isFinite(saved[key])) settings[key] = clamp(saved[key],0,1);
    }
    if ([30,60,120].includes(saved.fps)) settings.fps = saved.fps;
    if ([.65,.82,1].includes(saved.resolution)) settings.resolution = saved.resolution;
    if (Number.isFinite(saved.steering)) settings.steering = clamp(saved.steering,.5,1.5);
    if(Number.isFinite(saved.fov))settings.fov=clamp(saved.fov,48,80);
  } catch { /* Keep defaults when browser storage is unavailable. */ }
  return settings;
}
export function Settings({ value, change }: { value: Preferences; change: (preferences: Preferences) => void }) {
  const slider = (key: keyof Preferences, title: string, min = 0, max = 1) =>
    <label className="setting-line" key={key}>{title}<input type="range" min={min} max={max} step=".05" value={Number(value[key])}
      onChange={event => change({...value,[key]:Number(event.target.value)})} /></label>;
  return <>
    <label className="setting-line">Driving profile <select value={value.profile} onChange={event=>change({...value,profile:event.target.value as Profile})}>
      {Object.entries(profiles).map(([key,profile])=><option key={key} value={key}>{profile.title}</option>)}</select></label>
    <label className="setting-line">Traffic profile <select value={value.trafficProfile} onChange={event=>change({...value,trafficProfile:event.target.value as TrafficProfile})}>
      {Object.entries(trafficProfiles).map(([key,profile])=><option key={key} value={key}>{profile.title}</option>)}</select></label>
    <label className="setting-line">Graphics quality <select value={value.preset} onChange={event=>change({...value,preset:event.target.value as Preferences['preset'],quality:event.target.value!=='low'})}>
      <option value="low">Low · Integrated graphics</option><option value="medium">Medium · Coastal detail</option><option value="high">High · Shadows and mirror</option></select></label>
    <label className="setting-line">Frame rate target <select value={value.fps} onChange={event => change({...value,fps:Number(event.target.value)})}>{[30,60,120].map(v=><option key={v}>{v}</option>)}</select></label>
    <label className="setting-line">Render resolution <select value={value.resolution} onChange={event=>change({...value,resolution:Number(event.target.value)})}>
      <option value={1}>100%</option><option value={.82}>82%</option><option value={.65}>65%</option></select></label>
    <label className="setting-line">Reduced motion <input type="checkbox" checked={value.reduced} onChange={event=>change({...value,reduced:event.target.checked})} /></label>
    <label className="setting-line">Exploration HUD <input type="checkbox" checked={value.hud} onChange={event=>change({...value,hud:event.target.checked})} /></label>
    {slider('shake','Camera shake')}{slider('camera','Camera response')}{slider('steering','Steering sensitivity',.5,1.5)}{slider('intensity','Traffic intensity')}
    <label className="setting-line">Field of view <input type="range" min="48" max="80" value={value.fov}
      onChange={event=>change({...value,fov:Number(event.target.value)})} /></label>
    {slider('master','Master volume')}{slider('music','Music')}{slider('engine','Vehicle audio')}{slider('ambient','Environment')}{slider('interface','Interface sounds')}
  </>;
}

export function MapView({ x, z, yaw, goal, expanded=false, world=aurelia, discoveries }: {x:number;z:number;yaw:number;goal?:Place;expanded?:boolean;world?:RoadWorld;discoveries?:ReadonlySet<string>}) {
  const ref=useRef<HTMLCanvasElement>(null);
  const mapX=Math.round(x/22)*22,mapZ=Math.round(z/22)*22;
  const route=useMemo(()=>goal?worldGeometry(world.id).routeTo({x:mapX,z:mapZ},goal):[],[goal,mapX,mapZ,world]);
  useEffect(()=>{
    const canvas=ref.current, ctx=canvas?.getContext('2d');
    if(!canvas||!ctx)return;
    const urban=world.id==='neon';
    const w=canvas.width,h=canvas.height,s=expanded?(urban?.52:.206):.67;
    const ox=expanded?224:w/2,oz=expanded?160:h/2;
    const mx=(xx:number)=>(xx-(expanded?(urban?0:54):x))*s+ox;
    const mz=(zz:number)=>-(zz-(expanded?(urban?0:-24):z))*s+oz;
    ctx.clearRect(0,0,w,h);
    ctx.fillStyle='#172624';ctx.fillRect(0,0,w,h);
    ctx.strokeStyle='#41564a';ctx.lineWidth=1;
    const offset=expanded?100:40;
    for(let i=-900;i<=900;i+=offset){
      ctx.beginPath();ctx.moveTo(mx(i),0);ctx.lineTo(mx(i),h);ctx.stroke();
      ctx.beginPath();ctx.moveTo(0,mz(i));ctx.lineTo(w,mz(i));ctx.stroke();
    }
    ctx.lineCap='round';ctx.lineJoin='round';
    for(const road of world.roads){
      ctx.strokeStyle=road.loop?'#bac8ac':'#789583';ctx.lineWidth=road.loop?3:2;
      ctx.beginPath();
      road.path.forEach((p,i)=>i?ctx.lineTo(mx(p.x),mz(p.z)):ctx.moveTo(mx(p.x),mz(p.z)));
      ctx.stroke();
    }
    ctx.strokeStyle='#deaa64';
    ctx.lineWidth=2;
    ctx.setLineDash([5,4]);
    ctx.beginPath();
    playAreaBoundary(world.id).outline.forEach((p,i)=>i?ctx.lineTo(mx(p.x),mz(p.z)):ctx.moveTo(mx(p.x),mz(p.z)));
    ctx.stroke();
    ctx.setLineDash([]);
    if(route.length>1){
      ctx.strokeStyle='#d5fa55';ctx.lineWidth=expanded?2.5:3;
      ctx.beginPath();route.forEach((point,i)=>i?ctx.lineTo(mx(point.x),mz(point.z)):ctx.moveTo(mx(point.x),mz(point.z)));ctx.stroke();
    }
    for(const place of world.places){
      ctx.fillStyle=place.id===goal?.id||discoveries?.has(place.id)?'#d5fa55':discoveries?'#839591':'#e0b77d';
      const px=mx(place.x),pz=mz(place.z);
      ctx.fillRect(px-3,pz-3,7,7);
      if(expanded){ctx.font='11px sans-serif';ctx.fillText(place.name,px-(px>340?108:-10),pz-7);}
    }
    ctx.save();ctx.translate(mx(x),mz(z));ctx.rotate(yaw);ctx.fillStyle='#d5fa55';
    ctx.beginPath();ctx.moveTo(0,-10);ctx.lineTo(6,6);ctx.lineTo(0,3);ctx.lineTo(-6,6);ctx.closePath();ctx.fill();ctx.restore();
  },[x,z,yaw,goal,expanded,route,world,discoveries]);
  return <canvas ref={ref} width={expanded?448:174} height={expanded?320:154} className={expanded?'expanded-map':'mini-map'}
    role="img" aria-description="Dashed line marks the playable area boundary" aria-label={expanded?`Map of ${world.name} roads and PitStops`:'Minimap showing your position, heading and nearby roads'} />;
}
