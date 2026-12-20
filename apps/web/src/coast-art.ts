import * as T from 'three';
import {batchScenery,freezeScenery} from './static-scenery.ts';
import { aurelia, coastAt, heightAt, junctions, locationAt, nearbyRoad, type Place, type Point } from '../../../packages/aurelia.ts';
import {guardrails,landscapeProps,parkingBays,streetlights,terrainTileSize,villageBuildings,worldRandom as random} from '../../../packages/aurelia-props.ts';
export type CoastMaterials={asphalt?:T.Texture;normal?:T.Texture;rock?:T.Texture;meadow?:T.Texture;meadowNormal?:T.Texture;sand?:T.Texture};

const material = (color: number, roughness = .86) => new T.MeshStandardMaterial({ color, roughness });
const atJunction = (point: Point) => junctions.some(node=>Math.hypot(node.x-point.x,node.z-point.z)<15);
const nearJunction = (point: Point) => junctions.some(node=>Math.hypot(node.x-point.x,node.z-point.z)<33);
function grain(mat: T.MeshStandardMaterial, amount: number) {
  mat.customProgramCacheKey=()=>`surface-${amount}`;
  mat.onBeforeCompile = shader=>{
    shader.vertexShader='varying vec2 vGrain;\n'+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n vGrain=position.xz;');
    shader.fragmentShader='varying vec2 vGrain;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec2 grainCoord=floor(vGrain*19.0);
      float dots=fract(sin(dot(grainCoord,vec2(12.9898,78.233)))*43758.5453);
      float aliasFade=1.0-smoothstep(.017,.28,max(length(dFdx(vGrain)),length(dFdy(vGrain))));
      float weathering=sin(vGrain.x*.53)*sin(vGrain.y*.62)*.5+sin(vGrain.y*.24+vGrain.x*.29)*.5;
      diffuseColor.rgb*=1.0+${amount.toFixed(3)}*((dots-.5)*aliasFade+.36*weathering);
    `);
  };
  return mat;
}
function box(group: T.Group, mat: T.Material, x:number,y:number,z:number,w:number,h:number,d:number) {
  const item = new T.Mesh(new T.BoxGeometry(w,h,d),mat);
  item.position.set(x,y,-z);
  group.add(item);
  return item;
}
function roadRibbon(path: Point[], left: number, right: number, lift: number, mat: T.Material) {
  const positions: number[] = [], indices: number[] = [],uvs:number[]=[];
  for (const [i, point] of path.entries()) {
    const a = path[Math.max(i-1,0)], b = path[Math.min(i+1,path.length-1)];
    const norm = Math.hypot(b.x-a.x,b.z-a.z) || 1;
    for (const edge of [left,right]) {
      const x = point.x + (b.z - a.z) * edge / norm;
      const z = point.z - (b.x - a.x) * edge / norm;
      positions.push(x,heightAt(x,z)+lift,-z);
      uvs.push(x/7,z/7);
    }
    if (i) { const fac = i * 2; indices.push(fac-2,fac-1,fac,fac,fac-1,fac+1); }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  geometry.setAttribute('uv',new T.Float32BufferAttribute(uvs,2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh=new T.Mesh(geometry,mat);
  mesh.receiveShadow=true;
  return mesh;
}

export function makeRoads(textures:CoastMaterials={}) {
  const group = new T.Group();
  const shoulder = grain(new T.MeshStandardMaterial({ color:textures.sand?0xb1a392:0x9a8b73,map:textures.sand,
    roughness:.96,side:T.DoubleSide }),.22);
  const asphalt = grain(new T.MeshStandardMaterial({ color:textures.asphalt?0xb4b9b4:0x454d4d, roughness:.88,side:T.DoubleSide,
    map:textures.asphalt,normalMap:textures.normal,normalScale:new T.Vector2(.58,.58) }),.24);
  const marker = grain(new T.MeshStandardMaterial({ color:0xc5c9b9,side:T.DoubleSide,roughness:.73 }),.19);
  const yellow = grain(new T.MeshStandardMaterial({ color:0xcb9438,side:T.DoubleSide,roughness:.74 }),.21);
  const dashes: number[] = [];
  for(const node of junctions){
    const patch=new T.CircleGeometry(6.9,24);
    patch.rotateX(-Math.PI/2);
    const points=patch.attributes.position,coords=patch.attributes.uv;
    for(let i=0;i<points.count;i++){
      const x=points.getX(i)+node.x,z=node.z-points.getZ(i);
      points.setXYZ(i,x,heightAt(x,z)+.202,-z);coords.setXY(i,x/7,z/7);
    }
    patch.computeVertexNormals();
    const intersection=new T.Mesh(patch,asphalt);intersection.receiveShadow=true;group.add(intersection);
  }
  for (const road of aurelia.roads) {
    const w = road.width * .5;
    group.add(roadRibbon(road.path,-w,w,.15,asphalt));
    let verge:Point[]=[];
    function addVerge() {
      if(verge.length<2)return;
      group.add(roadRibbon(verge,-w-.84,-w+.027,.097,shoulder),roadRibbon(verge,w-.027,w+.84,.097,shoulder));
    }
    for(const point of road.path){
      if(!nearJunction(point)){verge.push(point);continue;}
      addVerge();
      verge=[];
    }
    addVerge();
    let line: Point[]=[];
    for(const point of road.path){
      if(!atJunction(point)){line.push(point);continue;}
      if(line.length>1)group.add(roadRibbon(line,-w+.24,-w+.36,.181,marker),roadRibbon(line,w-.36,w-.24,.181,marker));
      line=[];
    }
    if(line.length>1)group.add(roadRibbon(line,-w+.24,-w+.36,.181,marker),roadRibbon(line,w-.36,w-.24,.181,marker));
    for (const [i, seg] of road.segments.entries()) {
      if (i%2||atJunction(seg.a)||atJunction(seg.b)) continue;
      const x = seg.a.x + seg.dx * .82, z = seg.a.z + seg.dz * .82;
      const ax = seg.a.x, az = seg.a.z, h = .188;
      const dx = seg.dz / seg.size * .13, dz = -seg.dx / seg.size * .13;
      dashes.push(ax,heightAt(ax,az)+h,-az,ax+dx,heightAt(ax+dx,az+dz)+h,-az-dz,x,heightAt(x,z)+h,-z,
        ax+dx,heightAt(ax+dx,az+dz)+h,-az-dz,x+dx,heightAt(x+dx,z+dz)+h,-z-dz,x,heightAt(x,z)+h,-z);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(dashes,3));
  group.add(new T.Mesh(geometry,yellow));
  const steel=material(0x7a8381,.38),posts=material(0x414941);
  for(const [i,{a,b}] of guardrails.entries()){
    const x=(a.x+b.x)/2,z=(a.z+b.z)/2,y=heightAt(x,z);
    const rail=box(group,steel,x,y+.81,z,Math.hypot(b.x-a.x,b.z-a.z)+.2,.19,.2);
    rail.rotation.y=Math.atan2(b.z-a.z,b.x-a.x);
    if(i%2===0)box(group,posts,x,y+.46,z,.15,.96,.16);
  }
  const paint=material(0xcdd8b7,.92);
  for(const bay of parkingBays){
    for(const side of [-1,1])box(group,paint,bay.x,heightAt(bay.x,bay.z+1.45*side)+.195,bay.z+1.45*side,5.65,.025,.10);
    box(group,paint,bay.x+2.78,heightAt(bay.x+2.78,bay.z)+.195,bay.z,.10,.025,2.9);
  }
  const roof=grain(material(0x744e3c,.86),.32),glass=material(0x45606a,.25);
  const timber=material(0x756759,.84);
  for(const house of villageBuildings){
    const {x,z,width,depth,height,paint}=house,y=heightAt(x,z);
    const stucco=grain(material(paint),.14);
    box(group,stucco,x,y+height/2,z,width,height,depth);
    box(group,timber,x,y+.25,z,width+.18,.48,depth+.18);
    const eaves=new T.Mesh(new T.CylinderGeometry(width*.60,width*.60,depth+.5,3),roof);
    eaves.rotation.x=Math.PI/2;
    eaves.position.set(x,y+height+.8,-z);
    eaves.scale.z=.45;
    group.add(eaves);
    for(const side of [-1,1])for(let floor=0;floor<(height>5?2:1);floor++){
      const windowY=y+1.95+floor*2.1;
      box(group,timber,x+side*width*.27,windowY,z-depth/2,1.9,1.4,.12);
      box(group,glass,x+side*width*.27,windowY,z-depth/2-.075,1.54,1.09,.08);
      box(group,timber,x+side*width*.27,windowY-.61,z-depth/2-.13,1.68,.11,.26);
      box(group,timber,x+side*width*.27,windowY,z-depth/2-.13,.056,1.15,.06);
    }
    box(group,timber,x,y+1.06,z-depth/2-.065,1.13,2.12,.15);
  }
  const lampMaterial=material(0x566361,.35),lens=material(0xc6cebe,.4);
  for(const {x,z,yaw} of streetlights){
    const y=heightAt(x,z);
    const pivot=new T.Group();
    pivot.position.set(x,y,-z);pivot.rotation.y=-yaw;
    box(pivot,lampMaterial,0,2.85,0,.16,5.7,.16);
    box(pivot,lampMaterial,-.81,5.63,0,1.76,.10,.14);
    box(pivot,lens,-1.74,5.56,0,.54,.14,.24);
    group.add(pivot);
  }
  return batchScenery(group);
}

export function terrainTile(tx: number, tz: number, detailed: boolean,textures:CoastMaterials={}) {
  const group = new T.Group(), tile = terrainTileSize, steps = detailed ? 23 : 17;
  const rolling = new T.PlaneGeometry(tile,tile,steps,steps);
  rolling.rotateX(-Math.PI/2);
  rolling.translate(tx * tile + tile/2,0,-tz * tile-tile/2);
  const pos = rolling.getAttribute('position'), uv=rolling.getAttribute('uv'),colors: number[] = [],shoreMix:number[]=[];
  const shade = new T.Color();
  for (let i=0;i<pos.count;i++) {
    const x=pos.getX(i),z=-pos.getZ(i), y=heightAt(x,z);
    pos.setY(i,y);
    uv.setXY(i,x/10,z/10);
    const shore=coastAt(z)-x;
    const coast=Math.max(0,Math.min(1,(29-shore)/20)), highland=Math.max(0,Math.min(1,(y-16)/37));
    const meadow=.5+.5*Math.sin(x*.042+Math.cos(z*.031)*1.9)*Math.cos(z*.04+x*.017);
    shade.setHex(0x4d5938).lerp(new T.Color(0x778258),meadow).lerp(new T.Color(0x6f7162),highland).lerp(new T.Color(0xc3b291),coast);
    shade.multiplyScalar(.81+.13*Math.sin(x*.02+z*.013)+random(i+tx*11+tz*441)*.14);
    colors.push(shade.r,shade.g,shade.b);
    shoreMix.push(coast);
  }
  rolling.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  rolling.setAttribute('shoreMix',new T.Float32BufferAttribute(shoreMix,1));
  rolling.computeVertexNormals();
  const landMaterial=grain(new T.MeshStandardMaterial({vertexColors:true,roughness:.93,map:textures.meadow,
    normalMap:detailed?textures.meadowNormal:undefined,normalScale:new T.Vector2(.36,.36)}),.21);
  if(textures.meadow){
    const applyGrain=landMaterial.onBeforeCompile;
    const sand=textures.sand;
    landMaterial.customProgramCacheKey=()=> sand?'meadow-coast-surface':'meadow-surface';
    landMaterial.onBeforeCompile=(shader,renderer)=>{
      applyGrain.call(landMaterial,shader,renderer);
      if(!sand){
        shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>','#include <map_fragment>\n diffuseColor.rgb *= 1.48;');
        return;
      }
      shader.uniforms.coastSand={value:sand};
      shader.vertexShader='attribute float shoreMix; varying float vShoreMix;\n'+shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\n vShoreMix=shoreMix;');
      shader.fragmentShader='varying float vShoreMix; uniform sampler2D coastSand;\n'+shader.fragmentShader.replace('#include <map_fragment>',
        'diffuseColor.rgb *= mix(texture2D(map,vMapUv).rgb * 1.48, texture2D(coastSand,vMapUv*2.5).rgb * 1.78, smoothstep(.04,.89,vShoreMix));');
    };
  }
  const land=new T.Mesh(rolling,landMaterial);
  land.receiveShadow=true;
  group.add(land);
  const plants=landscapeProps(tx,tz);
  const trees=plants.filter(point=>point.kind==='tree'),stones=plants.filter(point=>point.kind==='rock');
  const trunk = new T.InstancedMesh(new T.CylinderGeometry(.2,.32,3.6,6),material(0x504b38),trees.length);
  const canopy=(radius:number)=>{
    const geometry=new T.IcosahedronGeometry(radius,1),vertices=geometry.attributes.position;
    for(let i=0;i<vertices.count;i++){
      const x=vertices.getX(i),y=vertices.getY(i),z=vertices.getZ(i);
      const shape=.95+.11*Math.sin(x*4.1+z*2.2)*Math.cos(y*3.8-z*2.9);
      vertices.setXYZ(i,x*shape,y*shape,z*shape);
    }
    return geometry;
  };
  const crown = new T.InstancedMesh(canopy(2.05),material(0xffffff),trees.length);
  const foliage=new T.InstancedMesh(canopy(1.43),material(0xffffff),trees.length*2);
  const rock = new T.InstancedMesh(new T.IcosahedronGeometry(1.4,1),
    new T.MeshStandardMaterial({color:textures.rock?0xb8ab9b:0x929181,map:textures.rock,roughness:.94,flatShading:true}),stones.length);
  const matrix = new T.Object3D();
  trees.forEach(({x,z,scale,seed},i)=>{
    const y=heightAt(x,z);
    matrix.position.set(x,y+1.75*scale,-z);matrix.scale.set(scale,scale,scale);matrix.updateMatrix();trunk.setMatrixAt(i,matrix.matrix);
    const cypress=random(seed+2)<.29;
    matrix.position.set(x-.2,y+(cypress?4.2:3.8)*scale,-z);
    matrix.scale.set(scale*(cypress?.42:1.34),scale*(cypress?1.38:.49),scale*(cypress?.44:1.04));matrix.rotation.y=random(seed)*6.28;
    matrix.updateMatrix();crown.setMatrixAt(i,matrix.matrix);
    crown.setColorAt(i,new T.Color(cypress?0x3c5541:random(seed+8)<.44?0x778558:0x4f674f));
    matrix.position.set(x+scale*.88,y+(cypress?3.88:4.09)*scale,-z+.8*scale);
    matrix.scale.set(scale*(cypress?.32:1.11),scale*(cypress?.81:.48),scale*(cypress?.37:.86));matrix.updateMatrix();
    foliage.setMatrixAt(i*2,matrix.matrix);foliage.setColorAt(i*2,new T.Color(cypress?0x435a44:0x657a51));
    matrix.position.set(x-scale*.72,y+(cypress?4.61:4.43)*scale,-z-.46*scale);
    matrix.scale.set(scale*(cypress?.31:.90),scale*(cypress?.95:.56),scale*(cypress?.38:.91));matrix.updateMatrix();
    foliage.setMatrixAt(i*2+1,matrix.matrix);foliage.setColorAt(i*2+1,new T.Color(cypress?0x334d3a:0x576d48));
  });
  stones.forEach(({x,z,scale,seed},i)=>{
    matrix.position.set(x,heightAt(x,z)+scale*.35,-z);matrix.scale.set(scale*1.24,scale*.63,scale);matrix.rotation.y=random(seed)*6.28;
    matrix.updateMatrix();rock.setMatrixAt(i,matrix.matrix);
  });
  group.add(trunk,crown,foliage,rock);
  return freezeScenery(group);
}

function sign(group:T.Group, label:string, x:number,y:number,z:number, width:number) {
  const canvas=document.createElement('canvas');
  canvas.width=512;canvas.height=128;
  const ctx=canvas.getContext('2d')!;
  ctx.fillStyle='#15252a';ctx.fillRect(0,0,512,128);
  ctx.fillStyle='#d5fa55';ctx.fillRect(0,0,12,128);
  ctx.fillStyle='#f0eedc';ctx.font='700 38px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
  ctx.fillText(label,266,66);
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;
  const mesh=new T.Mesh(new T.PlaneGeometry(width,width/4),new T.MeshBasicMaterial({map,side:T.DoubleSide}));
  mesh.position.set(x,y,-z);
  group.add(mesh);
}

export function landmark(place: Place) {
  const group = new T.Group(), {x,z} = place;
  const gravel = material(0x7e7769), concrete = material(0xccc4a8), charcoal = material(0x303c3d), wood = material(0x80533e);
  const parking = new T.RingGeometry(0,25,36,8);
  parking.rotateX(-Math.PI/2);
  const positions=parking.getAttribute('position');
  for(let i=0;i<positions.count;i++) {
    const xx=x+positions.getX(i),zz=z-positions.getZ(i);
    positions.setXYZ(i,xx,heightAt(xx,zz)+.18,-zz);
  }
  parking.computeVertexNormals();
  const lot=new T.Mesh(parking,gravel);
  group.add(lot);
  for(let i=-3;i<=3;i++) {
    const xx=x+i*3.1,zz=z+12;
    box(group,concrete,xx,heightAt(xx,zz)+.19,zz,.15,.017,5);
  }
  const bx=x-11,bz=z+30, by=heightAt(bx,bz);
  if(place.id==='lighthouse') {
    const tower=new T.Mesh(new T.CylinderGeometry(2.9,4.2,28,18),concrete);
    tower.position.set(bx,by+14,-bz);group.add(tower);
    const watch=new T.Mesh(new T.CylinderGeometry(4.7,4.2,3.7,18),material(0xb15b3d));
    watch.position.set(bx,by+29,-bz);group.add(watch);
    const cap=new T.Mesh(new T.ConeGeometry(5.1,4.2,18),charcoal);
    cap.position.set(bx,by+32.5,-bz);group.add(cap);
    box(group,new T.MeshBasicMaterial({color:0xf8d787}),bx,by+29.6,bz-4.2,3.4,1.2,.12);
  } else {
    box(group,concrete,bx,by+2.7,bz,22,5.5,13);
    box(group,wood,bx,by+5.7,bz,23,1,14);
    box(group,charcoal,bx,by+2.7,bz-6.56,18,2.35,.14);
    box(group,wood,bx,by+4.45,bz-8.2,22,.25,3.9);
    for(const offset of [-9,9]) box(group,charcoal,bx+offset,by+2.2,bz-9,.3,4.4,.32);
    if(place.id==='marina') {
      for(let i=0;i<4;i++) {
        const jettyZ=bz-15-i*11;
        box(group,wood,coastAt(jettyZ)-5,-.45,jettyZ,51,.7,3.2);
        for(const offset of [-12,12]) box(group,charcoal,coastAt(jettyZ)+offset,-1.25,jettyZ,1.2,3.6,.98);
      }
    }
  }
  const sy=heightAt(x-15,z-9);
  box(group,charcoal,x-17.5,sy+1.5,z-9,.2,3,.2);
  box(group,charcoal,x-12.5,sy+1.5,z-9,.2,3,.2);
  sign(group,place.name.toUpperCase(),x-15,sy+2.65,z-9,6);
  return group;
}
