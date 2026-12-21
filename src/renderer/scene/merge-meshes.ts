import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export function mergeStaticMeshes(root: THREE.Object3D): void {
  const groups = new Map<string, THREE.Mesh[]>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || mesh.children.length > 0) return;
    const key = [mesh.parent?.uuid, (mesh.material as THREE.Material).uuid, mesh.castShadow, mesh.receiveShadow, mesh.userData.piece].join('|');
    const group = groups.get(key);
    if (group) group.push(mesh);
    else groups.set(key, [mesh]);
  });
  for (const meshes of groups.values()) {
    if (meshes.length < 2) continue;
    const [first] = meshes;
    const geometry = mergeGeometries(
      meshes.map((m) => {
        m.updateMatrix();
        return m.geometry.clone().applyMatrix4(m.matrix);
      }),
    );
    const merged = new THREE.Mesh(geometry, first.material);
    merged.castShadow = first.castShadow;
    merged.receiveShadow = first.receiveShadow;
    merged.userData = first.userData;
    first.parent?.add(merged);
    for (const m of meshes) m.removeFromParent();
  }
}
