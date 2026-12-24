import {
  BackSide,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
  Vector3,
} from 'three';
import { mix } from '../math';
import { scatter } from '../random';
import { copies, flat } from './shapes';

/** Sky colours from high up to far below. Heights run from 1 to -1. */
const SKY = [
  [1, 0x4f97cc],
  [0.45, 0x5fa6d8],
  [0.12, 0xa9d5ee],
  [-0.08, 0xe8f4fa],
  [-0.4, 0xcfe6f3],
  [-1, 0xb9d9ea],
] as const;
/** Far things fade into this. */
export const HAZE = 0xcfe6f3;

/** The sky, with islands and clouds all the way round. */
export function createSky(): Group {
  const group = new Group();
  const random = scatter(11);

  const dome = new SphereGeometry(200, 24, 40);
  const colors: number[] = [];
  const heights = dome.getAttribute('position');
  for (let i = 0; i < heights.count; i++) {
    const height = heights.getY(i) / 200;
    const next = Math.max(1, SKY.findIndex(([level]) => level <= height + 1e-6));
    const [topLevel, top] = SKY[next - 1]!;
    const [lowLevel, low] = SKY[next]!;
    const portion = (topLevel - height) / (topLevel - lowLevel);
    colors.push(...new Color(top).lerp(new Color(low), portion).toArray());
  }
  dome.setAttribute('color', new Float32BufferAttribute(colors, 3));
  group.add(
    new Mesh(
      dome,
      new MeshBasicMaterial({ vertexColors: true, side: BackSide, fog: false, depthWrite: false }),
    ),
  );

  const around = (index: number, count: number, near: number, far: number) => {
    const angle = ((index + random() * 0.7) / count) * Math.PI * 2;
    const distance = mix(near, far, random());
    return { x: Math.cos(angle) * distance, z: Math.sin(angle) * distance };
  };

  const islands = Array.from({ length: 11 }, (_, index) => {
    const { x, z } = around(index, 11, 48, 92);
    return { x, y: mix(-8, 14, random()), z, size: mix(3.2, 6, random()) };
  });
  group.add(
    copies(
      new CylinderGeometry(1, 0.9, 0.22, 7),
      flat(0x86c678),
      islands.map(({ x, y, z, size }) => ({
        at: new Vector3(x, y, z),
        scale: new Vector3(size, size, size),
      })),
    ),
    copies(
      new ConeGeometry(0.92, 1.7, 7).rotateX(Math.PI),
      flat(0x927c69),
      islands.map(({ x, y, z, size }) => ({
        at: new Vector3(x, y - size * 0.95, z),
        scale: new Vector3(size, size, size),
      })),
    ),
  );

  const clouds = Array.from({ length: 34 }, (_, index) => {
    const { x, z } = around(index, 34, 30, 100);
    const size = mix(3, 8, random());
    return {
      at: new Vector3(x, mix(-22, -11, random()), z),
      scale: new Vector3(size * 1.4, size * 0.3, size),
    };
  });
  const cloud = new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7 });
  group.add(copies(new IcosahedronGeometry(1, 1), cloud, clouds));
  return group;
}
