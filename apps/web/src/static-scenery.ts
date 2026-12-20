import * as T from 'three';

// Collapse static boxes into local batches without changing dimensions, materials or culling bounds.
export function batchScenery(root:T.Group,cell=132){
  const batches=new Map<string,{material:T.Material;matrices:T.Matrix4[];receiveShadow:boolean;castShadow:boolean}>();
  const original:T.Mesh<T.BoxGeometry>[]=[];
  const scale=new T.Matrix4();
  root.updateMatrixWorld(true);
  root.traverse(object=>{
    if(!(object instanceof T.Mesh)||!(object.geometry instanceof T.BoxGeometry)||
      Array.isArray(object.material)||object.material.transparent||
      object.material.onBeforeCompile!==T.Material.prototype.onBeforeCompile)return;
    const {width,height,depth,widthSegments,heightSegments,depthSegments}=object.geometry.parameters;
    if(widthSegments!==1||heightSegments!==1||depthSegments!==1)return;
    const matrix=object.matrixWorld.clone().multiply(scale.makeScale(width,height,depth));
    const key=[object.material.id,Math.floor(matrix.elements[12]/cell),Math.floor(matrix.elements[14]/cell),
      object.receiveShadow,object.castShadow].join('/');
    let batch=batches.get(key);
    if(!batch){
      batch={material:object.material,matrices:[],receiveShadow:object.receiveShadow,castShadow:object.castShadow};
      batches.set(key,batch);
    }
    batch.matrices.push(matrix);
    original.push(object);
  });
  for(const object of original){
    object.removeFromParent();
    object.geometry.dispose();
  }
  const parents:T.Object3D[]=[];
  root.traverse(object=>{if(object!==root&&object instanceof T.Group)parents.push(object);});
  for(const item of parents.reverse())if(!item.children.length)item.removeFromParent();
  for(const {material,matrices,receiveShadow,castShadow} of batches.values()){
    const mesh=new T.InstancedMesh(new T.BoxGeometry(1,1,1),material,matrices.length);
    matrices.forEach((matrix,index)=>mesh.setMatrixAt(index,matrix));
    mesh.receiveShadow=receiveShadow;
    mesh.castShadow=castShadow;
    root.add(mesh);
  }
  return freezeScenery(root);
}

// These groups are mounted directly under an identity scene and never move.
export function freezeScenery(root:T.Group){
  root.updateMatrixWorld(true);
  root.traverse(object=>{
    object.matrixAutoUpdate=false;
    object.matrixWorldAutoUpdate=false;
  });
  return root;
}
