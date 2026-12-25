import {
  BoxGeometry,
  BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  MeshLambertMaterial,
  Quaternion,
  SphereGeometry,
  Vector3,
} from 'three';
import { apart, type Point } from '../sim/arena';
import { type Camp, CAMPS, landAt } from '../sim/world';
import { Sculpture } from './sculpt';
import type { Spectacle } from './spectacle';
import { plain } from './things';

const WOOD = 0x6b4630;
const DARK_WOOD = 0x4a3021;
const BONE = 0xeee3c6;
const LEAF = 0x6f9d43;
const RAG = 0xb5532f;
/** From how far away the smoke and the fire of a camp can be seen, in metres. */
const SMOKE = 150;
const FIRE = 60;
const UP = new Vector3(0, 1, 0);

function firePit(): BufferGeometry {
  const shape = new Sculpture();
  for (let i = 0; i < 9; i++) {
    const angle = (i / 9) * Math.PI * 2;
    shape.add(new DodecahedronGeometry(0.2, 0), 0x8a857c, { at: [Math.cos(angle) * 0.72, 0.06, Math.sin(angle) * 0.72], rough: 0.05, shade: 0.3 });
  }
  for (const turn of [10, 70, 130]) {
    shape.add(new CylinderGeometry(0.075, 0.09, 1.1, 6).rotateZ(Math.PI / 2), DARK_WOOD, { at: [0, 0.16, 0], turn: [0, turn, 14], rough: 0.02 });
  }
  return plain(shape.add(new CylinderGeometry(0.55, 0.6, 0.06, 9), 0x2a2320, { at: [0, 0.02, 0] }));
}

/** A pole with a skull and rags, which can be seen from the road. */
function totem(): BufferGeometry {
  const shape = new Sculpture()
    .add(new CylinderGeometry(0.1, 0.16, 5, 6), WOOD, { at: [0, 2.2, 0], turn: [0, 0, 3], rough: 0.03, shade: 0.35 })
    .add(new CylinderGeometry(0.06, 0.06, 1.7, 5).rotateX(Math.PI / 2), DARK_WOOD, { at: [-0.18, 4.05, 0], turn: [6, 0, 0] })
    .add(new SphereGeometry(0.34, 9, 7), BONE, { at: [-0.2, 4.75, 0], scale: [1, 0.92, 0.88], rough: 0.02 })
    .add(new BoxGeometry(0.34, 0.24, 0.36), BONE, { at: [0.04, 4.52, 0], turn: [0, 0, -14], rough: 0.02 });
  for (const side of [-1, 1]) {
    shape
      .add(new SphereGeometry(0.1, 7, 6), 0x1c1a1e, { at: [0.1, 4.78, side * 0.14] })
      .add(new ConeGeometry(0.09, 0.7, 5), 0xc8b690, { at: [-0.3, 5.05, side * 0.42], turn: [side * 50, 0, 10] })
      .add(new BoxGeometry(0.05, 1.5, 0.52), side > 0 ? RAG : 0xd98a35, { at: [-0.2, 3.25, side * 0.52], turn: [0, 0, side * 3], rough: 0.05, shade: 0.35 });
  }
  return plain(shape);
}

/** A tent of branches and leaves, open toward +x. */
function hut(): BufferGeometry {
  const shape = new Sculpture();
  for (let i = 0; i < 9; i++) {
    const angle = 0.75 + (i / 8) * (Math.PI * 2 - 1.5);
    const at = (far: number, y: number): [number, number, number] => [Math.cos(angle) * far, y, Math.sin(angle) * far];
    const turn = (-angle * 180) / Math.PI;
    shape
      .add(new CylinderGeometry(0.05, 0.08, 2.5, 5), DARK_WOOD, { at: at(0.68, 1.02), turn: [0, turn, 30] })
      .add(new BoxGeometry(0.12, 1.9, 0.98), i % 2 ? LEAF : 0x86ac4d, { at: at(0.82, 0.8), turn: [0, turn, 30], rough: 0.09, shade: 0.4 })
      .add(new BoxGeometry(0.1, 0.75, 0.6), i % 2 ? 0x9cc05c : LEAF, { at: at(0.42, 1.62), turn: [0, turn, 30], rough: 0.07, shade: 0.2 });
  }
  return plain(shape.add(new IcosahedronGeometry(0.2, 0), BONE, { at: [0.95, 0.12, 0.9], rough: 0.04 }));
}

/** What stands in the camps of the small monsters. All of it is low, or can be walked through. */
export class Camps {
  readonly group = new Group();

  constructor() {
    const solid = new MeshLambertMaterial({ vertexColors: true });
    const put = (shape: BufferGeometry, list: { at: Point; turn: number; size: number }[]) => {
      const mesh = new InstancedMesh(shape, solid, list.length);
      for (const [i, { at, turn, size }] of list.entries()) {
        const place = new Vector3(at.x, landAt(at.x, at.z), at.z);
        mesh.setMatrixAt(i, new Matrix4().compose(place, new Quaternion().setFromAxisAngle(UP, -turn), new Vector3(size, size, size)));
      }
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      this.group.add(mesh);
    };
    const around = ({ x, z }: Camp, angle: number, far: number) => ({ x: x + Math.cos(angle) * far, z: z + Math.sin(angle) * far });
    // The huts turn their backs to the woods, and the pole stands on the side of the road.
    const toRoad = ({ z }: Camp) => (z > 0 ? -1 : 1) * (Math.PI / 2);
    put(firePit(), CAMPS.map((camp) => ({ at: camp, turn: camp.id, size: 1 })));
    put(totem(), CAMPS.map((camp) => ({ at: around(camp, toRoad(camp) + 0.45, 6), turn: toRoad(camp), size: 1 })));
    put(hut(), CAMPS.flatMap((camp) =>
      [2.35, 3.75].slice(0, camp.posts.length > 4 ? 2 : 1).map((aside, i) => {
        const angle = toRoad(camp) + aside;
        return { at: around(camp, angle, 6.1), turn: angle + Math.PI, size: 0.95 + 0.12 * ((camp.id + i) % 3) };
      }),
    ));
  }

  /** Camps that are `lit` have a fire, and smoke over it. `toScene` turns a place in the world into one in the scene. */
  draw(place: Point, lit: (camp: number) => boolean, toScene: (at: Point) => Point, spectacle: Spectacle, elapsed: number): void {
    for (const camp of CAMPS) {
      const far = apart(place, camp);
      if (far > SMOKE || !lit(camp.id)) continue;
      const { x, z } = toScene(camp);
      spectacle.campfire({ x, y: landAt(camp.x, camp.z), z }, String(camp.id), far < FIRE, elapsed);
    }
  }
}
