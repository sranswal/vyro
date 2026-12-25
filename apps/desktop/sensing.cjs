'use strict';
const { parentPort } = process;
const { createAdapter } = require('./sensing-adapter.cjs');

const width = 640;
const height = 480;
const stride = width * 4;
const expectedBytes = stride * height + 8;

let sdk;
let pixelFormat;
let closing = false;
let ready = false;
let lastTimestamp = 0;
let started = 0;
let count = 0;
let rejected = 0;
let bytes = 0;
let delay = 0;
let forwarded = 0;
let dropped = 0;
let startCpu;

const report = data => parentPort.postMessage(data);

function failure(text) {
  report({ type: 'status', text, valid: false, failed: true });
  void stop();
}

async function stop() {
  if (closing) return;
  closing = true;
  ready = false;
  const instance = sdk;
  sdk = undefined;
  try {
    if (instance) {
      try { await instance.stopAsync(); }
      finally { await instance.destroy(); }
    }
  } finally {
    report({ type: 'stopped' });
    process.exit(0);
  }
}

parentPort.on('message', ({ data }) => {
  if (!data || typeof data !== 'object') return;
  if (data.type === 'stop') return void stop();
  if (closing) return;
  if (data.type === 'start' && !sdk) {
    try {
      const { SmartSpectraSDK, FrameTransform, PixelFormat, MetricType, ValidationCode, ProcessingStatus, SmartSpectraLogLevel } = require('@smartspectra/node-sdk');
      const { decodeMetrics, presage } = require('@smartspectra/node-sdk/messages');
      const requestedMetrics = [MetricType.BREATHING_RATE, MetricType.PULSE_RATE];
      if (data.waves !== false) requestedMetrics.push(MetricType.CHEST_BREATHING, MetricType.ARTERIAL_PRESSURE_TRACE);
      if (data.extended) requestedMetrics.push(MetricType.HRV, MetricType.ABDOMEN_BREATHING, MetricType.EDA_TRACE, MetricType.BLINKING, MetricType.TALKING);
      if (data.expressions) requestedMetrics.push(MetricType.EXPRESSIONS);
      sdk = new SmartSpectraSDK({
        apiKey: data.key,
        requestedMetrics,
        enableTelemetry: false,
        enableAccumulatedOutput: false,
        logLevel: SmartSpectraLogLevel.kWarning,
      });
      const adapter = createAdapter({
        decodeMetrics,
        codes: ValidationCode,
        processing: ProcessingStatus,
        happy: presage.smartspectra.ExpressionType.HAPPY,
        expressions: data.expressions,
        extended: data.extended,
        waves: data.waves !== false,
        report: value => { if (!closing) report(value); },
      });
      sdk.on('processingStatus', adapter.updateProcessing);
      sdk.on('validationStatus', adapter.updateValidation);
      sdk.on('metrics', adapter.metrics);
      sdk.on('frameSentThrough', sent => { if (sent) forwarded++; else dropped++; });
      sdk.on('error', code => {
        const numeric = Number(code);
        console.error(`SmartSpectra SDK error code=${numeric}`);
        if (!closing) {
          const reason = numeric === 14
            ? 'SmartSpectra stopped because the camera frame rate dropped too low (SDK code 14). Check lighting or pick another camera.'
            : `SmartSpectra could not continue (SDK code ${numeric}). Camera-free driving is available.`;
          failure(reason);
        }
      });
      pixelFormat = PixelFormat.kRGBA;
      sdk.useCustomInput(FrameTransform.kNone);
      sdk.start();
      started = performance.now();
      startCpu = process.cpuUsage();
      ready = true;
      report({ type: 'processor', phase: 'connected' });
    } catch {
      failure('SmartSpectra could not open the camera or authenticate. Camera-free driving is available.');
    }
    return;
  }
  if (data.type === 'frame' && sdk && pixelFormat !== undefined) {
    try {
      if (!ready) {
        report({ type: 'frame-ack' });
        return;
      }
      const raw = data.data instanceof Uint8Array
        ? Buffer.from(data.data.buffer, data.data.byteOffset, data.data.byteLength)
        : undefined;
      if (!raw || raw.byteLength !== expectedBytes) {
        rejected++;
      } else {
        let timestamp = Number(raw.readBigUInt64BE(0));
        if (!Number.isSafeInteger(timestamp) || timestamp <= 0) timestamp = Date.now() * 1000;
        if (timestamp <= lastTimestamp) timestamp = lastTimestamp + 1;
        lastTimestamp = timestamp;
        if (sdk.sendFrame(raw.subarray(8), width, height, stride, pixelFormat, timestamp)) count++;
        else rejected++;
        bytes += raw.byteLength;
        delay += Math.max(0, Date.now() - timestamp / 1000);
      }
    } catch {
      rejected++;
    } finally {
      report({ type: 'frame-ack' });
      if ((count + rejected) > 0 && (count + rejected) % 30 === 0) {
        const cpu = process.cpuUsage(startCpu);
        report({
          type: 'transport',
          frames: count,
          rejected,
          bytes,
          durationMs: Math.round(performance.now() - started),
          meanIngestMs: Math.round(delay / Math.max(1, count + rejected)),
          forwarded,
          dropped,
          format: 'RGBA',
          workerCpuMs: Math.round((cpu.user + cpu.system) / 1000),
          workerRssBytes: process.memoryUsage.rss(),
        });
      }
    }
  }
});
