import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { clamp, neutral, steeringFromTilt, tokenPattern, type ControlFrame } from '../../../packages/protocol.ts';
import { wire } from './link.ts';
import './style.css';

type Credentials = { id: string; secret: string };
type OrientationWithPermission = typeof DeviceOrientationEvent & { requestPermission?: () => Promise<string> };

const controllerStorage='vyro-controller';
function forgetPairing(){
  try{sessionStorage.removeItem(controllerStorage);}catch{/* Pairing can still run in this tab. */}
}
function savePairing(key:Credentials){
  try{sessionStorage.setItem(controllerStorage,JSON.stringify(key));}catch{/* Pairing can still run in this tab. */}
}
function credentials(): Credentials | undefined {
  const fragment = new URLSearchParams(location.hash.slice(1));
  if (location.hash) {
    history.replaceState(null, '', location.pathname);
    forgetPairing();
    const id = fragment.get('id');
    const secret = fragment.get('pair');
    if (id && secret && tokenPattern.test(id) && tokenPattern.test(secret)) return { id, secret };
    return;
  }
  try {
    const remembered = JSON.parse(sessionStorage.getItem(controllerStorage) ?? 'null');
    if (remembered && tokenPattern.test(remembered.id) && tokenPattern.test(remembered.secret)) return remembered;
  } catch { /* A fresh pairing is available from the desktop. */ }
}
const initial = credentials();

