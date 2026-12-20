import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Vehicle } from '../../../packages/vehicles.ts';

const standard = (color: number, metalness = 0.05, roughness = 0.64) => new T.MeshStandardMaterial({ color, metalness, roughness });

export function batchStrix(source:T.Group) {
  const model=new T.Group();
  const groups=new Map<string,T.Group>();
  const batches=new Map<string,{parent:T.Group;material:T.Material;parts:T.BufferGeometry[]}>();
  const rotate=new T.Matrix4().makeRotationY(-Math.PI/2);
  source.updateMatrixWorld(true);
  source.traverse(node=>{
    if(!(node instanceof T.Mesh)||Array.isArray(node.material))return;
    if(/Seat|Headrest/.test(node.name)||/Performance Leather|Carbon Leather|Black Glass Display/.test(node.material.name))return;
    const corner=node.name.match(/^(Front|Rear)_(Left|Right)_(?:Tire|Rim|Hub|Spoke|Sidewall)/);
    const wheel=corner?corner[1]+'Wheel'+corner[2]:'';
    let parent=groups.get(wheel);
    if(!parent){
      parent=wheel?new T.Group():model;
      parent.name=wheel;
      if(wheel)model.add(parent);
      groups.set(wheel,parent);
    }
    const key=wheel+':'+node.material.uuid;
    let batch=batches.get(key);
    if(!batch){
      batch={parent,material:node.material,parts:[]};
      batches.set(key,batch);
    }
    const part=node.geometry.index?node.geometry.toNonIndexed():node.geometry.clone();
    for(const name of Object.keys(part.attributes)){
      if(name!=='position'&&name!=='normal')part.deleteAttribute(name);
    }
    if(!part.hasAttribute('normal'))part.computeVertexNormals();
    const transform=node.matrixWorld.clone();
    const wheelPart=corner??node.name.match(/^(Front|Rear)_(Left|Right)_(?:Brake|Caliper)/);
    if(wheelPart)transform.elements[14]+=wheelPart[2]==='Left'?-.135:.135;
    part.applyMatrix4(transform.premultiply(rotate));
    batch.parts.push(part);
  });
  for(const {parent,material,parts} of batches.values()){
    const geometry=mergeGeometries(parts);
    if(geometry)parent.add(new T.Mesh(geometry,material.clone()));
    parts.forEach(part=>part.dispose());
  }
  return model;
}

export function finishCoachwork(source:T.Group) {
  source.traverse(node=>{
    if(!(node instanceof T.Mesh)||!/Cube/.test(node.parent?.name??node.name)&&!/Cube/.test(node.name))return;
    const position=node.geometry.getAttribute('position'),normal=node.geometry.getAttribute('normal');
    if(!normal)return;
    const positions=new Map<string,number[]>();
    for(let index=0;index<position.count;index++){
      const key=[position.getX(index),position.getY(index),position.getZ(index)].map(value=>Math.round(value*10000)).join(',');
      const group=positions.get(key)??[];
      group.push(index);
      positions.set(key,group);
    }
    const original=normal.clone(),base=new T.Vector3(),candidate=new T.Vector3(),sum=new T.Vector3();
    for(const group of positions.values())for(const index of group){
      base.fromBufferAttribute(original,index);
      sum.set(0,0,0);
      for(const other of group){
        candidate.fromBufferAttribute(original,other);
        if(base.dot(candidate)>.77)sum.add(candidate);
      }
      sum.normalize();
      normal.setXYZ(index,sum.x,sum.y,sum.z);
    }
    normal.needsUpdate=true;
  });
}

