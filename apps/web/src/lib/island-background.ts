/**
 * The island background: one slowly changing mountainous island seen from above, drawn in WebGL
 * as a three-tone engraved print (flat land in shade and in light, ruled lines that bend over the
 * relief, level lines on the sea). Made to sit behind an empty state. This file owns both shaders
 * and the small renderer around them; it knows nothing about React, routing or the theme. Behind
 * the start page (PLAN.md section 15, "The start page and the pages' shortcuts"), where
 * components/island-background.tsx owns its canvas.
 *
 * Two passes. The terrain pass draws the island as numbers into a small texture, about one texel
 * per 2 CSS pixels: height in red and green, broad tone in blue, a sharp light-or-shade split in
 * alpha. The print pass reads that texture at full resolution and inks it. The costly noise runs
 * at low resolution, the cheap line work at screen resolution.
 *
 * The motion repeats seamlessly every LOOP_SECONDS (about 30 hours), so it can run for as long as
 * the window is open without drifting out of float precision.
 */

/** The four colours of the print. Any CSS colour works, a theme token's computed value included. */
export interface IslandColors {
  /** The sea: the colour of the surface the canvas sits on. */
  background: string;
  /** Land in shade, and the lines on the sea. */
  shade: string;
  /** Land in light. */
  light: string;
  /**
   * The lines on land. In a dark theme this is the background colour. In a light theme it has to
   * be a grey darker than `shade`: lines in a white background colour would make the deepest shade
   * the lightest part of the island.
   */
  ink: string;
}

export interface IslandOptions {
  colors: IslandColors;
  /** How strongly the sea lines show against the sea, 0 to 1. Default 0.78. */
  seaTone?: number;
  /** The island's radius as a share of the canvas's short half-side. Default 0.86. */
  size?: number;
  /** Above 0 raises the land out of the sea, below 0 floods it; -1 to 1. Default 0. */
  fullness?: number;
  /** An offset into the noise field: any three numbers give another island. */
  seed?: readonly [number, number, number];
  /** 1 is the designed pace. Default 1. */
  speed?: number;
  /** Frames per second. The island changes slowly, so more would only cost power. Default 15. */
  fps?: number;
  /** Start without motion. Default false. The system's reduced-motion setting stops it either way. */
  paused?: boolean;
  /** An element laid over the canvas that the sea lines should flow around, such as the logo. */
  logo?: Element | null;
  /** The logo's corner radius as a share of its width. Default 240 / 1024, the app icon's. */
  logoRadius?: number;
  /** Keep the last frame readable, for code that copies the canvas outside a draw. Default false. */
  preserveDrawingBuffer?: boolean;
}

export interface IslandBackground {
  /** Switch colours, for a theme change. Redraws. */
  setColors(colors: IslandColors): void;
  /** Set or clear the element the sea lines flow around. Redraws. */
  setLogo(logo: Element | null): void;
  /**
   * Stop or resume the motion. It also stands still under the system's reduced-motion setting, and
   * on a computer that takes too long to draw it. A still island redraws when its size or colours change.
   */
  setPaused(paused: boolean): void;
  /** Draw now, in this task. With a time in seconds, draw that exact moment (for stills and tests). */
  draw(seconds?: number): void;
  /** Stop, and release everything this took from the canvas and the page. */
  destroy(): void;
}

/** The colours of the two mockups, measured against the app's dark and light surfaces. */
export const ISLAND_COLORS = {
  dark: { background: "#0a0a0a", shade: "#22211f", light: "#423f39", ink: "#0a0a0a" },
  light: { background: "#ffffff", shade: "#e1ded7", light: "#f1efeb", ink: "#c3bfb5" },
} as const satisfies Record<"dark" | "light", IslandColors>;

/**
 * A frame that takes longer than this, in milliseconds, is drawn by the processor and not by a
 * graphics card, or by one too slow for this: moving would then keep a core or more busy
 * (docs/notes/desktop.md, "The start page's island without a graphics card"). WebKit doesn't say
 * which it is, so the first frames are timed, and the fastest of them counts.
 */
