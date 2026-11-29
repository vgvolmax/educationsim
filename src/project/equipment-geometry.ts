import { equipmentRegistry } from './registry';
import type { ComponentInstance } from './types';

type SizeMm = readonly [width: number, height: number, depth: number];
type Parameters = ComponentInstance['parameters'];

// Representative envelopes for the training models. Measurements describe the whole detail in local X/Y/Z.
const envelopes: Readonly<Record<string, SizeMm>> = {
  'gas-boiler': [400, 810, 299], 'electric-boiler': [280, 650, 185], 'heat-pump': [1050, 860, 430],
  'external-source': [205, 340, 105], 'main-pipe': [1000, 20, 20], riser: [32, 1000, 32],
  'loop-pipe': [500, 16, 16], 'pipe-insulation': [500, 38, 38],
  coupling: [43, 25, 25], elbow: [39, 39, 24], tee: [60, 40, 25], adapter: [47.5, 28, 28],
  eurocone: [34, 31, 31], union: [58, 36, 36], cap: [24, 30, 30],
  pump: [180, 134, 122], 'direct-pump-group': [250, 420, 180], 'pump-mixing-group': [360, 290, 165],
  'passive-mixing-group': [275, 210, 110], 'two-way-mix': [70, 105, 52], 'three-way-mix': [76, 108, 65],
  'loop-balance': [65, 90, 45], 'branch-balance': [80, 110, 52], flowmeter: [45, 72, 31],
  'radiator-angle-valve': [58, 70, 33], 'radiator-straight-valve': [83, 68, 34],
  'ball-valve': [65, 60, 36], 'loop-valve': [59, 68, 33], 'motor-zone-valve': [76, 110, 65],
  check: [55, 37, 37], bypass: [85, 99, 55], jumper: [145, 110, 40], rtl: [70, 135, 50],
  'remote-head': [165, 86, 49], 'radiator-head': [51, 82, 51], 'mix-actuator': [95, 94, 85], 'thermal-actuator': [43, 58, 43],
  'air-thermostat': [86, 86, 26], 'floor-sensor': [114, 8, 8], 'supply-sensor': [49, 91, 42],
  'outdoor-sensor': [56, 79, 31], 'zone-controller': [310, 95, 55], 'weather-controller': [150, 110, 51],
  'high-limiter': [80, 65, 48], 'emergency-relay': [18, 90, 65],
  'expansion-vessel': [206, 285, 206], 'safety-group': [180, 150, 85], 'relief-valve': [41, 73, 45], 'pressure-gauge': [66, 85, 44],
  'air-vent': [40, 82, 40], 'air-separator': [102, 161, 63], 'end-block': [87, 104, 68],
  'drain-cock': [52, 62, 44], 'fill-cock': [59, 63, 45], 'protected-makeup': [145, 110, 78],
  strainer: [65, 64, 38], 'dirt-separator': [124, 163, 81], 'sludge-trap': [128, 177, 87],
  'magnetic-separator': [117, 189, 91], 'hydraulic-separator': [210, 375, 95],
  buffer: [480, 1050, 450], 'plate-exchanger': [205, 340, 105], radiator: [1000, 600, 102],
  thermometer: [65, 92, 50], 'heat-meter': [110, 103, 78], cabinet: [600, 600, 120], bracket: [180, 224, 52],
  'floor-insulation': [600, 50, 600], 'stud-mat': [1100, 25, 800], film: [1000, 1, 500], underlay: [1000, 4, 500],
  mesh: [1000, 4, 500], rail: [500, 18, 38], clips: [36, 43, 28], 'edge-tape': [500, 100, 9],
  joint: [500, 70, 20], sleeve: [300, 32, 32], screed: [500, 65, 500],
  'dry-plate': [1000, 16, 125], deck: [600, 24, 300], 'floor-finish': [600, 12, 400],
};
const wallHeights: Readonly<Record<string, number>> = {
  'gas-boiler': 1.05, 'electric-boiler': .95, 'external-source': .85,
  'pair-flowmeters': .45, 'pair-plain': .45, 'supply-manifold': .55, 'return-manifold': .45, 'dynamic-manifold': .45,
  radiator: .15, cabinet: .30, bracket: .45, 'plate-exchanger': .85, 'hydraulic-separator': .60,
  'air-thermostat': 1.35, 'outdoor-sensor': 1.50, 'zone-controller': 1.15, 'weather-controller': 1.15,
};

export const manifoldPitchM = .05;
export const wallThicknessM = .065;
export const wallStandOffM = .021;

export function geometryForModel(variant: string, outlets?: number, parameters?: Parameters) {
  const count = Math.max(1, Math.min(12, outlets || 1));
  const wallHeightM = wallHeights[variant];
  let size = envelopes[variant] ?? [120, 90, 70];
  if (variant === 'separator-manifold') size = [180 + count * 76, 370, 115];
  else if (variant.endsWith('-manifold') || variant.startsWith('pair-')) {
    const single = variant === 'supply-manifold' || variant === 'return-manifold';
    size = [90 + (count - 1) * manifoldPitchM * 1000, single ? 105 : 260, 74];
  }
  const dimension = (key: string, fallback: number) => {
    const value = parameters?.[key];
    return typeof value === 'number' && value >= .04 && value <= 2 ? value : fallback / 1000;
  };
  const [width, height, depth] = size;
  return variant === 'cabinet' ? {
    widthM: dimension('widthM', width), heightM: dimension('heightM', height), depthM: dimension('depthM', depth), wallHeightM,
  } : { widthM: width / 1000, heightM: height / 1000, depthM: depth / 1000, wallHeightM };
}

export function portOutletCount(typeId: string): number {
  return equipmentRegistry.get(typeId)?.component.ports.filter(({ id }) => /^(supply|loop)-\d+$/.test(id)).length ?? 0;
}

export function geometryForType(typeId: string, parameters?: Parameters) {
  const entry = equipmentRegistry.get(typeId);
  return geometryForModel(entry?.variant ?? '', portOutletCount(typeId), parameters);
}
