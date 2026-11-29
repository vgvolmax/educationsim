import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { scenePlacement } from './scenePlacement';
import { geometryForType, wallThicknessM } from '../../project/equipment-geometry';
import { scenePartDrag } from '../../editor/placement';
import type { Placement, PlacementPoint } from '../../editor/placement';
import { createEquipment } from './createEquipment';
import { bindCameraKeys, cameraTravel } from './camera-motion';
import { createSceneQuality } from './quality';
import { particleBudget, particleDistance, pipeFlow } from './flow';
import { hasLiveFrame, sceneHeat } from './heatMap';
import type { sceneInput } from './buildScene';
import type { Point2, ProjectDocument } from '../../project/types';
import type { SessionView } from '../../simulation/session';

type Input = ReturnType<typeof sceneInput>;
type Options = { selected: string | null; transparent: boolean; heat: boolean; section: boolean; still: boolean; frame: SessionView | null; placement: Placement | null };
type PipeMesh = { id: string; path: T.CurvePath<T.Vector3>; length: number; diameter: number; dots: number; offset: number; material: T.MeshStandardMaterial };
const brass = new T.Color(0x9b754f), cold = new T.Color(0x458da8), hot = new T.Color(0xc8703f);
export type SceneActions = {
  onPick(id: string | null): void;
  onPlace(point: PlacementPoint, part?: Placement): void;
  onDrag(id: string): Placement | null;
  onRejected(reason: 'occupied' | 'outside' | 'wall-required'): void;
};

