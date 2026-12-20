import * as T from 'three';
import { streetGlow } from './street-glow.ts';
import {cityBuildings,neon,neonJunctions} from '../../../packages/worlds.ts';

type Detail={x:number;y:number;z:number;w:number;h:number;d:number;color:number};

export function makeCity(){
  const root=new T.Group(),slab=new T.BoxGeometry(1,1,1);
  const plane=new T.Mesh(new T.PlaneGeometry(650,650),new T.MeshStandardMaterial({color:0x293039,roughness:.93}));
  plane.rotation.x=-Math.PI/2;
  plane.position.y=-.034;
  root.add(plane);
  const stone:Detail[]=[],lines:Detail[]=[],windows:Detail[]=[],lights:Detail[]=[];
  const add=(batch:Detail[],x:number,y:number,z:number,w:number,h:number,d:number,color:number)=>
    batch.push({x,y,z,w,h,d,color});
  for(const road of neon.roads){
    const start=road.path[0],end=road.path.at(-1)!;
    const alongX=start.z===end.z;
    const x=(start.x+end.x)/2,z=(start.z+end.z)/2;
    add(stone,x,-.007,z,alongX?510:road.width,.035,alongX?road.width:510,0x212630);
    for(let block=-200;block<=200;block+=100)for(const side of [-1,1]){
      const edge=side*(road.width/2+.22);
      add(stone,alongX?block:x+edge,.036,alongX?z+edge:block,alongX?78:.37,.11,alongX?.37:78,0x56616a);
      add(lines,alongX?block:x+edge*.86,.024,alongX?z+edge*.86:block,alongX?78:.07,.011,alongX?.07:78,0x687177);
    }
    for(let distance=-238;distance<=238;distance+=8){
      if(neonJunctions.some(point=>Math.abs((alongX?point.x:point.z)-distance)<11))continue;
      add(lines,alongX?distance:x,.022,alongX?z:distance,alongX?3.4:.12,.012,alongX?.12:3.4,0xcb985a);
    }
  }
  for(const {x,z} of neonJunctions){
    for(const side of [-1,1]){
      for(let bar=-3;bar<=3;bar++){
        add(lines,x+bar*.86,.026,z+side*7.8,.49,.012,2.15,0xb9c2c0);
        add(lines,x+side*7.8,.026,z+bar*.86,2.15,.012,.49,0xb9c2c0);
      }
    }
  }
  for(const [index,building] of cityBuildings.entries()){
    const {x,z,width,depth,height,style,commercial}=building;
    const color=[0x636679,0x65534f,0x3f5967,0x64596b,0x6d6e69][style];
    add(stone,x,.09,z,width+10,.18,depth+9,0x434b58);
    add(stone,x,height/2+.15,z,width,height,depth,color);
    add(stone,x,height+.30,z,width+.9,.42,depth+.9,0x292d39);
    add(stone,x,height+.62,z-1,width*.56,.4,depth*.6,0x434553);
    if(commercial){
      add(stone,x,3.25,z,width+1.4,.53,depth+1.4,0x272b36);
      for(const face of [-1,1])for(let panel=-2;panel<=2;panel++){
        const accent=[0x6c8195,0x815d50,0x55777a,0x80729b,0x9c714b][style];
        add(stone,x+panel*4.79,1.56,z+face*(depth/2+.13),4.4,2.48,.26,0x313942);
        add(windows,x+panel*4.79,1.70,z+face*(depth/2+.27),3.83,1.85,.06,0x526171);
        add(stone,x+panel*4.79,2.96,z+face*(depth/2+.75),4.43,.22,1.64,accent);
      }
    }else{
      const front=z-depth/2;
      add(stone,x,1.07,front-.14,1.4,2.15,.32,0x45373a);
      for(let step=0;step<3;step++)add(stone,x,.085*(step+1),front-1.32+step*.38,2.2,.17*(step+1),.42,0x7a726d);
      for(let post=-2;post<=2;post++)add(stone,x+post*4.8,height*.53,z-depth/2-.09,.20,height*.88,.27,0x87716c);
    }
    const floors=Math.floor((height-1)/3.1);
    for(let floor=0;floor<floors;floor++){
      const y=2.2+floor*3.1;
      for(let axis=-2;axis<=2;axis++){
        const lit=(index*7+floor*17+axis*3)%9!==0&&(index+floor+axis)%3===0;
        const color=lit?[0xfab979,0x81a7b6,0xe5cfac][(index+floor)%3]:0x283846;
        for(const face of [-1,1]){
          add(windows,x+axis*4.4,y,z+face*(depth/2+.03),2.30,1.55,.07,color);
          add(windows,x+face*(width/2+.03),y,z+axis*4.05,.07,1.55,2.2,color);
        }
      }
    }
  }
  const districts=[0x55d7dc,0xf7aa58,0x9b9cf5,0xe381aa];
  for(const [index,place] of neon.places.entries()){
    const {x,z}=place;
    add(stone,x,-.004,z-1,32,.05,12,0x383b47);
    for(const edge of [-1,1])add(lines,x,.034,z+edge*1.6,5.7,.012,.12,districts[index]);
    add(lines,x+2.8,.034,z,.12,.012,3.25,districts[index]);
    sign(root,place.name,x,4.8,z+7,districts[index]);
    add(stone,x-8,2.5,z+7,.21,5,.23,0x454852);
    add(stone,x+8,2.5,z+7,.21,5,.23,0x454852);
    add(lights,x,4.04,z+7,16,.10,.12,districts[index]);
    if(index===0){
      add(stone,x,4.28,z+8.7,29,.31,8.5,0x394855);
      for(const post of [-12,12]){
        add(stone,x+post,2,z+5.7,.45,4,.45,0x667184);
        add(lights,x+post,4.08,z+5.8,.14,.05,4.9,0xa7dce1);
      }
    }else if(index===1){
      for(let stall=-1;stall<=1;stall++){
        add(stone,x+stall*5.2,1.38,z+9,3.8,2.77,3.05,stall===0?0x675352:0x595970);
        for(let slat=-2;slat<=2;slat++)add(stone,x+stall*5.2+slat*.77,2.78,z+7.6,.78,.13,3.2,slat%2?0xb77966:0xddd1b5);
      }
    }else if(index===2){
      add(stone,x,3.04,z+8.8,19,.54,5.2,0x353648);
      for(let bulb=-8;bulb<=8;bulb++)add(lights,x+bulb,2.84,z+6.4,.18,.10,.14,0xe2cb94);
    }else{
      for(const side of [-1,1]){
        add(stone,x+side*11,.32,z+7,5,.64,3,0x716765);
        add(stone,x+side*11,.71,z+7,4.8,.25,2.8,0x56644e);
      }
    }
  }
  const streets=[-207,-124,-76,24,122,219];
  const pools:{x:number;z:number}[]=[];
  for(const x of streets)for(const z of [-139,-39,61,161]){
    add(stone,x,2.4,z,.20,4.8,.20,0x505362);
    add(stone,x,4.78,z-1.2,.16,.15,2.55,0x505362);
    add(lights,x,4.66,z-2.34,.39,.11,.45,0xf5d5a0);
    pools.push({x,z:z-6});
  }
  const glow=streetGlow(pools,()=>.048);
  root.userData.streetGlow=glow;
  root.add(glow);
  const batch=(details:Detail[],material:T.Material,partition=false)=>{
    const cells=new Map<string,Detail[]>();
    for(const item of details){
      const key=partition?Math.floor(item.x/132)+'/'+Math.floor(item.z/132):'';
      const cell=cells.get(key);
      if(cell)cell.push(item);
      else cells.set(key,[item]);
    }
    const part=new T.Object3D(),color=new T.Color();
    for(const cell of cells.values()){
      const mesh=new T.InstancedMesh(slab,material,cell.length);
      cell.forEach((item,i)=>{
        part.position.set(item.x,item.y,-item.z);
        part.scale.set(item.w,item.h,item.d);
        part.updateMatrix();
        mesh.setMatrixAt(i,part.matrix);
        mesh.setColorAt(i,color.setHex(item.color));
      });
      root.add(mesh);
    }
  };
  batch(stone,new T.MeshStandardMaterial({roughness:.87,metalness:.07}));
  batch(lines,new T.MeshStandardMaterial({roughness:.75}));
  const glazing=new T.MeshBasicMaterial();
  root.userData.glazing=glazing;
  batch(windows,glazing,true);
  batch(lights,new T.MeshBasicMaterial({toneMapped:false}));
  return root;
}

function sign(parent:T.Group,label:string,x:number,y:number,z:number,color:number){
  const canvas=document.createElement('canvas');
  canvas.width=512;canvas.height=104;
  const ctx=canvas.getContext('2d')!;
  ctx.fillStyle='#10161f';ctx.fillRect(0,0,512,104);
  ctx.fillStyle='#'+color.toString(16).padStart(6,'0');ctx.fillRect(0,96,512,8);
  ctx.font='800 35px sans-serif';ctx.textAlign='center';ctx.fillText(label.toUpperCase(),256,67,480);
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;
  const mesh=new T.Mesh(new T.PlaneGeometry(16,3.25),new T.MeshBasicMaterial({map,side:T.DoubleSide}));
  mesh.position.set(x,y,-z);parent.add(mesh);
}