const TOO_SLOW = 8;
const TIMED_FRAMES = 8;

/** Seconds until the motion repeats. Must match LOOP in the terrain shader. */
const LOOP_SECONDS = 64 / 0.0006;

const VERTEX = "attribute vec2 a;void main(){gl_Position=vec4(a,0.0,1.0);}";

/**
 * Pass 1, the terrain as numbers (WebGL 1 / GLSL ES 1.00).
 *
 * The land is a height field made of folded noise (sharp ridge lines, smooth valleys) that sinks
 * into the sea toward the rim.
 *
 *   u_res    size of the target in texels
 *   u_time   seconds, already multiplied by the speed, wrapped at LOOP
 *   u_size   island radius as a share of the short half-side
 *   u_cover  fullness: above 0 raises the land, below 0 floods it (about -0.08 .. 0.08)
 *   u_seed   offset into the noise field
 *
 * Output: height in red and green (16 bits over -3 .. 1, positive is land), broad tone in blue,
 * and in alpha a sharp light-or-shade value.
 */
const TERRAIN = `
precision highp float;

uniform vec2  u_res;
uniform float u_time;
uniform float u_size;
uniform float u_cover;
uniform vec3  u_seed;

#define FREQ   2.1     // size of the mountain ranges: higher = more, smaller ranges
#define GAIN   1.8     // how strongly small ridges cling to the big ones
#define ROUND  0.06    // rounds the very top of each crest
#define SWELL  0.60    // broad rise and fall that shapes bays and peninsulas
#define T_IN   0.14    // sea level at the centre...
#define T_OUT  0.80    // ...and one radius out
#define RIM    0.35    // extra drop that drowns everything near the edge
#define RELIEF 0.55    // vertical exaggeration for the lighting
#define LIT    0.66    // how squarely a slope must face the light to glow
#define SOFT   0.3     // 0 = flat facets with hard creases, 1 = smooth slopes
#define NEPS   0.010   // sample distance for the slope
#define PERIOD 64.0    // the noise lattice repeats every PERIOD cells
#define LOOP   (PERIOD / 0.0006)   // seconds until the motion repeats

const vec3 LIGHT = vec3(0.80, 0.45, 0.42);   // from the upper right, low in the sky

// Each octave of noise drifts its own way, so the island changes shape
// instead of sliding across the screen. Every rate is a whole multiple of
// 0.0006, which is what makes the motion loop cleanly at LOOP.
const vec3 VW = vec3( 0.0018, -0.0012,  0.0054);
const vec3 V0 = vec3( 0.0012,  0.0006,  0.0072);
const vec3 V1 = vec3(-0.0018,  0.0024,  0.0042);
const vec3 V2 = vec3( 0.0036, -0.0024, -0.0048);
const vec3 V3 = vec3(-0.0030, -0.0048,  0.0048);
const vec3 V4 = vec3( 0.0054,  0.0042,  0.0036);

// A rotation that never lines one octave's lattice up with another's or with the screen.
const mat3 ROT = mat3( 0.373312,  0.892416, -0.253440,
                      -0.643584,  0.445888,  0.622080,
                       0.668160, -0.069120,  0.740800);

// After "Hash without Sine" by Dave Hoskins (MIT licence), shadertoy.com/view/4djSRW.
float hash(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

float noise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = mix(f, f * f * (3.0 - 2.0 * f), SOFT);
  vec3 a = mod(i, PERIOD);
  vec3 b = mod(i + 1.0, PERIOD);
  return mix(mix(mix(hash(a),                   hash(vec3(b.x, a.y, a.z)), f.x),
                 mix(hash(vec3(a.x, b.y, a.z)), hash(vec3(b.x, b.y, a.z)), f.x), f.y),
             mix(mix(hash(vec3(a.x, a.y, b.z)), hash(vec3(b.x, a.y, b.z)), f.x),
                 mix(hash(vec3(a.x, b.y, b.z)), hash(b),                   f.x), f.y), f.z);
}

// Folds smooth noise into a ridge line: 1 along the crest, 0 on the valley floor.
float crest(float v) {
  float d = 2.0 * v - 1.0;
  float c = 1.0 + ROUND - sqrt(d * d + ROUND * ROUND);
  return c * c;
}

// Height above the sea: positive is land.
float height(vec2 p) {
  vec3 q = ROT * vec3(p, 0.0) * FREQ + u_seed;

  float swell = noise(q * 0.5 + u_time * VW);

  // Five octaves of ridges. Each one is weighted by the one before it, so
  // detail gathers on the mountains and the valleys stay smooth.
  float c = crest(noise(q + u_time * V0));
  float h = 0.5 * c;                                  q = ROT * q * 2.03;
  c = crest(noise(q + u_time * V1)) * clamp(c * GAIN, 0.0, 1.0);
  h += 0.25 * c;                                      q = ROT * q * 2.01;
  c = crest(noise(q + u_time * V2)) * clamp(c * GAIN, 0.0, 1.0);
  h += 0.125 * c;                                     q = ROT * q * 2.02;
  c = crest(noise(q + u_time * V3)) * clamp(c * GAIN, 0.0, 1.0);
  h += 0.0625 * c;                                    q = ROT * q * 2.04;
  c = crest(noise(q + u_time * V4)) * clamp(c * GAIN, 0.0, 1.0);
  h += 0.03125 * c;

  float r2 = dot(p, p);
  return h + SWELL * (swell - 0.5) - mix(T_IN, T_OUT, r2) - RIM * r2 * r2 + u_cover;
}

void main() {
  float shortSide = min(u_res.x, u_res.y);
  vec2 p = (gl_FragCoord.xy - 0.5 * u_res) / (0.5 * shortSide * u_size);
  p /= 1.0 + 0.25 * clamp(u_res.xy / u_res.yx - 1.0, 0.0, 1.5);   // a little wider on long screens

  vec3 L = normalize(LIGHT);
  vec2 ld = normalize(LIGHT.xy);
  float rise = LIGHT.z / length(LIGHT.xy) / RELIEF;

  // Past this radius the sea floor is below anything the print pass can tell apart.
  float h0 = dot(p, p) < 3.0 ? height(p) : -3.0;
  float tone = 0.62;
  float lit = 0.0;
  if (h0 > -0.03) {
    // A wide sample distance: the print wants the broad light and shade of each range,
    // and leaves the fine relief to the bending of its lines.
    const float W = 0.018;
    float hx = height(p + vec2(W, 0.0)) - height(p - vec2(W, 0.0));
    float hy = height(p + vec2(0.0, W)) - height(p - vec2(0.0, W));
    vec3 nrm = normalize(vec3(-RELIEF * hx / (2.0 * W), -RELIEF * hy / (2.0 * W), 1.0));
    // Level ground sits at mid tone; slopes run from there to full light or full shade.
    float lam = dot(nrm, L);
    tone = lam > L.z ? 0.62 + 0.38 * smoothstep(L.z, 0.74, lam)
                     : 0.62 * smoothstep(-0.35, L.z, lam);
    // How far the nearest ridge toward the light stands above the ray to the sun.
    float over = max(max(height(p + ld * 0.025) - rise * 0.025, height(p + ld * 0.06) - rise * 0.06),
                     max(height(p + ld * 0.12)  - rise * 0.12,  height(p + ld * 0.22) - rise * 0.22)) - h0;
    tone *= 1.0 - 0.4 * smoothstep(0.0, 0.10, over);
    // A sharp light-or-shade cut from the fine slope, kept as a gradient near its edge so the print can redraw that edge smoothly.
    float fx = height(p + vec2(NEPS, 0.0)) - h0;
    float fy = height(p + vec2(0.0, NEPS)) - h0;
    vec3 fine = normalize(vec3(-RELIEF * fx / NEPS, -RELIEF * fy / NEPS, 1.0));
    lit = min(clamp(0.5 + 6.0 * (dot(fine, L) - LIT), 0.0, 1.0), 1.0 - smoothstep(0.0, 0.012, over));
  }
  float v = floor(clamp((h0 + 3.0) / 4.0, 0.0, 1.0) * 65535.0 + 0.5);
  float hi = floor(v / 256.0);
  gl_FragColor = vec4(hi / 255.0, (v - hi * 256.0) / 255.0, tone, lit);
}
`;