function loft(rows: number[][], width: number, material: T.Material, arches?:{length:number;radius:number}, smooth=true) {
  if(smooth){
    const authored=rows;
    rows=authored.flatMap((row,i)=> {
      if(i===authored.length-1)return [row];
      const previous=authored[Math.max(0,i-1)], next=authored[i+1], beyond=authored[Math.min(authored.length-1,i+2)];
      return Array.from({length:5},(_,step)=>{
        const t=step/5;
        return row.map((value,column)=>{
          if(column===0)return value+(next[column]-value)*t;
          const a=(next[column]-previous[column])*.32,b=(beyond[column]-value)*.32,d=next[column]-value;
          return value+t*(a+t*(3*d-a*2-b+t*(a+b-2*d)));
        });
      });
    });
  }
  const positions: number[] = [], indices: number[] = [];
  for (const [z, y, shoulder, span, crown] of rows) {
    const w = width * span / 2;
    const distance=arches?Math.min(Math.abs(z+arches.length*.325),Math.abs(z-arches.length*.32)):Infinity;
    const recess=arches&&distance<arches.radius+.05?Math.sqrt(1-(distance/(arches.radius+.05))**2):0;
    const cut=Math.min(shoulder*.74,recess*shoulder*.82);
    const lower=y+cut;
    positions.push(-w*.86,lower,z,-w*.97,lower+Math.max(.022,shoulder*.28-cut*.25),z,-w,Math.max(lower+.03,y+shoulder*.64),z,
      -w*.96,y+shoulder*.88,z,-w*.76,y+shoulder+crown,z,-w*.45,y+shoulder+crown+.021,z,
      w*.45,y+shoulder+crown+.021,z,w*.76,y+shoulder+crown,z,w*.96,y+shoulder*.88,z,w,Math.max(lower+.03,y+shoulder*.64),z,
      w*.97,lower+Math.max(.022,shoulder*.28-cut*.25),z,w*.86,lower,z);
  }
  const facets = 12;
  for (let r = 1; r < rows.length; r++) for (let j = 0; j < facets; j++) {
    const a = (r - 1) * facets + j, b = (r - 1) * facets + (j + 1) % facets;
    indices.push(a,b,b+facets,a,b+facets,a+facets);
  }
  for (let j = 1; j < facets - 1; j++) {
    const last = (rows.length - 1) * facets;
    indices.push(0,j+1,j,last,last+j,last+j+1);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return new T.Mesh(geo, material);
}

export class VehicleArt {
  readonly root = new T.Group();
  readonly body = new T.Group();
  private wheels: { pivot: T.Group; rotor: T.Group; steering: boolean }[] = [];
  private shadow: T.Mesh;
  private paint: T.MeshPhysicalMaterial;
  private headLamps:T.MeshStandardMaterial[]=[];
  private brakeLights:T.MeshStandardMaterial;
  private pitch=0;
  private lastSpeed=0;
  private impactMarks:Partial<Record<"front"|"rear",T.Group>>={};

  constructor(profile: Vehicle, color: number, detailed: boolean, asset?:T.Group) {
    const nomad = profile.id === 'nomad';
    const metro=profile.id==='metro',rift=profile.id==='rift';
    const tall=nomad||metro;
    const half = profile.length / 2;
    const wheel = profile.wheels;
    this.paint = new T.MeshPhysicalMaterial({ color, metalness: 0.48, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.16, side: T.DoubleSide });
    this.brakeLights=new T.MeshStandardMaterial({color:0xcf261c,emissive:0xf62816,emissiveIntensity:.55,roughness:.22});
    if(asset)this.addCoachwork(asset,profile,detailed);
    else {
    const dark = standard(0x171b20, 0.22,.42);
    const glass = new T.MeshPhysicalMaterial({ color: 0x213743, metalness: .36, roughness: .18, clearcoat: .82, side: T.DoubleSide });
    this.body.add(loft([
      [-half,.25,nomad?.60:.26,.80,.012], [-half+.18,.20,nomad?.74:.39,.95,.045],
      [-half+.43,.19,nomad?.82:.51,1.03,.073],[-half+.81,.27,nomad?.78:.51,.99,.092],
      [-.51,.20,nomad?.84:.49,.93,.035],[.48,.21,nomad?.81:.49,.97,.036],
      [half-.50,.23,nomad?.82:.52,1.02,.065],[half-.18,.24,nomad?.73:.44,.93,.045],[half,.30,nomad?.56:.31,.87,0]
    ], profile.width, this.paint,{length:profile.length,radius:wheel},detailed));
    const belt = nomad ? .93 : metro?.76:rift?.71:.66, rise = profile.roof - belt;
    this.body.add(loft([
      [nomad?-1.34:metro?-1.13:-1.22,belt,.02,.85,0], [tall?-.73:-.53,belt,rise*.85,.80,rise*.15],
      [nomad?1.37:metro?1.12:rift?.72:.53,belt,rise*.86,.79,rise*.14], [nomad?1.8:metro?1.61:1.42,belt,.025,.85,0]
    ], profile.width, glass));
    this.body.add(loft([
      [tall?-.78:-.56,profile.roof-.09,.027,.70,.033], [tall?-.63:-.35,profile.roof-.06,.035,.72,.02],
      [nomad?1.19:metro?.96:rift?.62:.44,profile.roof-.06,.028,.70,.016], [nomad?1.39:metro?1.15:rift?.78:.57,profile.roof-.105,.027,.62,.024]
    ], profile.width, this.paint));

    const box = (dimensions: number[], pos: number[], mat: T.Material) => {
      const item = new T.Mesh(new T.BoxGeometry(...dimensions as [number,number,number]), mat);
      item.position.set(...pos as [number,number,number]);
      this.body.add(item);
      return item;
    };
    box([profile.width*.89,.12,.18],[0,.26,half-.02],dark);
    box([profile.width*.85,.09,.12],[0,.24,-half-.035],dark);
    box([nomad?.87:1.17,nomad?.22:.12,.05],[0,nomad?.56:.34,-half-.018],dark);
    const front = new T.MeshStandardMaterial({color:0xd6edf4,roughness:.26,metalness:.36,emissive:0xa5e0ff,emissiveIntensity:.65});
    this.headLamps.push(front);
    const rear = this.brakeLights;
    for (const side of [-1,1]) {
      box([nomad?.27:.45,.075,.055],[side*profile.width*.30,nomad?.77:.515,-half-.005],front);
      box([nomad?.19:.41,.075,.05],[side*profile.width*.31,nomad?.79:.53,half+.01],rear);
      box([.16,.08,.20],[side*(profile.width/2+.038),belt+.02,-.49],dark);
      if (detailed) {
        box([.043,.036,.23],[side*profile.width*.477,belt-.10,.22],dark);
        box([.06,.115,profile.length*.43],[side*profile.width*.48,.27,0],dark);
        box([.032,.092,nomad?2.45:1.57],[side*profile.width*.410,belt+.047,nomad?.34:.15],dark);
        box([.035,nomad?.68:.31,.092],[side*profile.width*.393,belt+(nomad?.39:.19),.19],dark);
        box([nomad?.32:.43,.032,.047],[side*profile.width*.301,nomad?.798:.563,half+.028],rear);
      }
      for (const z of [-half*.65,half*.64]) {
        const pivot = new T.Group(), rotor = new T.Group();
        pivot.position.set(side * (profile.width*.49), wheel, z);
        const tread=nomad?.145:.128;
        const tire=new T.Mesh(detailed?new T.LatheGeometry([
          new T.Vector2(wheel*.66,-tread*.91),new T.Vector2(wheel*.84,-tread),
          new T.Vector2(wheel*.96,-tread*.87),new T.Vector2(wheel,-tread*.68),
          new T.Vector2(wheel,tread*.68),new T.Vector2(wheel*.96,tread*.87),
          new T.Vector2(wheel*.84,tread),new T.Vector2(wheel*.66,tread*.91),
        ],34):new T.CylinderGeometry(wheel,wheel,tread*2,11),standard(0x17191b,.06,.88));
        tire.rotation.z = Math.PI / 2;
        rotor.add(tire);
        const rim = new T.Mesh(new T.CylinderGeometry(wheel*.71,wheel*.71,.025,detailed?20:8),standard(nomad?0x525a5b:0xa2a9ad,.57));
        rim.rotation.z = Math.PI / 2;
        rim.position.x = side*(nomad?.149:.131);
        rotor.add(rim);
        if (detailed) for (let i = 0; i < 6; i++) {
          const spoke = new T.Mesh(new T.BoxGeometry(.028,.04,wheel*.57),dark);
          const phase = i * Math.PI / 3;
          spoke.position.set(side*.162,Math.sin(phase)*wheel*.34,Math.cos(phase)*wheel*.34);
          spoke.rotation.x = -phase;
          rotor.add(spoke);
        }
        pivot.add(rotor);
        this.root.add(pivot);
        this.wheels.push({ pivot, rotor, steering: z < 0 });
      }
    }
    if(detailed&&(metro||rift)){
      const trim=standard(rift?0x939da8:0x323a40,.62,.33);
      box([profile.width*(rift?.72:.62),rift?.069:.15,.13],[0,.38,-half-.006],dark);
      box([profile.width*.50,.024,.065],[0,rift?.427:.40,-half-.069],trim);
      box([profile.width*.55,.06,.16],[0,.384,half+.015],trim);
      for(const side of [-1,1]){
        box([.03,.05,.31],[side*profile.width*.47,.63,0],trim);
        box([.04,metro?.48:.30,.10],[side*profile.width*.38,belt+(metro?.26:.19),.21],dark);
        if(metro)box([.10,.25,.055],[side*profile.width*.39,.71,half-.018],rear);
      }
      if(rift)box([1.27,.042,.13],[0,.71,half-.27],trim);
    }
    if (nomad && detailed) for (const side of [-1,1]) box([.07,.07,1.92],[side*.65,profile.roof+.015,.22],dark);
    if(nomad&&detailed){
      const aluminium=standard(0x9facad,.68,.31);
      const rubber=standard(0x212524,.12,.59);
      box([1.43,.25,.145],[0,.67,-half+.033],dark);
      for(let row=0;row<4;row++)box([1.08,.017,.06],[0,.611+row*.044,-half-.046],aluminium);
      box([1.26,.09,.23],[0,.37,-half+.014],aluminium);
      box([1.30,.10,.17],[0,.33,half+.035],aluminium);
      box([.37,.092,.03],[0,.63,half+.112],dark);
      for(const side of [-1,1]){
        box([.28,.15,.15],[side*.727,.58,-half+.03],rubber);
        box([.31,.026,.04],[side*.646,.838,-half+.037],front);
        box([.045,.13,.074],[side*.811,.763,-half+.044],front);
        box([.024,.29,.05],[side*.791,.77,half-.068],rear);
        box([.05,.096,2.49],[side*.992,.412,.14],rubber);
        box([.023,.042,1.94],[side*1.011,.44,.124],aluminium);
        for(const z of [-.51,.59])box([.028,.026,.19],[side*.966,.886,z],aluminium);
        for(const z of [-half*.65,half*.64]){
          const arch=new T.Mesh(new T.TorusGeometry(wheel*1.08,.037,6,23,Math.PI),rubber);
          arch.rotation.y=Math.PI/2;
          arch.position.set(side*.973,wheel+.012,z);
          this.body.add(arch);
        }
      }
      for(const z of [-.54,1.05])box([1.44,.05,.10],[0,profile.roof+.06,z],aluminium);
    }
    if(detailed){
      box([.23,.092,.023],[0,nomad?.58:.47,half+.049],standard(0xcdcfba,.08));
      box([.31,.037,.041],[0,nomad?.83:.61,half+.016],standard(0xb3b6ac,.53));
    }
    }
    this.shadow = new T.Mesh(new T.PlaneGeometry(profile.width * 2,profile.length * 1.4),new T.ShaderMaterial({
      transparent:true, depthWrite:false,
      vertexShader:'varying vec2 tex; void main(){tex=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader:'varying vec2 tex; void main(){gl_FragColor=vec4(0.02,0.04,0.05,0.52*(1.0-smoothstep(0.19,0.51,length(tex-0.5))));}'
    }));
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = .055;
    this.root.add(this.shadow, this.body);
    const animated=new Set<T.Object3D>([this.root,this.body]);
    for(const {pivot,rotor} of this.wheels){animated.add(pivot);animated.add(rotor);}
    this.root.traverse(object=>{
      if(animated.has(object))return;
      object.updateMatrix();
      object.matrixAutoUpdate=false;
    });
    if(detailed)this.body.traverse(mesh=>{if(mesh instanceof T.Mesh)mesh.castShadow=true;});
  }

  private addCoachwork(asset:T.Group,profile:Vehicle,detailed:boolean){
    const model=asset.clone(true);
    const bounds=new T.Box3().setFromObject(model), size=bounds.getSize(new T.Vector3());
    model.traverse(node=>{
      if(!(node instanceof T.Mesh))return;
      node.geometry=node.geometry.clone();
      const source=node.material as T.MeshStandardMaterial;
      if(/^(White|Orange|Paint)$|Spectral Blue/i.test(source.name))node.material=this.paint;
      else if(/TailLights?|Tail Lamp/i.test(source.name))node.material=this.brakeLights;
      else{
        const mat=source.clone();
        if(/Windows|Smoked Smart Glass|^Glass$/i.test(source.name)){
          mat.color.setHex(0x132b35);mat.metalness=.42;mat.roughness=.21;
          if(mat instanceof T.MeshPhysicalMaterial)mat.transmission=0;
        }
        if(/Headlights?|Headlamp/i.test(source.name)){mat.emissive.setHex(0xdce9f1);mat.emissiveIntensity=.36;this.headLamps.push(mat);}
        node.material=mat;
      }
      node.castShadow=detailed;
    });
    const wheels:T.Object3D[]=[];
    model.traverse(node=>{
      if(/^Wheel_[FR][LR]$|(?:Front|Rear)Wheel|SUV_.*Wheel/i.test(node.name))wheels.push(node);
    });
    for(const wheel of wheels){
      if(wheel.parent!==model)model.attach(wheel);
      const pivot=new T.Group(),rotor=new T.Group();
      const center=new T.Box3().setFromObject(wheel).getCenter(new T.Vector3());
      pivot.position.copy(center);
      wheel.position.sub(center);
      rotor.add(wheel);
      pivot.add(rotor);
      model.add(pivot);
      this.wheels.push({pivot,rotor,steering:/Front|^Wheel_F/.test(wheel.name)});
    }
    model.scale.set(profile.width/size.x,profile.roof/size.y,profile.length/size.z);
    model.rotation.y=Math.PI;
    model.position.y=-bounds.min.y*model.scale.y;
    this.body.add(model);
    const mirror=standard(0x242e34,.54,.28);
    for(const side of [-1,1]){
      const housing=new T.Mesh(new T.SphereGeometry(.106,12,8),mirror);
      housing.scale.set(1.1,.38,.62);
      housing.position.set(side*(profile.width/2+.018),profile.roof*.73,-profile.length*.12);
      this.body.add(housing);
    }
  }

  setColor(color: number) { this.paint.color.setHex(color); }

  showDamage(profile:Pick<Vehicle,'width'|'length'>&({roof:number}|{height:number}), front=0, rear=0) {
    for(const [end,intensity] of [['front',front],['rear',rear]] as const){
      let marks=this.impactMarks[end];
      if(!marks&&intensity>0){
        marks=new T.Group();
        const edge=end==='front'?-1:1;
        marks.position.set(profile.width*.14,Math.min(.55,('roof' in profile?profile.roof:profile.height)*.31),edge*(profile.length*.5+.006));
        const scuff=new T.MeshBasicMaterial({color:0x202322,side:T.DoubleSide});
        const exposed=new T.MeshBasicMaterial({color:0xc7cbc5,side:T.DoubleSide});
        for(let i=0;i<3;i++){
          const mark=new T.Mesh(new T.PlaneGeometry(profile.width*(.18+i*.052),.013+i*.008),i===1?exposed:scuff);
          mark.position.set(-i*.043,i*.047,i*.002*edge);
          mark.rotation.z=.10-i*.10;
          marks.add(mark);
        }
        this.body.add(marks);
        this.impactMarks[end]=marks;
      }
      if(marks){
        marks.visible=intensity>0;
        marks.scale.setScalar(.58+intensity*.72);
      }
    }
  }
  animate(distance: number, steering: number, speed: number, suspension: number, brake=0,grade=0,lamps=false) {
    this.brakeLights.emissiveIntensity=(lamps?.88:.48)+brake*2.2;
    for(const lamp of this.headLamps)lamp.emissiveIntensity=lamps?2.8:.55;
    this.pitch+=(Math.max(-.05,Math.min(.05,(speed-this.lastSpeed)*.12))-this.pitch)*.18;
    this.lastSpeed=speed;
    this.body.rotation.x=grade-this.pitch*suspension;
    this.body.rotation.z = steering * Math.min(1, Math.abs(speed) / 18) * suspension * 0.12;
    for (const wheel of this.wheels) {
      wheel.pivot.rotation.y = wheel.steering ? -steering * 0.42 : 0;
      wheel.rotor.rotation.x = distance * 2.8;
    }
  }
}
