import { geometryForType, portOutletCount } from '../../project/equipment-geometry';
import { componentWallPose } from '../../project/wall-mount';
import { equipmentRegistry } from '../../project/registry';
import { sketchPairKey, untracedPath } from '../schematic/untraced-path';
import type { ComponentInstance, Point3, ProjectDocument } from '../../project/types';

export function equipmentModel(typeId: string, id: string, position: Point3, quarterTurns = 0, parameters?: ComponentInstance['parameters'], yaw?: number) {
  const profile = equipmentRegistry.get(typeId);
  return { id, position, quarterTurns, family: profile?.family ?? 'unknown', variant: profile?.variant ?? 'unknown',
    outlets: portOutletCount(typeId), parameters, yaw };
}

export function sceneInput(doc: ProjectDocument, level: number) {
  const rooms = doc.rooms.filter((room) => room.level === level);
  const placements = new Map(doc.components.map((component) => {
    const pose = componentWallPose(doc, component);
    const staged = !pose && geometryForType(component.typeId, component.parameters).wallHeightM !== undefined;
    const position = pose?.position ?? (staged ? { ...component.position, y: component.level * 3 } : component.position);
    return [component.id, { ...component, position, yaw: pose?.yaw }];
  }));
  const routes = new Map(doc.loopRoutes.map((r) => [r.linkId, r]));
  const equipment = [...placements.values()].filter((component) => component.level === level)
    .map(({ typeId, id, position, quarterTurns, parameters, yaw }) => equipmentModel(typeId, id, position, quarterTurns, parameters, yaw));
  const pipes = doc.hydronicLinks.flatMap((link) => {
    const from = placements.get(link.from.componentId), to = placements.get(link.to.componentId);
    if (!from || !to) return [];
    const route = routes.get(link.id);
    if (route ? !rooms.some((room) => room.id === route.roomId) : from.level !== level && to.level !== level) return [];
    const authored = route?.points ?? link.points;
    return [{ id: 'link:' + link.id, from, to, authored, diameterM: link.innerDiameterM }];
  });
  const groups = new Map<string, number>();
  const cursors = new Map<string, number>();
  for (const { from, to, authored } of pipes) {
    if (authored.length >= 2) continue;
    const key = sketchPairKey(from, to);
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  const paths = pipes.map(({ id, from, to, authored, diameterM }) => {
    const approximate = authored.length < 2;
    let points: readonly Point3[] = authored;
    if (approximate) {
      const a = from.position, b = to.position;
      const key = sketchPairKey(from, to), index = cursors.get(key) ?? 0;
      cursors.set(key, index + 1);
      const vertical = a.x === b.x && a.z === b.z && a.y !== b.y;
      points = vertical ? [a, b] : untracedPath(from, to, index, groups.get(key) ?? 1)
        .map(({ x, z }) => ({ x, y: a.y, z })).concat(a.y === b.y ? [] : [b]);
    }
    return { id, diameterM, points, approximate };
  });
  return { rooms, equipment, pipes: paths, floorY: level * 3 };
}
