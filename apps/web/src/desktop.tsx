import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import QRCode from 'qrcode';
import { AdaptiveWorld, profiles, type Kind, type ObservationKind, type Profile, type SensingEvent } from '../../../packages/adaptive-engine.ts';
import { aurelia, type Place } from '../../../packages/aurelia.ts';
import {nearPlayAreaEdge,worlds,type WorldId} from '../../../packages/worlds.ts';
import {cosmetic,creditRewards,emptyLog,parseDriverLog} from '../../../packages/activities.ts';
import { FreeDrive } from '../../../packages/free-drive.ts';
import { vehicles, type VehicleId } from '../../../packages/vehicles.ts';
import { clamp, neutral } from '../../../packages/protocol.ts';
import { DriveAudio } from './audio.ts';
import { DesktopLink, type LinkState } from './link.ts';
import { drivingCameras, World, type DrivingCamera, type SceneMode } from './world.ts';
import {atmospheres,atmosphereNames,type Atmosphere} from './atmosphere.ts';
import './signature.css';
import { MapView, readSettings, Settings } from './game-ui.tsx';
import { BrowserCamera, processorEndpoint, webConfig, type WebRuntime, type TransportStats } from './browser-camera.ts';
import { LiveSync, type Trace } from './live-sync.tsx';
import './style.css';
import './free-roam.css';
import './finesse.css';

declare global {
  interface Window {
    vyro?: {
      config: () => Promise<{ relay: string; controller: string } | undefined>;
      perf: () => Promise<{type:string;service?:string;cpu:number;workingSetKiB?:number}[] | undefined>;
      fullscreen: () => Promise<void>;
      quit: () => Promise<void>;
      copyPairing: (url: string) => Promise<boolean>;
      setCameraAccess: (allow: boolean) => Promise<boolean>;
      startSensing: (expressions: boolean, extended?: boolean, waves?: boolean) => Promise<boolean>;
      sendFrame: (packet: ArrayBuffer) => void;
      stopSensing: () => Promise<void>;
      onSensing: (callback: (data: SensingEvent) => void) => () => void;
    };
  }
}

type Stage = 'splash' | 'title' | 'menu' | 'garage' | 'worlds' | 'about' | 'settings' | 'pair' | 'consent' |
  'baseline' | 'tutorial' | 'loading' | 'drive' | 'pause' | 'pit' | 'after';
const version = '0.8.1';
const nextCamera=(view:DrivingCamera)=>drivingCameras[(drivingCameras.indexOf(view)+1)%drivingCameras.length];
const blank = { x:aurelia.spawn.x, z:aurelia.spawn.z, yaw:aurelia.spawn.yaw, speed:0, gear:1, steering:0, progress:0,
  signal:false, hit:false, pressure:0, traffic:0, seconds:0, surface:'Asphalt' };
function savedVehicle(): { id: VehicleId; paint: number } {
  try {
    const saved = JSON.parse(localStorage.getItem('vyro-vehicle') ?? '{}');
    const id:VehicleId = typeof saved.id==='string'&&Object.hasOwn(vehicles,saved.id)?saved.id:'strix';
    const unlocked=saved.paint===cosmetic.color&&readDriverLog().credits>=cosmetic.unlocksAt;
    return { id, paint: unlocked||vehicles[id].paints.some(paint=>paint.color===saved.paint) ? saved.paint : vehicles[id].paints[0].color };
  } catch { return { id:'strix',paint:vehicles.strix.paints[0].color }; }
}
function readDriverLog(){
  try{return parseDriverLog(localStorage.getItem('vyro-driver-log'));}catch{return emptyLog;}
}
function readWorld():WorldId{
  try{return localStorage.getItem('vyro-world')==='neon'?'neon':'aurelia';}catch{return 'aurelia';}
}
const pairingText: Record<LinkState, string> = {
  idle: 'Preparing pairing', waiting: 'Waiting for controller', connected: 'Controller connected',
  lost: 'Controller disconnected', expired: 'Pairing expired', unavailable: 'Phone pairing unavailable · keyboard ready',
};

