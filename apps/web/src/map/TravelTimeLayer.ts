import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl";
import type { FieldGrid } from "@reach/engine";
import { ISOLINE, TIME_RAMP, rampPixels, type Theme } from "./colors.ts";

const VERTEX = `#version 300 es
uniform mat4 u_matrix;
in vec2 a_pos;
out vec2 v_world;
void main() {
  v_world = a_pos;
  gl_Position = u_matrix * vec4(a_pos, 0.0, 1.0);
}`;

/**
 * Colors every pixel by its travel time. The cutoff is a uniform, so dragging it costs
 * nothing; isolines come from screen-space derivatives so they stay one pixel crisp at any
 * zoom. Two fields are kept so a new result can morph out of the previous one.
 */
const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_field;
uniform sampler2D u_previous;
uniform sampler2D u_ramp;
uniform vec4 u_bounds;
uniform vec4 u_previousBounds;
uniform float u_mix;
uniform float u_cutoff;
uniform float u_reveal;
uniform float u_rampMinutes;
uniform float u_opacity;
uniform float u_interval;
uniform vec3 u_ink;
in vec2 v_world;
out vec4 color;

float sampleField(sampler2D field, vec4 bounds) {
  vec2 uv = (v_world - bounds.xy) / (bounds.zw - bounds.xy);
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 255.0;
  return texture(field, uv).r;
}

