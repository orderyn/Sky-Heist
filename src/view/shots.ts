import {
  ConeGeometry,
  CylinderGeometry,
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

export type Kind = 'arrow' | 'orb' | 'mote';

const FORWARD = new Vector3(1, 0, 0);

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
};

/** Everything that flies through the air between people and the Warden, apart from its rocks. */
export class Shots {
  readonly group = new Group();
  private flying: Shot[] = [];
  private readonly spare: Record<Kind, Object3D[]> = { arrow: [], orb: [], mote: [] };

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
        if (along.lengthSq() > 0) thing.quaternion.setFromUnitVectors(FORWARD, along.normalize());
        continue;
      }
      this.group.remove(thing);
      this.spare[thing.userData.kind as Kind].push(thing);
      shot.onArrive?.();
    }
    this.flying = this.flying.filter(({ portion }) => portion < 1);
  }
}