function Brand() { return <div className="brand"><img src="./icon-64.png" alt="" /><strong>VYRO</strong></div>; }
function Button({ children, onClick, secondary = false, disabled = false, focusTarget = false }: {
  children: ReactNode; onClick: () => void; secondary?: boolean; disabled?: boolean; focusTarget?:boolean;
}) {
  return <button className={secondary ? 'outline' : 'primary'} onClick={onClick} disabled={disabled} data-stage-focus={focusTarget||undefined}>{children}</button>;
}
function Card({ section, title, children }: { section: string; title: string; children: ReactNode }) {
  return <section className="panel" aria-label={title}><div className="eyebrow">{section}</div><h1>{title}</h1>{children}</section>;
}
function clock(seconds: number) {
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
function downloadJson(filename:string,data:object){
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const anchor=document.createElement('a');
  anchor.href=url;anchor.download=filename;anchor.click();
  setTimeout(()=>URL.revokeObjectURL(url),1500);
}

function Desktop() {
  const [stage, setStage] = useState<Stage>('splash');
  const [pairing, setPairing] = useState<LinkState>('idle');
  const [pairUrl, setPairUrl] = useState('');
  const [qr, setQr] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [inputMode, setInputMode] = useState<'keyboard' | 'phone'>('keyboard');
  const [settings, setSettings] = useState(readSettings);
  const [worldId,setWorldId]=useState(readWorld);
  const selectedWorld=worlds[worldId];
  const [driverLog,setDriverLog]=useState(readDriverLog);
  useEffect(()=>{try{localStorage.setItem('vyro-driver-log',JSON.stringify(driverLog));}catch{/* Storage can be disabled. */}},[driverLog]);
  const [selected, setSelected] = useState(savedVehicle);
  const [showroom, setShowroom] = useState(selected);
  const [inspection,setInspection]=useState(false);
  const [view, setView] = useState<DrivingCamera>('cockpit');
  const [goal, setGoal] = useState<Place>();
  const [mapOpen, setMapOpen] = useState(false);
  const [diagnostics, setDiagnostics] = useState(false);
  const [phoneMenu, setPhoneMenu] = useState(false);
  const [setup, setSetup] = useState({label:'Preparing '+selectedWorld.name,percent:0});
  const [setupError, setSetupError] = useState(false);
  const [assetFallback,setAssetFallback]=useState(false);
  const [summary, setSummary] = useState(false);
  const [recapObservations,setRecapObservations]=useState<AdaptiveWorld['readings']>([]);
  const [shareTrends, setShareTrends] = useState(false);
  const [perf, setPerf] = useState({ fps:0, frame:0, draw:0, calls:0, triangles:0 });
  const [sensing, setSensing] = useState(false);
  const [extended,setExtended]=useState(false);
  const extendedRequested=useRef(false);
  const extra=useRef<Partial<Record<ObservationKind,{low:number;high:number;total:number;count:number}>>>({});
  const [expressions, setExpressions] = useState(false);
  const [cameraText, setCameraText] = useState('');
  const [cameraNotice, setCameraNotice] = useState('');
  const [cameraRequest,setCameraRequest]=useState<'sensing'|'preview'>();
  const [pilotInvite,setPilotInvite]=useState('');
  const [uploadConsent,setUploadConsent]=useState(false);
  const [capture, setCapture] = useState<'starting'|'running'|'off'>('off');
  const [syncLink,setSyncLink]=useState<'off'|'connecting'|'connected'|'disconnected'>('off');
  const [cameraFault,setCameraFault]=useState(false);
  const [web, setWeb] = useState<WebRuntime>();
  const [stream, setStream] = useState<MediaStream>();
  const [devices,setDevices]=useState<MediaDeviceInfo[]>([]);
  const [device,setDevice]=useState('');
  const [processing,setProcessing]=useState(false);
  const [faceWaves,setFaceWaves]=useState(true);
  const [validation, setValidation] = useState<number>();
  const [qualityNote, setQualityNote] = useState('');
  const metricQuality=useRef<Partial<Record<Kind,string>>>({});
  const [benchmark, setBenchmark] = useState<Record<string, unknown>>();
  const [graphics, setGraphics] = useState(true);
  const [pauseReason, setPauseReason] = useState('');
  const [model, setModel] = useState(blank);
  const [pitTime, setPitTime] = useState(0);
  const viewport = useRef<HTMLDivElement>(null);
  const shell=useRef<HTMLElement>(null);
  const keys = useRef(new Set<string>());
  const [initialDrive] = useState(() => new FreeDrive(vehicles[selected.id],selected.paint,selectedWorld));
  const drive = useRef(initialDrive);
  const [previewDrive, setPreview] = useState(initialDrive);
  const renderer = useRef<World | undefined>(undefined);
  const drag = useRef<number | undefined>(undefined);
  const adaptive = useRef(new AdaptiveWorld());
  const link = useRef<DesktopLink | undefined>(undefined);
  const pairingAttempt = useRef(0);
  const audio = useRef<DriveAudio | undefined>(undefined);
  const lesson = useRef(0);
  const [lessonStep, setLessonStep] = useState(0);
  const senseActive = useRef(false);
  const browserCamera=useRef<BrowserCamera|undefined>(undefined);
  const waveforms=useRef(new Map<string,Trace>());
  const transport=useRef<TransportStats|undefined>(undefined);
  const evidence = useRef<{start:number;last:number;frames:number[];phase:string;key:string;mode:string;profile:Profile;input:string;
    startTransport?:TransportStats;startAvailable:number;startObserved:number;startDistance:number}|undefined>(undefined);
  const menuPedals = useRef({ throttle:0, brake:0 });
  const phoneCameraSequence=useRef(-1);
  const smileAt = useRef(-Infinity);
  const run = useRef({ stage, inputMode, settings, view, previewDrive, phoneMenu, capture, processing, syncLink });
  run.current = { stage, inputMode, settings, view, previewDrive, phoneMenu, capture, processing, syncLink };

  function trialKey(state:typeof run.current) {
    return JSON.stringify([state.stage,state.inputMode,state.settings,state.view,state.capture,state.processing,state.syncLink]);
  }

  function navigate(next: Stage) {
    if(next!=='garage'){setInspection(false);renderer.current?.inspectVehicle(false);}
    setStage(next);
  }

  function stopCamera() {
    setCameraRequest(undefined);
    if (senseActive.current) void window.vyro?.stopSensing().catch(() => {});
    void window.vyro?.setCameraAccess(false).catch(() => {});
    browserCamera.current?.stop();
    browserCamera.current=undefined;
    waveforms.current.clear();
    setStream(undefined);
    setProcessing(false);
    setSyncLink('off');
    setCameraFault(false);
    senseActive.current = false;
    smileAt.current = -Infinity;
    setSensing(false);
    setCapture('off');
    adaptive.current.stop();
  }

  function endDrive() {
    setRecapObservations(adaptive.current.readings.filter(reading=>reading.count>0));
    stopCamera();
    link.current?.close();
    link.current = undefined;
    keys.current.clear();
    setSummary(true);
    setShareTrends(false);
    setStage('after');
  }

  function startAudio() {
    if (!audio.current && 'AudioContext' in window) {
      try { audio.current = new DriveAudio(); audio.current.cue('intro'); } catch { /* Audio is optional. */ }
    }
  }

  function togglePause() {
    if (run.current.stage === 'drive') {
      setPauseReason('');
      setMapOpen(false);
      keys.current.clear();
      setStage('pause');
    } else if (run.current.stage === 'pause' && (run.current.inputMode === 'keyboard' || link.current?.fresh)) {
      setStage('drive');
    }
  }

  async function openPairing(expectedStage: Stage = 'pair') {
    const attempt = ++pairingAttempt.current;
    link.current?.close();
    link.current = undefined;
    setPairing('idle');
    setPairUrl('');
    setQr('');
    setCopyStatus('');
    const config = window.vyro ? await window.vyro.config().catch(()=>undefined) : web??await webConfig();
    const origin=config?.relay??location.origin;
    const candidate = new DesktopLink(origin, () => {
      if (link.current !== candidate) return;
      setPairing(candidate.state);
      setPairUrl(candidate.url);
      if(candidate.state==='connected'){
        if(run.current.stage==='pair')chooseInput('phone');
        if(run.current.stage==='pause')setPauseReason('Controller reconnected. Resume when ready.');
      }
    },config?.controller??origin);
    if (run.current.stage !== expectedStage || attempt !== pairingAttempt.current) return;
    link.current = candidate;
    candidate.onPause = () => {
      const state=run.current;
      if(state.inputMode!=='phone')return;
      const selected=document.activeElement;
      if(state.stage==='pause'&&state.phoneMenu&&selected instanceof HTMLButtonElement&&
          selected.closest('.stage-pause .panel')&&!selected.disabled) selected.click();
      else togglePause();
    };
    void candidate.create();
  }

  function newDrive() {
    stopCamera();
    setMapOpen(false);
    setPauseReason('');
    setAssetFallback(false);
    drive.current = new FreeDrive(vehicles[selected.id],selected.paint,selectedWorld);
    setSummary(false);
    setRecapObservations([]);
    extra.current={};
    extendedRequested.current=false;
    setGoal(undefined);
    setModel({...blank,...selectedWorld.spawn});
    adaptive.current = new AdaptiveWorld();
    lesson.current = 0;
    setLessonStep(0);
    setInputMode('keyboard');
    setExpressions(false);
    setBenchmark(undefined);
    navigate('pair');
  }

  function inspectVehicle(value: typeof selected) {
    setShowroom(value);
    setPreview(new FreeDrive(vehicles[value.id],value.paint,selectedWorld));
    audio.current?.cue('select');
  }

  function chooseWorld(id:WorldId){
    setWorldId(id);
    setPreview(new FreeDrive(vehicles[selected.id],selected.paint,worlds[id]));
    try{localStorage.setItem('vyro-world',id);}catch{/* Storage can be disabled. */}
  }

  function launch() {
    startAudio();
    setSetup({label:'Preparing '+drive.current.world.name,percent:0});
    setSetupError(false);
    audio.current?.cue('loading');
    setStage('loading');
  }

  function useKeyboard() {
    link.current?.close();
    link.current=undefined;
    setInputMode('keyboard');
  }

  function leaveSetup() {
    ++pairingAttempt.current;
    useKeyboard();
    stopCamera();
    keys.current.clear();
    navigate('menu');
  }

  function chooseInput(mode: 'keyboard' | 'phone') {
    if(mode==='keyboard')useKeyboard();
    else setInputMode(mode);
    setStage('consent');
  }

  async function copyPairing() {
    try {
      if (window.vyro) {
        if (!await window.vyro.copyPairing(pairUrl)) throw new Error('Pairing URL is unavailable');
      } else await navigator.clipboard.writeText(pairUrl);
      setCopyStatus('Controller link copied.');
    } catch {
      setCopyStatus('Clipboard unavailable. Scan the pairing code.');
    }
  }

  async function enableCamera(mode:'sensing'|'preview'='sensing') {
    if(senseActive.current||!navigator.mediaDevices?.getUserMedia)return;
    if(browserCamera.current)browserCamera.current.stop();
    adaptive.current = new AdaptiveWorld();
    waveforms.current.clear();
    transport.current=undefined;
    metricQuality.current={};
    senseActive.current = true;
    setSensing(true);
    setCapture('starting');
    setProcessing(mode==='sensing');
    setSyncLink(mode==='sensing'?'connecting':'off');
    setCameraFault(false);
    setQualityNote('');
    setValidation(undefined);
    setCameraNotice('');
    setCameraText(mode==='sensing'?'Starting SmartSpectra and opening the camera…':'Opening local camera preview…');
    if(mode==='sensing')setStage('baseline');
    try {
      if(window.vyro&&mode==='sensing'){
        extendedRequested.current ||= extended;
        const camera=browserCamera.current=new BrowserCamera(event=>{
          if(browserCamera.current===camera)receiveSensing(event);
        },'rgba-loopback');
        const ok = await window.vyro.startSensing(expressions,extended,faceWaves);
        if (!ok) {
          if (senseActive.current) {
            stopCamera();
            setSyncLink('disconnected');
            setCameraText('A SmartSpectra API key is required for the camera.');
          }
          return;
        }
        try{
          await camera.start(device,undefined,expressions,faceWaves,source=>{
            setStream(source);
            void navigator.mediaDevices.enumerateDevices().then(items=>setDevices(items.filter(item=>item.kind==='videoinput'))).catch(()=>{});
          },undefined,extended,{send:packet=>window.vyro?.sendFrame(packet)});
        }catch(error){
          if(browserCamera.current===camera)receiveSensing({type:'status',valid:false,failed:true,
            failure:error instanceof Error&&/permission|selected camera/.test(error.message)?'camera':'processor',
            text:error instanceof Error?error.message:'Could not start the desktop camera.'});
        }
      }else{
        if(window.vyro)await window.vyro.setCameraAccess(true);
        const endpoint=mode==='sensing'?processorEndpoint(web?.capture):undefined;
        const remote=endpoint?.remote===true;
        const upload=remote&&uploadConsent?{invite:web?.captureMode==='public'?undefined:pilotInvite.trim(),adult:true as const,uploadConsent:true as const}:undefined;
        setPilotInvite('');
        setUploadConsent(false);
        const camera=browserCamera.current=new BrowserCamera(event=>{
          if(browserCamera.current===camera)receiveSensing(event);
        },remote?'jpeg':'rgba-loopback');
        try{
          if(mode==='sensing')extendedRequested.current ||= extended;
          await camera.start(device,endpoint?.url.origin,expressions,faceWaves,source=>{
            setStream(source);
            void navigator.mediaDevices.enumerateDevices().then(items=>setDevices(items.filter(item=>item.kind==='videoinput'))).catch(()=>{});
          },upload,mode==='sensing'&&extended);
          if(mode==='preview'&&senseActive.current)setStage('tutorial');
        }catch(error){
          if(browserCamera.current===camera)receiveSensing({type:'status',valid:false,failed:true,
            failure:error instanceof Error&&/permission|selected camera/.test(error.message)?'camera':'processor',
            text:error instanceof Error?error.message:'Could not start the browser camera.'});
        }
      }
    } catch {
      if (senseActive.current) {
        stopCamera();
        setCameraFault(true);
        setCameraText('Camera startup failed. Continue camera-free.');
      }
    }
  }

  function measure() {
    const state=run.current;
    const mode=capture==='off'?'camera-off':processing?'smartspectra':'preview-only';
    evidence.current={start:performance.now(),last:0,frames:[],phase:stage,key:trialKey(state),mode,profile:settings.profile,input:inputMode,
      startTransport:transport.current,startAvailable:adaptive.current.presentSeconds,startObserved:adaptive.current.observedSeconds,
      startDistance:drive.current.distance};
    setBenchmark({status:'Measuring a 20-second window…'});
    void window.vyro?.perf();
  }

  function saveEvidence() {
    const world=adaptive.current;
    const readings=world.readings.map(reading=>({metric:reading.kind,source:reading.source,accepted:reading.count,
      firstAcceptedMs:Math.round(reading.firstAcceptedMs),medianUpdateMs:reading.medianIntervalMs,calibrated:reading.calibrated}));
    downloadJson('vyro-hardware-check.json',{version,profile:settings.profile,capture,validation,
      availabilitySeconds:Math.round(world.presentSeconds),observedSeconds:Math.round(world.observedSeconds),
      interruptions:world.interruptions,policyDecisions:world.decisions,spacingEvents:drive.current.spacingEvents,
      lastAppliedSpacing:drive.current.spacingReceipt,lastObservedTrafficEffect:drive.current.lastSpacingEffect,
      acceptedPulse:world.acceptedPulse,peakExtraGapMetres:world.peakExtraGap,
      readings,controller:link.current?.diagnostics,benchmark,transport:transport.current});
  }

  useEffect(() => {
    const splash = window.setTimeout(() => setStage(current=>current==='splash'?'title':current), settings.reduced?40:1250);
    return () => clearTimeout(splash);
  }, []);
  useEffect(()=>{
    if(!window.vyro)void webConfig().then(setWeb);
  },[]);
  useEffect(()=>{
    if(stage==='consent'&&navigator.mediaDevices?.enumerateDevices)
      void navigator.mediaDevices.enumerateDevices().then(items=>setDevices(items.filter(item=>item.kind==='videoinput'))).catch(()=>{});
  },[stage]);
  useEffect(()=>{
    try { localStorage.setItem('vyro-preferences',JSON.stringify(settings)); } catch { /* Storage is optional. */ }
  },[settings]);
  useEffect(()=>{
    try { localStorage.setItem('vyro-vehicle',JSON.stringify(selected)); } catch { /* Storage is optional. */ }
  },[selected]);
  useEffect(()=>{
    if(stage==='splash')return;
    const root=shell.current;
    const target=stage==='drive'?root:root?.querySelector<HTMLElement>('[data-stage-focus]:not(:disabled)')
      ??root?.querySelector<HTMLElement>(':is(.hero,.panel,.launch-menu,.selection-screen) button:not(:disabled)');
    target?.focus({preventScroll:true});
  },[stage,cameraRequest]);
  useEffect(()=>{
    if(stage!=='loading')return;
    const world=renderer.current;
    if(!world){setSetupError(true);return;}
    const progress=world.load(drive.current,settings.quality);
    let frame=0;
    const next=()=>{
      try{
        const value=progress.next();
        if(value.done){setStage('drive');return;}
        setSetup(value.value);
        frame=requestAnimationFrame(next);
      }catch{setSetupError(true);}
    };
    let cancelled=false;
    let started=false;
    const proceed=(fallback:boolean)=>{
      if(cancelled||started)return;
      started=true;
      setAssetFallback(fallback);
      frame=requestAnimationFrame(next);
    };
    const deadline=window.setTimeout(()=>proceed(true),5500);
    void world.whenAssets().then(results=>{clearTimeout(deadline);proceed(results.some(result=>result.status==='rejected'));});
    return ()=>{cancelled=true;clearTimeout(deadline);cancelAnimationFrame(frame);progress.return();};
  },[stage]);
  useEffect(() => {
    if (stage === 'pair') void openPairing();
  }, [stage]);
  useEffect(() => {
    let active = true;
    if (pairUrl) void QRCode.toDataURL(pairUrl, { width: 256, margin: 2, errorCorrectionLevel: 'M' })
      .then(url => { if (active) setQr(url); }).catch(() => {});
    return () => { active = false; };
  }, [pairUrl]);

  useEffect(() => {
    if (stage !== 'baseline' || !sensing) return;
    const timeout = window.setTimeout(() => {
      if (adaptive.current.progress < 1) {
        stopCamera();
        setCameraText('A stable signal wasn’t available. Continue camera-free.');
      }
    }, 150000);
    return () => clearTimeout(timeout);
  }, [stage, sensing]);

  function receiveSensing(event:SensingEvent) {
    if (!senseActive.current) return;
    if (event.type === 'status') {
      adaptive.current.setValid(event.valid,event.blocked,event.subject);
      setValidation(event.code);
      setCameraText(event.text);
      if(event.failed){
        stopCamera();
        if(['drive','pause'].includes(run.current.stage))setCameraNotice(event.text);
        if(event.failure==='camera')setCameraFault(true);
        else setSyncLink('disconnected');
      }
    } else if(event.type==='capture'){
      setCapture('running');
    } else if(event.type==='frame-ack'){
      browserCamera.current?.ackFrame();
    } else if(event.type==='processor'){
      setSyncLink('connected');
      browserCamera.current?.markSinkReady();
    } else if(event.type==='quality'){
      setQualityNote(event.text);
    } else if(event.type==='metric-quality'){
      metricQuality.current[event.kind]=event.text;
      if(event.invalidate)adaptive.current.invalidateMetric(event.kind);
    } else if(event.type==='wave'){
      waveforms.current.set(event.trace.kind,event.trace);
    } else if(event.type==='transport'){
      const enriched=browserCamera.current?.enrichTransport(event)??event;
      const {type:_type,...summary}=enriched;
      transport.current=summary;
    } else if(event.type==='observation'){
      if(extendedRequested.current&&Number.isFinite(event.value)){
        const summary=extra.current[event.kind]??{low:event.value,high:event.value,total:0,count:0};
        summary.low=Math.min(summary.low,event.value);
        summary.high=Math.max(summary.high,event.value);
        summary.total+=event.value;summary.count++;
        extra.current[event.kind]=summary;
      }
    } else if (event.type === 'signal') {
      const calibrating=run.current.stage==='baseline';
      if(adaptive.current.ingest(event.signal,calibrating)){
        delete metricQuality.current[event.signal.kind];
        setQualityNote('');
      }
    } else if (event.type==='smile' && run.current.stage === 'drive' && run.current.settings.profile!=='standard' && performance.now() - smileAt.current > 10000) {
      smileAt.current = performance.now();
      drive.current.addEvent('Scenic postcard marker');
    }
  }
  useEffect(() => window.vyro?.onSensing(receiveSensing), []);

  useEffect(() => {
    const codes = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight','Space'];
    const press = (event: KeyboardEvent) => {
      const target=event.target as HTMLElement;
      if(event.defaultPrevented||target?.closest('input,select,textarea,[contenteditable=true]'))return;
      if(event.code==='Space'&&target?.closest('button,summary,a[href]'))return;
      const current = run.current.stage;
      if(event.code==='F3'&&!event.repeat&&['baseline','drive','pit'].includes(current)){
        event.preventDefault();setDiagnostics(value=>!value);
      }
      if (codes.includes(event.code) && current === 'drive') {
        event.preventDefault();
        keys.current.add(event.code);
      }
      if(current==='garage'&&['ArrowLeft','ArrowRight'].includes(event.code)){
        event.preventDefault();renderer.current?.orbitBy(event.code==='ArrowLeft'?.25:-.25);
      }
      if (current === 'drive' && !event.repeat) {
        if(event.code==='KeyH')setSettings(previous=>({...previous,lamps:previous.lamps==='auto'?'on':previous.lamps==='on'?'off':'auto'}));
        if (event.code === 'KeyC'&&!event.repeat) setView(nextCamera);
        if (event.code === 'KeyR') drive.current.resetVehicle();
        if (event.code === 'KeyM') { keys.current.clear(); setMapOpen(true); setStage('pause'); }
      }
      if (current === 'menu' && ['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.code)) {
        event.preventDefault();
        const buttons=Array.from(document.querySelectorAll<HTMLButtonElement>('.launch-menu button:not(:disabled)'));
        const next=event.code==='ArrowDown'||event.code==='ArrowRight'?1:-1;
        const index=buttons.indexOf(document.activeElement as HTMLButtonElement);
        if(buttons.length)buttons[(index+next+buttons.length)%buttons.length].focus();
      }
      if (event.code === 'Escape' && !event.repeat) togglePause();
    };
    const release = (event: KeyboardEvent) => { keys.current.delete(event.code); };
    const blur = () => {
      keys.current.clear();
      if (run.current.stage === 'drive' && run.current.inputMode === 'keyboard') {
        setPauseReason('Game window lost focus.');
        setStage('pause');
      }
    };
    window.addEventListener('keydown', press);
    window.addEventListener('keyup', release);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', press);
      window.removeEventListener('keyup', release);
      window.removeEventListener('blur', blur);
    };
  }, []);

  useEffect(() => {
    let world: World | undefined;
    try { world = new World(viewport.current!); renderer.current=world; } catch { setGraphics(false); }
    let frame = 0;
    let previous = performance.now();
    let published = 0;
    let lastRender = 0;
    let nextRender = 0, renderInterval = 0;
    let clockRemainder = 0;
    let density = 0;
    let accumulator = 0;
    let sampleStart = 0, samples = 0, frameTotal = 0, drawTotal = 0;
    const animate = (now: number) => {
      const current = drive.current;
      const state = run.current;
      const dt = Math.min(0.09, (now - previous) / 1000);
      previous = now;
      let input = neutral;
      const running = state.stage === 'drive';
      const phoneInput=link.current?.fresh;
      if(state.stage==='pause'&&state.phoneMenu&&phoneInput&&state.inputMode==='phone'){
        const change=Number(phoneInput.throttle>.5&&menuPedals.current.throttle<=.5)-
          Number(phoneInput.brake>.5&&menuPedals.current.brake<=.5);
        if(change){
          const buttons=Array.from(document.querySelectorAll<HTMLButtonElement>('.stage-pause .panel button:not(:disabled)'));
          const index=buttons.indexOf(document.activeElement as HTMLButtonElement);
          if(buttons.length)buttons[(index+change+buttons.length)%buttons.length].focus();
        }
      }
      menuPedals.current.throttle=phoneInput?.throttle??0;
      menuPedals.current.brake=phoneInput?.brake??0;
      if (running) {
        if (state.inputMode === 'phone') {
          const phone = link.current?.fresh;
          if (phone) {
            input=phone;
            if(phone.camera&&phone.sequence!==phoneCameraSequence.current){
              phoneCameraSequence.current=phone.sequence;
              setView(nextCamera);
            }
          }
          else {
            setPauseReason('Controller signal lost. Waiting for automatic recovery. You can also pair again or switch to keyboard.');
            setStage('pause');
          }
        } else {
          const held = (...codes: string[]) => codes.some(code => keys.current.has(code));
          input = {
            steering: Number(held('KeyD', 'ArrowRight')) - Number(held('KeyA', 'ArrowLeft')),
            throttle: Number(held('KeyW', 'ArrowUp')), brake: Number(held('KeyS', 'ArrowDown')),handbrake:held('Space'),
          };
        }
        if (state.inputMode === 'keyboard' || link.current?.fresh) {
          const training = lesson.current;
          if ((training === 0 && input.throttle > 0.5 && current.speed > 3) ||
              (training === 1 && Math.abs(input.steering) > 0.27) ||
              (training === 2 && input.brake > 0.5)) {
            lesson.current++;
            setLessonStep(lesson.current);
          }
          const adaptation = adaptive.current.step(dt,state.settings.profile);
          density = state.settings.intensity;
          const control = {...input,steering:clamp(input.steering*state.settings.steering,-1,1)};
          accumulator += dt;
          while(accumulator >= .01){
            current.step(control,.01,{profile:state.settings.trafficProfile,intensity:density},adaptation.spacing);
            accumulator -= .01;
          }
          if(current.rewards.length){
            const earned=current.rewards.splice(0);
            current.journeyRewards.push(...earned);
            setDriverLog(previous=>creditRewards(previous,earned));
          }
        }
      } else if (state.stage === 'pit') {
        clockRemainder += dt;
        if (clockRemainder >= 1) {
          clockRemainder -= 1;
          setPitTime(value => value + 1);
        }
      } else clockRemainder = 0;
      if(senseActive.current&&state.stage!=='menu')adaptive.current.observe(dt);
      if(!running)accumulator=0;
      const scene: SceneMode = state.stage==='garage'?'garage':state.stage==='pit'?'pit':
        running||state.stage==='pause'?state.view:'preview';
      const renderedDrive = ['drive','pause','pit','loading','after'].includes(state.stage) ? current : state.previewDrive;
      // Keep the calibration backdrop responsive without competing with camera frame packing.
      const targetFps=state.processing&&state.capture==='running'?Math.min(state.settings.fps,30):state.settings.fps;
      const interval=running?1000/targetFps:1000/(state.stage==='baseline'?12:30);
      if(interval!==renderInterval){renderInterval=interval;nextRender=now;}
      if (now+1.2>=nextRender && state.stage!=='loading') {
        nextRender=Math.max(nextRender+interval,now);
        const gap=now-lastRender;
        if(audio.current){
          let passing;
          if(running){
            const sin=Math.sin(current.yaw),cos=Math.cos(current.yaw);
            let best=31;
            for(const car of current.traffic){
              const dx=car.x-current.x,dz=car.z-current.z,distance=Math.hypot(dx,dz);
              if(distance>=best||distance<.01)continue;
              best=distance;
              const closing=(dx*(Math.sin(car.yaw)*car.speed-sin*current.speed)+dz*(Math.cos(car.yaw)*car.speed-cos*current.speed))/-distance;
              passing={distance,pan:clamp((dx*cos-dz*sin)/13,-1,1),relativeSpeed:Math.abs(car.speed-current.speed),closing};
            }
          }
          audio.current.update(current.speed,current.gear,input.throttle,running,state.stage==='pit',!running,
            current.vehicle.pitch,current.vehicle.enginePulses,current.surface,current.hit>.92?current.impactStrength:0,state.settings,current.rpm,current.slip,
            current.braking,current.lastImpact,passing);
        }
        try { world?.render(renderedDrive,{mode:scene,opening:state.stage==='title',
          atmosphere:state.settings.atmosphere[renderedDrive.world.id==='neon'?'neon':'aurelia'],lamps:state.settings.lamps,
          quality:state.settings.quality,high:state.settings.preset==='high',
          resolution:state.processing&&state.capture==='running'?Math.min(state.settings.resolution,.82):state.settings.resolution,
          motion:!state.settings.reduced,shake:state.settings.shake,
          camera:state.settings.camera,fov:state.settings.fov,dt:Math.min(.08,gap/1000)}); } catch (error) {
          console.error('VYRO renderer stopped',error);
          world?.destroy();
          world = undefined;
          renderer.current=undefined;
          setGraphics(false);
        }
        lastRender = now;
        const trial=evidence.current;
        if(trial){
          if(trial.key!==trialKey(state)){
            evidence.current=undefined;
            setBenchmark({status:'Measurement cancelled after a screen, capture or settings change.'});
          }else{
            if(trial.last)trial.frames.push(now-trial.last);
            trial.last=now;
            if(now-trial.start>=20000&&trial.frames.length){
              evidence.current=undefined;
              const frames=[...trial.frames].sort((a,b)=>a-b);
              const average=frames.reduce((sum,n)=>sum+n,0)/frames.length;
              const quantile=(fraction:number)=>frames[Math.floor((frames.length-1)*fraction)];
              const p99=quantile(.99);
              const start=trial.startTransport,end=transport.current;
              const observed=adaptive.current.observedSeconds-trial.startObserved;
              const valid=adaptive.current.presentSeconds-trial.startAvailable;
              const result={phase:trial.phase,mode:trial.mode,profile:trial.profile,control:trial.input,vehicle:current.vehicle.id,
                quality:state.settings.preset,resolution:state.settings.resolution,view:state.view,fpsTarget:state.settings.fps,
                seconds:(now-trial.start)/1000,frameCount:frames.length,fps:1000/average,meanFrameMs:average,p50FrameMs:quantile(.5),p95FrameMs:quantile(.95),
                p99FrameMs:p99,p99EquivalentFps:1000/p99,distanceMetres:current.distance-trial.startDistance,
                width:world?.metrics.width,height:world?.metrics.height,drawCalls:world?.metrics.calls,
                sensing:trial.mode==='smartspectra'?{observedSeconds:observed,validSeconds:valid,transport:start&&end?{
                  durationMs:end.durationMs-start.durationMs,accepted:end.frames-start.frames,forwarded:end.forwarded-start.forwarded,
                  rejected:end.rejected-start.rejected,dropped:end.dropped-start.dropped,format:end.format,
                  cpuMs:end.workerCpuMs-start.workerCpuMs,rssBytes:end.workerRssBytes,
                }:undefined}:undefined,controller:trial.input==='phone'?link.current?.diagnostics:undefined};
              setBenchmark(result);
              void window.vyro?.perf().then(processes=>setBenchmark({...result,processes})).catch(()=>{});
            }
          }
        }
        if(running&&world){
          if(!sampleStart)sampleStart=now;
          samples++;frameTotal+=gap;drawTotal+=world.metrics.drawMs;
          if(now-sampleStart>=850){
            setPerf({fps:samples*1000/(now-sampleStart),frame:frameTotal/samples,draw:drawTotal/samples,
              calls:world.metrics.calls,triangles:world.metrics.triangles});
            sampleStart=now;samples=0;frameTotal=0;drawTotal=0;
          }
        }else{sampleStart=0;samples=0;frameTotal=0;drawTotal=0;}
      }
      if (now - published > 85) {
        published = now;
        if (running || state.stage === 'baseline' || state.stage === 'pause' || state.stage === 'pit') {
          setModel({ x:current.x, z: current.z, yaw:current.yaw, speed: current.speed, gear: current.gear, steering: current.steering,
            progress: adaptive.current.progress, signal: adaptive.current.available, hit: current.hit > 0.85,
            pressure:current.pressure, traffic:density, seconds: current.seconds,surface:current.surface });
        }
      }
      frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    const unload = () => {
      if (senseActive.current) void window.vyro?.stopSensing();
      browserCamera.current?.stop();
      link.current?.close();
    };
    window.addEventListener('beforeunload', unload);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('beforeunload', unload);
      world?.destroy();
      renderer.current=undefined;
      audio.current?.destroy();
      unload();
    };
  }, []);

  const inCar = ['drive', 'pause'].includes(stage)&&view==='cockpit';
  const resume = () => {
    if (inputMode === 'phone' && !link.current?.fresh) return;
    setPauseReason('');
    setMapOpen(false);
    setStage('drive');
  };
  const telemetry = drive.current;
  const driveWorld=telemetry.world;
  const journeyAtmosphere=settings.atmosphere[driveWorld.id==='neon'?'neon':'aurelia'];
  function setAtmosphere(world:WorldId,mode:Atmosphere){
    setSettings(previous=>({...previous,atmosphere:{...previous.atmosphere,[world]:mode}}));
  }
  const locations=driveWorld.places.filter(place=>telemetry.discovered.has(place.id));
  const achievements=telemetry.journeyRewards.filter(reward=>reward.kind!=='exploration');
  const speedSamples=summary?telemetry.journeySpeed:[];
  const speedCeiling=Math.max(1,...speedSamples);
  const speedPath=speedSamples.map((speed,index)=>[100*index/Math.max(1,speedSamples.length-1),40-38*speed/speedCeiling].join(',')).join(' ');
  const activity=telemetry.activities.current;
  const activeActivity=Boolean(telemetry.activities.target);
  const activeDelivery=Boolean(telemetry.delivery&&!telemetry.delivery.result);
  const destination=telemetry.activities.target??(activeDelivery?telemetry.delivery?.destination:goal);
  const navX=Math.round(model.x/10)*10,navZ=Math.round(model.z/10)*10;
  const navigation=useMemo(()=>{
    if(!destination)return undefined;
    const route=telemetry.geometry.routeTo({x:navX,z:navZ},destination);
    const distance=route.slice(1).reduce((sum,point,i)=>sum+Math.hypot(point.x-route[i].x,point.z-route[i].z),0);
    const ahead=route.find(point=>Math.hypot(point.x-navX,point.z-navZ)>25)??destination;
    return {distance,bearing:Math.atan2(ahead.x-navX,ahead.z-navZ)};
  },[destination,navX,navZ,telemetry]);
  const bearing=navigation?Math.atan2(Math.sin(navigation.bearing-model.yaw),Math.cos(navigation.bearing-model.yaw)):0;
  const direction=(navigation?.distance??Infinity)<20?'DESTINATION NEARBY':Math.abs(bearing)>2.35?'TURN AROUND':bearing>.48?'BEAR RIGHT':bearing<-.48?'BEAR LEFT':'CONTINUE';
  const parking=telemetry.geometry.parkingBays.find(bay=>Math.hypot(bay.x-model.x,bay.z-model.z)<23);
  const taxiBay=activity?.kind==='taxi'?(telemetry.activities.target??(activity.index===activity.stops.length?activity.stops.at(-1):undefined)):undefined;
  const parkingGuide=parking&&parking.id!==taxiBay?.id?telemetry.parkingGuidance(parking):undefined;
  const region=driveWorld.id==='neon'?(telemetry.geometry.nearbyRoad(model.x,model.z).road?.name??driveWorld.region):telemetry.nearby?.id==='lighthouse'?'Sunset Point':parking||model.z<-485?'Aurelia Village':model.x<-170?'Highland Route':'Coastal Highway';
  const syncState=cameraFault?'Camera unavailable':syncLink==='disconnected'?'Processing disconnected':
    stage==='consent'?'Awaiting consent':capture==='starting'?'Camera initializing':!sensing?'Privacy mode':
    !processing?'Local preview':syncLink!=='connected'?'Connecting to SmartSpectra':adaptive.current.baselineState;
  const appliedSpacing=telemetry.spacingReceipt;
  const observedSpacing=telemetry.lastSpacingEffect;
  const recentSpacing=observedSpacing?.effect&&Date.now()-observedSpacing.effect.at<8500?observedSpacing.id:undefined;
  const distance = telemetry.distance;
  const activeVehicle=vehicles[showroom.id];
  const paints=driverLog.credits>=cosmetic.unlocksAt?[...activeVehicle.paints,cosmetic]:activeVehicle.paints;
  const point=telemetry.nearby;
  const pitReady=Boolean(point?.pit&&Math.abs(model.speed)<1.8);
  const readings=adaptive.current.readings;
  const captureEndpoint=processorEndpoint(web?.capture);
  const browserCanSense=Boolean(captureEndpoint&&navigator.mediaDevices?.getUserMedia);
  const requiresInvite=web?.captureMode!=='public';
  const remoteConsent=captureEndpoint?.remote&&cameraRequest==='sensing';
  const breathing=readings.find(reading=>reading.kind==='breathing'&&reading.valid);
  function enterPit() {
    telemetry.stopVehicle();
    if(pitReady&&point) telemetry.pitVisits.add(point.id);
    else telemetry.roadsideBreaks++;
    telemetry.addEvent(pitReady&&point?'PitStop at '+point.name:'Roadside break');
    keys.current.clear();
    setPitTime(0);
    setStage('pit');
  }
  function clearSummary(){
    drive.current=new FreeDrive(vehicles[selected.id],selected.paint,selectedWorld);
    adaptive.current=new AdaptiveWorld();
    evidence.current=undefined;
    setBenchmark(undefined);
    setModel({...blank,...selectedWorld.spawn});setSummary(false);setRecapObservations([]);extra.current={};extendedRequested.current=false;setGoal(undefined);setShareTrends(false);
    navigate('menu');
  }
  function exportSummary(){
    const payload={vehicle:telemetry.vehicle.name,world:driveWorld.name,atmosphere:journeyAtmosphere,achievements,distanceMeters:Math.round(distance),
      durationSeconds:Math.round(telemetry.seconds),averageKmh:telemetry.seconds?Math.round(distance/telemetry.seconds*36)/10:0,
      contacts:telemetry.collisions,discoveries:driveWorld.places.filter(location=>telemetry.discovered.has(location.id)).map(location=>location.name),
      pitStops:telemetry.pitVisits.size,roadsideBreaks:telemetry.roadsideBreaks,events:telemetry.events,humanSyncSeconds:Math.round(adaptive.current.activeSeconds),
      profile:settings.profile,pulseEligibleDriveSeconds:Math.round(adaptive.current.activeSeconds),peakExtraGapMetres:Math.round(adaptive.current.peakExtraGap*100)/100,
      adaptationDecisions:adaptive.current.decisions,actualTrafficSpacingEvents:telemetry.spacingEvents,signalAvailabilitySeconds:Math.round(adaptive.current.presentSeconds),
      signalObservedSeconds:Math.round(adaptive.current.observedSeconds),signalInterruptions:adaptive.current.interruptions,
      ...(shareTrends?{extendedObservations:extra.current,observations:recapObservations.map(({kind,baseline,low,high})=>({kind,baseline,low,high}))}:{})};
    downloadJson('vyro-afterdrive.json',payload);
  }
  const fallback = !graphics && <div className="graphics-warning" role="alert">3D graphics are unavailable. VYRO needs WebGL 2.</div>;

  return <main ref={shell} tabIndex={-1} className={`desktop stage-${stage}${settings.reduced?' motion-reduced':''}`} onClickCapture={event=>{
    if((event.target as HTMLElement).closest('button:not(:disabled)'))audio.current?.cue('select');
  }}>
    <div className="world" ref={viewport} aria-hidden="true" />
    <div className="world-shade" aria-hidden="true" />
    {stage !== 'splash' && <header className="game-header">
      <Brand />
      <div className="header-actions">
        {stage === 'drive' && <button className="outline" onClick={togglePause}>Pause</button>}
        {stage === 'drive' && <button className="outline" onClick={()=>setView(nextCamera)}>Camera <kbd>C</kbd></button>}
        {['garage','worlds','settings','about'].includes(stage) && <Button secondary onClick={()=>navigate('menu')}>Back to menu</Button>}
      </div>
    </header>}
    {fallback}
    {stage === 'splash' && <div className="splash studio-intro"><div className="intro-mark"><img src="./icon-256.png" alt="VYRO" width="104" height="104" /></div><p>Beyond the Motion.</p>
      <div className="intro-road" aria-hidden="true">
        <svg className="intro-car" viewBox="0 0 224 58" focusable="false">
          <ellipse cx="112" cy="49" rx="111" ry="5" fill="#090c09" />
          <path d="M5 37 13 24 45 20 71 6 121 3l40 14 41 5 16 9-3 10-16 5H18Z" fill="#d5fa55" />
          <path d="m56 21 20-11 44-3 33 13-38-1ZM8 36l53 1 65-3 88-1-6 11H16Z" fill="#25352a" />
          <path d="m186 25 18 3" stroke="#f0ffcb" strokeWidth="3" strokeLinecap="round" />
          <path d="m16 29 12 0" stroke="#ff795a" strokeWidth="2" />
          <g fill="#101510" stroke="#68776b" strokeWidth="3"><circle cx="48" cy="40" r="11" /><circle cx="173" cy="40" r="11" /></g>
        </svg>
      </div>
      <button className="text-button" onClick={()=>{startAudio();setStage('title');}}>Skip intro</button></div>}

    {stage === 'title' && <div className="hero stage-enter">
      <div className="eyebrow"><span className="status-dot" /> {selectedWorld.id==='neon'?selectedWorld.region:'The Meridian Coast'}</div>
      <h1>Beyond<br />the Motion<span>.</span></h1>
      <p>{vehicles[selected.id].name} <span className="hero-divider" aria-hidden="true">/</span> {selectedWorld.name}</p>
      <div className="actions"><Button onClick={()=>{startAudio();navigate('menu');}}>Start <b aria-hidden="true">↗</b></Button></div>
      <div className="hero-note">VYRO {version} · Human Sync powered by Presage SmartSpectra</div>
    </div>}
    {['title','menu','worlds'].includes(stage)&&<div className="course-caption"><span /><div><strong>{selectedWorld.name}</strong><small>{selectedWorld.region} · {atmosphereNames[settings.atmosphere[worldId]]}</small></div></div>}
    {stage === 'menu' && <section className="launch-menu stage-enter">
      <div className="eyebrow">{selectedWorld.name} · {vehicles[selected.id].name} · {driverLog.credits} CR</div>
      <h1>Free roam<span>.</span></h1>
      <nav aria-label="Main menu">
        <button onClick={newDrive} disabled={!graphics} aria-label="Start drive"><strong>Drive</strong><span>↗</span></button>
        <button onClick={()=>{inspectVehicle(selected);navigate('garage');}}>Garage <span>↗</span></button>
        <button onClick={()=>navigate('worlds')}>Worlds <span>↗</span></button>
        <button onClick={()=>navigate('after')}>AfterDrive <span>↗</span></button>
        <button onClick={()=>navigate('settings')}>Settings <span>↗</span></button>
        <button onClick={()=>navigate('about')}>About <span>↗</span></button>
        <button onClick={()=>window.vyro?void window.vyro.quit():navigate('title')}>Exit <span aria-hidden="true">↗</span></button>
      </nav>
    </section>}
    {stage==='garage'&&<div className="garage-screen selection-screen stage-enter">
      <div className="garage-orbit" aria-label="Drag to rotate the vehicle" onPointerDown={event=>{
        drag.current=event.clientX;event.currentTarget.setPointerCapture(event.pointerId);
      }} onPointerMove={event=>{
        if(drag.current===undefined)return;
        renderer.current?.orbitBy((drag.current-event.clientX)*.013);drag.current=event.clientX;
      }} onLostPointerCapture={()=>{drag.current=undefined;}} />
      <section className="garage-spec">
        <div className="eyebrow">Garage · {activeVehicle.type}</div><h1 key={activeVehicle.id}>{activeVehicle.name}<span>.</span></h1>
        <p>{activeVehicle.description}</p>
        <dl className="vehicle-numbers"><div><dt>Mass</dt><dd>{activeVehicle.mass} kg</dd></div><div><dt>Speed limiter</dt><dd>{Math.round(activeVehicle.top*3.6)} km/h</dd></div>
          <div><dt>Launch acceleration</dt><dd>{(activeVehicle.acceleration*(1620/activeVehicle.mass)**.23-.3).toFixed(1)} m/s²</dd></div><div><dt>Brake force per mass</dt><dd>{activeVehicle.brake.toFixed(1)} m/s²</dd></div></dl>
        <div className="paint-row">{paints.map(paint=><button key={paint.name} aria-label={paint.name} aria-pressed={showroom.paint===paint.color}
          style={{backgroundColor:'#'+paint.color.toString(16).padStart(6,'0')}} onClick={()=>inspectVehicle({id:showroom.id,paint:paint.color})} />)}</div>
        <p className="sub">{paints.find(paint=>paint.color===showroom.paint)?.name}</p>
        <details className="driver-log"><summary>Driver log · {driverLog.credits} credits</summary>
          <p>{driverLog.landmarks.length} landmarks discovered · {driverLog.credits>=cosmetic.unlocksAt?'Shift Copper unlocked':'Shift Copper unlocks at '+cosmetic.unlocksAt+' credits'}</p>
          {Object.entries(driverLog.runs).map(([kind,total])=><div key={kind}>{kind==='flow'?'Traffic Flow':kind==='taxi'?'Taxi Service':kind} · {total}
            {driverLog.times[kind as keyof typeof driverLog.times]!==undefined?' · best '+clock(driverLog.times[kind as keyof typeof driverLog.times]!):''}</div>)}
        </details>
        <div className="actions"><Button onClick={()=>{setSelected(showroom);navigate('menu');}}>Equip {activeVehicle.name}</Button>
          <Button secondary onClick={()=>renderer.current?.orbitBy(.48)}>Rotate</Button>
          <Button secondary onClick={()=>{renderer.current?.inspectVehicle(!inspection);setInspection(!inspection);}}>{inspection?'Wide view':'Inspect'}</Button>
          <Button secondary onClick={()=>{startAudio();audio.current?.previewIgnition(activeVehicle.pitch);}}>Preview ignition</Button></div>
      </section>
      <div className="vehicle-rail" role="group" aria-label="Vehicle selection">{Object.values(vehicles).map(vehicle=><button key={vehicle.id} data-stage-focus={vehicle.id===showroom.id||undefined}
        aria-pressed={vehicle.id===showroom.id} onClick={()=>inspectVehicle({id:vehicle.id,paint:vehicle.paints[0].color})}>
        <strong>{vehicle.name}</strong><small>{vehicle.type}</small></button>)}</div>
    </div>}
    {stage==='worlds'&&<Card section="World selection" title={selectedWorld.name}>
      <div className="actions" aria-label="Destinations">{Object.entries(worlds).map(([id,world])=><button className="outline" key={id}
        aria-pressed={worldId===id} data-stage-focus={worldId===id||undefined} onClick={()=>chooseWorld(id as WorldId)}>{world.name}</button>)}</div>
      <p>{selectedWorld.description}</p><div className="atmosphere-row" role="group" aria-label="Atmosphere">{atmospheres.map(mode=>
        <button className="outline" key={mode} aria-pressed={settings.atmosphere[worldId]===mode} onClick={()=>setAtmosphere(worldId,mode)}>
          {atmosphereNames[mode]}</button>)}</div><MapView {...selectedWorld.spawn} world={selectedWorld} expanded />
      <div className="actions"><Button onClick={newDrive} disabled={!graphics}>Drive {selectedWorld.name}</Button></div>
    </Card>}
    {stage==='settings'&&<Card section="Preferences" title="Settings">
      <div className="settings-scroll"><Settings value={settings} change={setSettings} /></div>
      <div className="actions"><Button secondary onClick={()=>{
        if(window.vyro)void window.vyro.fullscreen();
        else if(document.fullscreenElement)void document.exitFullscreen();
        else void document.documentElement.requestFullscreen().catch(()=>{});
      }}>Toggle fullscreen</Button><Button onClick={()=>navigate('menu')}>Done</Button></div>
    </Card>}
    {stage==='about'&&<Card section={`VYRO ${version}`} title="Beyond the Motion.">
      <p>Explore the Meridian Coast or take the night shift in Neon District.</p>
      <p>Optional Human Sync uses Presage SmartSpectra to adjust traffic spacing using live pulse measurements after camera consent.</p>
      <div className="actions"><Button onClick={()=>navigate('menu')}>Back</Button></div>
    </Card>}

    {stage === 'pair' && <Card section="Scan. Steer. Feel." title="Choose your wheel">
      <p>Drive with your keyboard, or pair your phone to use it as a wheel.</p>
      {pairUrl&&<p className="sub">{/^https?:\/\/(127\.0\.0\.1|localhost)(?:[:/])/.test(pairUrl)
        ?'This local code works in another browser on this computer. A phone needs a reachable HTTPS relay.'
        :/^http:\/\//.test(pairUrl)
          ?'Scan the code with your phone on the same Wi-Fi for touch steering and pedals. Tilt steering requires HTTPS.'
          :'Scan the code with your phone and open the controller page. Both devices need access to the relay.'}</p>}
      <div className="pair-grid">
        {qr && (pairing === 'waiting' || pairing === 'connected') ? <img className="qr" src={qr} alt="Temporary controller pairing QR code" /> :
          <div className="qr-placeholder" aria-hidden="true">◈</div>}
        <div><div className="connection" role="status"><i className={pairing === 'connected' ? 'on' : ''} />{pairingText[pairing]}</div>
          {pairing === 'waiting' && <p className="sub">This pairing code expires after 3 minutes.</p>}
          {pairUrl && pairing === 'waiting' && <button className="text-button" onClick={() => void copyPairing()}>Copy controller link</button>}
          {copyStatus && <p className="sub" role="status">{copyStatus}</p>}
          {['expired', 'unavailable', 'lost'].includes(pairing) && <button className="text-button" onClick={() => void openPairing()}>Get a new code</button>}
        </div>
      </div>
      <div className="actions"><Button focusTarget onClick={() => chooseInput('keyboard')}>Use keyboard</Button>
        <Button secondary onClick={leaveSetup}>Back to menu</Button></div>
    </Card>}

    {stage === 'consent' && <Card section="Human Sync · SmartSpectra" title="Let the world respond">
      {inputMode==='phone'&&<div className="connection" role="status"><i className={pairing==='connected'?'on':''} />{pairingText[pairing]}</div>}
      <p>Camera access is optional. Human Adaptive can increase traffic spacing when it receives a valid pulse trend.</p>
      <label className="setting-line">Driving profile <select value={settings.profile} onChange={event=>setSettings({...settings,profile:event.target.value as Profile})}>
        {Object.entries(profiles).map(([key,profile])=><option key={key} value={key}>{profile.title}</option>)}</select></label>
      {cameraRequest&&<details className="camera-disclosure"><summary>How camera data is handled</summary>
      {window.vyro?<p>The native edition measures on this computer. Presage checks the SDK key online.</p>:
        browserCanSense?<p>{captureEndpoint?.remote
          ?`Human Sync sends camera frames to ${captureEndpoint.url.host} for SmartSpectra processing. LiveSync previews locally.`
          :'Human Sync sends frames to the SmartSpectra service on this computer. LiveSync previews locally.'} Frames aren’t recorded.</p>:
        <p>This site offers local LiveSync preview. SmartSpectra measurements require a configured processing service or the native edition.</p>}
      <p className="sub">SDK telemetry is off. VYRO keeps session measurements in memory.</p>
      <p className="sub">Camera features are for entertainment. You can turn them off during the drive.</p>
      </details>}
      {cameraRequest==='sensing'&&(window.vyro||browserCanSense) && <label className="setting-line">Smile to mark the view <input type="checkbox" checked={expressions} onChange={event => setExpressions(event.target.checked)} /></label>}
      {cameraRequest==='sensing'&&(window.vyro||browserCanSense) && <label className="setting-line">Include supported waveforms <input type="checkbox" checked={faceWaves} onChange={event=>setFaceWaves(event.target.checked)}/></label>}
      {cameraRequest==='sensing'&&<label className="setting-line">Extended AfterDrive observations <input type="checkbox" checked={extended} onChange={event=>setExtended(event.target.checked)} /></label>}
      {cameraRequest==='sensing'&&extended&&<p className="sub">Requests heart-rate variability, abdominal motion, EDA Proxy, blink and talking detections. The recap holds summaries in memory and includes them in exports only if you opt in. Availability depends on SDK authorization and signal quality.</p>}
      {expressions && <p className="sub">A detected smile adds a scenic postcard marker to your journey.</p>}
      {cameraRequest&&devices.length>0&&<label className="setting-line">Preview camera <select value={device} onChange={event=>setDevice(event.target.value)}>
        <option value="">Default camera</option>{devices.filter(item=>item.deviceId).map((item,index)=><option key={item.deviceId} value={item.deviceId}>{item.label||`Camera ${index+1}`}</option>)}</select></label>}
      {cameraRequest&&<p className="sub">For best readings, use even front lighting or pick a phone camera connected via Windows Phone Link, Camo, Iriun, or DroidCam.</p>}
      {cameraRequest?<section aria-labelledby="camera-confirmation">
        <h3 id="camera-confirmation">Start your camera for this drive?</h3>
        <p className="sub">{cameraRequest==='preview'?'VYRO will show your camera preview on this device.':
          'SmartSpectra will process the camera feed for this drive. You can stop capture from LiveSync or the pause menu.'}</p>
        {remoteConsent&&<>
          <p className="sub">Your camera frames go to {captureEndpoint?.url.host} for SmartSpectra processing. VYRO does not record frames.</p>
          {requiresInvite&&<label className="setting-line">Pilot invitation <input type="password" autoComplete="off" maxLength={96}
            value={pilotInvite} onChange={event=>setPilotInvite(event.target.value)} /></label>}
          <p className="sub">The SDK may send derived measurements to Presage as described in its <a href="https://presagetech.com/legal/privacy-policy" target="_blank" rel="noreferrer">SDK privacy policy</a>.</p>
          <label className="setting-line"><span>I am 18 or older and consent to uploading camera frames to {captureEndpoint?.url.host}.</span>
            <input type="checkbox" checked={uploadConsent} onChange={event=>setUploadConsent(event.target.checked)} /></label>
        </>}
        <div className="actions">
          <button className="primary" disabled={Boolean(remoteConsent&&(!uploadConsent||(requiresInvite&&!/^[A-Za-z0-9_-]{32,96}$/.test(pilotInvite.trim()))))} onClick={()=>{
            const mode=cameraRequest;
            setCameraRequest(undefined);
            void enableCamera(mode);
          }}>Start camera</button>
          <button className="outline" data-stage-focus onClick={()=>{setCameraRequest(undefined);setUploadConsent(false);setPilotInvite('');}}>Cancel</button>
        </div>
      </section>:<div className="actions">
        <Button focusTarget onClick={() => setStage('tutorial')}>Drive camera-free</Button>
        <Button secondary onClick={()=>setCameraRequest('sensing')} disabled={!window.vyro&&!browserCanSense}>Allow camera</Button>
        <Button secondary onClick={()=>setCameraRequest('preview')} disabled={!navigator.mediaDevices?.getUserMedia}>Facecam only</Button>
        <Button secondary onClick={leaveSetup}>Back to menu</Button>
      </div>}
      {!cameraRequest&&!window.vyro&&!browserCanSense&&<p className="sub">Human Sync sensing is unavailable here. You can still drive or use a local facecam.</p>}
    </Card>}

    {stage === 'baseline' && <Card section="Human Sync · Stationary baseline" title="Find your rhythm">
      <p>Set the phone down, keep your face and upper chest in view, and breathe normally in even front lighting.</p>
      <p className="sub" data-testid="human-sync-state">{syncState}</p>
      <div className="sync-tracks">{(['pulse','breathing'] as const).map(kind=>{
        const track=readings.find(reading=>reading.kind===kind);
        return <div key={kind}><strong>{kind==='pulse'?'Pulse':'Breathing'}</strong><span data-testid={'sync-'+kind}>
          {track?.calibrated&&track.valid?'Baseline ready':track?.valid?`${track.baselineSamples} accepted readings`:
            track?.baselineSamples?`${track.baselineSamples} recent readings held · waiting for a fresh reading`:'Waiting for validated readings'}</span></div>;
      })}</div>
      <div className="meter" role="progressbar" aria-label="Baseline progress" aria-valuenow={Math.round(adaptive.current.baselineProgress * 100)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${adaptive.current.baselineProgress * 100}%` }} /></div>
      <p role="status">{model.progress >= 1 && sensing ? 'Baseline saved. Live readings may pause during the drive.' : cameraText}</p>
      {(qualityNote||metricQuality.current.pulse)&&<p className="sub">{qualityNote||(metricQuality.current.pulse==='Metric absent from SDK packet'?'SmartSpectra hasn’t sent a pulse sample yet.':metricQuality.current.pulse)}</p>}
      <div className="actions"><Button onClick={() => {if(adaptive.current.sealBaseline())setStage('tutorial');}} disabled={model.progress < 1 || !sensing}>Continue</Button>
        <Button secondary onClick={() => { stopCamera(); adaptive.current = new AdaptiveWorld(); setStage('tutorial'); }}>Continue camera-free</Button>
        {(window.vyro||syncLink==='disconnected'||devices.some(item=>item.deviceId))&&<Button secondary onClick={()=>{
          stopCamera();
          setCameraRequest('sensing');
          setStage('consent');
        }}>Camera setup</Button>}
      </div>
      {stream&&<p className="sub">Active camera · {stream.getVideoTracks()[0]?.label||'Browser default'}</p>}
    </Card>}

    {stage === 'tutorial' && <Card section={driveWorld.name} title={inputMode==='phone'?'Ready to drive':'Get rolling'}>
      {inputMode === 'keyboard' ? <p>Hold <kbd>W</kbd> to accelerate and <kbd>S</kbd> to brake. Steer with <kbd>A</kbd> and <kbd>D</kbd>. Arrow keys work too.</p> :
        <p role="status">{pairing==='connected'?'Phone controller connected.':'Waiting for your controller to reconnect.'}</p>}
      {inputMode==='keyboard'&&<p>Hold the brake at a standstill to reverse. Press <kbd>C</kbd> to change cameras or <kbd>Esc</kbd> to pause. <kbd>M</kbd> opens the map and activities.</p>}
      <div className="actions"><Button onClick={launch} disabled={inputMode === 'phone' && pairing !== 'connected'}>{inputMode==='phone'?'Start drive':'Enter '+driveWorld.name} <b aria-hidden="true">↗</b></Button>
        {inputMode === 'phone' && <Button secondary onClick={useKeyboard}>Use keyboard</Button>}
        <Button secondary onClick={leaveSetup}>Back to menu</Button></div>
    </Card>}

    {stage==='loading'&&<Card section={telemetry.vehicle.name+' · '+atmosphereNames[journeyAtmosphere]} title={'Entering '+driveWorld.name}>
      <progress value={setup.percent} max={100} aria-label="World preparation" />
      <p role="status">{setupError?'World preparation could not finish.':setup.label}</p>
      <p className="sub">{driveWorld.id==='neon'?'Open the map to set a destination or start an urban activity.':'Follow the coastline to reach Meridian Light, or turn inland for Juniper Café.'}</p>
      <div className="actions"><Button secondary onClick={()=>setStage('tutorial')}>Return to setup</Button></div>
    </Card>}

    {inCar && <div className={`cockpit cockpit-${telemetry.vehicle.id}`} aria-hidden="true" />}
    {stage === 'drive' && <>
      {assetFallback&&<div className="asset-notice" role="status"><span>Some visual assets were unavailable at launch.</span><button className="text-button" onClick={()=>setAssetFallback(false)}>Dismiss asset notice</button></div>}
      {cameraNotice&&<div className="asset-notice" role="status"><span>{cameraNotice}</span>
        {window.vyro&&<button className="text-button" onClick={()=>{setCameraNotice('');void enableCamera('sensing');}}>Retry camera</button>}
        <button className="text-button" onClick={()=>setCameraNotice('')}>Dismiss</button></div>}
      {performance.now()-smileAt.current<4000&&<div className="postcard-note" role="status">Scenic postcard marked</div>}
      {settings.hud&&<div className="route-hud"><span>{nearPlayAreaEdge(driveWorld.id,model.x,model.z)?'Approaching map edge':destination?.name??point?.name??region}</span>
        <span>{destination?`${Math.round(navigation?.distance??0)} M · ${direction}`:`${(distance/1000).toFixed(2)} KM · ${model.surface.toUpperCase()}`}</span></div>}
      {settings.hud&&<aside className="map-hud"><MapView x={model.x} z={model.z} yaw={model.yaw} goal={destination} world={driveWorld} />
        <button className="text-button" onClick={()=>{keys.current.clear();setMapOpen(true);setStage('pause');}}>Map <kbd>M</kbd></button></aside>}
      {(point||parking)&&<div className="place-hud"><span>{parking?.name??point?.name}</span>
        {pitReady&&<Button secondary onClick={enterPit}>Enter PitStop</Button>}
        {parkingGuide&&parking&&<div className="park-guide"><small>{
          parkingGuide.progress>=1?'Precision parking complete':!parkingGuide.centered?'Center the car between the white lines':
            !parkingGuide.aligned?'Straighten the car in the bay':!parkingGuide.stationary?'Brake to a stop':'Hold position'
        }</small><progress max={1} value={parkingGuide.progress} aria-label="Parking dwell" /></div>}</div>}
      {activity&&<div className="delivery-hud" role="status">{activity.result??(activity.kind==='taxi'
        ? (activity.index===0?'Taxi Service · Pick up at ':'Taxi Service · Drop off at ')+destination?.name+' · stop in the marked bay'
        : 'Traffic Flow · '+(activity.index+1)+'/'+activity.stops.length+' · pass below 54 km/h')}</div>}
      {!activity&&telemetry.delivery&&<div className="delivery-hud" role="status">
        {telemetry.delivery.result?`Delivery complete · ${telemetry.delivery.result.rating}/3 · ${telemetry.delivery.result.contacts} contacts`:
          `Delivery · ${telemetry.delivery.destination.name} · follow the route and park`}
      </div>}
      {lessonStep < 3 && <div className="driving-lesson" role="status">
        <span>Driving tutorial</span>
        {inputMode === 'phone' ? ['Hold Accelerate to get moving.', 'Turn the wheel slightly to steer.', 'Press Brake to slow down.'][lessonStep]
          : ['Hold W to get moving.', 'Tap A or D to steer.', 'Press S to slow down.'][lessonStep]}
        <button className="text-button" onClick={() => { lesson.current = 3; setLessonStep(3); }}>Dismiss</button>
      </div>}
      <div className={`drive-hud ${view==='cockpit'?'cabin-hud':'chase-hud'}`}>
        {settings.hud?<div className="drive-mode"><i className={model.signal ? 'on' : ''} /><div><strong>{model.signal?'Human Sync active':'Standard world'}</strong><small>{inputMode==='phone'?pairingText[pairing]:'Keyboard'} · {clock(model.seconds)}</small></div></div>:<div />}
        <div className="speed" aria-label="Speed"><strong>{Math.round(Math.abs(model.speed)*3.6).toString().padStart(2,'0')}</strong><small>KM/H</small></div>
        <div className="gear"><small>GEAR</small><strong>{model.gear||'R'}</strong></div>
      </div>
    </>}
    {diagnostics&&['drive','baseline','pit'].includes(stage)&&<aside className="diagnostics" aria-label="Developer diagnostics">
        <strong>Developer diagnostics · F3</strong>
        <output data-testid="perf">{perf.fps.toFixed(1)} FPS · {perf.frame.toFixed(1)} ms frame · {perf.draw.toFixed(1)} ms render submission · {perf.calls} calls · {perf.triangles} triangles</output>
        {inputMode==='phone'&&<output data-testid="controller-peer-rtt">Desktop ↔ phone RTT {link.current?.diagnostics.peerRttMs??'pending'} ms</output>}
        <span data-testid="render-resources" data-map={renderer.current?.metrics.mapId}
          data-geometries={renderer.current?.metrics.geometries} data-textures={renderer.current?.metrics.textures}
          data-tiles={renderer.current?.metrics.terrainTiles} data-atmosphere={renderer.current?.metrics.atmosphere} data-headlights={renderer.current?.metrics.headlights} />
        <span data-testid="vehicle-state" data-x={model.x} data-z={model.z} data-yaw={model.yaw} data-speed={model.speed}
          data-surface={model.surface} data-collisions={telemetry.collisions} data-impact={telemetry.lastImpact}
          data-lead-distance={telemetry.leadDistance} data-lead-speed={telemetry.leadSpeed}
          data-licensed-vehicles={renderer.current?.metrics.licensedVehicles??0}>
          {model.surface} · {Math.round(telemetry.rpm)} RPM · {telemetry.collisions} impacts
        </span>
        <span data-testid="sync-pipeline">SmartSpectra {syncLink} · Camera {capture} · {syncState} · SDK validation {validation??'pending'} · stable samples ≥55% · age ≤8 s</span>
        {Object.entries(metricQuality.current).map(([kind,note])=><span key={kind}>{kind} · {note}</span>)}
        {adaptive.current.acceptedPulse&&<span data-testid="accepted-pulse">Accepted pulse {adaptive.current.acceptedPulse.id} · {new Date(adaptive.current.acceptedPulse.sampledAt).toISOString()} sample · {new Date(adaptive.current.acceptedPulse.at).toISOString()} accepted</span>}
        {readings.map(reading=><span key={reading.kind}>{reading.kind} · {reading.source==='smartspectra-camera'?'SmartSpectra native camera':reading.source==='smartspectra-custom-input'?'SmartSpectra browser custom input':'unknown source'} ·
          {reading.sampledAt?new Date(reading.sampledAt).toLocaleTimeString():'no timestamp'} · {Number.isFinite(reading.ageMs)?Math.round(reading.ageMs)+' ms old':'sample unavailable'} ·
          {reading.valid?` ${reading.value.toFixed(1)} at ${Math.round(reading.confidence*100)}%`:' unavailable'} ·
          baseline {reading.baseline?.toFixed(1)??'pending'}{reading.valid&&reading.baseline!==undefined?` · Δ ${(reading.value-reading.baseline).toFixed(1)}`:''} ·
          update {reading.intervalMs===undefined?'pending':`${Math.round(reading.intervalMs)} ms`} · {reading.timestampBasis??'clock pending'}</span>)}
        <span data-testid="adaptation-decision">{adaptive.current.reason} · eligible driving time {clock(adaptive.current.activeSeconds)} · decision {adaptive.current.currentDecision?.id??'pending'}</span>
        <span data-testid="traffic-behavior">Following gap {telemetry.spacingGap.toFixed(2)} m · {settings.trafficProfile} · {telemetry.traffic.length} active / {telemetry.trafficTarget} target · {telemetry.trafficStats.nearby} nearby · {renderer.current?.metrics.trafficVisible??0} visible</span>
        <span data-testid="traffic-flow">Spawned {Math.round(60*(telemetry.trafficStats.spawned-telemetry.trafficStats.seeded)/Math.max(1,telemetry.seconds))}/min · retired {Math.round(60*telemetry.trafficStats.despawned/Math.max(1,telemetry.seconds))}/min · {telemetry.trafficStats.junctionPasses} junction crossings · {telemetry.trafficStats.waiting} waiting · longest {telemetry.trafficStats.longestWait.toFixed(1)} s · {telemetry.trafficStats.routeFailures} route failures</span>
        <span data-testid="traffic-encounters" data-count={telemetry.trafficStats.encounters} data-oncoming={telemetry.trafficStats.oncoming}
          data-ahead={telemetry.trafficStats.ahead}>{telemetry.trafficStats.encounters} encounters · {telemetry.trafficStats.oncoming} oncoming · {telemetry.trafficStats.ahead} ahead</span>
        {appliedSpacing&&<span data-testid="spacing-applied">Applied {appliedSpacing.before.toFixed(2)} → {appliedSpacing.after.toFixed(2)} m · policy target {appliedSpacing.target.toFixed(2)} m · {new Date(appliedSpacing.at).toISOString()} decision · {new Date(appliedSpacing.appliedAt).toISOString()} applied</span>}
        {observedSpacing?.effect&&<span data-testid="spacing-observed">Follower yielded at {observedSpacing.effect.gap.toFixed(1)} m · {new Date(observedSpacing.effect.at).toISOString()} · {observedSpacing.id}</span>}
        {link.current&&<span>Controller {link.current.diagnostics.messageHz} Hz · {link.current.diagnostics.gaps} skipped ·
          last input {link.current.diagnostics.inputAgeMs??'unavailable'} ms</span>}
        {benchmark&&<span role="status">{typeof benchmark.fps==='number'?`Sample complete · ${benchmark.fps.toFixed(1)} FPS`:String(benchmark.status)}</span>}
        {transport.current?.cameraCallbackFps!==undefined&&<span data-testid="camera-cadence">Camera mode {transport.current.cameraModeFps?.toFixed(1)??'unknown'} fps ·
          callbacks {transport.current.cameraCallbackFps.toFixed(1)} fps ·
          longest recent gap {Math.round(transport.current.cameraGapMs??0)} ms · {transport.current.browserSkipped??0} browser skips</span>}
        {transport.current&&<span data-testid="camera-transport">Browser ingest · {(transport.current.frames*1000/Math.max(1,transport.current.durationMs)).toFixed(1)} fps ·
          {transport.current.frames} received · {transport.current.forwarded} forwarded · {transport.current.rejected} rejected · {transport.current.dropped} SDK dropped ·
          {transport.current.meanIngestMs} ms mean</span>}
        <div className="diagnostics-actions"><button className="outline" onClick={measure}>Measure 20 seconds</button>
          <button className="outline" onClick={saveEvidence}>Save timing report</button></div>
      </aside>}

    {stage === 'pause' && <Card section={driveWorld.name} title="Drive paused">
      {pauseReason && <p role="status">{pauseReason}</p>}
      {inputMode === 'phone' && <p className="sub" role="status">{pairingText[pairing]}</p>}
      {inputMode==='phone'&&pairing!=='connected'&&<div className="actions">
        {pairing==='waiting'&&qr&&<img className="qr" src={qr} alt="New controller pairing QR code" />}
        <Button secondary onClick={()=>void openPairing('pause')}>Pair phone again</Button>
      </div>}
      <label className="setting-line">Driving profile <select value={settings.profile} onChange={event=>setSettings({...settings,profile:event.target.value as Profile})}>
        {Object.entries(profiles).map(([key,profile])=><option key={key} value={key}>{profile.title}</option>)}</select></label>
      {inputMode==='phone'&&<label className="setting-line">Phone menu controls <input type="checkbox" checked={phoneMenu} onChange={event=>{
        setPhoneMenu(event.target.checked);
        if(event.target.checked)document.querySelector<HTMLButtonElement>('.stage-pause .panel button:not(:disabled)')?.focus();
      }} /></label>}
      {inputMode==='phone'&&phoneMenu&&<p className="sub">Accelerate moves forward, Brake moves back, and Pause selects.</p>}
      {!mapOpen&&<div className="pause-lighting">
        <label className="setting-line">Atmosphere <select value={journeyAtmosphere} onChange={event=>setAtmosphere(driveWorld.id==='neon'?'neon':'aurelia',event.target.value as Atmosphere)}>
          {atmospheres.map(mode=><option key={mode} value={mode}>{atmosphereNames[mode]}</option>)}</select></label>
        <label className="setting-line">Headlights <select value={settings.lamps} onChange={event=>setSettings({...settings,lamps:event.target.value as typeof settings.lamps})}>
          <option value="auto">Auto</option><option value="on">On</option><option value="off">Off</option></select></label>
      </div>}
      {mapOpen&&<>
        <MapView x={model.x} z={model.z} yaw={model.yaw} goal={destination} world={driveWorld} expanded />
        <label className="setting-line">Destination <select value={goal?.id??''} disabled={activeActivity||activeDelivery} onChange={event=>setGoal(driveWorld.places.find(place=>place.id===event.target.value))}>
          <option value="">Free roam</option>{driveWorld.places.map(place=><option key={place.id} value={place.id}>{place.name}</option>)}</select></label>
        <div className="actions">
          {goal&&!activeActivity&&!activeDelivery&&<Button secondary onClick={()=>{
            telemetry.activities.current=undefined;telemetry.startDelivery(goal);resume();
          }}>Start delivery</Button>}
          {driveWorld.id==='neon'&&!activeActivity&&!activeDelivery&&<>
            {goal&&<Button secondary onClick={()=>{
              const pickup=driveWorld.places.filter(place=>place.id!==goal.id)
                .sort((a,b)=>Math.hypot(a.x-model.x,a.z-model.z)-Math.hypot(b.x-model.x,b.z-model.z))[0];
              telemetry.cancelDelivery();telemetry.activities.start('taxi',[pickup,goal],telemetry);resume();
            }}>Start Taxi Service</Button>}
            <Button secondary onClick={()=>{
              telemetry.cancelDelivery();telemetry.activities.start('flow',driveWorld.places.slice(1),telemetry);resume();
            }}>Start Traffic Flow</Button>
          </>}
          {activeActivity&&<Button secondary onClick={()=>{telemetry.activities.current=undefined;resume();}}>Cancel activity</Button>}
          {activeDelivery&&<Button secondary onClick={()=>{telemetry.cancelDelivery();resume();}}>Cancel delivery</Button>}
        </div>
      </>}
      <div className="actions"><Button onClick={resume} disabled={inputMode === 'phone' && pairing !== 'connected'}>Resume</Button>
        {inputMode === 'phone' && <Button secondary onClick={() => { useKeyboard(); setPauseReason('Keyboard selected.'); }}>Switch to keyboard</Button>}
        <Button secondary onClick={()=>setMapOpen(!mapOpen)}>{mapOpen?'Close map':'World map'}</Button>
        <Button secondary onClick={()=>{telemetry.resetVehicle();setStage('drive');}}>Reset vehicle</Button>
        <Button secondary onClick={enterPit}>{pitReady?'PitStop':'PitStop · roadside break'}</Button>
        {sensing && <Button secondary onClick={stopCamera}>Turn off camera</Button>}
        {!sensing && window.vyro && cameraNotice && <Button secondary onClick={()=>{setCameraNotice('');void enableCamera('sensing');}}>Retry camera</Button>}
        <Button secondary onClick={endDrive}>End drive</Button></div>
    </Card>}

    {stage === 'pit' && <Card section={point?.name??(driveWorld.name+' · Roadside break')} title="PitStop">
      <p>{point?.caption??'Take a moment off the controls and return when you’re ready.'}</p>
      <div className="pit-ambience" style={{ '--breath': `${breathing?clamp(60/breathing.value,2.5,9):7}s` } as React.CSSProperties} aria-hidden="true" />
      {breathing&&<p className="sub">Live breathing observation · {breathing.value.toFixed(1)} breaths/min</p>}
      <p className="pit-clock">{clock(pitTime)}</p>
      <div className="actions"><Button onClick={() => setStage('pause')}>Back to drive</Button><Button secondary onClick={endDrive}>End drive</Button></div>
    </Card>}

    {stage === 'after' && <Card section={summary?telemetry.vehicle.name+' · '+driveWorld.name:'Journey recap'} title="AfterDrive">
      {summary?<><div className="recap-grid"><div><dl className="stats">
        <div><dt>Distance</dt><dd>{(distance / 1000).toFixed(2)} km</dd></div>
        <div><dt>Top speed</dt><dd>{Math.round(telemetry.topSpeed * 3.6)} km/h</dd></div>
        <div><dt>Drive time</dt><dd>{clock(telemetry.seconds)}</dd></div>
        <div><dt>Average speed</dt><dd>{telemetry.seconds?Math.round(distance/telemetry.seconds*3.6):0} km/h</dd></div>
        <div><dt>Contacts</dt><dd>{telemetry.collisions}</dd></div>
        <div><dt>Locations found</dt><dd>{telemetry.discovered.size} / {driveWorld.places.length}</dd></div>
        <div><dt>Physical PitStops</dt><dd>{telemetry.pitVisits.size}</dd></div>
        <div><dt>Vehicle resets</dt><dd>{telemetry.resets}</dd></div>
        <div><dt>Roadside breaks</dt><dd>{telemetry.roadsideBreaks}</dd></div>
      </dl>
       {speedSamples.length>1&&<figure className="recap-speed">
          <figcaption>Speed over the drive <strong>{Math.round(speedCeiling)} km/h peak sampled</strong></figcaption>
          <svg viewBox="0 0 100 42" preserveAspectRatio="none" role="img" aria-label="Sampled speed across the journey">
            <polyline points={speedPath} fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke" />
          </svg>
        </figure>}
        </div><div className="recap-places">
          <MapView x={model.x} z={model.z} yaw={model.yaw} world={driveWorld} discoveries={telemetry.discovered} expanded />
          <h2>Discovered locations</h2>
          {locations.length?<ul>{locations.map(place=><li key={place.id}>{place.name}</li>)}</ul>:<p>No landmarks reached.</p>}
          <h2>Activity achievements</h2>
          {achievements.length?<ul>{achievements.map((reward,index)=><li key={index}>
            {{taxi:'Taxi fare',flow:'Traffic Flow',delivery:'Delivery',parking:'Precision parking',exploration:'Exploration'}[reward.kind]} <span>+{reward.credit} CR</span>
          </li>)}</ul>:<p>Free roam</p>}
        </div></div>
      {adaptive.current.observedSeconds>0&&<p className="sub">Fresh post-baseline pulse eligible for traffic adaptation during {clock(adaptive.current.activeSeconds)} of driving.</p>}
      {telemetry.spacingEvents>0&&<p className="sub">Human Sync changed NPC following behavior {telemetry.spacingEvents} {telemetry.spacingEvents===1?'time':'times'}.</p>}
      {!!telemetry.events.length&&<details><summary>Journey events</summary><ul>{telemetry.events.map((event,i)=><li key={i}>{event}</li>)}</ul></details>}
      {(adaptive.current.observedSeconds>0||recapObservations.length>0||extendedRequested.current)&&<section aria-labelledby="recap-human-sync">
        <h2 id="recap-human-sync">Human Sync</h2>
        <div className="sync-tracks">{(['pulse','breathing'] as const).map(kind=>{
          const reading=recapObservations.find(item=>item.kind===kind);
          const unit=kind==='pulse'?'BPM':'breaths/min';
          return <div key={kind}>
            <strong>{kind==='pulse'?'Pulse':'Breathing'}</strong>
            {reading?<><span>Observed {reading.low.toFixed(1)}–{reading.high.toFixed(1)} {unit}</span>
              <span>{reading.baseline===undefined?`${reading.count} validated readings`:`Baseline ${reading.baseline.toFixed(1)} ${unit}`}</span></>:
              <span>No validated readings this session</span>}
          </div>;
        })}</div>
        {extendedRequested.current&&(Object.keys(extra.current).length>0?<div className="sync-tracks">
          {([['rmssd','HRV · RMSSD','ms'],['sdnn','HRV · SDNN','ms'],['abdomen','Abdominal breathing motion','relative units'],['eda','EDA Proxy','relative units'],['blink','Blink detections',''],['talking','Talking detections','']] as const)
            .filter(([kind])=>Boolean(extra.current[kind]))
            .map(([kind,label,unit])=>{
              const reading=extra.current[kind]!;
              return <div key={kind}><strong>{label}</strong><span>{!unit?reading.total+' detected onsets':reading.low.toFixed(2)+'–'+reading.high.toFixed(2)+' '+unit}</span></div>;
            })}
        </div>:<p className="sub">No extended observations validated this session. Longer steady face-and-chest framing is needed for extended metrics.</p>)}
        {(recapObservations.length>0||Object.keys(extra.current).length>0)&&<label className="setting-line">Include observations in export <input type="checkbox" checked={shareTrends} onChange={event=>setShareTrends(event.target.checked)} /></label>}
      </section>}
      <p className="sub">{adaptive.current.observedSeconds>0?`Fresh measurements for ${clock(adaptive.current.presentSeconds)} of ${clock(adaptive.current.observedSeconds)} with Human Sync running · ${adaptive.current.interruptions} interruptions`:'No camera measurements this drive.'}</p>
      </>:<p>Finish a drive to review your journey.</p>}
      <div className="actions"><Button onClick={newDrive} disabled={!graphics}>Another drive</Button>
        <Button secondary onClick={()=>{inspectVehicle(selected);navigate('garage');}}>Return to garage</Button>
        {summary&&<Button secondary onClick={exportSummary}>Export summary</Button>}
        {summary&&<Button secondary onClick={clearSummary}>Delete session</Button>}</div>
    </Card>}
    <LiveSync stream={stream} active={sensing} processing={processing} view={()=>adaptive.current}
      trace={()=>Array.from(waveforms.current.values())} stop={stopCamera} observedSpacing={recentSpacing}
      hint={processing&&validation!==undefined&&validation!==0?cameraText:undefined} />
  </main>;
}

createRoot(document.getElementById('root')!).render(<Desktop />);
