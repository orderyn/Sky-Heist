import {
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  SphereGeometry,
  Vector3,
} from 'three';
import { flat } from './shapes';

interface Shot {
  thing: Object3D;
  from: Vector3;
  /** Where it is going, which can move. */
  to: () => Vector3;
  /** How high it curves up on the way, in metres. */
  curve: number;
  /** How far along it is, from 0 to 1. */
  portion: number;
  /** Seconds that it takes. */
  time: number;
  onArrive: (() => void) | undefined;
}

export type Kind = 'arrow' | 'orb' | 'mote' | 'shield' | 'mark';

const FORWARD = new Vector3(1, 0, 0);
/** How fast a thrown shield turns, in radians a second. */
const SPIN = 24;

const make: Record<Kind, () => Object3D> = {
  arrow: () => {
    const arrow = new Group();
    const shaft = new MeshBasicMaterial({ color: 0xffd9a0 });
    arrow.add(
      new Mesh(new CylinderGeometry(0.035, 0.035, 1.1, 6).rotateZ(Math.PI / 2), shaft),
      new Mesh(new ConeGeometry(0.1, 0.26, 6).rotateZ(-Math.PI / 2).translate(0.6, 0, 0), flat(0xffffff)),
      // A streak behind it, since it is only in the air for a moment.
      new Mesh(
        new CylinderGeometry(0, 0.05, 2.2, 6).rotateZ(Math.PI / 2).translate(-1.5, 0, 0),
        new MeshBasicMaterial({ color: 0xc39bff, transparent: true, opacity: 0.6, depthWrite: false }),
      ),
    );
    return arrow;
  },
  orb: () => {
    const orb = new Group();
    const glow = new MeshBasicMaterial({
      color: 0x7ff0cf,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
    });
    orb.add(
      new Mesh(new SphereGeometry(0.17, 14, 10), new MeshBasicMaterial({ color: 0xeafff8 })),
      new Mesh(new SphereGeometry(0.31, 14, 10), glow),
    );
    return orb;
  },
  mote: () => new Mesh(new SphereGeometry(0.13, 10, 8), new MeshBasicMaterial({ color: 0x8dffb0 })),
  /** The tank's shield, which spins as it flies. */
  shield: () => {
    const shield = new Group();
    const glow = new MeshBasicMaterial({ color: 0x8fc4ff, transparent: true, opacity: 0.4, side: DoubleSide, depthWrite: false });
    shield.add(
      new Mesh(new CylinderGeometry(0.66, 0.7, 0.1, 6), flat(0x2b5ca8)),
      new Mesh(new CylinderGeometry(0.54, 0.58, 0.16, 6), flat(0xd5dee8)),
      new Mesh(new CylinderGeometry(0.3, 0.32, 0.2, 6), flat(0x2b5ca8)),
      new Mesh(new CylinderGeometry(1.05, 0.72, 0.02, 20, 1, true), glow),
    );
    return shield;
  },
  /** The arrow that finds a weak spot. */
  mark: () => {
    const mark = new Group();
    const light = new MeshBasicMaterial({ color: 0xff7ae0 });
    const streak = new MeshBasicMaterial({ color: 0xff7ae0, transparent: true, opacity: 0.55, depthWrite: false });
    mark.add(
      new Mesh(new CylinderGeometry(0.06, 0.06, 1.2, 6).rotateZ(Math.PI / 2), light),
      new Mesh(new ConeGeometry(0.17, 0.42, 6).rotateZ(-Math.PI / 2).translate(0.75, 0, 0), flat(0xffffff)),
      new Mesh(new CylinderGeometry(0, 0.11, 3, 6).rotateZ(Math.PI / 2).translate(-2, 0, 0), streak),
    );
    return mark;
  },
};

/** Everything that flies through the air between people and the Warden, apart from its rocks. */
export class Shots {
  readonly group = new Group();
  private flying: Shot[] = [];
  private readonly spare: Record<Kind, Object3D[]> = { arrow: [], orb: [], mote: [], shield: [], mark: [] };

  /** Sends something off at a speed in metres a second. */
  send(
    kind: Kind,
    from: Vector3,
    to: () => Vector3,
    speed: number,
    { curve = 0, onArrive }: { curve?: number; onArrive?: () => void } = {},
  ): void {
    const thing = this.spare[kind].pop() ?? make[kind]();
    thing.userData.kind = kind;
    this.group.add(thing);
    const time = Math.max(0.05, from.distanceTo(to()) / speed);
    this.flying.push({ thing, from, to, curve, portion: 0, time, onArrive });
  }

  /** Calls `onFly` with the place of everything that is in the air. */
  update(elapsed: number, onFly: (kind: Kind, at: Vector3) => void): void {
    for (const shot of this.flying) {
      const { thing, from, to, curve, time } = shot;
      const place = (portion: number) => {
        const at = from.clone().lerp(to(), portion);
        at.y += 4 * curve * portion * (1 - portion);
        return at;
      };
      shot.portion += elapsed / time;
      if (shot.portion < 1) {
        const at = place(shot.portion);
        const along = place(shot.portion + 0.02).sub(at);
        thing.position.copy(at);
        onFly(thing.userData.kind as Kind, at);
        if (thing.userData.kind === 'shield') thing.rotation.set(0.25, thing.rotation.y + SPIN * elapsed, 0);
        else if (along.lengthSq() > 0) thing.quaternion.setFromUnitVectors(FORWARD, along.normalize());
        continue;
      }
      this.group.remove(thing);
      this.spare[thing.userData.kind as Kind].push(thing);
      shot.onArrive?.();
    }
    this.flying = this.flying.filter(({ portion }) => portion < 1);
  }
}
