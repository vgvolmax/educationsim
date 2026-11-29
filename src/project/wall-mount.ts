import { geometryForType, wallStandOffM, wallThicknessM } from './equipment-geometry';
import { intersectionFractions, pointInOutline } from './geometry';
import type { ComponentInstance, Point2, ProjectDocument, Room, WallMount } from './types';

const edgeClearanceM = .02;
const epsilon = 1e-7;
const clamp = (x: number, low: number, high: number) => Math.max(low, Math.min(high, x));

export function wallEdges(room: Room) {
  const origin = room.outline[0]!;
  const area = room.outline.reduce((sum, a, i) => {
    const b = room.outline[(i + 1) % room.outline.length]!;
    return sum + (a.x - origin.x) * (b.z - origin.z) - (a.z - origin.z) * (b.x - origin.x);
  }, 0);
  if (Math.abs(area) < epsilon) return [];
  return room.outline.flatMap((a, edge) => {
    const b = room.outline[(edge + 1) % room.outline.length]!;
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length < epsilon) return [];
    const tangent = { x: (b.x - a.x) / length, z: (b.z - a.z) / length };
    const inward = { x: -Math.sign(area) * tangent.z, z: Math.sign(area) * tangent.x };
    return [{ room, edge, length, a, b, tangent, inward }];
  });
}

type WallEdge = ReturnType<typeof wallEdges>[number];
type Geometry = ReturnType<typeof geometryForType>;

export function wallAttachment(wall: WallEdge, along: number, heightM: number, size: Geometry): WallMount | null {
  const endGap = (size.widthM / 2 + edgeClearanceM) / wall.length;
  const top = wall.room.heightM - size.heightM;
  if (endGap > .5 || !Number.isFinite(heightM) || heightM < 0 || heightM > top + epsilon) return null;
  const snap = (value: number) => Math.round(value * 20) / 20;
  const mount = { roomId: wall.room.id, edge: wall.edge,
    along: clamp(snap(along * wall.length) / wall.length, endGap, 1 - endGap), heightM: clamp(snap(heightM), 0, top) };
  return wallPose(wall, mount, size) ? mount : null;
}

export function wallPose(wall: WallEdge, mount: WallMount, size: Geometry) {
  const { a, room, length, tangent, inward } = wall;
  const half = size.widthM / (2 * length);
  if (size.wallHeightM === undefined || mount.along < half - epsilon || mount.along > 1 - half + epsilon ||
      mount.heightM < 0 || mount.heightM + size.heightM > room.heightM + epsilon) return null;
  const at = (fraction: number): Point2 => ({ x: a.x + tangent.x * length * fraction, z: a.z + tangent.z * length * fraction });
  if (room.openings.some(({ from, to }) => intersectionFractions(at(mount.along - half), at(mount.along + half), from, to).length)) return null;
  const anchor = at(mount.along);
  const advance = wallThicknessM / 2 + wallStandOffM + size.depthM / 2;
  const position = { x: anchor.x + inward.x * advance, y: room.level * 3 + mount.heightM, z: anchor.z + inward.z * advance };
  const fitsDepth = [mount.along - half, mount.along + half].every((side) => {
    const p = at(side), front = advance + size.depthM / 2;
    return pointInOutline({ x: p.x + inward.x * front, z: p.z + inward.z * front }, room.outline);
  });
  return fitsDepth ? { position, yaw: Math.atan2(inward.x, inward.z),
    span: { start: mount.along - half, end: mount.along + half, bottom: mount.heightM, top: mount.heightM + size.heightM } } : null;
}

export function componentWallPose(project: Pick<ProjectDocument, 'rooms'>, item: ComponentInstance) {
  const mount = item.wallMount;
  const room = project.rooms.find((r) => r.id === mount?.roomId && r.level === item.level);
  const wall = room && wallEdges(room).find(({ edge }) => edge === mount?.edge);
  return wall && mount ? wallPose(wall, mount, geometryForType(item.typeId, item.parameters)) : null;
}
