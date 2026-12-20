'use strict';
const { parentPort } = process;
const { createAdapter } = require('./sensing-adapter.cjs');
let sdk;
let closing = false;
const report = data => parentPort.postMessage(data);

function failure(text) {
  report({ type: 'status', text, valid: false, failed: true });
  void stop();
}

async function stop() {
  if (closing) return;
  closing = true;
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
  if (data.type === 'stop') return void stop();
  if (data.type !== 'start' || sdk || closing) return;
  try {
    const { SmartSpectraSDK, CameraSelection, MetricType, ValidationCode, ProcessingStatus, SmartSpectraLogLevel } = require('@smartspectra/node-sdk');
    const { decodeMetrics, presage } = require('@smartspectra/node-sdk/messages');
    const requestedMetrics = [MetricType.BREATHING_RATE, MetricType.PULSE_RATE,MetricType.CHEST_BREATHING,MetricType.ARTERIAL_PRESSURE_TRACE];
    if(data.extended)requestedMetrics.push(MetricType.HRV,MetricType.ABDOMEN_BREATHING,MetricType.EDA_TRACE,MetricType.BLINKING,MetricType.TALKING);
    if (data.expressions) requestedMetrics.push(MetricType.EXPRESSIONS);
    sdk = new SmartSpectraSDK({
      apiKey: data.key,
      requestedMetrics,
      enableTelemetry: false,
      enableAccumulatedOutput: false,
      logLevel: SmartSpectraLogLevel.kNone,
    });
    const adapter = createAdapter({ decodeMetrics, codes: ValidationCode, processing: ProcessingStatus,
      happy: presage.smartspectra.ExpressionType.HAPPY, expressions: data.expressions,extended:data.extended,
      report: value => { if (!closing) report(value); } });
    sdk.on('processingStatus', adapter.updateProcessing);
    sdk.on('validationStatus', adapter.updateValidation);
    sdk.on('metrics', adapter.metrics);
    sdk.on('error', () => {
      if (!closing) failure('SmartSpectra could not continue. Camera-free driving is available.');
    });
    sdk.useCamera(CameraSelection.default);
    sdk.start();
  } catch {
    failure('SmartSpectra could not open the camera or authenticate. Camera-free driving is available.');
  }
});