/**
 * Pass 2, the print (WebGL 1 / GLSL ES 1.00).
 *
 *   u_map      the terrain pass texture (RGBA8, nearest filtering, clamped to edge)
 *   u_mapSize  its size in texels
 *   u_mapSpan  how many canvas pixels it covers (at least the canvas)
 *   u_px       canvas pixels per CSS pixel, so line gaps look the same on every screen
 *   u_logo     a rounded square the sea treats as one more shore: centre x and y in canvas
 *              pixels from the bottom left, half-width, corner radius. Half-width 0 means none.
 *   u_bg, u_shade, u_light, u_ink   the colours, 0..1
 *   u_seaTone  strength of the sea lines
 */
const PRINT = `
precision highp float;

uniform sampler2D u_map;
uniform vec2  u_mapSize;
uniform vec2  u_mapSpan;
uniform float u_px;
uniform vec4  u_logo;     // a rounded square the sea treats as one more shore: centre x, y in canvas pixels, half-width, corner radius
uniform vec3  u_bg;       // the sea
uniform vec3  u_shade;    // land in shade, and the lines on the sea
uniform vec3  u_light;    // land in light
uniform vec3  u_ink;      // the lines on land
uniform float u_seaTone;  // strength of the sea lines against the sea, 0..1

#define LAND_GAP   5.0    // CSS pixels between the land lines
#define LAND_BEND  9.0    // how far the relief pushes them, in gaps per unit of height
#define LAND_INK   0.55   // inked share of each gap in full shade
#define CROSS_GAP  4.6    // CSS pixels between the cross-hatch lines in deep shade
#define SEA_GAP    6.5    // CSS pixels between the sea lines
#define SEA_BEND   4.0    // how far the sea floor pushes them
#define SEA_INK    0.36   // inked share of each gap in open water
#define LOGO_BEND  3.0    // how far the sea lines are pushed where they meet the logo, in gaps
#define WEIGHT     0.82   // overall stroke weight: lower lets more of the land colours show between the lines

// After "Hash without Sine" by Dave Hoskins (MIT licence), shadertoy.com/view/4djSRW.
float hash2(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

// Smooth 2D noise, 0..1. Fixed to the page, like the grain of the paper.
float grain(vec2 x) {
  vec2 i = floor(x);
  vec2 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i),                  hash2(i + vec2(1.0, 0.0)), f.x),
             mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x), f.y);
}

// Height, tone and light-or-shade of one terrain texel.
vec3 texel(vec2 ij) {
  vec4 t = texture2D(u_map, (ij + 0.5) / u_mapSize);
  float h = (floor(t.r * 255.0 + 0.5) * 256.0 + floor(t.g * 255.0 + 0.5)) / 65535.0 * 4.0 - 3.0;
  return vec3(h, t.b, t.a);
}

// Ink coverage of one set of ruled lines. phi counts lines, w is the inked
// share of each gap, fw is how many lines pass per canvas pixel.
float ruled(float phi, float w, float fw) {
  float d = abs(fract(phi) - 0.5);
  float c = clamp((0.5 * w - d) / fw + 0.5, 0.0, 1.0) - clamp((-0.5 * w - d) / fw + 0.5, 0.0, 1.0);
  return mix(c, w, smoothstep(0.4, 0.8, fw));   // lines finer than the pixel grid melt into tone
}

void main() {
  // Smooth the coarse terrain pass by blending its four nearest texels.
  vec2 m = gl_FragCoord.xy / u_mapSpan * u_mapSize - 0.5;
  vec2 i = floor(m);
  vec2 f = fract(m);
  vec3 a = texel(i);
  vec3 b = texel(i + vec2(1.0, 0.0));
  vec3 c = texel(i + vec2(0.0, 1.0));
  vec3 d = texel(i + vec2(1.0, 1.0));
  vec3 ht = mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  float h = ht.x;
  float dark = 1.0 - ht.y;
  vec2 gh = vec2(mix(b.x - a.x, d.x - c.x, f.y), mix(c.x - a.x, d.x - b.x, f.x)) * u_mapSize / u_mapSpan;   // height change per canvas pixel
  float slope = max(length(gh), 0.00005);

  vec2 s = gl_FragCoord.xy / u_px;            // position in CSS pixels
  float coast = h / slope;                    // distance to the shore in canvas pixels, positive on land
  float land = clamp(coast + 0.5, 0.0, 1.0);

  // The unevenness of a hand-cut block: lines wander a little and swell along their length.
  float wander = grain(s * 0.018);
  float swell = 0.78 + 0.44 * grain(s * 0.045 + 11.0);

  // Land: lines ruled across the light, pushed along it by the height.
  // They crowd together on slopes turned away from the light and open up on slopes facing it.
  vec2 dirL = vec2(0.8716, 0.4903);
  float phiL = dot(s, dirL) / LAND_GAP + LAND_BEND * h + 0.5 * wander;
  float fwL = length(dirL / (LAND_GAP * u_px) + LAND_BEND * gh);
  float wL = WEIGHT * LAND_INK * mix(0.13, 1.0, smoothstep(0.10, 0.95, dark)) * swell;   // a hairline in full light, a heavy stroke in shade
  float ink = ruled(phiL, wL, fwL);

  // A second set, crossing the first at a slant, only where the shade is deep.
  vec2 dirX = vec2(0.0976, 0.9952);
  float phiX = dot(s, dirX) / CROSS_GAP + 2.0 * h - 0.4 * wander;
  float fwX = length(dirX / (CROSS_GAP * u_px) + 2.0 * gh);
  ink = max(ink, ruled(phiX, WEIGHT * 0.32 * smoothstep(0.76, 1.0, dark) * swell, fwX));

  // The logo counts as one more shore. Distance to its rounded square, in canvas pixels:
  vec2 lq = abs(gl_FragCoord.xy - u_logo.xy) - (u_logo.z - u_logo.w);
  float lDist = length(max(lq, 0.0)) + min(max(lq.x, lq.y), 0.0) - u_logo.w;
  vec2 lAway = sign(gl_FragCoord.xy - u_logo.xy) * normalize(max(lq, 0.0) + 0.00001);
  float lReach = max(1.2 * u_logo.z, 1.0);                          // how far its pull on the lines carries
  float lNear = u_logo.z > 0.0 ? exp(-max(lDist, 0.0) / lReach) : 0.0;   // 1 at the logo, 0 in open water
  float lSurf = u_logo.z > 0.0 ? 1.0 - smoothstep(0.08 * u_logo.z, 0.48 * u_logo.z, lDist) : 0.0;

  // Sea: level lines that roll with the page and bend where the bottom shelves up to a shore.
  float deep = 1.0 - exp(1.4 * min(h, 0.0));          // 0 at the island's shore, 1 in open water
  float shore = 1.0 - smoothstep(0.015, 0.11, -h);    // the island's surf: a band along its shore
  float surf = max(shore, lSurf);                     // the lines stop short of the island and of the logo
  float phiS = s.y / SEA_GAP + SEA_BEND * deep - LOGO_BEND * lNear + 1.6 * (grain(s * 0.010 + 5.0) - 0.5) + 0.35 * wander;
  float fwS = length(vec2(0.0, 1.0 / (SEA_GAP * u_px)) - SEA_BEND * 1.4 * (1.0 - deep) * gh + LOGO_BEND * lNear / lReach * lAway);
  // Finer lines in shallow water, near the logo too.
  float wS = mix(0.12, SEA_INK, deep * (1.0 - lNear)) * (0.55 + 0.9 * grain(s * 0.007 + 23.0)) * swell * (1.0 - surf);
  float inkSea = ruled(phiS, WEIGHT * wS, fwS);

  // Three blocks. Land: shade or light, cut by the terrain pass, with the lines in the ink colour.
  // Sea: the lines alone, in the shade colour at u_seaTone strength.
  vec3 col = mix(u_shade, u_light, smoothstep(0.40, 0.60, ht.z));
  col = mix(col, u_ink, ink);
  col = mix(mix(u_bg, u_shade, u_seaTone * inkSea), col, land);

  gl_FragColor = vec4(col, 1.0);
}
`;

