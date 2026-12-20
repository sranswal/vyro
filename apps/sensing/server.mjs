import { loopbackFrameWindow } from '../../packages/protocol.ts';
import { createServer } from 'node:http';
import { fork } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WebSocketServer,WebSocket } from 'ws';

const port=Number(process.env.VYRO_SENSING_PORT||4328);
const site=new URL(process.env.VYRO_WEB_ORIGIN||'http://127.0.0.1:4318');
const local=['127.0.0.1','localhost'].includes(site.hostname);
const publicAdmission=!local&&process.env.VYRO_SENSING_PUBLIC==='1';
const invitation=process.env.VYRO_SENSING_INVITE;
const digest=text=>createHash('sha256').update(text).digest();
if(site.pathname!=='/'||site.username||site.password||site.hash||site.search||
    (local?!['http:','https:'].includes(site.protocol):site.protocol!=='https:'||(!publicAdmission&&!/^[A-Za-z0-9_-]{32,96}$/.test(invitation??''))))
  throw Error('Sensing needs a loopback origin or one HTTPS frontend with a private pilot invite.');
const inviteDigest=local||publicAdmission?undefined:digest(invitation);
const keyFile=process.env.VYRO_SDK_KEY_FILE;
let key;
try{key=(keyFile?readFileSync(keyFile,'utf8'):process.env.SMARTSPECTRA_API_KEY)?.trim();}
catch{throw Error('The SmartSpectra credential file is unreadable.');}
if(!key)throw Error('Configure the SmartSpectra credential for the processing service.');
const rgbaLength=640*480*4+8;
const jpegLimit=150*1024;
const sockets=new WebSocketServer({noServer:true,maxPayload:local?rgbaLength:jpegLimit,perMessageDeflate:false});
let reservation,worker,draining=false;
const attempts=[];
const server=createServer((req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if(req.method==='GET'&&req.url==='/healthz')return void res.writeHead(draining?503:204).end();
  if(draining)return void res.writeHead(503).end();
  if(req.headers.origin!==site.origin||req.url!=='/consent')return void res.writeHead(403).end();
  res.setHeader('Access-Control-Allow-Origin',site.origin);
  res.setHeader('Vary','Origin');
  res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers','Content-Type');
  if(req.method==='OPTIONS')return void res.writeHead(204).end();
  if(req.method!=='POST')return void res.writeHead(405).end();
  const time=Date.now();
  while(attempts.length&&time-attempts[0]>60000)attempts.shift();
  if(attempts.length>=8)return void res.writeHead(429).end();
  attempts.push(time);
  let text='';
  req.on('data',chunk=>{text+=chunk.toString();if(text.length>384)req.destroy();});
  req.on('end',()=>{
    let intent;
    try{intent=JSON.parse(text);}catch{return void res.writeHead(400).end();}
    if(intent?.consent!==true||typeof intent.expressions!=='boolean'||typeof intent.waves!=='boolean'||
      !['rgba-loopback','jpeg'].includes(intent.format))return void res.writeHead(403).end();
    if(!local&&(intent.format!=='jpeg'||intent.uploadConsent!==true||intent.adult!==true||(inviteDigest&&(typeof intent.invite!=='string'||
        !timingSafeEqual(digest(intent.invite),inviteDigest)))))return void res.writeHead(403).end();
    if(worker||reservation&&reservation.expires>Date.now())return void res.writeHead(429).end();
    reservation={token:randomBytes(24).toString('base64url'),expires:Date.now()+12000,expressions:intent.expressions,extended:intent.extended===true,waves:intent.waves,format:intent.format};
    res.writeHead(201,{'Content-Type':'application/json'});
    res.end(JSON.stringify({token:reservation.token,serverTimeMs:Date.now()}));
  });
});
server.headersTimeout=6000;
server.requestTimeout=8000;
server.maxConnections=32;
server.on('upgrade',(req,socket,head)=>{
  if(draining||req.url!=='/capture'||req.headers.origin!==site.origin||worker||!reservation||reservation.expires<=Date.now()||sockets.clients.size>=1){
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');return;
  }
  sockets.handleUpgrade(req,socket,head,ws=>{
    const pending=reservation;
    let child,pendingFrames=0,initialized=false,previous=0,last=Date.now(),frameCount=0,frameWindow=Date.now();
    const auth=setTimeout(()=>ws.close(4001),3500);
    const timeout=setTimeout(()=>ws.close(4004,'Session time limit'),240000);
    const inactivity=setInterval(()=>{if(child&&Date.now()-last>12000)ws.close(4004,'No valid frames received');},2500);
    const tell=data=>{
      // The producer has at most two unacknowledged frames. A lost credit would
      // permanently stall its capture loop even after the socket drains.
      if(ws.readyState===WebSocket.OPEN&&(data.type==='frame-ack'||ws.bufferedAmount<24576))
        ws.send(JSON.stringify(data));
    };
    ws.on('error',()=>ws.terminate());
    ws.on('close',()=>{
      clearTimeout(auth);clearTimeout(timeout);clearInterval(inactivity);
      if(!child)return;
      if(child.connected)child.send({type:'stop'},()=>{});
      const kill=setTimeout(()=>child.kill(),2500);
      child.once('exit',()=>clearTimeout(kill));
    });
    ws.on('message',(data,binary)=>{
      if(!child){
        if(binary||data.length!==pending.token.length||data.toString()!==pending.token||reservation!==pending||
            Date.now()>=pending.expires||worker)return ws.close(4001);
        reservation=undefined;clearTimeout(auth);
        const env={...process.env};
        delete env.SMARTSPECTRA_API_KEY;
        delete env.GEMINI_API_KEY;
        delete env.VYRO_SDK_KEY_FILE;
        delete env.VYRO_SENSING_INVITE;
        child=worker=fork(fileURLToPath(new URL('./worker.cjs',import.meta.url)),[],{
          env,stdio:['ignore','ignore','ignore','ipc'],serialization:'advanced',
        });
        child.on('error',()=>ws.close(1011,'Processing ended'));
        child.once('exit',()=>{if(worker===child)worker=undefined;ws.close(4004,'Processing ended');});
        child.on('message',event=>{
          if(event.type==='frame-ack'){pendingFrames=Math.max(0,pendingFrames-1);tell(event);return;}
          if(event.type==='initialized')initialized=true;
          tell(event);
        });
        child.send({type:'init',key,expressions:pending.expressions,extended:pending.extended,waves:pending.waves,format:pending.format});
        return;
      }
      if(!binary||data.length<12)return ws.close(1008,'Invalid frame');
      const now=Date.now();
      if(now-frameWindow>=1000){frameWindow=now;frameCount=0;}
      if(++frameCount>40)return ws.close(1008,'Frame limit');
      if(!initialized||pendingFrames>=(pending.format==='rgba-loopback'?loopbackFrameWindow:local?1:4)||!child.connected){tell({type:'frame-ack'});return;}
      const timestamp=Number(data.readBigUInt64BE(0));
      if(!Number.isSafeInteger(timestamp)||timestamp<=previous||timestamp/1000<now-4000||timestamp/1000>now+1000){tell({type:'frame-ack'});return;}
      if(pending.format==='rgba-loopback'?data.length!==rgbaLength:data.length>jpegLimit||data[8]!==255||data[9]!==216)
        return ws.close(1008,'Invalid frame format');
      previous=timestamp;last=now;pendingFrames++;
      child.send({type:'frame',timestamp,data:data.subarray(8)},error=>{if(error)ws.close(1011,'Processing ended');});
    });
  });
});
function shutdown(){
  if(draining)return;
  draining=true;
  reservation=undefined;
  for(const socket of sockets.clients)socket.close(1001,'Processing service stopping');
  server.close();
  // Stop waiting for a peer that never completes the WebSocket close handshake.
  setTimeout(()=>{for(const socket of sockets.clients)socket.terminate();},500).unref();
}
process.once('SIGTERM',shutdown);
process.once('SIGINT',shutdown);
server.listen(port,'127.0.0.1',()=>console.log(local?'VYRO loopback Human Sync processor ready':'VYRO invite-only Human Sync upstream ready'));
