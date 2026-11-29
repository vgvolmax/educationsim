import type { CatalogParameterSnapshot, Point2, WallMount } from '../project/types';

export type Placement = { typeId: string; quarterTurns: number; movingId?: string; snapshot?: CatalogParameterSnapshot; wallHeightM?: number };
export type PlacementPoint = Point2 & { wallMount?: WallMount };

export const scenePartDrag = 'application/x-educationsim-part';

export function snapToGrid(value: number): number {
  return Math.round(value * 4) / 4;
}
