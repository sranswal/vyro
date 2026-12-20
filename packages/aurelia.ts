export type Point = { x: number; z: number };
export type RoadSeed = { name: string; widths: number; points: [number, number][]; straight?:boolean };
const seeds: RoadSeed[] = [
  { name: 'Coast Road', widths: 11, points: [[340,-460],[505,-366],[527,-140],[480,80],[545,290],[465,504],[280,565],[-24,520],[-300,390],[-465,176],[-450,-54],[-380,-307],[-160,-450],[90,-506],[340,-460]] },
  { name: 'Juniper Cut', widths: 9, points: [[-450,-54],[-280,-88],[-122,-175],[37,-147],[185,-57],[327,-57],[480,80]] },
  { name: 'Lighthouse Spur', widths: 8, points: [[545,290],[619,335],[718,395],[765,464]] },
  { name: 'Terrace Road', widths: 8, points: [[-122,-175],[-85,-20],[-117,145],[-51,300],[-24,520]] },
  { name: 'Marina Approach', widths: 8, points: [[340,-460],[413,-525],[493,-558],[641,-571]] },
  { name: 'Juniper Terrace', widths: 8, points: [[-117,145],[-213,172],[-269,238]] },
];
export const findJunctions = (seeds:RoadSeed[]) => seeds.flatMap((road,i)=>road.points.filter(([x,z])=>
  seeds.slice(i+1).some(other=>other.points.some(([xx,zz])=>xx===x&&zz===z))).map(([x,z])=>({x,z})));
export const junctions=findJunctions(seeds);

export function curve(seed: RoadSeed) {
  const { points } = seed;
  const loop = points[0][0] === points.at(-1)?.[0] && points[0][1] === points.at(-1)?.[1];
  const first = points[0];
  const last = points.at(-1)!;
  const point = (i: number) => i < 0 ? loop ? points[points.length - 2] : first :
    i >= points.length ? loop ? points[1] : last : points[i];
  const spline = (a: number, b: number, c: number, d: number, t: number) =>
    b + t * ((c - a) * 0.33 + t * ((a - c) * 0.66 + 3 * (c - b) - (d - b) * 0.33 +
    t * (2 * (b - c) + (c - a + d - b) * 0.33)));
  const path: Point[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b, c, d] = [point(i - 1), point(i), point(i + 1), point(i + 2)];
    const steps = Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1]) / 6);
    for (let j = 0; j < steps; j++) {
      const t=j/steps;
      path.push(seed.straight?{x:b[0]+(c[0]-b[0])*t,z:b[1]+(c[1]-b[1])*t}:
        { x:spline(a[0],b[0],c[0],d[0],t),z:spline(a[1],b[1],c[1],d[1],t) });
    }
  }
  path.push({ x: last[0], z: last[1] });
  let length = 0;
  const segments = path.slice(1).map((b, i) => {
    const a = path[i];
    const dx = b.x - a.x, dz = b.z - a.z;
    const size = Math.hypot(dx, dz);
    const seg = { a, b, dx, dz, size, distance: length, width: seed.widths, name: seed.name };
    length += size;
    return seg;
  });
  return { name: seed.name, width: seed.widths, path, length, segments, loop };
}

export const aurelia = {
  id: 'aurelia', name: 'Aurelia', region: 'The Meridian Coast',
  description: 'Follow the headland, cross the juniper hills, or take a detour down to the marina.',
  // Approach lane, clear of the Marina junction so the setup car does not hold cross traffic.
  spawn: { x: 297.25, z: -474.45, yaw: 1.329 },
  roads: seeds.map(curve),
  sky: { horizon: 0xbcc6a6, upper: 0x598fa4 },
  traffic: { min: 5, max: 21 },
  ambience: { breeze: 1.08, surf: 0.65 },
  places: [
    { id: 'marina', name: 'Saltglass Marina', x: 641, z: -571, yaw: 1.63, radius: 41, pit: true, caption: 'Quiet water below the southern breakwater.' },
    { id: 'lighthouse', name: 'Meridian Light', x: 765, z: 464, yaw: 0.61, radius: 42, pit: true, caption: 'The headland’s last light before open water.' },
    { id: 'terrace', name: 'Juniper Café', x: -269, z: 238, yaw: -0.68, radius: 40, pit: true, caption: 'A hillside terrace overlooking the valley.' },
  ],
};

