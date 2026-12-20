import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AdaptiveWorld } from '../packages/adaptive-engine.ts';
import { center, Drive } from '../packages/game-engine.ts';
import { neutral, parseControl, steeringFromTilt } from '../packages/protocol.ts';

test('control packets are finite and normalized, with timestamp and sequence', () => {
  const valid = { type: 'input', sequence: 0, timestamp: 100, steering: -0.8, brake: 0, throttle: 0.5, pause: false };
  assert.deepEqual(parseControl({ ...valid, extra: 'discarded' }), valid);
  assert.deepEqual(parseControl({...valid,camera:true,handbrake:true}),{...valid,camera:true,handbrake:true});
  assert.equal(parseControl({...valid,handbrake:'yes'}),undefined);
  for (const field of [{ steering: Infinity }, { brake: -1 }, { throttle: 1.1 }, { sequence: 0.1 },
    { timestamp: '1' }, { pause: 'false' }]) assert.equal(parseControl({ ...valid, ...field }), undefined);
  assert.equal(steeringFromTilt(2, 1, 1, 0.1), 0);
  assert.ok(steeringFromTilt(-170, 170, 1, 0.1) > 0);
  assert.equal(steeringFromTilt(150, 0, 1, 0.1), 1);
});

test('stable baseline and current physiology shift the world and stale readings fade', () => {
  let now = 0;
  const system = new AdaptiveWorld(() => now);
  const pulse = { kind: 'pulse', value: 74, stable: true, confidence: 0.92 } as const;
  const normal = system.step(0.02);
  system.ingest(pulse, true);
  assert.equal(system.progress, 0);
  system.setValid(true);
  for (let i = 0; i < 10; i++) {
    system.ingest(pulse, true);
    now += 1000;
  }
  assert.equal(system.progress, 1);
  assert.equal(system.sealBaseline(), true);
  for (let i = 0; i < 8; i++) {
    system.ingest({ ...pulse, value: 90 }, false);
    now += 1000;
    system.step(1);
  }
  const live = system.step(0.2);
  assert.equal(system.available, true);
  assert.ok(live.spacing.gap>normal.spacing.gap+1.6);

  now += 9000;
  const stale = system.step(10);
  assert.equal(system.available, false);
  assert.ok(stale.spacing.gap<normal.spacing.gap+.16);
});

test('arcade dynamics accelerate, shift, brake and register traffic contact', () => {
  const drive = new Drive();
  for (let i = 0; i < 180; i++) drive.step({ ...neutral, throttle: 1 }, 1 / 60, 0.6);
  assert.ok(drive.speed > 10);
  assert.ok(drive.gear >= 2);
  drive.traffic.push({ z: drive.z + 1, lane: drive.x - center(drive.z + 1), speed: 0, paint: 0, passed: false });
  drive.step(neutral, 1 / 60, 0.6);
  assert.equal(drive.collisions, 1);
  for (let i = 0; i < 120; i++) drive.step({ ...neutral, brake: 1 }, 1 / 60, 0.6);
  assert.equal(drive.speed, 0);
});