void main() {
  float t = sampleField(u_field, u_bounds);
  if (u_mix < 1.0) t = mix(sampleField(u_previous, u_previousBounds), t, u_mix);
  float limit = min(u_cutoff, u_reveal);
  float w = max(fwidth(t), 1e-4);
  if (t > limit + w) discard;
  vec3 base = texture(u_ramp, vec2(clamp(t / u_rampMinutes, 0.0, 1.0), 0.5)).rgb;
  // Soft antialiased edge at the cutoff.
  float edge = 1.0 - smoothstep(limit - w, limit + w, t);
  // Isolines every u_interval minutes, stronger at the cutoff itself.
  float d = abs(fract(t / u_interval + 0.5) - 0.5) * u_interval;
  float line = (1.0 - smoothstep(w * 0.6, w * 1.6, d)) * 0.38;
  float rim = (1.0 - smoothstep(w * 0.8, w * 2.2, abs(t - limit))) * 0.85;
  // A brief glow rides the expanding front while the field is revealed.
  float front = u_reveal < u_cutoff ? (1.0 - smoothstep(0.0, 4.0, u_reveal - t)) * 0.35 : 0.0;
  vec3 rgb = mix(base, u_ink, max(line, rim));
  rgb = mix(rgb, vec3(1.0), front);
  float alpha = u_opacity * edge * mix(0.9, 0.7, clamp(t / u_rampMinutes, 0.0, 1.0));
  alpha = max(alpha, rim * edge);
  color = vec4(rgb * alpha, alpha);
}`;

interface TextureEntry {
  texture: WebGLTexture;
  bounds: [number, number, number, number];
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "shader error");
  return shader;
}

export class TravelTimeLayer implements CustomLayerInterface {
  readonly id = "travel-time";
  readonly type = "custom" as const;
  readonly renderingMode = "2d" as const;
  private map: MapLibreMap | null = null;
  private program: WebGLProgram | null = null;
  private quad: WebGLBuffer | null = null;
  private rampTexture: WebGLTexture | null = null;
  private current: TextureEntry | null = null;
  private previous: TextureEntry | null = null;
  private pending: FieldGrid | null = null;
  private uniforms = new Map<string, WebGLUniformLocation | null>();
  private cutoff = 30;
  private theme: Theme = "light";
  private rampDirty = true;
  private mixStart = 0;
  private revealStart = 0;
  private revealFromZero = false;
  visible = true;

  setTheme(theme: Theme) {
    this.theme = theme;
    this.rampDirty = true;
    this.map?.triggerRepaint();
  }

  setCutoff(minutes: number) {
    this.cutoff = minutes;
    this.map?.triggerRepaint();
  }

  /**
   * @param reveal Animate the field outward from the origin (new origin) instead of
   *               morphing from the previous field (mode or time change).
   */
  setField(grid: FieldGrid, reveal: boolean) {
    this.pending = grid;
    this.revealFromZero = reveal;
    this.map?.triggerRepaint();
  }

  clear() {
    this.pending = null;
    this.current = null;
    this.map?.triggerRepaint();
  }

  onAdd(map: MapLibreMap, gl: WebGL2RenderingContext) {
    this.map = map;
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "link error");
    this.program = program;
    for (const name of ["u_matrix", "u_field", "u_previous", "u_ramp", "u_bounds", "u_previousBounds", "u_mix", "u_cutoff", "u_reveal", "u_rampMinutes", "u_opacity", "u_interval", "u_ink"]) {
      this.uniforms.set(name, gl.getUniformLocation(program, name));
    }
    this.quad = gl.createBuffer();
    this.rampTexture = gl.createTexture();
  }

  onRemove(_map: MapLibreMap, gl: WebGL2RenderingContext) {
    for (const entry of [this.current, this.previous]) if (entry) gl.deleteTexture(entry.texture);
    if (this.rampTexture) gl.deleteTexture(this.rampTexture);
    if (this.program) gl.deleteProgram(this.program);
    this.map = null;
  }

  private upload(gl: WebGL2RenderingContext, grid: FieldGrid): TextureEntry {
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, grid.width, grid.height, 0, gl.RED, gl.FLOAT, grid.minutes);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return { texture, bounds: [grid.x0, grid.y0, grid.x0 + grid.width * grid.cell, grid.y0 + grid.height * grid.cell] };
  }

  render(gl: WebGL2RenderingContext, options: CustomRenderMethodInput) {
    if (!this.program) return;
    const now = performance.now();
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (this.pending) {
      if (this.previous) gl.deleteTexture(this.previous.texture);
      this.previous = this.current;
      this.current = this.upload(gl, this.pending);
      this.pending = null;
      this.mixStart = now;
      this.revealStart = this.revealFromZero ? now : -Infinity;
      if (this.revealFromZero && this.previous) {
        gl.deleteTexture(this.previous.texture);
        this.previous = null;
      }
    }
    if (!this.current || !this.visible) return;
    if (this.rampDirty) {
      gl.bindTexture(gl.TEXTURE_2D, this.rampTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, rampPixels(TIME_RAMP[this.theme]));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      this.rampDirty = false;
    }

    const ease = (x: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
    const mix = reducedMotion || !this.previous ? 1 : ease((now - this.mixStart) / 450);
    const revealProgress = reducedMotion ? 1 : ease((now - this.revealStart) / 1100);
    const reveal = revealProgress >= 1 ? 1e4 : revealProgress * this.cutoff;

    const [x0, y0, x1, y1] = this.current.bounds;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([x0, y0, x1, y0, x0, y1, x1, y1]), gl.DYNAMIC_DRAW);

    gl.useProgram(this.program);
    const u = (name: string) => this.uniforms.get(name)!;
    gl.uniformMatrix4fv(u("u_matrix"), false, options.defaultProjectionData.mainMatrix as Float32Array);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.current.texture);
    gl.uniform1i(u("u_field"), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, (this.previous ?? this.current).texture);
    gl.uniform1i(u("u_previous"), 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.rampTexture);
    gl.uniform1i(u("u_ramp"), 2);
    gl.uniform4f(u("u_bounds"), x0, y0, x1, y1);
    const pb = (this.previous ?? this.current).bounds;
    gl.uniform4f(u("u_previousBounds"), pb[0], pb[1], pb[2], pb[3]);
    gl.uniform1f(u("u_mix"), mix);
    gl.uniform1f(u("u_cutoff"), this.cutoff);
    gl.uniform1f(u("u_reveal"), reveal);
    gl.uniform1f(u("u_rampMinutes"), Math.max(15, this.cutoff));
    gl.uniform1f(u("u_opacity"), this.theme === "dark" ? 0.7 : 0.78);
    gl.uniform1f(u("u_interval"), this.cutoff > 45 ? 15 : this.cutoff > 20 ? 10 : 5);
    gl.uniform3fv(u("u_ink"), ISOLINE[this.theme]);

    const position = gl.getAttribLocation(this.program, "a_pos");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    const stillAnimating = mix < 1 || revealProgress < 1;
    if (stillAnimating) this.map?.triggerRepaint();
    else if (this.previous) {
      gl.deleteTexture(this.previous.texture);
      this.previous = null;
    }
  }
}