export type Place = typeof aurelia.places[number];
export type Segment = ReturnType<typeof curve>['segments'][number];
export type RoadWorld = typeof aurelia;
export function createRoadQueries(roads:RoadWorld['roads']){
  const size = 44;
  const roadCells = new Map<string, Segment[]>();
  for (const road of roads) for (const segment of road.segments) {
    const { a, b } = segment;
    for (let x = Math.floor((Math.min(a.x,b.x)-18)/size); x <= Math.floor((Math.max(a.x,b.x)+18)/size); x++) {
      for (let z = Math.floor((Math.min(a.z,b.z)-18)/size); z <= Math.floor((Math.max(a.z,b.z)+18)/size); z++) {
        const key = x + ',' + z;
        const list = roadCells.get(key);
        if (list) list.push(segment);
        else roadCells.set(key, [segment]);
      }
    }
  }
  function nearbyRoad(x: number, z: number) {
    let best = Infinity, road: Segment | undefined;
    for (const segment of roadCells.get(Math.floor(x / size) + ',' + Math.floor(z / size)) ?? []) {
      const ratio = Math.max(0, Math.min(1, ((x - segment.a.x) * segment.dx + (z - segment.a.z) * segment.dz) / segment.size ** 2));
      const distance = Math.hypot(x - segment.a.x - segment.dx * ratio, z - segment.a.z - segment.dz * ratio);
      if (distance < best) { best = distance; road = segment; }
    }
    return { road, distance: best };
  }
  const network=new Map<string,{point:Point; neighbors:Map<string,number>}>();
  const pointId=(point:Point)=>`${point.x},${point.z}`;
  for(const road of roads)for(const segment of road.segments){
    const a=pointId(segment.a), b=pointId(segment.b);
    if(!network.has(a))network.set(a,{point:segment.a,neighbors:new Map()});
    if(!network.has(b))network.set(b,{point:segment.b,neighbors:new Map()});
    network.get(a)!.neighbors.set(b,segment.size);network.get(b)!.neighbors.set(a,segment.size);
  }
  function routeTo(start:Point,finish:Point):Point[]{
    const nearest=(point:Point)=>{
      let closest='',distance=Infinity;
      for(const [id,node] of network){
        const candidate=Math.hypot(point.x-node.point.x,point.z-node.point.z);
        if(candidate<distance){distance=candidate;closest=id;}
      }
      return closest;
    };
    const a=nearest(start),b=nearest(finish),best=new Map([[a,0]]),prev=new Map<string,string>(),open=new Set([a]);
    if(!a||!b)return [];
    while(open.size){
      let current='',cost=Infinity;
      for(const id of open)if(best.get(id)!<cost){current=id;cost=best.get(id)!;}
      if(current===b)break;
      open.delete(current);
      for(const [neighbor,length] of network.get(current)!.neighbors){
        const score=cost+length;
        if(score>=(best.get(neighbor)??Infinity))continue;
        best.set(neighbor,score);prev.set(neighbor,current);open.add(neighbor);
      }
    }
    if(!best.has(b))return [];
    const path:Point[]=[];
    for(let current:string|undefined=b;current;current=prev.get(current))path.push(network.get(current)!.point);
    return path.reverse();
  }
  return {nearbyRoad,routeTo};
}
export const {nearbyRoad,routeTo}=createRoadQueries(aurelia.roads);
export function coastAt(z: number) {
  return 769 + Math.sin(z * 0.0049) * 57 + Math.cos(z * 0.0075) * 34 + 43 * Math.exp(-(((z - 460) / 74) ** 2));
}
export function solidGround(x: number, z: number) {
  return x >= -675 && x <= coastAt(z) - 3 && z >= -690 && z <= 725 &&
    !aurelia.places.some(place=>Math.abs(x-place.x+11)<(place.id==='lighthouse'?4.1:10.5) &&
      Math.abs(z-place.z-30)<(place.id==='lighthouse'?4.1:6.5));
}
export function locationAt(x: number, z: number) {
  return aurelia.places.find(place => Math.hypot(x - place.x, z - place.z) <= place.radius);
}
export function heightAt(x: number, z: number) {
  const shore = coastAt(z) - x;
  if (shore <= 0) return -3.4;
  const hills=30*Math.exp(-(((x+268)/153)**2+((z-116)/191)**2))+
    49*Math.exp(-(((x+547)/196)**2+((z-335)/267)**2))+
    23*Math.exp(-(((x-118)/159)**2+((z+294)/174)**2))+
    21*Math.exp(-(((x-338)/125)**2+((z+236)/176)**2))+
    11*Math.exp(-(((x-412)/109)**2+((z-172)/149)**2));
  const relief = 1.9 + hills + Math.sin(z * 0.0024 + x * 0.003) * 1.9 + Math.cos(x * 0.01 - z * 0.008) * 1.4 +
    Math.max(0, -x - 335) * 0.24 + Math.max(0, Math.abs(z + 15) - 440) * 0.11;
  return Math.min(1, shore / 23) * relief - 0.4;
}
export function sampleRoad(road: typeof aurelia.roads[number], distance: number) {
  distance = (distance % road.length + road.length) % road.length;
  let low = 0, high = road.segments.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high + 1) / 2);
    if (road.segments[mid].distance <= distance) low = mid;
    else high = mid - 1;
  }
  const segment = road.segments[low];
  const t = (distance - segment.distance) / segment.size;
  return { x: segment.a.x + segment.dx * t, z: segment.a.z + segment.dz * t, yaw: Math.atan2(segment.dx, segment.dz) };
}
