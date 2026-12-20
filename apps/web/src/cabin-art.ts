import * as T from 'three';
import type { Vehicle } from '../../../packages/vehicles.ts';

function slab(shape:T.Shape, depth:number, paint:T.Material, x=0,y=0,z=0){
  const geometry=new T.ExtrudeGeometry(shape,{depth,bevelEnabled:true,bevelSegments:2,steps:1,bevelSize:.018,bevelThickness:.015,curveSegments:14});
  const mesh=new T.Mesh(geometry,paint);
  mesh.position.set(x,y,z);
  return mesh;
}
const matte=(color:number,roughness=.76,metalness=.06)=>new T.MeshStandardMaterial({color,roughness,metalness});

export class CabinArt {
  readonly root=new T.Group();
  private steering=new T.Group();
  private instrument=document.createElement('canvas');
  private context:CanvasRenderingContext2D;
  private clusterMap:T.CanvasTexture;
  private displayed=-Infinity;
  private mirrorMap?:T.Texture;
  private truck:boolean;

  constructor(profile:Vehicle){
    const truck=this.truck=profile.id==='nomad';
    const urban=profile.id==='metro', coupe=profile.id==='rift';
    const accent=urban?0x5e9996:coupe?0x566b8e:truck?0x88705a:0x64777a;
    const leather=matte(urban?0x37434a:coupe?0x22272e:truck?0x323633:0x1f272b);
    const panel=matte(truck?0x343c39:0x202c32,.46,.27);
    const trim=matte(accent,.38,.59);
    const satin=matte(0x292d31,.46,.42);
    const hood=matte(0x151a1d,.29,.32);
    const black=matte(0x13181c,.95);
    const dashboard=new T.Shape();
    dashboard.moveTo(-1.52,-.68);dashboard.lineTo(1.48,-.68);
    dashboard.quadraticCurveTo(1.40,-.32,1.02,-.30);
    dashboard.bezierCurveTo(.64,-.26,.33,-.23,.04,-.235);
    dashboard.bezierCurveTo(-.34,-.195,-.42,-.155,-.61,-.2);
    dashboard.bezierCurveTo(-.79,-.245,-1.22,-.25,-1.47,-.34);
    dashboard.closePath();
    this.root.add(slab(dashboard,.31,leather,0,truck?-.052:-.048,-1.15));
    const insert=new T.Shape();
    insert.moveTo(-1.32,-.433);insert.bezierCurveTo(-.61,-.363,.72,-.352,1.31,-.455);
    insert.lineTo(1.35,-.481);insert.bezierCurveTo(.62,-.413,-.62,-.41,-1.32,-.477);insert.closePath();
    this.root.add(slab(insert,.035,trim,0,truck?-.057:-.052,-.825));
    const steeringX=urban?-.17:-.22, clusterY=urban?-.246:-.227;
    const binnacle=new T.Shape();
    binnacle.moveTo(-.261,-.083);binnacle.lineTo(-.249,.049);
    binnacle.quadraticCurveTo(-.235,.105,-.163,.109);
    binnacle.lineTo(.163,.109);binnacle.quadraticCurveTo(.235,.105,.249,.049);
    binnacle.lineTo(.261,-.083);binnacle.closePath();
    this.root.add(slab(binnacle,.056,black,steeringX,clusterY,-.883));
    this.instrument.width=640;this.instrument.height=256;
    this.context=this.instrument.getContext('2d')!;
    this.clusterMap=new T.CanvasTexture(this.instrument);
    this.clusterMap.colorSpace=T.SRGBColorSpace;
    const gauge=new T.Mesh(new T.PlaneGeometry(.447,.166),new T.MeshBasicMaterial({map:this.clusterMap,toneMapped:false}));
    gauge.position.set(steeringX,clusterY,-.793);
    this.root.add(gauge);
    this.steering.position.set(steeringX,-.433,-.64);
    this.steering.rotation.x=-.28;
    const rimShape=new T.CatmullRomCurve3(Array.from({length:36},(_,i)=>{
      const phase=i/36*Math.PI*2;
      return new T.Vector3(Math.cos(phase)*.218,Math.max(-.171,Math.sin(phase)*.199),0);
    }),true,'catmullrom',.55);
    this.steering.add(new T.Mesh(new T.TubeGeometry(rimShape,56,truck?.029:.024,10,true),leather));
    this.steering.scale.setScalar(urban?.82:coupe?.89:truck?.88:.91);
    const spoke=new T.Shape();
    spoke.moveTo(-.18,-.045);spoke.lineTo(-.18,.026);spoke.lineTo(-.067,.056);
    spoke.lineTo(.067,.056);spoke.lineTo(.18,.026);spoke.lineTo(.18,-.045);
    spoke.lineTo(.071,-.045);spoke.lineTo(.041,-.148);spoke.lineTo(-.041,-.148);
    spoke.lineTo(-.071,-.045);spoke.closePath();
    this.steering.add(slab(spoke,.025,satin,0,0,-.013));
    const centre=new T.Shape();
    centre.moveTo(-.071,.04);centre.quadraticCurveTo(0,.067,.072,.043);
    centre.lineTo(.06,-.034);centre.quadraticCurveTo(0,-.075,-.055,-.034);centre.closePath();
    this.steering.add(slab(centre,.041,panel,0,0,.009));
    const marker=new T.Mesh(new T.BoxGeometry(.026,.014,.021),trim);
    marker.position.set(0,.208,.016);
    this.steering.add(marker);
    this.root.add(this.steering);

    for(const side of [-1,1]){
      const start=new T.Vector3(side*.84,-.30,-.97), end=new T.Vector3(side*.66,.52,-.72);
      const axis=end.clone().sub(start);
      const post=new T.Mesh(new T.CylinderGeometry(.012,.022,axis.length(),8),leather);
      post.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),axis.clone().normalize());
      post.position.copy(start).addScaledVector(axis,.5);
      this.root.add(post);
      const trimRail=new T.Mesh(new T.BoxGeometry(.036,.15,.55),panel);
      trimRail.position.set(side*.72,-.452,-.65);trimRail.rotation.y=side*.29;
      this.root.add(trimRail);
    }
    const header=new T.Mesh(new T.BoxGeometry(1.42,.054,.08),black);
    header.position.set(0,.515,-.72);this.root.add(header);
    for(const x of urban?[-.54,.22,.58]:[-.585,.17,.385,.70]){
      if(truck||urban){
        const vent=new T.Mesh(new T.BoxGeometry(.159,.075,.046),trim);
        vent.position.set(x,-.382,-.78);this.root.add(vent);
        for(let bar=0;bar<3;bar++){
          const slat=new T.Mesh(new T.BoxGeometry(.142,.012,.018),black);
          slat.position.set(x,-.405+bar*.022,-.750);this.root.add(slat);
        }
      }else{
        const vent=new T.Mesh(new T.TorusGeometry(.044,.006,8,24),trim);
        const seat=new T.Mesh(new T.CircleGeometry(.042,20),black);
        vent.position.set(x,-.38,-.76);
        seat.position.set(x,-.38,-.768);
        this.root.add(vent,seat);
        for(let bar=-1;bar<=1;bar++){
          const vane=new T.Mesh(new T.BoxGeometry(.07,.006,.009),satin);
          vane.position.set(x,-.38+bar*.016,-.758);
          this.root.add(vane);
        }
      }
    }
    const centreStack = new T.Mesh(new T.BoxGeometry(.265,.25,.045),hood);
    centreStack.position.set(.44,-.464,-.742);this.root.add(centreStack);
    const face=document.createElement('canvas');face.width=384;face.height=92;
    const screen=face.getContext('2d')!;
    screen.fillStyle=truck?'#111e1d':'#181c22';screen.fillRect(0,0,384,92);
    screen.fillStyle=truck?'#d9af7d':'#c4ed89';screen.font='bold 27px monospace';
    screen.fillText(profile.name,18,41);
    screen.fillStyle='#b3bfbb';screen.font='17px monospace';
    screen.fillText(urban?'CITY EDITION':coupe?'TOURING SPORT':truck?'ALL TERRAIN':'ROAD SPEC',18,69);
    const display=new T.CanvasTexture(face);display.colorSpace=T.SRGBColorSpace;
    const nameplate=new T.Mesh(new T.PlaneGeometry(.226,.054),new T.MeshBasicMaterial({map:display,toneMapped:false}));
    nameplate.position.set(.44,-.455,-.713);
    this.root.add(nameplate);
    for(let i=0;i<5;i++){
      const control=new T.Mesh(new T.CylinderGeometry(.012,.012,.018,12),i===2?trim:satin);
      control.rotation.x=Math.PI/2;
      control.position.set(.36+i*.04,-.389,-.71);
      this.root.add(control);
    }
    const mirrorShape=new T.Shape();
    mirrorShape.moveTo(-.078,-.014);mirrorShape.quadraticCurveTo(-.092,-.012,-.092,.006);
    mirrorShape.quadraticCurveTo(-.092,.020,-.072,.02);mirrorShape.lineTo(.072,.02);
    mirrorShape.quadraticCurveTo(.092,.020,.092,.006);mirrorShape.quadraticCurveTo(.092,-.012,.076,-.014);
    mirrorShape.closePath();
    this.root.add(slab(mirrorShape,.013,satin,.13,.323,-.731));
    const mirrorFace=new T.Mesh(new T.PlaneGeometry(.157,.025),new T.MeshBasicMaterial({color:0x809598,toneMapped:false}));
    mirrorFace.position.set(.13,.324,-.701);
    this.root.add(mirrorFace);
    this.mirrorMaterial=mirrorFace.material;
  }

  private mirrorMaterial:T.MeshBasicMaterial;
  mirror(texture?:T.Texture){
    if(texture===this.mirrorMap)return;
    this.mirrorMap=texture;
    this.mirrorMaterial.map=texture??null;
    this.mirrorMaterial.color.setHex(texture?0xbfc4c2:0x61777a);
    this.mirrorMaterial.needsUpdate=true;
  }

  update(speed:number,gear:number,steering:number,now:number,rpm:number){
    this.steering.rotation.z=-steering*1.28;
    if(now-this.displayed<85)return;
    this.displayed=now;
    const c=this.context,w=640,h=256;
    c.fillStyle='#111b1e';c.fillRect(0,0,w,h);
    c.fillStyle='#27383a';c.fillRect(20,20,600,216);
    c.fillStyle='#0c1417';c.fillRect(23,23,594,210);
    const kph=Math.round(Math.abs(speed)*3.6);
    const dial=(x:number,fraction:number,label:string)=>{
      const start=Math.PI*.76,span=Math.PI*1.48,y=136,r=75;
      c.strokeStyle='#475658';c.lineWidth=3;c.beginPath();c.arc(x,y,r,start,start+span);c.stroke();
      for(let i=0;i<=12;i++){
        const a=start+i/12*span,rim=i%3===0?r-13:r-7;
        c.beginPath();c.moveTo(x+Math.cos(a)*rim,y+Math.sin(a)*rim);
        c.lineTo(x+Math.cos(a)*(r+4),y+Math.sin(a)*(r+4));c.stroke();
      }
      const a=start+Math.min(1,fraction)*span;
      c.strokeStyle='#ed987a';c.lineWidth=5;c.beginPath();c.moveTo(x,y);
      c.lineTo(x+Math.cos(a)*(r-15),y+Math.sin(a)*(r-15));c.stroke();
      c.fillStyle='#d3e6db';c.font='bold 22px monospace';c.fillText(label,x,211);
    };
    c.textAlign='center';
    if(this.truck){
      dial(126,kph/230,'KM/H');dial(514,rpm,'RPM');
    }else{
      for(let i=0;i<21;i++){
        c.fillStyle=i/21<rpm?(i>17?'#ed8d64':'#c8e681'):'#293a3d';
        c.fillRect(51+i*25,51,18,14);
      }
      c.fillStyle='#a7c2b8';c.font='bold 19px monospace';c.fillText('RPM',69,91);
    }
    c.fillStyle='#f2f4ec';c.font=this.truck?'bold 68px sans-serif':'bold 102px sans-serif';
    c.fillText(String(kph).padStart(2,'0'),this.truck?282:305,147);
    c.font='bold 52px sans-serif';c.fillText(String(gear||'R'),this.truck?385:511,146);
    c.fillStyle='#a7c2b8';c.font='bold 21px monospace';
    c.fillText('KM/H',this.truck?282:304,204);c.fillText('GEAR',this.truck?385:511,204);
    this.clusterMap.needsUpdate=true;
  }
}