interface Program {
  program: WebGLProgram;
  uniforms: Map<string, WebGLUniformLocation | null>;
}

/** Everything that lives and dies with one WebGL context. */
interface Renderer {
  gl: WebGLRenderingContext;
  terrain: Program;
  print: Program;
  buffer: WebGLBuffer;
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
  mapWidth: number;
  mapHeight: number;
  spanX: number;
  spanY: number;
}

type Rgb = [number, number, number];

function compile(gl: WebGLRenderingContext, fragment: string, names: readonly string[]): Program {
  const program = gl.createProgram();
  if (!program) throw new Error("WebGL could not create a program for the island background.");
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("WebGL could not create a shader for the island background.");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(`The island background's shader did not compile: ${gl.getShaderInfoLog(shader) ?? "no log"}`);
    }
    gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, "a");
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`The island background's shaders did not link: ${gl.getProgramInfoLog(program) ?? "no log"}`);
  }
  const uniforms = new Map<string, WebGLUniformLocation | null>();
  for (const name of names) uniforms.set(name, gl.getUniformLocation(program, `u_${name}`));
  return { program, uniforms };
}

function at(program: Program, name: string): WebGLUniformLocation | null {
  return program.uniforms.get(name) ?? null;
}

let probe: CanvasRenderingContext2D | null | undefined;

