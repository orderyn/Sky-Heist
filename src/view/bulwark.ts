import { BoxGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, PlaneGeometry, ShaderMaterial } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mix } from '../math';
import { tuning } from '../tuning';

const HEIGHT = 2.5;

/** The wide wall of light in front of a tank. It is as wide as what it shelters. */
export class Bulwark {
  readonly group = new Group();
  private readonly pane: ShaderMaterial;
  private readonly edge = new MeshBasicMaterial({ color: 0xe4f2ff, transparent: true, opacity: 0.9, depthWrite: false });
  private raised = 0;
  private flash = 0;
  private time = 0;

  constructor() {
    const { width, ahead } = tuning.bulwark;
    this.pane = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      uniforms: { flash: { value: 0 }, time: { value: 0 }, size: { value: [width, HEIGHT] } },
      vertexShader: `varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      // Six-sided cells, brighter toward the rim, with a band of light that runs up through them.
      fragmentShader: `varying vec2 vUv;
        uniform float flash, time;
        uniform vec2 size;
        float toEdge(vec2 at) {
          vec2 cell = vec2(1.0, 1.7320508);
          vec2 a = mod(at, cell) - cell * 0.5;
          vec2 b = mod(at + cell * 0.5, cell) - cell * 0.5;
          vec2 near = abs(dot(a, a) < dot(b, b) ? a : b);
          return 0.5 - max(near.x, dot(near, cell * 0.5));
        }
        void main() {
          vec2 at = vUv * size;
          float line = 1.0 - smoothstep(0.015, 0.075, toEdge(at * 2.4));
          vec2 rim = min(at, size - at);
          float glow = exp(-3.2 * min(rim.x, rim.y));
          float band = exp(-12.0 * pow(fract(vUv.y - time * 0.45) - 0.5, 2.0));
          float alpha = 0.13 + 0.3 * line * (0.55 + 0.45 * band) + 0.34 * glow + 0.6 * flash;
          gl_FragColor = vec4(mix(vec3(0.24, 0.52, 1.0), vec3(0.86, 0.95, 1.0), clamp(line * 0.5 + glow * 0.7 + flash, 0.0, 1.0)), min(alpha, 0.92));
          #include <colorspace_fragment>
        }`,
    });
    const pane = new Mesh(new PlaneGeometry(width, HEIGHT).rotateY(Math.PI / 2), this.pane);
    pane.position.y = HEIGHT / 2;

    const beam = (height: number, wide: number, y: number, z: number) =>
      new BoxGeometry(0.07, height, wide).translate(0, y, z);
    const beams = [
      ...[0.05, HEIGHT].map((y) => beam(0.09, width, y, 0)),
      ...[-0.5, 0.5].map((side) => beam(HEIGHT, 0.09, HEIGHT / 2, side * width)),
    ];
    const frame = new Mesh(mergeGeometries(beams), this.edge);
    pane.renderOrder = 4;
    frame.renderOrder = 5;
    this.group.add(pane, frame);
    this.group.position.x = ahead;
  }

  /** Lights it up, because it took a hit. */
  showBlock(): void {
    this.flash = 1;
  }

  /** `width` is in metres. */
  draw(up: boolean, width: number, elapsed: number): void {
    this.raised = mix(this.raised, up ? 1 : 0, 1 - Math.exp(-(up ? 26 : 16) * elapsed));
    this.flash *= Math.exp(-6 * elapsed);
    this.time += elapsed;
    this.group.visible = this.raised > 0.02;
    this.group.scale.set(1, this.raised, (0.4 + 0.6 * this.raised) * (width / tuning.bulwark.width));
    this.pane.uniforms.flash!.value = this.flash;
    this.pane.uniforms.time!.value = this.time;
  }
}
