import * as T from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {streetGlow} from './street-glow.ts';
import {streetlights} from '../../../packages/aurelia-props.ts';
import { aurelia } from '../../../packages/aurelia.ts';
import {playAreaBoundary} from '../../../packages/worlds.ts';
import {makeCity} from './city-art.ts';
import {sceneLight,type Atmosphere} from './atmosphere.ts';
import {freezeScenery,batchScenery} from './static-scenery.ts';
import type { FreeDrive } from '../../../packages/free-drive.ts';
import { vehicles } from '../../../packages/vehicles.ts';
import {trafficClasses} from '../../../packages/traffic-network.ts';
import { landmark, makeRoads, terrainTile, type CoastMaterials } from './coast-art.ts';
import {batchStrix,finishCoachwork,VehicleArt} from './vehicle-art.ts';
import { CabinArt } from './cabin-art.ts';

export const drivingCameras=['cockpit','chase','far-chase','hood'] as const;
export type DrivingCamera=typeof drivingCameras[number];
export type SceneMode = 'preview' | 'garage' | DrivingCamera | 'pit';
export type RenderOptions = { atmosphere:Atmosphere; lamps:'auto'|'on'|'off';  opening:boolean; quality: boolean; high:boolean; resolution: number; mode: SceneMode; motion: boolean; shake: number; camera: number; fov:number; dt: number };
const tile = 176;

