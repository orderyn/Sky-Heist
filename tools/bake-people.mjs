/**
 * Packs the movements and the body of the people into src/assets/people.ts.
 *
 * Both come from two libraries by Quaternius that are free to use (CC0):
 * - https://opengameart.org/content/universal-animation-library
 * - https://opengameart.org/content/universal-animation-library-2
 *
 * Unpack both into one folder, and run: node tools/bake-people.mjs <folder>
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AnimationMixer, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

globalThis.self = globalThis;
const FPS = 30;
/** A bone that turns less than this in a whole clip is stored once, in radians. */
const STILL = 0.012;

/** What each clip is called in the game, where it comes from, and which seconds of it are used. */
const CLIPS = {
  rest: ['Idle_Loop'],
  ready: ['Sword_Idle'],
  run: ['Sprint_Loop'],
  slashLeft: ['Sword_Regular_A'],
  slashLeftBack: ['Sword_Regular_A_Rec'],
  slashRight: ['Sword_Regular_B'],
  slashRightBack: ['Sword_Regular_B_Rec'],
  slashDown: ['Sword_Regular_C', 0.2, 1.7],
  smash: ['Sword_Attack'],
  block: ['Sword_Block', 0, 0.6],
  dash: ['Sword_Dash_RM', 0.1, 0.5],
  jump: ['NinjaJump_Start', 0.05, 0.6],
  air: ['NinjaJump_Idle_Loop'],
  land: ['NinjaJump_Land', 0.05, 0.9],
  stagger: ['Idle_Shield_Break', 0.05, 0.6],
  flinch: ['Hit_Chest'],
  fall: ['Death01', 0.2, 1.9],
  rise: ['LayToIdle'],
  struggle: ['Swim_Idle_Loop'],
};

/** The first library has other names for the same bones. */
const OTHER_NAMES = {
  hips: 'pelvis', spine001: 'spine_01', spine002: 'spine_02', spine003: 'spine_03', neck: 'neck_01', head: 'Head',
  shoulder: 'clavicle', upper_arm: 'upperarm', forearm: 'lowerarm', hand: 'hand',
  thigh: 'thigh', shin: 'calf', foot: 'foot', toe: 'ball',
};
function commonName(name) {
  if (!name.startsWith('DEF-')) return name;
  const [, part, side] = /^DEF-(.*?)([LR])?$/.exec(name);
  const finger = /^(?:f_)?(index|middle|ring|pinky|thumb)(\d\d)$/.exec(part);
  const base = finger ? `${finger[1]}_${finger[2]}` : OTHER_NAMES[part];
  return side ? `${base}_${side.toLowerCase()}` : base;
}

const folder = process.argv[2];
const files = readdirSync(folder, { recursive: true }).map((file) => join(folder, file));
const open = async (ending) => {
  const bytes = readFileSync(files.find((file) => file.endsWith(ending)));
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
  return new Promise((done, fail) => new GLTFLoader().parse(buffer, '', done, fail));
};
const [first, second] = await Promise.all([open('AnimationLibrary_Godot_Standard.glb'), open('UAL2_Standard.glb')]);

const bones = [];
second.scene.traverse((bone) => {
  if (bone.isBone && bone.name !== 'root' && !bone.name.includes('leaf')) bones.push(bone.name);
});

const chunks = [];
let size = 0;
/** Adds numbers to the data and says where they begin, in bytes. */
function store(numbers) {
  const bytes = Buffer.from(numbers.buffer, numbers.byteOffset, numbers.byteLength);
  const at = size;
  const padding = (4 - (bytes.length % 4)) % 4;
  chunks.push(bytes, Buffer.alloc(padding));
  size += bytes.length + padding;
  return at;
}
const short = (value) => Math.round(Math.max(-1, Math.min(1, value)) * 32767);

