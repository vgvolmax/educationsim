import * as T from 'three';
import { snapToGrid } from '../../editor/placement';
import type { Placement, PlacementPoint } from '../../editor/placement';
import type { ComponentInstance, Point2, Room } from '../../project/types';
import { equipmentModel } from './buildScene';
import { createEquipment } from './createEquipment';
import { geometryForType, wallStandOffM } from '../../project/equipment-geometry';
import { wallAttachment, wallEdges, wallPose } from '../../project/wall-mount';

export function scenePlacement(scene: T.Scene, camera: T.Camera, canvas: HTMLCanvasElement, floorY: number,
  rooms: readonly Room[], equipment: ReadonlyMap<string, T.Group>, components: readonly ComponentInstance[]) {
  const floor = new T.Plane(new T.Vector3(0, 1, 0), -floorY);
  const ray = new T.Raycaster(), ground = new T.Vector3(), hitPoint = new T.Vector3(), bounds = new T.Box3();
  const installed = [...equipment].map(([id, object]) => {
    const box = new T.Box3().setFromObject(object);
    return { id, box, hitBox: box.clone().expandByScalar(.055) };
  });
  const objects = [...equipment.values()];
  const models = new Map(components.map((c) => [c.id, c.parameters]));
  const walls = rooms.flatMap(wallEdges).map((wall) => ({
    wall, plane: new T.Plane().setFromNormalAndCoplanarPoint(
      new T.Vector3(wall.inward.x, 0, wall.inward.z), new T.Vector3(wall.a.x, floorY, wall.a.z)),
  }));
  const materials: T.MeshStandardMaterial[] = [];
  let ghost: T.Group | null = null;
  let modelKey: string | undefined;
  let hidden: T.Group | undefined;
  const mesh = new T.Mesh(new T.PlaneGeometry(.235, .235),
    new T.MeshBasicMaterial({ color: 0x0a765f, transparent: true, opacity: .55, depthWrite: false }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.visible = false;
  scene.add(mesh);
  const layoutGrid = new T.GridHelper(20, 80, 0x629a8e, 0x7b9f95);
  layoutGrid.material.transparent = true;
  layoutGrid.material.opacity = .34;
  layoutGrid.material.depthWrite = false;
  layoutGrid.position.y = floorY + .006;
  layoutGrid.visible = false;
  scene.add(layoutGrid);

  function pointerRay(x: number, y: number) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    ray.setFromCamera(new T.Vector2((x - rect.left) * 2 / rect.width - 1, 1 - (y - rect.top) * 2 / rect.height), camera);
    return ray;
  }

  function hideOriginal(id?: string) {
    const next = id ? equipment.get(id) : undefined;
    if (next === hidden) return;
    if (hidden) hidden.visible = true;
    hidden = next;
    if (hidden) hidden.visible = false;
  }

  function floorPoint(x: number, y: number, movingId?: string): Point2 | null {
    floor.constant = -(movingId ? equipment.get(movingId)?.position.y ?? floorY : floorY);
    const point = pointerRay(x, y)?.ray.intersectPlane(floor, ground);
    return point ? { x: point.x, z: point.z } : null;
  }

  function clear() {
    hideOriginal();
    if (ghost) {
      scene.remove(ghost);
      ghost.traverse((mesh) => { if (mesh instanceof T.Mesh) mesh.geometry.dispose(); });
      materials.forEach((material) => material.dispose());
      materials.length = 0;
      ghost = null;
      modelKey = undefined;
    }
    mesh.visible = false;
    layoutGrid.visible = false;
    delete canvas.dataset.placement;
    delete canvas.dataset.placementX;
    delete canvas.dataset.placementZ;
    delete canvas.dataset.placementWall;
  }

  function wallTarget(pointer: Point2, size: ReturnType<typeof geometryForType>, heightM: number) {
    if (!pointerRay(pointer.x, pointer.z)) return null;
    let candidate: { wall: ReturnType<typeof wallEdges>[number]; along: number; distance: number } | null = null;
    for (const { wall, plane } of walls) {
      if (ray.ray.direction.dot(plane.normal) >= -1e-7 || !ray.ray.intersectPlane(plane, hitPoint)) continue;
      if (hitPoint.y < floorY || hitPoint.y > floorY + wall.room.heightM) continue;
      const along = ((hitPoint.x - wall.a.x) * wall.tangent.x + (hitPoint.z - wall.a.z) * wall.tangent.z) / wall.length;
      if (along < 0 || along > 1) continue;
      const distance = hitPoint.distanceToSquared(ray.ray.origin);
      if (!candidate || distance < candidate.distance) candidate = { wall, along, distance };
    }
    if (!candidate) return null;
    const mount = wallAttachment(candidate.wall, candidate.along, heightM, size);
    const pose = mount && wallPose(candidate.wall, mount, size);
    return mount && pose ? { mount, pose, normal: candidate.wall.inward } : null;
  }

  function preview(placement: Placement | null, pointer: Point2 | null, grip?: Point2): PlacementPoint | null {
    if (!placement) { if (ghost) clear(); return null; }
    const parameters = placement.movingId ? models.get(placement.movingId) : undefined;
    const size = geometryForType(placement.typeId, parameters);
    const wallMounted = size.wallHeightM !== undefined;
    const key = placement.typeId + ':' + (placement.movingId ?? '');
    if (!ghost || modelKey !== key) {
      clear();
      modelKey = key;
      ghost = createEquipment(equipmentModel(placement.typeId, 'placement-preview', { x: 0, y: floorY, z: 0 },
        0, parameters, wallMounted ? 0 : undefined));
      ghost.traverse((mesh) => {
        if (!(mesh instanceof T.Mesh) || !(mesh.material instanceof T.MeshStandardMaterial)) return;
        mesh.material.transparent = true;
        mesh.material.opacity = .57;
        mesh.material.depthWrite = false;
        materials.push(mesh.material);
      });
      scene.add(ghost);
    }
    layoutGrid.visible = !wallMounted;
    const attachment = wallMounted && pointer ? wallTarget(pointer, size, placement.wallHeightM ?? size.wallHeightM!) : null;
    const groundPoint = !wallMounted && pointer ? floorPoint(pointer.x, pointer.z, placement.movingId) : null;
    const elevation = placement.movingId ? equipment.get(placement.movingId)?.position.y ?? floorY : floorY;
    const position = attachment?.pose.position ?? (groundPoint && {
      x: snapToGrid(groundPoint.x + (grip?.x ?? 0)), y: elevation, z: snapToGrid(groundPoint.z + (grip?.z ?? 0)),
    });
    if (!position || Math.abs(position.x) > 10000 || Math.abs(position.z) > 10000) {
      hideOriginal();
      ghost.visible = false;
      mesh.visible = false;
      canvas.dataset.placement = wallMounted ? 'wall-required' : 'waiting';
      delete canvas.dataset.placementX;
      delete canvas.dataset.placementZ;
      delete canvas.dataset.placementWall;
      return null;
    }
    hideOriginal(placement.movingId);
    ghost.visible = true;
    ghost.rotation.y = attachment?.pose.yaw ?? placement.quarterTurns * Math.PI / 2;
    ghost.position.set(position.x, position.y, position.z);
    bounds.setFromObject(ghost);
    const gap = .012;
    const possible = !installed.some(({ id, box }) => id !== placement.movingId &&
      bounds.min.x < box.max.x + gap && bounds.max.x > box.min.x - gap &&
      bounds.min.z < box.max.z + gap && bounds.max.z > box.min.z - gap &&
      bounds.min.y < box.max.y + gap && bounds.max.y > box.min.y - gap);
    mesh.visible = true;
    if (attachment) {
      const offset = size.depthM / 2 + wallStandOffM - .004;
      mesh.rotation.set(0, attachment.pose.yaw, 0);
      mesh.scale.set((size.widthM + .035) / .235, (size.heightM + .035) / .235, 1);
      mesh.position.set(position.x - attachment.normal.x * offset, position.y + size.heightM / 2, position.z - attachment.normal.z * offset);
      canvas.dataset.placementWall = attachment.mount.roomId + ':' + attachment.mount.edge;
    } else {
      mesh.rotation.set(-Math.PI / 2, 0, 0);
      mesh.scale.set(1, 1, 1);
      mesh.position.set(position.x, floorY + .013, position.z);
      delete canvas.dataset.placementWall;
    }
    mesh.material.color.setHex(possible ? 0x0a765f : 0xbe381f);
    for (const material of materials) material.emissive.setHex(possible ? 0x005243 : 0x9e1306);
    canvas.dataset.placement = possible ? 'ready' : 'occupied';
    canvas.dataset.placementX = String(position.x);
    canvas.dataset.placementZ = String(position.z);
    return possible ? { x: position.x, z: position.z, wallMount: attachment?.mount } : null;
  }

  function pick(x: number, y: number) {
    if (!pointerRay(x, y)) return;
    const exact = ray.intersectObjects(objects, true)[0]?.object.userData.componentId as string | undefined;
    if (exact) return exact;
    let nearest: string | undefined, distance = Infinity;
    for (const { id, hitBox } of installed) {
      if (ray.ray.intersectBox(hitBox, hitPoint)) {
        const candidate = hitPoint.distanceToSquared(ray.ray.origin);
        if (candidate < distance) { distance = candidate; nearest = id; }
      }
    }
    return nearest;
  }

  return { preview, pick, floorPoint, dispose: clear };
}
