import { Color, type ColorRepresentation, Mesh, type PerspectiveCamera, PlaneGeometry, ShaderMaterial, Vector2, Vector3 } from 'three';
import { clamp01 } from '../math';
import { lessMotion } from './camera';

/** How long one black frame of a drawing lasts, in seconds. */
const FRAME = 0.075;
/** There is at least this much time between two of them, because flicker can make people ill. */
const REST = 0.4;

/** Covers the whole picture for a moment: with light, with the black of a drawn blow, or with a dark edge. */
export class Overlay {
  readonly mesh: Mesh<PlaneGeometry, ShaderMaterial>;
  private flashLeft = 0;
  private flashFor = 1;
  private impactLeft = 0;
  private sinceImpact = Infinity;
  private seed = 0;
  private readonly at = new Vector3();
  /** The place of a special skill, from which the others count. */
  readonly origin = new Vector3();
  private readonly uniforms = {
    flash: { value: 0 },
    flashColor: { value: new Color() },
    impact: { value: 0 },
    ink: { value: new Color() },
    edge: { value: 0 },
    edgeColor: { value: new Color() },
    lines: { value: 0 },
    middle: { value: new Vector2(0.5, 0.5) },
    wide: { value: 1 },
    seed: { value: 0 },
  };

  constructor() {
    const material = new ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: this.uniforms,
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy * 2.0, 0.0, 1.0); }',
      fragmentShader: `varying vec2 vUv; uniform float flash, impact, edge, lines, wide, seed; uniform vec3 flashColor, ink, edgeColor; uniform vec2 middle;
        float hash(float n) { return fract(sin(n * 91.7 + seed * 13.1) * 43758.5); }
        /** Thin wedges that all point to the middle. */
        float speed(vec2 p, float count, float hole) {
          float a = atan(p.y, p.x) / 6.2831853 + 0.5; float cell = floor(a * count); float at = fract(a * count) - 0.5;
          float from = hole * (0.7 + 1.1 * hash(cell)); float r = length(p);
          float thick = 0.42 * hash(cell + 7.0) * smoothstep(from, from + 0.5, r);
          return step(abs(at), thick) * step(0.45, hash(cell + 31.0));
        }
        void main() {
          vec2 p = vUv - middle; p.x *= wide; float r = length(p);
          float dark = edge * smoothstep(0.25, 0.95, length((vUv - 0.5) * vec2(1.15, 1.0)) * 1.3);
          vec3 color = edgeColor; float cover = dark;
          float streak = lines * speed(p, 110.0, 0.42) * 0.55; color = mix(color, vec3(1.0), streak); cover = max(cover, streak);
          if (impact > 0.0) {
            float white = speed(p, 170.0, 0.12) + smoothstep(0.05, 0.035, r * (0.8 + 0.5 * hash(floor(atan(p.y, p.x) * 9.0))));
            color = mix(vec3(0.0), mix(ink, vec3(1.0), 0.75), clamp(white, 0.0, 1.0)); cover = impact;
          }
          color = mix(color, flashColor, flash); cover = max(cover, flash);
          gl_FragColor = vec4(color, cover);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new Mesh(new PlaneGeometry(1, 1), material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 200;
  }

  flash(color: ColorRepresentation, seconds: number, strength = 1): void {
    this.uniforms.flashColor.value.set(color);
    this.flashFor = seconds;
    this.flashLeft = seconds * (lessMotion.matches ? 0.3 : strength);
  }

  /** Two frames that look drawn in ink, with lines that point to `at`. */
  impact(at: Vector3, ink: ColorRepresentation, frames = 2): void {
    if (lessMotion.matches || this.sinceImpact < REST) return;
    this.at.copy(at).add(this.origin);
    this.uniforms.ink.value.set(ink);
    this.impactLeft = frames * FRAME;
    this.sinceImpact = 0;
  }

  /** Call for every frame. `edge` darkens the edge of the picture, and `lines` run toward the middle of it. */
  draw(camera: PerspectiveCamera, edge: number, edgeColor: Color, lines: number, elapsed: number): void {
    const { uniforms } = this;
    this.sinceImpact += elapsed;
    // The light comes right after the black frames.
    if (this.impactLeft > 0) this.impactLeft = Math.max(0, this.impactLeft - elapsed);
    else this.flashLeft = Math.max(0, this.flashLeft - elapsed);
    uniforms.flash.value = this.impactLeft > 0 ? 0 : clamp01(this.flashLeft / this.flashFor) ** 1.5;
    uniforms.impact.value = this.impactLeft > 0 ? 1 : 0;
    uniforms.edge.value = edge;
    uniforms.edgeColor.value.copy(edgeColor);
    uniforms.lines.value = lessMotion.matches ? 0 : lines;
    uniforms.wide.value = camera.aspect;
    this.seed += elapsed;
    uniforms.seed.value = Math.floor(this.seed / 0.06) % 50;
    const seen = (this.impactLeft > 0 ? this.at : new Vector3(0, 5, 0).add(this.origin)).clone().project(camera);
    if (seen.z < 1) uniforms.middle.value.set(clamp01((seen.x + 1) / 2), clamp01((seen.y + 1) / 2));
    else uniforms.middle.value.set(0.5, 0.5);
    this.mesh.visible = uniforms.flash.value > 0 || this.impactLeft > 0 || edge > 0.01 || uniforms.lines.value > 0.01;
  }
}