const clips = {};
for (const [name, [source, from = 0, until]] of Object.entries(CLIPS)) {
  const library = [first, second].find(({ animations }) => animations.some((clip) => clip.name === source));
  const clip = library.animations.find((one) => one.name === source);
  const to = until ?? clip.duration;
  const frames = Math.round((to - from) * FPS) + 1;
  const found = new Map();
  library.scene.traverse((bone) => bone.isBone && found.set(commonName(bone.name), bone));
  // The first bone hangs from one that the game does without.
  library.scene.updateMatrixWorld(true);
  const base = found.get('root').getWorldQuaternion(new Quaternion());
  const mixer = new AnimationMixer(library.scene);
  mixer.clipAction(clip).play();
  const turns = bones.map(() => []);
  const hips = [];
  for (let frame = 0; frame < frames; frame++) {
    mixer.setTime(Math.min(from + ((to - from) * frame) / (frames - 1), clip.duration - 1e-4));
    bones.forEach((bone, index) => {
      const turn = found.get(bone).quaternion.clone();
      if (bone === 'pelvis') turn.premultiply(base);
      const last = turns[index].at(-1);
      if (last && last.dot(turn) < 0) turn.set(-turn.x, -turn.y, -turn.z, -turn.w);
      turns[index].push(turn);
    });
    // The game itself moves people over the ground.
    const { x, y, z } = found.get('pelvis').position.clone().applyQuaternion(base);
    hips.push(x, y, z);
  }
  mixer.stopAllAction();
  const moving = turns.map((track) => (track.some((turn) => turn.angleTo(track[0]) > STILL) ? 1 : 0));
  const numbers = turns.flatMap((track, index) => (moving[index] ? track : [track[0]]).flatMap((turn) => turn.toArray().map(short)));
  clips[name] = {
    length: +(to - from).toFixed(3),
    frames,
    moving: moving.join(''),
    turns: store(new Int16Array(numbers)),
    hips: store(new Float32Array(hips)),
  };
}

// The body, as it stands with its arms out.
const meshes = [];
second.scene.updateMatrixWorld(true);
second.scene.traverse((mesh) => mesh.isSkinnedMesh && meshes.push(mesh));
const [places, normals, joints, weights, corners] = [[], [], [], [], []];
for (const mesh of meshes) {
  const start = places.length / 3;
  const { position, normal, skinIndex, skinWeight } = mesh.geometry.attributes;
  const place = new Vector3();
  for (let i = 0; i < position.count; i++) {
    mesh.getVertexPosition(i, place).applyMatrix4(mesh.matrixWorld);
    places.push(...place.toArray());
    const out = new Vector3().fromBufferAttribute(normal, i).transformDirection(mesh.matrixWorld);
    normals.push(...out.toArray().map((value) => Math.round(value * 127)));
    for (let j = 0; j < 4; j++) {
      const weight = Math.round(skinWeight.getComponent(i, j) * 255);
      const bone = mesh.skeleton.bones[skinIndex.getComponent(i, j)].name.replace(/_04_leaf|_leaf/, (end) => (end === '_leaf' ? '' : '_03'));
      joints.push(weight ? Math.max(0, bones.indexOf(bone)) : 0);
      weights.push(weight);
    }
  }
  corners.push(...[...mesh.geometry.index.array].map((corner) => corner + start));
}
const body = {
  count: places.length / 3,
  corners: corners.length,
  places: store(new Float32Array(places)),
  normals: store(new Int8Array(normals)),
  joints: store(new Uint8Array(joints)),
  weights: store(new Uint8Array(weights)),
  index: store(new Uint16Array(corners)),
};

/** Where each bone is while the body stands with its arms out: its parent, its place and its turn, as seen from there. */
const skeleton = bones.map((name) => {
  const bone = second.scene.getObjectByName(name);
  const parent = bones.indexOf(bone.parent.name);
  // The first bone hangs from one that the game does without.
  const [at, turn] = parent < 0 ? [bone.getWorldPosition(new Vector3()), bone.getWorldQuaternion(new Quaternion())] : [bone.position, bone.quaternion];
  const round = (value) => +value.toFixed(5);
  return { name, parent, at: at.toArray().map(round), turn: turn.toArray().map(round) };
});

writeFileSync(
  new URL('../src/assets/people.ts', import.meta.url),
  `// Made by tools/bake-people.mjs. Movements and body by Quaternius, https://quaternius.com, CC0.
export const FPS = ${FPS};
export const SKELETON: { name: string; parent: number; at: number[]; turn: number[] }[] = ${JSON.stringify(skeleton)};
export const CLIPS = ${JSON.stringify(clips)};
export const BODY = ${JSON.stringify(body)};
export const DATA =
  '${Buffer.concat(chunks).toString('base64')}';
`,
);
console.log(`${bones.length} bones, ${Object.keys(clips).length} clips, ${body.count} corners, ${corners.length / 3} faces, ${Math.round(size / 1024)} KB`);
