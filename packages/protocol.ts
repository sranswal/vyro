export type DriveInput = { steering: number; throttle: number; brake: number; handbrake?: boolean };
export type ControlFrame = DriveInput & { type: 'input'; sequence: number; timestamp: number; pause: boolean; camera?:boolean };
export const neutral: DriveInput = { steering: 0, throttle: 0, brake: 0 };
export const controllerTimeout = 700;
export const loopbackFrameWindow = 3;
export const tokenPattern = /^[A-Za-z0-9_-]{32}$/;
export const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

export function parseControl(value: unknown): ControlFrame | undefined {
  if (!value || typeof value !== 'object') return;
  const input = value as Partial<ControlFrame>;
  const unit = (value: unknown, low: number) => typeof value === 'number' && Number.isFinite(value) && value >= low && value <= 1;
  if (input.type !== 'input' || !Number.isSafeInteger(input.sequence) || input.sequence! < 0 ||
      !Number.isSafeInteger(input.timestamp) || input.timestamp! < 0 || typeof input.pause !== 'boolean' ||
      !unit(input.steering, -1) || !unit(input.throttle, 0) || !unit(input.brake, 0)||
      (input.camera!==undefined&&typeof input.camera!=='boolean')||(input.handbrake!==undefined&&typeof input.handbrake!=='boolean')) return;
  const { steering, throttle, brake, sequence, timestamp, pause } = input as ControlFrame;
  return { type: 'input', steering, throttle, brake, sequence, timestamp, pause,
    ...(input.camera===true?{camera:true}:{}),...(input.handbrake===true?{handbrake:true}:{}) };
}

export function steeringFromTilt(angle: number, center: number, sensitivity: number, deadZone: number) {
  const delta = ((angle - center + 540) % 360 - 180) * sensitivity / 48;
  return clamp(Math.sign(delta) * Math.max(0, Math.abs(delta) - deadZone) / (1 - deadZone), -1, 1);
}
