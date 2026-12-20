import * as T from 'three';

export function streetGlow(points:ReadonlyArray<{x:number;z:number}>,height:(x:number,z:number)=>number) {
  const disc=new T.PlaneGeometry(2,2);
  disc.rotateX(-Math.PI/2);
  const mesh=new T.InstancedMesh(disc,new T.ShaderMaterial({
    transparent:true,depthWrite:false,blending:T.AdditiveBlending,
    vertexShader:'varying vec2 coords;void main(){coords=uv;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.0);}',
    fragmentShader:'varying vec2 coords;void main(){float glow=1.0-smoothstep(.05,.5,length(coords-.5));gl_FragColor=vec4(1.0,.67,.28,glow*glow*.115);}',
  }),points.length);
  const matrix=new T.Matrix4();
  for(const [index,{x,z}] of points.entries()){
    matrix.makeScale(5.6,1,5.6).setPosition(x,height(x,z),-z);
    mesh.setMatrixAt(index,matrix);
  }
  mesh.visible=false;
  return mesh;
}