function Controller() {
  const [status, setStatus] = useState(initial ? 'Connecting' : 'Scan a pairing code');
  const [latency, setLatency] = useState<number>();
  const [variation,setVariation]=useState(0);
  const [sensor,setSensor]=useState({trusted:false,hz:0});
  const [portrait,setPortrait] = useState(()=>matchMedia('(orientation: portrait)').matches);
  const [mode, setMode] = useState<'touch' | 'motion'>('touch');
  const [feedback, setFeedback] = useState('');
  const [sensitivity, setSensitivity] = useState(1);
  const [deadZone, setDeadZone] = useState(0.09);
  const [steer, setSteer] = useState(0);
  const [showSettings, setShowSettings] = useState(false);
  const [pedals, setPedals] = useState({ throttle: false, brake: false });
  const controls = useRef({ ...neutral, pause:false, camera:false, handbrake:false });
  const settings = useRef({ sensitivity, deadZone, mode });
  settings.current = { sensitivity, deadZone, mode };
  const tilt = useRef<{ value?: number; center?: number; at: number }>({ at: 0 });
  const steering = useRef(0);
  const touch = useRef<number | null>(null);
  const retryLink = useRef<() => void>(() => {});

  useEffect(() => {
    const portraitLayout=matchMedia('(orientation: portrait)');
    let socket: WebSocket | undefined;
    let retry = 0;
    let ready = false;
    let driving=false;
    let active = true;
    let pendingPing = 0;
    let openedAt = 0;
    let lastRtt:number|undefined, jitter=0, sensorCount=0, sensorWindow=performance.now();
    let sequence = 0;
    let retries = 0;
    let key = initial;
    const reset = () => {
      Object.assign(controls.current, neutral, {pause:false,camera:false,handbrake:false});
      steering.current = 0;
      touch.current = null;
      setPedals({ throttle: false, brake: false });
    };
    function open() {
      if (!key || !active) return;
      clearTimeout(retry);
      openedAt=performance.now();
      pendingPing=0;
      socket = wire(location.origin);
      socket.onopen = () => socket?.send(JSON.stringify({ type: 'auth', role: 'controller', ...key }));
      socket.onmessage = event => {
        let data;
        try{data=JSON.parse(event.data);}catch{return;}
        if(!data||typeof data!=='object')return;
        if (data.type === 'peer-probe' && ready && !document.hidden) {
          socket?.send(JSON.stringify({type:'peer-probe-reply',sequence:data.sequence}));
          return;
        }
        if (data.type === 'ready') {
          ready = true;
          retries = 0;
          if (key && typeof data.secret === 'string' && tokenPattern.test(data.secret)) {
            key = { id: key.id, secret: data.secret };
            savePairing(key);
          }
        }
        if(data.type==='ready'||data.type==='peer'){
          driving=data.connected===true;
          if(!driving)reset();
          setStatus(driving?'Connected':'Waiting for desktop');
        }
        if (data.type === 'pong' && pendingPing) {
          const rtt=performance.now()-pendingPing;
          if(lastRtt!==undefined)jitter+=(Math.abs(rtt-lastRtt)-jitter)*.3;
          lastRtt=rtt;
          setLatency(Math.round(rtt));
          setVariation(Math.round(jitter));
          pendingPing = 0;
        }
      };
      socket.onclose = event => {
        ready = false;
        driving=false;
        reset();
        if (!active) return;
        setLatency(undefined);
        if (event.code === 4004 || (event.code === 4001 && retries >= 4)) {
          key=undefined;
          forgetPairing();
          setStatus('Pairing ended. Scan a new code.');
          return;
        }
        retries++;
        setStatus('Reconnecting');
        retry = window.setTimeout(open, Math.min(1000 + retries * 400, 4000));
      };
    }
    function retryNow() {
      if(!key||driving||!active)return;
      clearTimeout(retry);
      if(socket?.readyState===WebSocket.CLOSING)return;
      if(socket&&socket.readyState!==WebSocket.CLOSED){
        socket.onclose=null;
        socket.onmessage=null;
        socket.onopen=null;
        socket.close();
      }
      ready=false;
      reset();
      setStatus('Reconnecting');
      open();
    }
    retryLink.current=retryNow;
    const restore=()=>{if(!document.hidden&&socket?.readyState===WebSocket.CLOSED)retryNow();};
    window.addEventListener('online',restore);
    document.addEventListener('visibilitychange',restore);
    if (initial) open();
    const update = () => {
      const current = settings.current;
      if (current.mode === 'motion') {
        const { value, center, at } = tilt.current;
        controls.current.steering = value === undefined || center === undefined || performance.now() - at > 400
          ? 0 : steeringFromTilt(value, center, current.sensitivity, current.deadZone);
      }
      steering.current += (controls.current.steering - steering.current) * 0.37;
      setSteer(steering.current);
      if (document.hidden || portraitLayout.matches || !ready || !driving || socket?.readyState !== WebSocket.OPEN || socket.bufferedAmount > 3000) return;
      const frame: ControlFrame = { type: 'input', ...controls.current, steering: steering.current,
        sequence: sequence++, timestamp: Math.floor(performance.timeOrigin + performance.now()) };
      socket.send(JSON.stringify(frame));
      controls.current.pause = false;
      controls.current.camera = false;
    };
    const timer = window.setInterval(update, 32);
    const ping = window.setInterval(() => {
      if ((!ready && performance.now()-openedAt>6500) || (pendingPing && performance.now()-pendingPing>5200)){
        if(socket&&socket.readyState<WebSocket.CLOSING)socket.close();
        return;
      }
      if (ready && !pendingPing && socket?.readyState === WebSocket.OPEN) {
        pendingPing = performance.now();
        socket.send('{"type":"ping"}');
      }
    }, 1400);
    const orientation = (event: DeviceOrientationEvent) => {
      if (settings.current.mode !== 'motion' || event.beta === null || event.gamma === null ||
          !Number.isFinite(event.beta)||!Number.isFinite(event.gamma)) return;
      sensorCount++;
      const time=performance.now();
      if(time-sensorWindow>1000){
        setSensor({trusted:event.isTrusted,hz:Math.round(sensorCount*1000/(time-sensorWindow))});
        sensorCount=0;
        sensorWindow=time;
      }
      const angle = screen.orientation?.angle ?? (window as Window & { orientation?: number }).orientation ?? 0;
      const gravityX = Math.sin(event.gamma * Math.PI / 180) * Math.cos(event.beta * Math.PI / 180);
      const gravityY = Math.sin(event.beta * Math.PI / 180);
      tilt.current.value = Math.atan2(gravityX, gravityY) * 180 / Math.PI - angle;
      tilt.current.at = performance.now();
      if (settings.current.mode === 'motion' && tilt.current.center === undefined) tilt.current.center = tilt.current.value;
    };
    const rotate = () => {
      reset();
      setSensor({trusted:false,hz:0});
      tilt.current = { at: 0 };
      setMode('touch');
      setFeedback('Orientation changed. Re-enable tilt to calibrate.');
    };
    const resizeLayout=()=>{
      setPortrait(portraitLayout.matches);
      reset();
    };
    portraitLayout.addEventListener('change',resizeLayout);
    window.addEventListener('deviceorientation', orientation);
    screen.orientation?.addEventListener('change', rotate);
    window.addEventListener('orientationchange', rotate);
    window.addEventListener('blur', reset);
    document.addEventListener('visibilitychange', reset);
    return () => {
      active = false;
      window.removeEventListener('online',restore);
      document.removeEventListener('visibilitychange',restore);
      clearTimeout(retry);
      clearInterval(timer);
      clearInterval(ping);
      socket?.close();
      screen.orientation?.removeEventListener('change', rotate);
      window.removeEventListener('orientationchange', rotate);
      portraitLayout.removeEventListener('change',resizeLayout);
      window.removeEventListener('deviceorientation', orientation);
      window.removeEventListener('blur', reset);
      document.removeEventListener('visibilitychange', reset);
    };
  }, []);

  async function enableTilt() {
    if (!window.isSecureContext || !window.DeviceOrientationEvent) {
      setFeedback('Motion needs a secure connection and a supported device. Touch steering is ready.');
      return;
    }
    try {
      const source = window.DeviceOrientationEvent as OrientationWithPermission;
      if (source.requestPermission && await source.requestPermission() !== 'granted') throw new Error('Permission');
      controls.current.steering = 0;
      tilt.current = { at: performance.now() };
      setMode('motion');
      setFeedback('Hold the phone horizontally like a wheel. Center it and tap Recalibrate.');
      window.setTimeout(() => {
        if (settings.current.mode === 'motion' && performance.now() - tilt.current.at > 1200) {
          setMode('touch');
          setFeedback('Motion readings are unavailable. Touch steering is ready.');
        }
      }, 1500);
    } catch {
      setMode('touch');
      setFeedback('Motion permission is unavailable. Touch steering is ready.');
    }
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    if (touch.current !== event.pointerId) return;
    const rect = event.currentTarget.getBoundingClientRect();
    controls.current.steering = clamp((event.clientX - rect.left - rect.width / 2) / (rect.width * 0.38), -1, 1);
  }

  function pedal(key: 'throttle' | 'brake', value: boolean) {
    controls.current[key] = value ? 1 : 0;
    setPedals(current => ({ ...current, [key]: value }));
  }

  const connected=status==='Connected';
  return <main className="controller" data-steering={mode} data-layout={portrait?'portrait':'landscape'}
    onContextMenu={event=>event.preventDefault()} onDragStart={event=>event.preventDefault()}>
    <header className="controller-header">
      <div className="connection" role="status"><i className={status === 'Connected' ? 'on' : ''} />{status}{latency !== undefined && <span>{latency} ms relay RTT</span>}</div>
      {initial&&!connected&&!status.startsWith('Pairing ended')&&<button className="outline" onClick={()=>retryLink.current()}>Retry connection</button>}
    </header>
    {!connected&&<p className="controller-link-note">
      {status.startsWith('Pairing ended')?'Scan a new code from the paused game.':initial?'Keep this page open to reconnect. Start a new pairing from VYRO if the session has ended.':'Open VYRO on your computer and scan the code from Choose your wheel to enable the pedals.'}
    </p>}
    {portrait&&<section className="rotate-controller" aria-labelledby="rotate-controller-title">
      <span aria-hidden="true">↻</span>
      <h1 id="rotate-controller-title">Rotate to landscape</h1>
      <p>Turn your phone sideways to unlock the wheel and pedals. If rotation is locked, unlock it first.</p>
    </section>}
    <div className="controller-main" inert={portrait}>
      <div className="wheel-panel">
        <div className="eyebrow">{mode === 'touch' ? 'Touch steering' : 'Motion steering'}</div>
        {mode==='motion'&&<div className="tilt-gauge" aria-label="Live tilt steering indicator">
          <span>LEFT</span><div className="tilt-track"><i style={{left:`${50+steer*43}%`}} /></div><span>RIGHT</span>
        </div>}
        <div className="touch-pad" role={mode==='touch'?'slider':'img'} aria-label={mode==='touch'?'Touch steering area':'Tilt steering wheel'} tabIndex={mode==='touch'?0:-1}
          aria-valuemin={mode==='touch'?-100:undefined} aria-valuemax={mode==='touch'?100:undefined} aria-valuenow={mode==='touch'?Math.round(steer*100):undefined}
          aria-valuetext={Math.abs(steer)<.015?'Centered':Math.round(Math.abs(steer)*100)+'% '+(steer<0?'left':'right')}
          onKeyDown={event=>{
            if(mode!=='touch'||!['ArrowLeft','ArrowRight','Home','End','ArrowUp','ArrowDown'].includes(event.key))return;
            event.preventDefault();
            const {steering:value}=controls.current;
            controls.current.steering=event.key==='Home'?-1:event.key==='End'?1:
              clamp(value+(event.key==='ArrowLeft'||event.key==='ArrowDown'?-.16:.16),-1,1);
          }} onKeyUp={event=>{
            if(['ArrowLeft','ArrowRight','Home','End','ArrowUp','ArrowDown'].includes(event.key))controls.current.steering=0;
          }} onBlur={()=>{controls.current.steering=0;}} onPointerDown={event => {
          if (mode !== 'touch' || touch.current !== null) return;
          touch.current = event.pointerId;
          event.currentTarget.setPointerCapture(event.pointerId);
          move(event);
        }} onPointerMove={move} onLostPointerCapture={event => {
          if (touch.current !== event.pointerId) return;
          touch.current = null;
          controls.current.steering = 0;
        }}>
          <span>‹</span><div className="virtual-wheel" aria-hidden="true" style={{ transform: `rotate(${steer * 104}deg)` }}><i /><b /></div><span>›</span>
        </div>
        <div className="controller-actions" aria-label="Driving controls">
      <button className="outline" aria-label="Pause / Resume" disabled={!connected} onClick={() => { controls.current.pause = true; }}><span aria-hidden="true">Ⅱ</span> Pause</button>
        <button className="outline" disabled={status!=='Connected'} onClick={()=>{controls.current.camera=true;}} aria-label="Change camera"><span aria-hidden="true">◉</span> Camera</button>
        <button className="outline" disabled={status!=='Connected'}
          onPointerDown={event=>{event.currentTarget.setPointerCapture(event.pointerId);controls.current.handbrake=true;}}
          onPointerUp={()=>{controls.current.handbrake=false;}} onPointerCancel={()=>{controls.current.handbrake=false;}}
          onLostPointerCapture={()=>{controls.current.handbrake=false;}}
          onKeyDown={event=>{if(event.code==='Space'||event.code==='Enter'){event.preventDefault();controls.current.handbrake=true;}}}
          onKeyUp={event=>{if(event.code==='Space'||event.code==='Enter'){event.preventDefault();controls.current.handbrake=false;}}} onBlur={()=>{controls.current.handbrake=false;}}>Handbrake</button>
        </div>
        <div className="controller-tools">
          <div className="steering-modes" role="group" aria-label="Steering mode">
            <button className="outline" aria-label="Use touch" aria-pressed={mode==='touch'} onClick={()=>{
              setMode('touch');
              setFeedback('');
              controls.current.steering=0;
            }}>Touch</button>
            <button className="outline" aria-label="Enable tilt" aria-pressed={mode==='motion'} onClick={()=>{
              if(mode!=='motion')void enableTilt();
            }}>Tilt</button>
          </div>
          {mode === 'motion' && <button className="outline" onClick={() => {
            tilt.current.center = tilt.current.value;
            setFeedback('Steering centered.');
          }}>Recalibrate</button>}
          <button className="outline" onClick={() => setShowSettings(!showSettings)} aria-expanded={showSettings}>Settings</button>
        </div>
      </div>
      <div className="pedals">
        <button className={'pedal brake' + (pedals.brake ? ' held' : '')} aria-pressed={pedals.brake} disabled={!connected} onPointerDown={event => {
          event.currentTarget.setPointerCapture(event.pointerId);
          pedal('brake', true);
        }} onLostPointerCapture={() => pedal('brake', false)} onKeyDown={event => {
          if(event.key===' '||event.key==='Enter'){event.preventDefault();if(!event.repeat)pedal('brake',true);}
        }} onKeyUp={event=>{if(event.key===' '||event.key==='Enter'){event.preventDefault();pedal('brake',false);}}} onBlur={() => pedal('brake', false)} aria-label="Brake"><i className="pedal-tread" aria-hidden="true" /><span>Brake</span><small>Hold at stop to reverse</small></button>
        <button className={'pedal accelerate' + (pedals.throttle ? ' held' : '')} aria-pressed={pedals.throttle} disabled={!connected} onPointerDown={event => {
          event.currentTarget.setPointerCapture(event.pointerId);
          pedal('throttle', true);
        }} onLostPointerCapture={() => pedal('throttle', false)} onKeyDown={event => {
          if(event.key===' '||event.key==='Enter'){event.preventDefault();if(!event.repeat)pedal('throttle',true);}
        }} onKeyUp={event=>{if(event.key===' '||event.key==='Enter'){event.preventDefault();pedal('throttle',false);}}} onBlur={() => pedal('throttle', false)} aria-label="Accelerate"><i className="pedal-tread" aria-hidden="true" /><span>Accelerate</span><small>Press and hold</small></button>
      </div>
    </div>
    <footer className="controller-footer"><p aria-live="polite">{feedback || 'Hold horizontally for the best grip.'}</p>
    </footer>
    {showSettings && !portrait && <section className="controller-options">
      <p className="controller-checks">Link variation {latency===undefined?'—':`${variation} ms`} · {sensor.hz? `${sensor.hz} Hz · ${sensor.trusted?'device events':'simulated events'}`:'sensor cadence pending'}</p>
      <label>Sensitivity <input type="range" min="0.5" max="2" step="0.05" value={sensitivity} onChange={e => setSensitivity(+e.target.value)} /></label>
      <label>Dead zone <input type="range" min="0" max="0.3" step="0.01" value={deadZone} onChange={e => setDeadZone(+e.target.value)} /></label>
    </section>}
  </main>;
}
createRoot(document.getElementById('root')!).render(<Controller />);