/** Any CSS colour as sRGB, 0..1, by painting one pixel with it. */
function rgb(color: string): Rgb {
  if (probe === undefined) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    probe = canvas.getContext("2d", { willReadFrequently: true });
  }
  if (!probe) return [0, 0, 0];
  probe.fillStyle = "#000";
  probe.fillStyle = color;
  probe.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = probe.getImageData(0, 0, 1, 1).data;
  return [r / 255, g / 255, b / 255];
}

/**
 * Start drawing the island on a canvas. The canvas keeps whatever CSS size its styles give it
 * (make it fill the surface it sits behind); this sets only its drawing-buffer size. Returns
 * nothing if WebGL is unavailable, so the caller can leave the plain background showing.
 */
export function createIslandBackground(canvas: HTMLCanvasElement, options: IslandOptions): IslandBackground | undefined {
  const seaTone = options.seaTone ?? 0.78;
  const size = options.size ?? 0.86;
  const fullness = options.fullness ?? 0;
  const seed = options.seed ?? ([11.3, 47.9, 3.1] as const);
  const speed = options.speed ?? 1;
  const fps = options.fps ?? 15;
  const logoRadius = options.logoRadius ?? 240 / 1024;

  let colors = tones(options.colors);
  let logo = options.logo ?? null;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let paused = options.paused ?? false;
  let timed = 0;
  let fastest = Infinity;
  let renderer: Renderer | undefined;
  let clock = 0;
  let last = 0;
  let frame = 0;
  let stale = true;
  let destroyed = false;

  function tones(from: IslandColors): Record<keyof IslandColors, Rgb> {
    return { background: rgb(from.background), shade: rgb(from.shade), light: rgb(from.light), ink: rgb(from.ink) };
  }

  const tooSlow = () => timed >= TIMED_FRAMES && fastest > TOO_SLOW;
  const still = () => paused || reducedMotion.matches || tooSlow();

  function start(): Renderer | undefined {
    const gl = canvas.getContext("webgl", {
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: "low-power",
      preserveDrawingBuffer: options.preserveDrawingBuffer ?? false,
    });
    if (!gl) return undefined;
    let terrain: Program;
    let print: Program;
    try {
      terrain = compile(gl, TERRAIN, ["res", "time", "size", "cover", "seed"]);
      print = compile(gl, PRINT, ["map", "mapSize", "mapSpan", "px", "logo", "bg", "shade", "light", "ink", "seaTone"]);
    } catch (error) {
      console.error(error);
      return undefined;
    }
    const buffer = gl.createBuffer();
    const texture = gl.createTexture();
    const framebuffer = gl.createFramebuffer();
    if (!buffer || !texture || !framebuffer) return undefined;
    // One triangle that covers the whole target.
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    // The print pass blends texels itself, because the height is packed into two channels.
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return { gl, terrain, print, buffer, texture, framebuffer, mapWidth: 0, mapHeight: 0, spanX: 1, spanY: 1 };
  }

  /** Size the canvas and the terrain texture for the canvas's current CSS box. */
  function fit(r: Renderer, cssWidth: number, cssHeight: number): void {
    // Full resolution for the line work, up to 2x and about 4.5 million pixels.
    const scale = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(4.5e6 / (cssWidth * cssHeight)));
    const width = Math.max(1, Math.round(cssWidth * scale));
    const height = Math.max(1, Math.round(cssHeight * scale));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    // The terrain stays small: one texel per 2 CSS pixels, coarser on very large surfaces.
    const texel = Math.max(2, Math.sqrt((cssWidth * cssHeight) / 420000));
    const mapWidth = Math.max(2, Math.ceil(cssWidth / texel));
    const mapHeight = Math.max(2, Math.ceil(cssHeight / texel));
    if (r.mapWidth !== mapWidth || r.mapHeight !== mapHeight) {
      const { gl } = r;
      r.mapWidth = mapWidth;
      r.mapHeight = mapHeight;
      gl.bindTexture(gl.TEXTURE_2D, r.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, mapWidth, mapHeight, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, r.framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, r.texture, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    r.spanX = (mapWidth * texel * width) / cssWidth;
    r.spanY = (mapHeight * texel * height) / cssHeight;
  }

  /** Where the logo sits on the canvas, in canvas pixels from the bottom left: centre, half-width, corner radius. */
  function logoBox(): [number, number, number, number] {
    if (!logo) return [0, 0, 0, 0];
    const mark = logo.getBoundingClientRect();
    const sheet = canvas.getBoundingClientRect();
    if (mark.width === 0 || sheet.width === 0) return [0, 0, 0, 0];
    const k = canvas.width / sheet.width;
    return [
      (mark.left + mark.width / 2 - sheet.left) * k,
      canvas.height - (mark.top + mark.height / 2 - sheet.top) * k,
      (mark.width / 2) * k,
      mark.width * logoRadius * k,
    ];
  }

  function paint(): void {
    const r = renderer;
    if (!r || r.gl.isContextLost()) return;
    const cssWidth = canvas.clientWidth;
    const cssHeight = canvas.clientHeight;
    if (cssWidth === 0 || cssHeight === 0) return;
    fit(r, cssWidth, cssHeight);
    const { gl, terrain, print } = r;

    gl.bindFramebuffer(gl.FRAMEBUFFER, r.framebuffer);
    gl.viewport(0, 0, r.mapWidth, r.mapHeight);
    gl.useProgram(terrain.program);
    gl.uniform2f(at(terrain, "res"), r.mapWidth, r.mapHeight);
    gl.uniform1f(at(terrain, "time"), clock);
    gl.uniform1f(at(terrain, "size"), size);
    gl.uniform1f(at(terrain, "cover"), fullness * 0.08);
    gl.uniform3fv(at(terrain, "seed"), seed);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(print.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, r.texture);
    gl.uniform1i(at(print, "map"), 0);
    gl.uniform2f(at(print, "mapSize"), r.mapWidth, r.mapHeight);
    gl.uniform2f(at(print, "mapSpan"), r.spanX, r.spanY);
    gl.uniform1f(at(print, "px"), canvas.width / cssWidth);
    gl.uniform4fv(at(print, "logo"), logoBox());
    gl.uniform3fv(at(print, "bg"), colors.background);
    gl.uniform3fv(at(print, "shade"), colors.shade);
    gl.uniform3fv(at(print, "light"), colors.light);
    gl.uniform3fv(at(print, "ink"), colors.ink);
    gl.uniform1f(at(print, "seaTone"), seaTone);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    stale = false;
    canvas.style.visibility = "";
  }

  /** Draws a frame of the motion, and times the first ones: reading a pixel back waits until it's drawn. */
  function step(): void {
    if (timed >= TIMED_FRAMES || !renderer) return paint();
    const from = performance.now();
    stale = true;
    paint();
    if (stale) return; // nothing was drawn: the canvas has no size yet, or its context is gone
    const { gl } = renderer;
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    fastest = Math.min(fastest, performance.now() - from);
    timed++;
  }

  function tick(now: number): void {
    frame = 0;
    if (destroyed) return;
    if (still()) {
      if (stale) paint();
      return;
    }
    frame = requestAnimationFrame(tick);
    const due = now - last >= 1000 / fps - 2;
    if (due) {
      clock = (clock + Math.min((now - last) / 1000, 0.1) * speed) % LOOP_SECONDS;
      last = now;
    }
    if (due || stale) step();
  }

  function wake(): void {
    stale = true;
    if (!frame && !destroyed) frame = requestAnimationFrame(tick);
  }

  function lost(event: Event): void {
    event.preventDefault(); // says the context may be given back
    renderer = undefined;
    canvas.style.visibility = "hidden";
  }

  function restored(): void {
    renderer = start();
    wake();
  }

  // An opaque canvas is black until it's drawn: it's hidden then, and stays so if it can't be drawn.
  canvas.style.visibility = "hidden";
  renderer = start();
  if (!renderer) return undefined;

  const resized = new ResizeObserver(wake);
  resized.observe(canvas);
  reducedMotion.addEventListener("change", wake);
  canvas.addEventListener("webglcontextlost", lost);
  canvas.addEventListener("webglcontextrestored", restored);
  wake();

  return {
    setColors(next) {
      colors = tones(next);
      wake();
    },
    setLogo(next) {
      logo = next;
      wake();
    },
    setPaused(next) {
      paused = next;
      wake();
    },
    draw(seconds) {
      if (seconds !== undefined) clock = ((seconds % LOOP_SECONDS) + LOOP_SECONDS) % LOOP_SECONDS;
      paint();
    },
    destroy() {
      destroyed = true;
      if (frame) cancelAnimationFrame(frame);
      resized.disconnect();
      reducedMotion.removeEventListener("change", wake);
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", restored);
      const r = renderer;
      renderer = undefined;
      if (!r) return;
      r.gl.deleteProgram(r.terrain.program);
      r.gl.deleteProgram(r.print.program);
      r.gl.deleteBuffer(r.buffer);
      r.gl.deleteTexture(r.texture);
      r.gl.deleteFramebuffer(r.framebuffer);
    },
  };
}
