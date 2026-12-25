'use strict';
const { randomUUID } = require('node:crypto');

// The Node binding decodes protobuf int64 timestamps as either numbers or Longs.
function timestampMillis(value, now) {
  const microseconds = Number(value);
  if (!Number.isSafeInteger(microseconds) || microseconds <= 0) return undefined;
  const timestamp = microseconds / 1000;
  return now - timestamp > 8000 || timestamp - now > 1000 ? undefined : timestamp;
}

function createAdapter({ decodeMetrics, codes, processing, happy, expressions, extended=false, waves=true, report, clock = Date.now, source = 'smartspectra-camera' }) {
  const sent = new Map();
  const invalidated = new Map();
  const seenMetrics = new Set();
  const session = randomUUID();
  let sequence = 0;
  let validation;
  let phase;
  let smile = false;
  let expressionTimestamp = 0;
  const issues = new Map();
  let decodeFailed = false;
  let lastWave = 0;
  const observationTimes = new Map();
  const detectionStates = new Map();

  function resolveTimestamp(value, packetTimestamp, now) {
    const raw = Number(value), packet = Number(packetTimestamp);
    if (!Number.isSafeInteger(raw) || raw < 0) return undefined;
    if (raw >= 1e15) {
      const absolute = timestampMillis(raw,now);
      return absolute === undefined ? undefined : {time:absolute,basis:'sdk-epoch'};
    }
    if (Number.isSafeInteger(packet) && packet >= raw && packet < 1e15) {
      const age=(packet-raw)/1000;
      return age<=8000?{time:now-age,basis:'sdk-packet-relative'}:undefined;
    }
    return undefined;
  }

  function clockIssue(value, packetTimestamp, now) {
    const sample=Number(value), packet=Number(packetTimestamp);
    if(!Number.isSafeInteger(sample)||sample<0)return 'SDK sample timestamp is missing or invalid';
    if(sample>=1e15){
      const age=(now-sample/1000)/1000;
      return age<0?'SDK epoch timestamp is beyond the future allowance':
        `SDK epoch sample is ${Math.round(age)} s old (8 s limit)`;
    }
    if(!Number.isSafeInteger(packet)||packet>=1e15)return 'SDK sample and packet use different or unavailable clock domains';
    if(sample>packet)return 'SDK relative timestamp is ahead of its packet clock';
    return `SDK packet-relative sample is ${Math.round((packet-sample)/1e6)} s old (8 s limit)`;
  }

  function updateProcessing(code) {
    if (phase === code) return;
    phase = code;
    if (code === processing.kRunning) report({ type: 'capture', phase: 'running' });
  }

  function updateValidation(code, _timestamp, hint) {
    if (validation === code) return;
    validation = code;
    const partial=code===codes.kChestNotVisible;
    const valid = code === codes.kOk||partial;
    const subject=code===codes.kMultipleFacesFound?'multiple':code===codes.kNoFaceFound?'missing':undefined;
    if (!valid) {
      smile = false;
      if (subject === 'missing' || subject === 'multiple') detectionStates.clear();
    }
    report({ type: 'status', valid, code, subject, blocked:partial?'breathing':undefined, text: subject==='multiple'?'Keep only one person in view.':
      subject==='missing'?'Move into view and face the camera.':code===codes.kOk ? 'Camera aligned. Waiting for steady readings.' :
      typeof hint === 'string' && hint.trim() ? hint.slice(0,160) : 'Center your face and adjust the lighting.' });
  }

  function readSignal(kind, point, now, packetTimestamp) {
    const issue=(text,invalidate=false)=>{
      const last=issues.get(kind);
      if(last?.text===text&&!invalidate)return;
      issues.set(kind,{text});
      report({type:'metric-quality',kind,text,invalidate});
    };
    if(!point){
      if(!seenMetrics.has(kind))issue('Metric absent from SDK packet');
      return;
    }
    seenMetrics.add(kind);
    const raw=Number(point.timestamp);
    const previous = sent.get(kind);
    if(raw<=Math.max(previous??-Infinity,invalidated.get(kind)??-Infinity))return;
    const when = resolveTimestamp(point.timestamp,packetTimestamp,now);
    if (when === undefined) {
      return issue(clockIssue(point.timestamp,packetTimestamp,now));
    }
    if (point.stable !== true || !Number.isFinite(point.value) || point.value <= 0 ||
        !Number.isFinite(point.confidence) || point.confidence < 55 || point.confidence > 100) {
      const invalidation=previous!==undefined;
      if(invalidation)invalidated.set(kind,raw);
      return issue('Sample quality below policy or invalid',invalidation);
    }
    sent.set(kind,raw);
    issues.delete(kind);
    report({ type: 'signal', signal: {
      id: `${session}:${++sequence}`, kind, value: point.value, confidence: point.confidence / 100, stable: true,
      source, sampledAt:when.time, timestampBasis:when.basis,
      intervalMs: previous === undefined ? undefined : (raw-previous)/1000,
    } });
  }

  function metrics(buffer,packetTimestamp) {
    const partial=validation===codes.kChestNotVisible;
    if (validation !== codes.kOk&&!partial) return;
    const now = clock();
    let value;
    try { value = decodeMetrics(buffer); }
    catch {
      if (!decodeFailed) report({ type: 'quality', text: 'Unreadable SDK payload.' });
      decodeFailed = true;
      return;
    }
    decodeFailed=false;
    readSignal('pulse',value?.cardio?.pulseRate?.at(-1),now,packetTimestamp);
    if(!partial)readSignal('breathing',value?.breathing?.rate?.at(-1),now,packetTimestamp);
    if (waves && now-lastWave>=220) {
      lastWave=now;
      for (const [kind,series] of [['pulse',value?.cardio?.arterialPressureTrace],['breathing',value?.breathing?.upperTrace]]) {
        if(partial&&kind==='breathing')continue;
        const tail=series?.slice(-96).filter(sample=>sample.stable===true&&Number.isFinite(sample.value)&&
          (sample.confidence===undefined||sample.confidence>=55));
        if(!tail||tail.length<3)continue;
        const time=resolveTimestamp(tail.at(-1).timestamp,packetTimestamp,now);
        if(time&&now-time.time<=2500)report({type:'wave',trace:{kind,at:time.time,points:tail.filter((_,index)=>index%2===0).map(sample=>sample.value)}});
      }
    }
    if(extended){
      const observe=(kind,sample,measurement)=>{
        if(!sample?.stable||!Number.isFinite(measurement))return;
        const time=resolveTimestamp(sample.timestamp,packetTimestamp,now)?.time;
        if(time===undefined||time<=(observationTimes.get(kind)??0))return;
        observationTimes.set(kind,time);
        const eventCount=kind==='blink'||kind==='talking';
        if(eventCount){
          const active=measurement===1;
          const previous=detectionStates.get(kind);
          detectionStates.set(kind,active);
          measurement=active&&previous!==true?1:0;
        }
        report({type:'observation',kind,value:measurement});
      };
      for(const hrv of value?.cardio?.hrv??[]){
        if(hrv?.confidence>=50&&hrv.confidence<=100){
          if(hrv.rmssd>0)observe('rmssd',hrv,hrv.rmssd);
          if(hrv.sdnn>0)observe('sdnn',hrv,hrv.sdnn);
        }
      }
      if(!partial){
        for(const abdomen of value?.breathing?.lowerTrace??[]){
          observe('abdomen',abdomen,abdomen?.value);
        }
      }
      for(const eda of value?.eda?.trace??[]){
        observe('eda',eda,eda?.value);
      }
      for(const [kind,series] of [['blink',value?.face?.blinking],['talking',value?.face?.talking]]){
        for(const sample of series??[]){
          if(typeof sample.detected==='boolean')observe(kind,sample,Number(sample.detected));
        }
      }
    }
    if (!expressions) return;
    const face = value?.face?.expression?.at(-1);
    if (!face?.stable) return;
    if (!resolveTimestamp(face.timestamp,packetTimestamp,now) || Number(face.timestamp)<=expressionTimestamp) return;
    expressionTimestamp = Number(face.timestamp);
    const score = face.scores?.find(entry => entry.type === happy)?.confidence;
    if (score >= 78 && score <= 100 && !smile) {
      smile = true;
      report({ type:'smile' });
    } else if (score === undefined || score < 50) smile = false;
  }

  return { updateProcessing, updateValidation, metrics };
}
module.exports = { createAdapter, timestampMillis };
