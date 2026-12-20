import { clamp, type DriveInput } from './protocol.ts';

const route = [
  { start: 0, length: 1600, frequency: 0.008, amplitude: 24 },
  { start: 1600, length: 1600, frequency: 0.005, amplitude: 43 },
  { start: 3200, length: 1600, frequency: 0.011, amplitude: 18 },
];
export const courseLength = 4800;
export const roadWidth = 11.4;
export function center(z: number) {
  const section = route.findLast(section => z >= section.start) ?? route[0];
  const t = z - section.start;
  const envelope = Math.min(1, Math.max(0, t / 160), Math.max(0, (section.length - t) / 160));
  return Math.sin(t * section.frequency) * section.amplitude * envelope ** 2;
}
export function roadYaw(z: number) {
  return Math.atan2(center(z + 1) - center(z - 1), 2);
}
export function terrainHeight(x: number, z: number) {
  const shoulder = Math.max(0, Math.abs(x - center(z)) - 7);
  const slope = Math.min(1, shoulder / 35);
  return -0.12 + slope * (Math.sin(x * 0.047 + z * 0.016) * 2.9 + Math.cos(z * 0.031 - x * 0.022) * 1.7);
}

export type TrafficCar = { z: number; lane: number; speed: number; paint: number; passed: boolean };
export class Drive {
  z = 0;
  x = 0;
  speed = 0;
  yaw = 0;
  steering = 0;
  gear = 1;
  seconds = 0;
  topSpeed = 0;
  collisions = 0;
  overtakes = 0;
  pressure = 0;
  hit = 0;
  traffic: TrafficCar[] = [];
  private nextTraffic = 111;
  private spawn = 0;

  step(input: DriveInput, dt: number, density: number) {
    dt = clamp(dt, 0, 0.04);
    this.seconds += dt;
    this.hit = Math.max(0, this.hit - dt);
    this.steering += (input.steering - this.steering) * (1 - Math.exp(-dt * 10));
    const offRoad = Math.abs(this.x - center(this.z)) > roadWidth / 2;
    const grip = offRoad ? 0.61 : 1;
    const engine = 10.3 * (1 - Math.min(this.speed, 83) / 108);
    const friction = 0.32 + this.speed * 0.028 + this.speed ** 2 * 0.00049;
    this.speed = clamp(this.speed + (input.throttle * engine - input.brake * 15 - friction - (offRoad ? 3.7 : 0)) * dt, 0, 76);
    const mobility = Math.min(1, this.speed / 3);
    const targetHeading = roadYaw(this.z) + this.steering * (0.42 - Math.min(this.speed / 230, 0.27));
    this.yaw += (targetHeading - this.yaw) * (1 - Math.exp(-dt * (2 + grip * 4)));
    this.z += Math.cos(this.yaw) * this.speed * dt;
    this.x += Math.sin(this.yaw) * this.speed * dt * mobility;
    const edge = this.x - center(this.z);
    if (Math.abs(edge) > 8.1) {
      this.x = center(this.z) + Math.sign(edge) * 8.1;
      if (this.speed > 7 && this.hit === 0) this.impact();
    }
    this.topSpeed = Math.max(this.topSpeed, this.speed);
    this.gear = 1 + [9, 16, 25, 36, 49].filter(boundary => this.speed > boundary).length;
    this.pressure += ((offRoad ? 0.6 : 0) - this.pressure) * dt * 0.55;

    if (this.nextTraffic < this.z + 270 && this.nextTraffic < courseLength) {
      const n = this.spawn++;
      this.traffic.push({ z: this.nextTraffic, lane: [-3.6, 0, 3.6][(n * 7) % 3],
        speed: 13 + (n * 13) % 14, paint: n % 5, passed: false });
      this.nextTraffic += 72 + (1 - density) * 162 + (n * 19) % 46;
    }
    for (const car of this.traffic) {
      car.z += car.speed * dt;
      const distance = car.z - this.z;
      const lateral = Math.abs(center(car.z) + car.lane - this.x);
      if (Math.abs(distance) < 3.35 && lateral < 1.72 && this.hit === 0) {
        this.impact();
        this.speed = Math.min(this.speed, car.speed * 0.66);
      }
      if (distance < -6 && !car.passed) {
        car.passed = true;
        this.overtakes++;
      }
    }
    this.traffic = this.traffic.filter(car => car.z > this.z - 45);
  }

  protected impact() {
    this.hit = 1.05;
    this.collisions++;
    this.speed *= 0.47;
    this.pressure = clamp(this.pressure + 0.5, 0, 1);
  }
}