function cleanup(group: T.Object3D) {
  const materials = new Set<T.Material>(), geometries = new Set<T.BufferGeometry>(), textures = new Set<T.Texture>();
  group.traverse(object => {
    if (object instanceof T.InstancedMesh) object.dispose();
    if (!(object instanceof T.Mesh)) return;
    geometries.add(object.geometry);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      materials.add(material);
      if ('map' in material && material.map instanceof T.Texture&&!material.map.userData.shared) textures.add(material.map);
    }
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
  for (const texture of textures) texture.dispose();
}

export class World {
  private renderer: T.WebGLRenderer;
  private scene = new T.Scene();
  private studio = new T.Scene();
  private camera = new T.PerspectiveCamera(61,1,.07,1700);
  private target = new T.Vector3();
  private destination = new T.Vector3();
  private look = new T.Vector3();
  private city?: T.Group;
  private landmarks?: T.Group;
  private mapId?: string;
  private horizon = new T.Color(aurelia.sky.horizon);
  private upper = new T.Color(aurelia.sky.upper);
  private fog = new T.Fog(this.horizon,120,890);
  private air = new T.HemisphereLight(0xe6f8ff,0x8c765e,2.05);
  private atmosphereKey='';
  private lastLightMode?:Atmosphere;
  private coastalLamps?:T.InstancedMesh;
  private beam: T.Mesh<T.PlaneGeometry,T.ShaderMaterial>;
  private beamPose=[NaN,NaN,NaN];
  private sun = new T.DirectionalLight(0xffdbaf,3.2);
  private sky: T.Mesh;
  private water: T.Mesh<T.PlaneGeometry,T.ShaderMaterial>;
  private observer: ResizeObserver;
  private tiles = new Map<string,T.Group>();
  private cars = new Map<FreeDrive['traffic'][number],VehicleArt>();
  private coachwork=new Map<string,T.Group>();
  private parked:VehicleArt[]=[];
  private frustum=new T.Frustum();
  private cameraMatrix=new T.Matrix4();
  private npcSphere=new T.Sphere(new T.Vector3(),2.8);
  private player?: VehicleArt;
  private vehicle = '';
  private quality = true;
  private resolution = 1;
  private cabin?:CabinArt;
  private roads?:T.Group;
  private textures:CoastMaterials={};
  private assets:Promise<PromiseSettledResult<unknown>[]>;
  private environmentMap?:T.DataTexture;
  private mirrorTarget=new T.WebGLRenderTarget(256,80,{depthBuffer:true});
  private mirrorCamera=new T.PerspectiveCamera(37,256/80,.15,410);
  private lastReflection=0;
  private disposed=false;
  private lastMode?: SceneMode;
  private orbit = 0;
  private orbitTarget=0;
  private inspection=false;
  private oceanTime = 0;
  private pending: {x:number;z:number}[] = [];
  private tileAnchor = '';
  metrics = { calls: 0, triangles: 0, drawMs: 0, width: 0, height: 0, trafficVisible:0, licensedVehicles:0, geometries:0, textures:0, terrainTiles:0, mapId:'', atmosphere:undefined as Atmosphere|undefined, headlights:false };

  constructor(private readonly mount: HTMLElement) {
    this.renderer = new T.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
    this.renderer.toneMapping = T.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.mount.append(this.renderer.domElement);
    this.scene.fog = this.fog;
    this.sun.position.set(-180,260,-350);
    this.scene.add(this.sun,this.air);
    this.scene.add(this.camera);
    this.sun.castShadow=true;
    this.sun.shadow.mapSize.set(1024,1024);
    Object.assign(this.sun.shadow.camera,{left:-19,right:19,top:19,bottom:-19,near:.5,far:120});
    this.sun.shadow.normalBias=.045;
    this.scene.add(this.sun.target);
    this.sky = new T.Mesh(new T.SphereGeometry(880,36,19),new T.ShaderMaterial({
      side:T.BackSide,depthWrite:false,
      uniforms:{low:{value:this.horizon},high:{value:this.upper},glow:{value:1},pitch:{value:.19}},
      vertexShader:'varying vec3 direction;void main(){direction=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader:`
        varying vec3 direction; uniform vec3 low; uniform vec3 high; uniform float glow; uniform float pitch;
        void main(){
          vec3 ray=normalize(direction);
          vec3 sunDir=normalize(vec3(-0.51,pitch,-0.85));
          float sunDot=max(0.0,dot(ray,sunDir));
          float disk=smoothstep(.99956,.99978,sunDot);
          float halo=pow(sunDot,22.0);
          float gradient=pow(clamp(ray.y*2.2,0.0,1.0),.67);
          float cloud=sin(ray.x*19.0+sin(ray.z*21.0)+ray.y*28.0)*sin(ray.z*14.0+ray.x*12.0);
          float clouds=smoothstep(.29,.84,cloud)*smoothstep(.035,.12,ray.y)*(1.0-smoothstep(.18,.64,ray.y));
          gl_FragColor=vec4(mix(low,high,gradient)+vec3(.15,.137,.108)*clouds*(.18+.82*min(glow,1.0))
            +(vec3(.39,.26,.11)*halo+vec3(1.7,1.51,.86)*disk)*glow,1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`
    }));
    this.sky.renderOrder=-1;
    this.scene.add(this.sky);
    this.water = new T.Mesh(new T.PlaneGeometry(2650,3900),new T.ShaderMaterial({
      uniforms:{time:{value:0},tone:{value:new T.Color(0xffffff)}},
      vertexShader:'varying vec2 sea; varying vec3 seaWorld; void main(){sea=position.xy;seaWorld=(modelMatrix*vec4(position,1.0)).xyz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader:`
        varying vec2 sea; varying vec3 seaWorld; uniform float time; uniform vec3 tone;
        void main(){
          float wave=sin(sea.x*.27+sea.y*.16+time*1.7)*sin(sea.y*.37-time*.94)+sin(sea.y*.073+sea.x*.06-time*.43)*.7;
          vec3 view=normalize(cameraPosition-seaWorld);
          float haze=pow(1.0-max(0.0,view.y),5.0);
          float attenuation=1.0-smoothstep(.016,.27,length(dFdx(sea))*.16+length(dFdy(sea))*.16);
          float streak=pow(max(0.0,wave*.56),5.0)*attenuation;
          vec3 color=mix(vec3(.033,.17,.20),vec3(.23,.36,.42),haze)+wave*.026*attenuation+streak*.069;
          gl_FragColor=vec4(color*tone,1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.water.position.set(980,-1.15,0);
    this.water.rotation.x=-Math.PI/2;
    this.beam=new T.Mesh(new T.PlaneGeometry(2,2,10,14),new T.ShaderMaterial({
      transparent:true,depthWrite:false,side:T.DoubleSide,blending:T.AdditiveBlending,
      vertexShader:'varying vec2 beamUV;void main(){beamUV=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader:`
        varying vec2 beamUV;
        void main(){
          float w=abs(beamUV.x-.5)*2.0;
          float shape=1.0-smoothstep(.14,.94,w);
          float reach=smoothstep(0.0,.17,beamUV.y)*(1.0-smoothstep(.3,1.0,beamUV.y));
          gl_FragColor=vec4(.72,.79,.87,shape*reach*.23);
        }`
    }));
    this.beam.frustumCulled=false;
    this.beam.visible=false;
    this.scene.add(this.water,this.beam);

    this.studio.background = new T.Color(0x1e2929);
    this.studio.fog = new T.Fog(0x1e2929,13,40);
    this.studio.add(new T.HemisphereLight(0xe9f2f5,0x4f5754,1.48));
    for (const [x,y,z,c,power] of [[-3,6,2,0xdcf4f9,4.1],[6,4,-6,0xffe3bb,2.8],[0,2,8,0x9cb4ec,1.5]]) {
      const light = new T.DirectionalLight(c,power);
      light.position.set(x,y,z);
      this.studio.add(light);
    }
    const floor = new T.Mesh(new T.PlaneGeometry(160,160),new T.MeshStandardMaterial({color:0x292f2e,metalness:.29,roughness:.67}));
    floor.rotation.x=-Math.PI/2;
    floor.position.y=-.13;
    const turntable = new T.Mesh(new T.CylinderGeometry(4.25,4.34,.17,72),new T.MeshStandardMaterial({color:0x424e4c,metalness:.32,roughness:.47}));
    turntable.position.y=-.083;
    const ring = new T.Mesh(new T.RingGeometry(4.08,4.11,72),new T.MeshBasicMaterial({color:0xc9ed5d}));
    ring.position.y=.009;
    ring.rotation.x=-Math.PI/2;
    this.studio.add(floor,turntable,ring);
    const backdrop=new T.MeshStandardMaterial({color:0x1e2527,roughness:.82});
    const strip=new T.MeshBasicMaterial({color:0xe1eadd,toneMapped:false});
    for(const z of [-6.7,6.7]){
      const wall=new T.Mesh(new T.BoxGeometry(15.4,5.1,.22),backdrop);
      wall.position.set(0,2.45,z);
      this.studio.add(wall);
      for(const x of [-4.8,-2,2,4.8]){
        const luminaire=new T.Mesh(new T.BoxGeometry(.09,3.8,.06),strip);
        luminaire.position.set(x,2.09,z*.975);
        this.studio.add(luminaire);
      }
    }
    const prefix=import.meta.env.BASE_URL+'immersion/';
    const textures=new T.TextureLoader();
    const modelLoader=new GLTFLoader();
    const materialTexture=async (file:string,srgb:boolean)=>{
      const map=await textures.loadAsync(prefix+file);
      if(this.disposed){map.dispose();throw Error('Renderer closed');}
      map.wrapS=map.wrapT=T.RepeatWrapping;
      map.userData.shared=true;
      map.colorSpace=srgb?T.SRGBColorSpace:T.NoColorSpace;
      map.anisotropy=Math.min(8,this.renderer.capabilities.getMaxAnisotropy());
      return map;
    };
    this.assets=Promise.allSettled([
      ...['strix','nomad'].map(async name=>{
        const {scene}=await modelLoader.loadAsync(prefix+'coachwork-'+name+'.glb');
        if(this.disposed){cleanup(scene);return;}
        finishCoachwork(scene);
        this.coachwork.set(name,scene);
        this.metrics.licensedVehicles=this.coachwork.size;
        if(name===this.vehicle)this.vehicle='';
      }),
      modelLoader.loadAsync(prefix+'hero-strix.glb').then(({scene})=>{
        if(!this.disposed){
          this.coachwork.set('hero-strix',batchStrix(scene));
          this.metrics.licensedVehicles=this.coachwork.size;
        }
        cleanup(scene);
      }),
      ...Object.values(trafficClasses).map(async ({asset})=>{
        const key='npc-'+asset;
        const {scene}=await modelLoader.loadAsync(prefix+key+'.glb');
        if(this.disposed){cleanup(scene);return;}
        this.coachwork.set(key,scene);
        this.metrics.licensedVehicles=this.coachwork.size;
        for(const [car,art] of this.cars){
          if(trafficClasses[car.kind??'sedan'].asset!==asset)continue;
          cleanup(art.root);
          art.root.removeFromParent();
          this.cars.delete(car);
        }
      }),
      new HDRLoader().loadAsync(prefix+'daylight.hdr').then(map=>{
        if(this.disposed){map.dispose();return;}
        this.environmentMap=map;
        map.mapping=T.EquirectangularReflectionMapping;
        this.atmosphereKey='';
        this.scene.backgroundIntensity=.82;
        this.scene.backgroundRotation.y=1.23;
        this.scene.environment=map;
        this.scene.environmentIntensity=.38;
        this.studio.environment=map;
        this.studio.environmentIntensity=.82;

      }),
      Promise.all([materialTexture('asphalt.jpg',true),materialTexture('asphalt-normal.jpg',false),materialTexture('rock.jpg',true),
        materialTexture('coast-sand.jpg',true)]).then(([asphalt,normal,rock,sand])=>{
        Object.assign(this.textures,{asphalt,normal,rock,sand});
        if(this.roads){this.scene.remove(this.roads);cleanup(this.roads);this.roads=makeRoads(this.textures);this.scene.add(this.roads);}
      }),
      Promise.all([materialTexture('meadow.jpg',true),materialTexture('meadow-normal.jpg',false)]).then(([meadow,meadowNormal])=>{
        Object.assign(this.textures,{meadow,meadowNormal});
        for(const entry of this.tiles.values()){entry.removeFromParent();cleanup(entry);}
        this.tiles.clear();
        this.tileAnchor='';
      }),
    ]);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(this.mount);
    this.resize();
  }

  get canvas() { return this.renderer.domElement; }
  whenAssets(){return this.assets;}

  private releaseMap() {
    for(const group of [this.roads,this.landmarks,this.city,...this.tiles.values()]){
      if(!group)continue;
      group.removeFromParent();
      cleanup(group);
    }
    this.coastalLamps?.removeFromParent();
    if(this.coastalLamps)cleanup(this.coastalLamps);
    this.coastalLamps=undefined;
    this.roads=this.landmarks=this.city=undefined;
    this.tiles.clear();
    this.pending=[];
    this.tileAnchor='';
    for(const art of this.cars.values()){
      art.root.removeFromParent();
      cleanup(art.root);
    }
    this.cars.clear();
    for(const art of this.parked){art.root.removeFromParent();cleanup(art.root);}
    this.parked=[];
  }

  private activateMap(drive: FreeDrive) {
    if(this.mapId===drive.world.id)return;
    this.releaseMap();
    this.mapId=drive.world.id;
    const urban=this.mapId==='neon';
    if(urban){
      this.city=freezeScenery(makeCity());
      this.scene.add(this.city);
    }else{
      this.roads=makeRoads(this.textures);
      this.landmarks=new T.Group();
      for(const point of aurelia.places)this.landmarks.add(batchScenery(landmark(point)));
      const pools=streetlights.map(({x,z,yaw})=>({x:x-Math.cos(yaw)*2,z:z+Math.sin(yaw)*2}));
      this.coastalLamps=streetGlow(pools,(x,z)=>drive.geometry.heightAt(x,z)+.23);
      this.scene.add(this.roads,this.landmarks,this.coastalLamps);
    }
    const boundary=playAreaBoundary(drive.world.id).barrier;
    const barriers=new T.Group();
    const rail=new T.MeshStandardMaterial({color:urban?0x7e898e:0x667166,roughness:.8});
    const posts=new T.MeshStandardMaterial({color:urban?0xc49761:0x8c795f,roughness:.78});
    for(let edge=1;edge<boundary.length;edge++){
      const from=boundary[edge-1],to=boundary[edge];
      const count=Math.ceil(Math.hypot(to.x-from.x,to.z-from.z)/(urban?12:10));
      const sample=(t:number)=>{
        const x=from.x+(to.x-from.x)*t,z=from.z+(to.z-from.z)*t;
        return new T.Vector3(x,drive.geometry.heightAt(x,z),-z);
      };
      for(let index=0;index<count;index++){
        const a=sample(index/count),b=sample((index+1)/count);
        const beam=new T.Mesh(new T.BoxGeometry(urban?.56:.18,urban?.88:.17,a.distanceTo(b)+.03),rail);
        beam.position.copy(a).lerp(b,.5);
        beam.position.y+=urban?.52:.75;
        beam.lookAt(b.clone().add(new T.Vector3(0,urban?.52:.75,0)));
        barriers.add(beam);
        const post=new T.Mesh(new T.BoxGeometry(.28,1.08,.28),posts);
        post.position.copy(a);post.position.y+=.51;
        barriers.add(post);
      }
    }
    const perimeter=batchScenery(barriers);
    if(urban)this.city?.add(perimeter);
    else this.landmarks?.add(perimeter);
    this.water.visible=!urban;
    this.atmosphereKey='';
    this.beamPose=[NaN,NaN,NaN];
    for(const [index,spot] of drive.geometry.parkedCars.entries()){
      const profile=index%2?vehicles.nomad:vehicles.strix;
      const art=new VehicleArt(profile,spot.paint,false,this.coachwork.get(profile.id));
      art.root.position.set(spot.x,drive.geometry.heightAt(spot.x,spot.z)+.17,-spot.z);
      art.root.rotation.y=-spot.yaw;
      this.parked.push(art);
      this.scene.add(freezeScenery(art.root));
    }
  }

  *load(drive: FreeDrive, quality: boolean) {
    this.activateMap(drive);
    yield { label: 'Road network and landmarks ready', percent: 22 };
    this.setQuality(quality);
    this.applyPlayer(drive,quality);
    yield { label: 'Vehicle geometry and paint ready', percent: 44 };
    if(drive.world.id==='neon'){
      yield { label: 'Cockpit and navigation ready', percent: 100 };
      return;
    }
    this.selectTiles(drive.x,drive.z);
    const total = this.pending.length;
    while(this.pending.length) {
      this.fillTiles(6);
      yield { label: `Coastal terrain · ${total - this.pending.length} / ${total} tiles`, percent: 44 + Math.round(47 * (1 - this.pending.length / total)) };
    }
    yield { label: 'Cockpit and navigation ready', percent: 100 };
  }

  private resize() {
    const w = Math.max(1,this.mount.clientWidth), h = Math.max(1,this.mount.clientHeight);
    this.camera.aspect = w/h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(devicePixelRatio,this.quality?1.45:1)*this.resolution);
    this.renderer.setSize(w,h);
  }

  orbitBy(offset: number) { this.orbitTarget += offset; }
  inspectVehicle(close:boolean){this.inspection=close;}

  private setQuality(quality: boolean) {
    if (quality === this.quality) return;
    this.quality = quality;
    for (const entry of this.tiles.values()) { this.scene.remove(entry); cleanup(entry); }
    this.tiles.clear();
    this.tileAnchor = '';
    this.resize();
  }

  private selectTiles(x: number,z: number) {
    const tx=Math.floor(x/tile),tz=Math.floor(z/tile),anchor=tx+':'+tz;
    if(anchor===this.tileAnchor) return;
    this.tileAnchor=anchor;
    const radius = this.quality ? 3 : 2;
    this.pending=[];
    for(const [key,mesh] of this.tiles) {
      const [px,pz]=key.split(':').map(Number);
      if(Math.abs(px-tx)<=radius+1&&Math.abs(pz-tz)<=radius+1) continue;
      this.scene.remove(mesh);cleanup(mesh);this.tiles.delete(key);
    }
    for(let i=-radius;i<=radius;i++) for(let j=-radius;j<=radius;j++){
      const px=tx+i,pz=tz+j;
      if(px>4||px<-5||pz>5||pz<-5||this.tiles.has(px+':'+pz)) continue;
      this.pending.push({x:px,z:pz});
    }
    this.pending.sort((a,b)=>Math.hypot(a.x-tx,a.z-tz)-Math.hypot(b.x-tx,b.z-tz));
  }

  private fillTiles(limit: number) {
    for(let i=0;i<limit;i++){
      const point=this.pending.shift();
      if(!point) break;
      const mesh=terrainTile(point.x,point.z,this.quality,this.textures);
      this.tiles.set(point.x+':'+point.z,mesh);
      this.scene.add(mesh);
    }
  }

  private applyPlayer(drive: FreeDrive,quality:boolean) {
    const asset=drive.vehicle.id==='nomad'?'nomad-tourer':
      drive.vehicle.id==='strix'&&quality&&this.coachwork.has('hero-strix')?'hero-strix':drive.vehicle.id;
    if (!this.player||this.vehicle!==asset) {
      if(this.player){this.player.root.removeFromParent();cleanup(this.player.root);}
      this.player=new VehicleArt(drive.vehicle,drive.paint,true,this.coachwork.get(asset));
      if(this.cabin){this.cabin.root.removeFromParent();cleanup(this.cabin.root);}
      this.cabin=new CabinArt(drive.vehicle);
      this.camera.add(this.cabin.root);
      this.vehicle=asset;
    }
    this.player.setColor(drive.paint);
    return this.player;
  }

  private applyAtmosphere(drive:FreeDrive,mode:Atmosphere){
    const key=drive.world.id+mode;
    if(this.atmosphereKey===key)return;
    this.atmosphereKey=key;
    this.lastLightMode=mode;
    const atmosphere=sceneLight(drive.world.id,mode);
    const coast=drive.world.id!=='neon';
    const sky=this.sky.material as T.ShaderMaterial;
    const original=coast&&mode==='daylight'||!coast&&mode==='sunset';
    this.horizon.setHex(original?drive.world.sky.horizon:atmosphere.horizon);
    this.upper.setHex(original?drive.world.sky.upper:atmosphere.upper);
    this.fog.color.copy(this.horizon);
    sky.uniforms.glow.value=atmosphere.glow;
    sky.uniforms.pitch.value=coast&&mode==='sunset'?.075:.19;
    this.sun.intensity=coast&&mode==='daylight'&&!this.environmentMap?3.16:atmosphere.sun;
    this.sun.color.setHex(coast&&mode==='sunset'?0xffba84:mode==='night'?0xa0b9ef:0xffdbaf);
    this.air.intensity=atmosphere.fill;
    this.scene.environmentIntensity=atmosphere.reflection;
    this.water.material.uniforms.tone.value.setHex(atmosphere.water);
    const hdr=coast&&mode==='daylight'?this.environmentMap:undefined;
    this.scene.background=hdr??null;
    this.sky.visible=!hdr;
    const city=this.city?.userData.glazing as T.MeshBasicMaterial|undefined;
    city?.color.setHex(mode==='daylight'?0xb7c2c8:0xffffff);
    const pools=this.city?.userData.streetGlow as T.InstancedMesh|undefined;
    if(pools)pools.visible=mode==='night';
    if(this.coastalLamps)this.coastalLamps.visible=mode==='night';
  }

  private placeBeam(drive:FreeDrive){
    if(this.beamPose[0]===drive.x&&this.beamPose[1]===drive.z&&this.beamPose[2]===drive.yaw)return;
    this.beamPose[0]=drive.x;this.beamPose[1]=drive.z;this.beamPose[2]=drive.yaw;
    const sin=Math.sin(drive.yaw),cos=Math.cos(drive.yaw);
    const pos=this.beam.geometry.attributes.position,uv=this.beam.geometry.attributes.uv;
    for(let i=0;i<pos.count;i++){
      const along=2.1+uv.getY(i)*34;
      const side=(uv.getX(i)-.5)*(2.2+along*.35);
      const x=drive.x+sin*along+cos*side,z=drive.z+cos*along-sin*side;
      pos.setXYZ(i,x,drive.geometry.heightAt(x,z)+(drive.world.id==='neon'?.045:.223),-z);
    }
    pos.needsUpdate=true;
  }

  render(drive: FreeDrive, options: RenderOptions) {
    const then = performance.now();
    if(options.mode!=='garage')this.activateMap(drive);
    const {heightAt,obstacleContact}=drive.geometry;
    const urban=drive.world.id==='neon';
    this.setQuality(options.quality);
    if(this.resolution!==options.resolution){this.resolution=options.resolution;this.resize();}
    const { mode, dt, motion } = options;
    const studio=mode==='garage', preview=mode==='preview', pit=mode==='pit';
    const lighting=sceneLight(drive.world.id,options.atmosphere);
    const lamps=options.lamps==='on'||options.lamps==='auto'&&lighting.lamp;
    const player=this.applyPlayer(drive,options.quality||studio||preview);
    this.renderer.shadowMap.enabled=options.high;
    if(this.cabin)this.cabin.root.visible=mode==='cockpit';
    const scene=studio?this.studio:this.scene;
    if(player.root.parent!==scene) scene.add(player.root);
    const change=this.lastMode!==mode;
    const smoothing=change&&(studio||this.lastMode==='garage'||preview||this.lastMode==='preview')?1:1-Math.exp(-dt*(3.2+options.camera*7));
    this.lastMode=mode;
    const paintYaw = preview&&!urban ? -1.26 : drive.yaw;
    this.beam.visible=!studio&&!preview&&!pit&&lamps;
    if(this.beam.visible)this.placeBeam(drive);
    if (studio) {
      if(motion&&!this.inspection)this.orbitTarget+=dt*.11;
      this.orbit+=(this.orbitTarget-this.orbit)*(motion?1-Math.exp(-dt*8):1);
      player.root.visible=true;
      player.root.position.set(0,0,0);
      player.root.rotation.set(0,-.34,0,'YXZ');
      player.animate(0,0,0,0,0,0,options.lamps==='on');
      const showroomAngle=this.orbit+2.08;
      const radius=this.inspection?4.2:5.5;
      this.destination.set(Math.sin(showroomAngle)*radius+1.5,this.inspection?1.24:1.65,Math.cos(showroomAngle)*radius);
      this.look.set(this.camera.aspect<.8?.20:-1.57,this.camera.aspect<.8?-1.32:.75,0);
    } else {
      const x = preview&&!urban?659:drive.x,z = preview&&!urban?-574:drive.z;
      if(!urban){this.selectTiles(x,z);this.fillTiles(preview?6:2);}
      const y=heightAt(x,z)+.17;
      player.root.position.set(x,y,-z);
      player.root.rotation.set(0,-paintYaw,0,'YXZ');
      player.root.visible = mode!=='cockpit';
      player.showDamage(drive.vehicle,drive.frontDamage,drive.rearDamage);
      player.animate(drive.distance,drive.steering,drive.speed,drive.vehicle.suspension,drive.braking,drive.bodyPitch,lamps);
      if(motion) this.oceanTime+=dt;
      this.water.material.uniforms.time.value=this.oceanTime;
      this.applyAtmosphere(drive,options.atmosphere);
      this.fog.far=urban?365:options.quality?850:550;
      this.sun.target.position.set(x,y,-z);
      this.sun.position.set(x-32,y+(options.atmosphere==='sunset'&&!urban?24:61),-z-46);
      for (const [car, art] of this.cars) {
        if (!drive.traffic.includes(car)) {
          art.root.removeFromParent();cleanup(art.root);this.cars.delete(car);
        } else art.root.visible = !preview && Math.hypot(car.x-x,car.z-z) < 425;
      }
      if(!preview) for(const car of drive.traffic) {
        if(Math.hypot(car.x-x,car.z-z)>425)continue;
        let art = this.cars.get(car);
        if(!art) {
          const {asset,length,width,height}=trafficClasses[car.kind??'sedan'];
          const base=height>1.7?vehicles.nomad:vehicles.strix;
          const profile={...base,length,width,roof:height};
          art = new VehicleArt(profile,[0x809394,0x913c36,0xe3d6b9,0x4d6962,0x35465c][car.paint],false,
            this.coachwork.get('npc-'+asset)??this.coachwork.get(base.id));
          this.cars.set(car,art);this.scene.add(art.root);
        }
        art.root.position.set(car.x,heightAt(car.x,car.z)+.14,-car.z);
        art.root.rotation.y=-car.yaw;
        art.showDamage(trafficClasses[car.kind??'sedan'],car.frontDamage,car.rearDamage);
        art.animate(car.distance??0,0,car.speed,0,car.brake,0,lighting.lamp);
      }
      const roughness=drive.surface==='Asphalt'?.39:drive.surface==='Curb'?1:.76;
      const bob=motion?Math.sin(drive.distance*.91)*Math.min(.055,Math.abs(drive.speed)*.002)*drive.vehicle.suspension*options.shake*roughness:0;
      const sin=Math.sin(paintYaw),cos=Math.cos(paintYaw);
      if(preview) {
        const slope=(dx:number,dz:number,width:number)=>
          Math.atan2(heightAt(x+dx*width,z+dz*width)-heightAt(x-dx*width,z-dz*width),2*width);
        player.root.rotation.x=slope(sin,cos,1.4);
        player.root.rotation.z=slope(cos,-sin,.8);
        const drift=motion?Math.sin(this.oceanTime*.19)*.66:0;
        this.destination.set(x-6.7+drift,y+(options.opening?1.45:1.68),-z+3.65);
        this.look.set(x-1.25,y+.90,-z-1.25);
      } else if(pit) {
        const drift=motion?Math.sin(this.oceanTime*.22)*1.7:0;
        this.destination.set(x-9+drift,y+5.1,-z-7.4);
        this.look.set(x+11,y+1.72,-z+10);
      } else if(mode==='cockpit') {
        this.destination.set(x-cos*.26,y+drive.vehicle.eye+bob,-z-sin*.26);
        this.look.set(x+sin*55,y+drive.vehicle.eye+bob+Math.sin(drive.bodyPitch)*2.5,-z-cos*55);
      } else if(mode==='hood'){
        this.destination.set(x+sin*1.19,y+drive.vehicle.eye*.88+bob,-z-cos*1.19);
        this.look.set(x+sin*55,y+drive.vehicle.eye-1.4+bob,-z-cos*55);
      } else {
        let chase=(mode==='far-chase'?drive.vehicle.chase+5.3:drive.vehicle.chase)+Math.abs(drive.speed)*.028;
        for(let distance=1;distance<chase;distance+=.8){
          if(obstacleContact(x-sin*distance,z-cos*distance,paintYaw,.46,.38)){chase=Math.max(1,distance-.7);break;}
        }
        const backX=x-sin*chase,backZ=z-cos*chase;
        this.destination.set(backX,Math.max(y,heightAt(backX,backZ)) + drive.vehicle.eye + (mode==='far-chase'?2.24:1.14)+bob,-backZ);
        this.look.set(x+sin*12,y+.91,-z-cos*12);
      }
    }
    const blend=motion?smoothing:1;
    const film=preview?-9.5:0;
    const fov=mode==='garage'&&this.camera.aspect<.8?70:mode==='garage'||preview?61:options.fov;
    if(this.camera.filmOffset!==film||this.camera.fov!==fov){
      this.camera.filmOffset=film;
      this.camera.fov=fov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.position.lerp(this.destination,blend);
    this.target.lerp(this.look,blend);
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.cameraMatrix.multiplyMatrices(this.camera.projectionMatrix,this.camera.matrixWorldInverse));
    this.metrics.trafficVisible=0;
    for(const art of this.cars.values()){
      this.npcSphere.center.copy(art.root.position);
      if(art.root.visible&&this.frustum.intersectsSphere(this.npcSphere))this.metrics.trafficVisible++;
    }
    if(motion&&!preview&&mode!=='garage'&&!pit){
      if(mode==='cockpit')this.camera.rotateZ(drive.steering*.02*options.shake);
      this.camera.rotateX(drive.hit**4*drive.impactStrength*.022*options.shake);
    }
    this.sky.position.copy(this.camera.position);
    if(this.cabin&&mode==='cockpit'){
      const now=performance.now();
      this.cabin.update(drive.speed,drive.gear,drive.steering,now,drive.rpm/drive.vehicle.redline);
      if(options.high&&now-this.lastReflection>150){
        const y=heightAt(drive.x,drive.z)+drive.vehicle.eye+.22;
        this.mirrorCamera.position.set(drive.x,y,-drive.z);
        this.mirrorCamera.lookAt(drive.x-Math.sin(drive.yaw)*35,y,-drive.z+Math.cos(drive.yaw)*35);
        this.cabin.root.visible=false;
        this.renderer.setRenderTarget(this.mirrorTarget);
        this.renderer.render(this.scene,this.mirrorCamera);
        this.renderer.setRenderTarget(null);
        this.cabin.root.visible=true;
        this.lastReflection=now;
      }
      this.cabin.mirror(options.high?this.mirrorTarget.texture:undefined);
    }
    this.renderer.render(scene,this.camera);
    Object.assign(this.metrics,{calls:this.renderer.info.render.calls,triangles:this.renderer.info.render.triangles,
      drawMs:performance.now()-then,width:this.canvas.width,height:this.canvas.height,
      geometries:this.renderer.info.memory.geometries,textures:this.renderer.info.memory.textures,terrainTiles:this.tiles.size,mapId:this.mapId,atmosphere:this.lastLightMode,headlights:this.beam.visible});
  }

  destroy() {
    this.disposed=true;
    this.observer.disconnect();
    this.releaseMap();
    cleanup(this.scene);cleanup(this.studio);
    for(const model of this.coachwork.values())cleanup(model);
    this.environmentMap?.dispose();
    for(const texture of Object.values(this.textures))texture.dispose();
    this.mirrorTarget.dispose();
    this.renderer.dispose();
    this.canvas.remove();
  }
}
