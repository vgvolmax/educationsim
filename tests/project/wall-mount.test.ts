import { expect, test } from 'vitest';
import { parseProject } from '../../src/project/document';
import { createEmptyProject } from '../../src/project/editor-geometry';
import { createProjectHistory, editProject, undoProject } from '../../src/project/history';
import { geometryForType } from '../../src/project/equipment-geometry';
import { createWorkshopProject, templateIds } from '../../src/project/templates';
import { trainingRegistry } from '../../src/project/registry';
import { wallAttachment, wallEdges, wallPose } from '../../src/project/wall-mount';
import type { ComponentInstance, Result } from '../../src/project/types';

const value = <T>(result: Result<T>) => {
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.value;
};

test('wall placement uses the inside face and respects openings, clearances and room height', () => {
  const layout = value(editProject(createProjectHistory(createEmptyProject('wall-layout')),
    { kind: 'add_rectangular_room', commandId: 'room', roomId: 'a', level: 1, x: 0, z: 0, widthM: 6, depthM: 4 }, trainingRegistry));
  const room = layout.current.rooms[0]!;
  const size = geometryForType('training-radiator');
  const edge = wallEdges(room)[0]!;
  expect(wallAttachment(edge, .5, 2.2, size)).toBeNull();
  const anchor = wallAttachment(edge, .05, .18, size);
  expect(anchor?.heightM).toBe(.2);
  const pose = wallPose(edge, anchor!, size)!;
  expect(pose.position.x).toBeCloseTo(.52);
  expect(pose.position.y).toBeCloseTo(3.2);
  expect(pose.position.z).toBeGreaterThan(.10);
  expect(pose.yaw).toBeCloseTo(0);
  const reversed = wallEdges({ ...room, outline: [...room.outline].reverse() });
  expect(reversed.find((side) => side.a.z === 0 && side.b.z === 0)?.inward.z).toBe(1);
  const opening = wallEdges({ ...room, openings: [{ from: { x: 2, z: 0 }, to: { x: 4, z: 0 } }] })[0]!;
  expect(wallAttachment(opening, .5, .18, size)).toBeNull();
});

test('saved mounting follows the wall on resize and undo restores the original pose', () => {
  const first = value(editProject(createProjectHistory(createEmptyProject('wall-save')),
    { kind: 'add_rectangular_room', commandId: 'room', roomId: 'a', level: 0, x: 0, z: 0, widthM: 6, depthM: 4 }, trainingRegistry));
  const wallMount = { roomId: 'a', edge: 1, along: .5, heightM: .4 };
  const radiator: ComponentInstance = { id: 'rad', typeId: 'training-radiator', level: 0, roomId: 'a',
    position: { x: 0, y: 0, z: 0 }, catalogSnapshotId: null, parameters: {}, wallMount };
  const placed = value(editProject(first, { kind: 'add_component', commandId: 'rad', component: radiator }, trainingRegistry));
  expect(value(parseProject(JSON.parse(JSON.stringify(placed.current)))).components[0]).toEqual(placed.current.components[0]);
  const resized = value(editProject(placed, { kind: 'resize_rectangular_room', commandId: 'resize',
    roomId: 'a', widthM: 5, depthM: 4 }, trainingRegistry));
  expect(resized.current.components[0]!.position.x).toBeCloseTo(placed.current.components[0]!.position.x - 1);
  expect(undoProject(resized)?.current.components[0]).toEqual(placed.current.components[0]);
  const overlap = { ...radiator, id: 'rad-2' };
  expect(editProject(placed, { kind: 'add_component', commandId: 'overlap', component: overlap }, trainingRegistry)).toMatchObject({
    ok: false, diagnostics: [{ code: 'wall_mount_overlap' }],
  });
});

test('the six workshop examples start with their wall-supported components attached', () => {
  for (const id of templateIds) {
    const workshop = value(createWorkshopProject(id, 'mounted-' + id));
    for (const item of workshop.components) {
      if (geometryForType(item.typeId).wallHeightM === undefined) continue;
      expect(item.wallMount, id + '/' + item.id).toBeDefined();
      expect(item.position.y, id + '/' + item.id).toBeGreaterThan(item.level * 3);
    }
  }
});
