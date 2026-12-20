'use strict';
const { createAdapter }=require('../desktop/sensing-adapter.cjs');
const jpeg=require('jpeg-js');
let sdk,closing=false,format,raw=false,started=0,count=0,rejected=0,bytes=0,delay=0,forwarded=0,dropped=0,startCpu;
function tell(value){if(process.connected)process.send(value);}
async function stop(){
  if(closing)return;
  closing=true;
  try{if(sdk){try{await sdk.stopAsync();}finally{await sdk.destroy();}}}
  finally{process.exit(0);}
}
function fail(text){if(!closing){tell({type:'status',valid:false,failed:true,text});void stop();}}
process.on('disconnect',()=>void stop());
process.on('message',message=>{
  if(message.type==='stop')return void stop();
  if(closing)return;
  if(message.type==='init'&&!sdk){
    try{
      const {SmartSpectraSDK,MetricType,FrameTransform,PixelFormat,ValidationCode,ProcessingStatus,SmartSpectraLogLevel}=require('@smartspectra/node-sdk');
      const {decodeMetrics,presage}=require('@smartspectra/node-sdk/messages');
      const requestedMetrics=[MetricType.PULSE_RATE,MetricType.BREATHING_RATE];
      if(message.waves)requestedMetrics.push(MetricType.CHEST_BREATHING,MetricType.ARTERIAL_PRESSURE_TRACE);
      if(message.extended)requestedMetrics.push(MetricType.HRV,MetricType.ABDOMEN_BREATHING,MetricType.EDA_TRACE,MetricType.BLINKING,MetricType.TALKING);
      if(message.expressions)requestedMetrics.push(MetricType.EXPRESSIONS);
      sdk=new SmartSpectraSDK({apiKey:message.key,requestedMetrics,enableTelemetry:false,enableAccumulatedOutput:false,logLevel:SmartSpectraLogLevel.kNone});
      const adapter=createAdapter({decodeMetrics,codes:ValidationCode,processing:ProcessingStatus,happy:presage.smartspectra.ExpressionType.HAPPY,
        expressions:message.expressions,extended:message.extended,waves:message.waves,report:value=>{if(!closing)tell(value);},source:'smartspectra-custom-input'});
      sdk.on('metrics',adapter.metrics);
      sdk.on('validationStatus',adapter.updateValidation);
      sdk.on('processingStatus',adapter.updateProcessing);
      sdk.on('frameSentThrough',sent=>{if(sent)forwarded++;else dropped++;});
      sdk.on('error',code=>fail(`SmartSpectra interrupted capture (SDK code ${Number(code)}).`));
      sdk.useCustomInput(FrameTransform.kNone);
      sdk.start();
      raw=message.format==='rgba-loopback';
      format=raw?PixelFormat.kRGBA:PixelFormat.kRGB;
      started=performance.now();
      startCpu=process.cpuUsage();
      tell({type:'initialized'});
    }catch(error){
      const code=Number.isSafeInteger(error?.code)?error.code:undefined;
      fail(code===undefined?'The local SmartSpectra processing service could not start.':
        `The local SmartSpectra processing service could not start (SDK code ${code}).`);
    }
  }else if(message.type==='frame'&&sdk&&format!==undefined){
    try{
      const image=raw?{width:640,height:480,data:message.data}:jpeg.decode(message.data,
        {useTArray:true,formatAsRGBA:false,maxResolutionInMP:.31,maxMemoryUsageInMB:24});
      const stride=640*(raw?4:3);
      if(image.width!==640||image.height!==480||image.data.length!==stride*480)throw Error('Invalid size');
      if(sdk.sendFrame(image.data,640,480,stride,format,message.timestamp))count++;else rejected++;
      bytes+=message.data.length;
      delay+=Math.max(0,Date.now()-message.timestamp/1000);
    }catch{rejected++;}
    finally{
      tell({type:'frame-ack'});
      if((count+rejected)%30===0){
        const cpu=process.cpuUsage(startCpu);
        tell({type:'transport',frames:count,rejected,bytes,durationMs:Math.round(performance.now()-started),
          meanIngestMs:Math.round(delay/Math.max(1,count+rejected)),forwarded,dropped,format:raw?'RGBA':'RGB',
          workerCpuMs:Math.round((cpu.user+cpu.system)/1000),workerRssBytes:process.memoryUsage.rss()});
      }
    }
  }
});
