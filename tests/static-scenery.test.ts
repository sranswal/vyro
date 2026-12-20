import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as T from 'three';
import {batchScenery} from '../apps/web/src/static-scenery.ts';

test('scenery batching preserves rotated box dimensions, material and shadow flags',()=>{
  const root=new T.Group(),post=new T.Group();
  post.position.set(10,3,-12);
  post.rotation.y=.7;
  root.add(post);
  const steel=new T.MeshStandardMaterial({color:0x7a8381});
  const rail=new T.Mesh(new T.BoxGeometry(6,.3,.2),steel);
  rail.position.set(4,1,.5);
  rail.castShadow=true;
  rail.receiveShadow=true;
  post.add(rail);
  root.updateMatrixWorld(true);
  const expected=rail.matrixWorld.clone().multiply(new T.Matrix4().makeScale(6,.3,.2));
  batchScenery(root);
  assert.equal(root.children.length,1);
  const instance=root.children[0];
  assert.ok(instance instanceof T.InstancedMesh);
  const actual=new T.Matrix4();
  instance.getMatrixAt(0,actual);
  actual.elements.forEach((value,index)=>assert.ok(Math.abs(value-expected.elements[index])<1e-5));
  assert.equal(instance.material,steel);
  assert.ok(instance.castShadow&&instance.receiveShadow);
  assert.equal(instance.matrixWorldAutoUpdate,false);
});

test('scenery batching preserves materials that depend on the original vertex coordinates',()=>{
  const root=new T.Group(),material=new T.MeshStandardMaterial();
  material.onBeforeCompile=()=>{};
  const original=new T.Mesh(new T.BoxGeometry(5,2,3),material);
  root.add(original);
  batchScenery(root);
  assert.deepEqual(root.children,[original]);
});