export function createSceneRenderer(canvas: HTMLCanvasElement, data: Input, project: ProjectDocument, get: () => Options, actions: SceneActions) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'low-power' });
  const quality = createSceneQuality();
  const pixelRatio = () => Math.min(window.devicePixelRatio || 1, 1.5) * quality.level.pixelScale;
  renderer.setPixelRatio(pixelRatio());
  const scene = new T.Scene();
  scene.background = new T.Color(0xe8eff0);
  scene.add(new T.HemisphereLight(0xfffbeb, 0x9b9f93, 2.1));
  const key = new T.DirectionalLight(0xffeed6, 2.2); key.position.set(5, 9, -4); scene.add(key);
  const rig = new T.Group(); scene.add(rig);
  const camera = new T.PerspectiveCamera(43, 1, .008, 900);
  const controls = new OrbitControls(camera, canvas);
  controls.mouseButtons.MIDDLE = T.MOUSE.ROTATE;
  const keys = bindCameraKeys(canvas);
  // Keyboard-pan diagnostics measure applied motion, independent of adaptive WebGL raster resolution.
  let keyboardPans = 0;
  canvas.dataset.keyboardPans = '0';
  controls.enableDamping = true; controls.dampingFactor = .12; controls.minDistance = .095; controls.maxDistance = 400;
  controls.maxPolarAngle = Math.PI * .48;
  const grid = new T.GridHelper(20, 40, 0xa4babb, 0xc6d4d5); grid.position.y = data.floorY - .125; scene.add(grid);
  const walls: T.Mesh<T.BoxGeometry, T.MeshStandardMaterial>[] = [];
  const floorMaterials = new Map<string, T.MeshStandardMaterial>();
  const equipment = new Map<string, T.Group>();
  const section = new T.Group(); rig.add(section);
  const floorBase = new T.Color(0xc8d6d0);
  for (const room of data.rooms) {
    const outline = room.outline;
    if (!outline.length) continue;
    const shape = new T.Shape(outline.map(({ x, z }) => new T.Vector2(x, -z)));
    const floor = new T.Mesh(new T.ExtrudeGeometry(shape, { depth: .12, bevelEnabled: false }),
      new T.MeshStandardMaterial({ color: floorBase, roughness: .95 }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = data.floorY - .12;
    rig.add(floor); floorMaterials.set(room.id, floor.material);
    for (let i = 0; i < outline.length; i++) {
      const first = outline[i]!, second = outline[(i + 1) % outline.length]!;
      const size = Math.hypot(second.x - first.x, second.z - first.z);
      const thickness = wallThicknessM;
      const wall = new T.Mesh(new T.BoxGeometry(size, room.heightM, thickness),
        new T.MeshStandardMaterial({ color: 0xe2ddd0, roughness: .98, transparent: true, opacity: .24, depthWrite: false }));
      wall.rotation.y = -Math.atan2(second.z - first.z, second.x - first.x);
      wall.position.set((first.x + second.x) / 2, data.floorY + room.heightM / 2, (first.z + second.z) / 2);
      walls.push(wall); rig.add(wall);
      for (const [j, color] of [0x58575a, 0x90a399, 0xd8d0b9, 0xb58768].entries()) {
        const strip = new T.Mesh(new T.BoxGeometry(size, .065, thickness * 2), new T.MeshStandardMaterial({ color }));
        strip.rotation.y = wall.rotation.y;
        strip.position.set(wall.position.x, data.floorY - .24 + j * .069, wall.position.z);
        section.add(strip);
      }
    }
  }
  for (const item of data.equipment) {
    const object = createEquipment(item); equipment.set(item.id, object); rig.add(object);
  }
  const placementLayer = scenePlacement(scene, camera, canvas, data.floorY, data.rooms, equipment, project.components);
  let groundPointer: Point2 | null = null;
  let gesture: { pointerId: number; start: Point2; part?: Placement; grip?: Point2; moved: boolean } | null = null;
  const flowing: PipeMesh[] = [];
  let remaining = particleBudget;
  for (const pipe of data.pipes) {
    const thickness = Math.max(.003, Math.min(.15, pipe.diameterM / 2 + .002));
    const vectors = pipe.points.map(({ x, y, z }) => new T.Vector3(x, y + thickness, z));
    const path = new T.CurvePath<T.Vector3>();
    for (let j = 1; j < vectors.length; j++) {
      const a = vectors[j - 1]!, b = vectors[j]!;
      if (a.distanceToSquared(b) > 1e-10) path.add(new T.LineCurve3(a, b));
    }
    const length = path.getLength();
    if (!Number.isFinite(length) || length <= 0) continue;
    const material = new T.MeshStandardMaterial({ color: brass, roughness: .59, metalness: .22,
      transparent: pipe.approximate, opacity: pipe.approximate ? .54 : 1 });
    rig.add(new T.Mesh(new T.TubeGeometry(path, Math.min(220, Math.max(8, path.curves.length * 4)), thickness, 7, false), material));
    const dots = Math.min(remaining, Math.max(2, Math.min(22, Math.ceil(length * .9))));
    remaining -= dots;
    flowing.push({ id: pipe.id, path, length, diameter: pipe.diameterM, dots, offset: 0, material });
  }
  const dotGeometry = new T.SphereGeometry(.032, 6, 5);
  const particles = new T.InstancedMesh(dotGeometry, new T.MeshBasicMaterial({ color: 0xffefd4 }), particleBudget - remaining);
  particles.instanceMatrix.setUsage(T.DynamicDrawUsage); particles.frustumCulled = false; particles.count = 0; scene.add(particles);
  const box = new T.Box3().setFromObject(rig);
  const target = box.isEmpty() ? new T.Vector3(2.5, data.floorY, 2) : box.getCenter(new T.Vector3());
  const size = box.isEmpty() ? new T.Vector3(6, 2, 4) : box.getSize(new T.Vector3());
  target.y = data.floorY + .15;
  const baseDistance = Math.max(4, size.x, size.z) * 1.35;
  function cameraMode(view: 'orbit' | 'top' | 'slice') {
    const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight) || 1;
    const distance = baseDistance * Math.max(1, Math.min(3, 1 / aspect));
    controls.target.copy(target);
    if (view === 'top') camera.position.copy(target).add(new T.Vector3(0, distance * 1.26, .001));
    else if (view === 'slice') camera.position.copy(target).add(new T.Vector3(distance * .13, distance * .44, distance * 1.06));
    else camera.position.copy(target).add(new T.Vector3(distance * .58, distance * .64, distance * .81));
    controls.update();
  }
  cameraMode('orbit');
  const selectionBounds = new T.Box3();
  const outline = new T.Box3Helper(selectionBounds, new T.Color(0x007162));
  if (!Array.isArray(outline.material)) outline.material.depthTest = false;
  outline.renderOrder = 4;
  scene.add(outline);
  let lastSelection: T.Group | undefined;
  const tmp = new T.Object3D(), tint = new T.Color();
  let previous = performance.now(), frameId = 0, dead = false, lastLive: SessionView | null = null;
  let rooms = new Map<string, number | null>();
  function resize() {
    const { clientWidth, clientHeight } = canvas;
    if (!clientWidth || !clientHeight) return;
    camera.aspect = clientWidth / clientHeight; camera.updateProjectionMatrix();
    renderer.setSize(clientWidth, clientHeight, false);
  }
  const ro = new ResizeObserver(resize); ro.observe(canvas); resize();
  function animate(time: number) {
    if (dead) return;
    const { selected, transparent, heat, section: showSection, still, frame, placement } = get();
    controls.enableRotate = !placement && !gesture?.part;
    const live = hasLiveFrame(frame) ? frame : null;
    const frameMs = time - previous;
    const elapsed = !still && live?.mode === 'running' ? Math.max(0, Math.min(.1, frameMs / 1000)) : 0;
    if (quality.sample(frameMs)) renderer.setPixelRatio(pixelRatio());
    previous = time;
    if (live !== lastLive) {
      rooms = new Map(sceneHeat(project, live).map((room) => [room.roomId, room.surfaceC]));
      lastLive = live;
    }
    section.visible = showSection;
    for (const wall of walls) {
      wall.material.opacity = transparent ? .16 : .96;
    }
    for (const [id, material] of floorMaterials) {
      const c = rooms.get(id);
      material.color.copy(heat && c != null ? tint.copy(cold).lerp(hot, Math.max(0, Math.min(1, (c - 15) / 25))) : floorBase);
    }
    const selectedObject = selected ? equipment.get(selected) : undefined;
    if (selectedObject !== lastSelection && selectedObject) selectionBounds.setFromObject(selectedObject).expandByScalar(.035);
    lastSelection = selectedObject;
    outline.visible = Boolean(selectedObject?.visible && !placement && !gesture?.moved);
    let drawn = 0;
    for (const pipe of flowing) {
      const t = live?.snapshot.fluid.cells[pipe.id]?.temperatureC;
      pipe.material.color.copy(t === undefined ? brass : tint.copy(cold).lerp(hot, Math.max(0, Math.min(1, (t - 18) / 38))));
      const state = pipeFlow(live?.snapshot.hydraulics?.channels[pipe.id]?.flowM3s, pipe.diameter);
      if (!state) continue;
      pipe.offset = particleDistance(pipe.offset, elapsed, state.speedMps, pipe.length);
      for (let i = 0; i < pipe.dots; i += quality.level.particleStride) {
        const at = particleDistance(pipe.offset + pipe.length * i / pipe.dots, 0, 0, pipe.length);
        tmp.position.copy(pipe.path.getPoint(at / pipe.length));
        tmp.position.y += pipe.diameter / 2;
        tmp.scale.setScalar(Math.max(.14, Math.min(1, pipe.diameter * 18)));
        tmp.updateMatrix();
        particles.setMatrixAt(drawn++, tmp.matrix);
      }
    }
    particles.count = drawn; particles.instanceMatrix.needsUpdate = true;
    const movement = keys.movement();
    if (!gesture?.part && (movement.forward || movement.right)) {
      const heading = { x: controls.target.x - camera.position.x, z: controls.target.z - camera.position.z };
      const step = cameraTravel(movement, heading, camera.position.distanceTo(controls.target), frameMs / 1000);
      camera.position.x += step.x; camera.position.z += step.z;
      controls.target.x += step.x; controls.target.z += step.z;
      if (step.x || step.z) canvas.dataset.keyboardPans = String(++keyboardPans);
    }
    controls.update();
    placementLayer.preview(placement ?? (gesture?.moved ? gesture.part ?? null : null), groundPointer, gesture?.grip);
    renderer.render(scene, camera);
    frameId = requestAnimationFrame(animate);
  }
  frameId = requestAnimationFrame(animate);
  function inside(x: number, y: number) {
    const rect = canvas.getBoundingClientRect();
    return x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
  }
  function pointAt(e: MouseEvent) {
    return inside(e.clientX, e.clientY) ? { x: e.clientX, z: e.clientY } : null;
  }
  function down(e: PointerEvent) {
    if (e.button !== 0 || !e.isPrimary || gesture) return;
    canvas.focus({ preventScroll: true });
    gesture = { pointerId: e.pointerId, start: { x: e.clientX, z: e.clientY }, moved: false };
    if (get().placement) return;
    const hit = placementLayer.pick(e.clientX, e.clientY);
    if (!hit) return;
    actions.onPick(hit);
    const part = actions.onDrag(hit);
    const ground = part && placementLayer.floorPoint(e.clientX, e.clientY, hit);
    const item = equipment.get(hit);
    if (part && item && (ground || geometryForType(part.typeId).wallHeightM !== undefined)) {
      gesture.part = part;
      if (ground) gesture.grip = { x: item.position.x - ground.x, z: item.position.z - ground.z };
      canvas.dataset.grabbedPart = hit;
    }
    canvas.setPointerCapture(e.pointerId);
    e.stopImmediatePropagation();
  }
  function move(e: PointerEvent) {
    if (!e.isPrimary) return;
    groundPointer = pointAt(e);
    if (gesture && gesture.pointerId === e.pointerId && Math.hypot(gesture.start.x - e.clientX, gesture.start.z - e.clientY) > 6) {
      gesture.moved = true;
    }
    if (!gesture && !get().placement) {
      const hit = placementLayer.pick(e.clientX, e.clientY);
      if (hit) canvas.dataset.hoveredPart = hit;
      else delete canvas.dataset.hoveredPart;
    }
  }
  function cancelPointer() {
    const pointerId = gesture?.pointerId;
    gesture = null;
    groundPointer = null;
    delete canvas.dataset.grabbedPart;
    delete canvas.dataset.hoveredPart;
    if (pointerId !== undefined && canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
  }
  function dropPart(part: Placement, pointer: Point2 | null, grip?: Point2) {
    const point = placementLayer.preview(part, pointer, grip);
    if (point) actions.onPlace(point, part);
    else {
      const state = canvas.dataset.placement;
      actions.onRejected(state === 'occupied' || state === 'wall-required' ? state : 'outside');
    }
  }
  function pick(e: PointerEvent) {
    const current = gesture;
    if (e.button !== 0 || !current || current.pointerId !== e.pointerId) return;
    const pointer = pointAt(e);
    const moved = current.moved || Math.hypot(current.start.x - e.clientX, current.start.z - e.clientY) > 6;
    cancelPointer();
    if (current.part && moved) dropPart(current.part, pointer, current.grip);
    else if (!moved && pointer) {
      const placement = get().placement;
      if (placement) {
        groundPointer = pointer;
        dropPart(placement, pointer);
      } else {
        actions.onPick(placementLayer.pick(e.clientX, e.clientY) ?? null);
      }
    }
  }
  function leave() {
    groundPointer = null;
    delete canvas.dataset.hoveredPart;
  }
  function loseCapture(event: PointerEvent) {
    if (gesture?.pointerId === event.pointerId) cancelPointer();
  }
  function cancelKey(event: KeyboardEvent) {
    if (event.key === 'Escape' || event.key === 'Delete' ||
        ((event.ctrlKey || event.metaKey) && (event.code === 'KeyZ' || event.code === 'KeyY'))) cancelPointer();
  }
  function dragOver(event: DragEvent) {
    if (!get().placement || !event.dataTransfer?.types.includes(scenePartDrag)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    groundPointer = pointAt(event);
  }
  function externalDrop(event: DragEvent) {
    const part = get().placement;
    if (!part || event.dataTransfer?.getData(scenePartDrag) !== part.typeId) return;
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    dropPart(part, pointAt(event));
  }
  canvas.addEventListener('pointerdown', down, true); canvas.addEventListener('pointerup', pick);
  canvas.addEventListener('pointermove', move); canvas.addEventListener('pointerleave', leave);
  canvas.addEventListener('pointercancel', cancelPointer); canvas.addEventListener('lostpointercapture', loseCapture);
  canvas.addEventListener('keydown', cancelKey); canvas.addEventListener('blur', cancelPointer);
  canvas.addEventListener('dragover', dragOver); canvas.addEventListener('dragleave', leave);
  canvas.addEventListener('drop', externalDrop);
  return {
    cameraMode,
    cameraPose() { return { position: camera.position.clone(), target: controls.target.clone() }; },
    restoreCamera(pose: { position: T.Vector3; target: T.Vector3 }) {
      camera.position.copy(pose.position); controls.target.copy(pose.target); controls.update();
    },
    focus(id: string) {
      const selected = equipment.get(id);
      if (!selected) return;
      const size = new T.Box3().setFromObject(selected).getBoundingSphere(new T.Sphere());
      const next = size.center;
      const distance = Math.max(.19, size.radius * 4.4);
      camera.position.copy(next).add(new T.Vector3(.55, .43, .68).multiplyScalar(distance));
      controls.target.copy(next);
      controls.update();
    },
    zoom(factor: number) {
      camera.position.sub(controls.target).multiplyScalar(factor).add(controls.target); controls.update();
    },
    dispose() {
      dead = true; cancelAnimationFrame(frameId); ro.disconnect(); keys.dispose(); controls.dispose();
      canvas.removeEventListener('pointerdown', down, true); canvas.removeEventListener('pointerup', pick);
      canvas.removeEventListener('pointercancel', cancelPointer); canvas.removeEventListener('lostpointercapture', loseCapture);
      canvas.removeEventListener('pointermove', move); canvas.removeEventListener('pointerleave', leave);
      canvas.removeEventListener('keydown', cancelKey); canvas.removeEventListener('blur', cancelPointer);
      canvas.removeEventListener('dragover', dragOver); canvas.removeEventListener('dragleave', leave);
      canvas.removeEventListener('drop', externalDrop);
      cancelPointer();
      placementLayer.dispose();
      scene.traverse((obj) => {
        if (obj instanceof T.Mesh || obj instanceof T.Line) {
          obj.geometry.dispose();
          const list = Array.isArray(obj.material) ? obj.material : [obj.material];
          list.forEach((material) => material.dispose());
        }
      });
      renderer.dispose();
    },
  };
}
