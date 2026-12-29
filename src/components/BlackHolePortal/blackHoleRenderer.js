// One WebGL context draws the resting black hole, the page being stretched into
// it, and the trip through it, so the click never has to swap canvases.

const VERTEX = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

// Units: the event horizon has radius 1. Light paths are integrated with the
// Schwarzschild photon equation  a = -1.5 h^2 r^-5 * pos.
const FRAGMENT = `
precision highp float;

uniform vec2  uRes;
uniform vec2  uCenter;   // hole centre, canvas px from bottom-left
uniform float uFocal;    // focal length, canvas px
uniform float uDist;     // camera distance
uniform float uTilt;     // camera height above the disc (rad)
uniform float uRoll;
uniform float uTime;
uniform float uSky;      // 0 = transparent around the hole, 1 = own starfield
uniform float uTunnel;   // 0 = outside, >0 = inside the throat (brightness)
uniform float uTravel;   // distance travelled down the throat
uniform float uExit;     // growth of the light at the far end
uniform float uFade;     // fade to the Jellyfin page colour

const float DISC_IN  = 2.3;
const float DISC_OUT = 6.8;
const float FAR      = 12.0;
const vec3 VIOLET = vec3(0.67, 0.36, 0.76);  // Jellyfin #AA5CC3
const vec3 BLUE   = vec3(0.00, 0.64, 0.86);  // Jellyfin #00A4DC
const vec3 PAGE   = vec3(0.0627);            // Jellyfin #101010

float hash(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x),
        mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
        mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}

float fbm(vec3 p) {
  return noise(p) * 0.55 + noise(p * 2.1 + 7.0) * 0.3 + noise(p * 4.3 + 19.0) * 0.15;
}

float gasLayer(float r, float a, float age, float seed) {
  a -= age * 2.6 / pow(r, 1.5);
  return fbm(vec3(cos(a) * 2.2, sin(a) * 2.2, r * 3.2 + seed));
}

// The inner gas orbits faster than the outer gas, which would wind the pattern
// up forever. Cross-fading two restarting layers keeps it streaky but stable.
float gas(float r, float a) {
  float t = uTime / 14.0;
  float p0 = fract(t), p1 = fract(t + 0.5);
  float n0 = gasLayer(r, a, p0 * 14.0, floor(t) * 5.0);
  float n1 = gasLayer(r, a, p1 * 14.0, floor(t + 0.5) * 5.0 + 40.0);
  return mix(n0, n1, abs(p0 * 2.0 - 1.0));
}

vec4 disc(vec3 hit, vec3 dir) {
  float r = length(hit.xz);
  if (r < DISC_IN || r > DISC_OUT) return vec4(0.0);
  float n = gas(r, atan(hit.z, hit.x));
  float edge = smoothstep(DISC_IN, DISC_IN + 0.35, r) * (1.0 - smoothstep(3.6, DISC_OUT, r));
  float density = edge * smoothstep(0.22, 0.75, n);

  // Gas moving towards us is brighter and bluer, receding gas dimmer and violet.
  vec3 orbit = vec3(-hit.z, 0.0, hit.x) / r;
  float toward = dot(orbit, -normalize(dir)) * 0.85 / sqrt(r);
  float beam = pow(1.0 / (1.0 - toward), 3.0);
  float heat = pow(DISC_IN / r, 1.6);

  vec3 col = mix(VIOLET, BLUE, smoothstep(-0.32, 0.36, toward));
  col = mix(col, vec3(1.0, 0.97, 0.94), clamp(heat * beam * 0.42 - 0.12, 0.0, 0.8));
  return vec4(col * density * beam * (0.4 + 1.3 * heat), clamp(density * 1.25, 0.0, 0.96));
}

vec3 sky(vec3 d) {
  vec3 q = d * 64.0;
  float h = hash(floor(q));
  float star = step(0.982, h) * smoothstep(0.32, 0.0, length(fract(q) - 0.5));
  float dust = pow(fbm(d * 3.0 + 4.0), 3.0);
  return vec3(star * (0.4 + 40.0 * (h - 0.982))) + mix(VIOLET, BLUE, d.x * 0.5 + 0.5) * dust * 0.22;
}

vec4 hole() {
  vec2 p = (gl_FragCoord.xy - uCenter) / uFocal;
  float cr = cos(uRoll), sr = sin(uRoll);
  p = mat2(cr, sr, -sr, cr) * p;

  float s = sin(uTilt), c = cos(uTilt);
  vec3 pos = uDist * vec3(0.0, s, c);
  vec3 vel = normalize(vec3(0.0, -s, -c) + p.x * vec3(1.0, 0.0, 0.0) + p.y * vec3(0.0, c, -s));

  // Skip the empty space between a distant camera and the hole.
  if (uDist > FAR) {
    float b = dot(pos, vel);
    float d = b * b - dot(pos, pos) + FAR * FAR;
    if (d < 0.0) return vec4(sky(vel) * uSky, uSky);
    pos += vel * (-b - sqrt(d));
  }

  vec3 h = cross(pos, vel);
  float h2 = dot(h, h);
  vec3 col = vec3(0.0);
  float alpha = 0.0;
  bool captured = false;

  for (int i = 0; i < 120; i++) {
    float r = length(pos);
    if (r < 1.0) { captured = true; break; }
    if (r > FAR + 0.1 && dot(pos, vel) > 0.0) break;
    float dt = 0.075 * r;
    vec3 prev = pos;
    vel += -1.5 * h2 * pos / pow(r, 5.0) * dt;
    pos += vel * dt;
    if (prev.y * pos.y < 0.0) {
      vec4 g = disc(mix(prev, pos, prev.y / (prev.y - pos.y)), vel);
      col += (1.0 - alpha) * g.rgb;
      alpha += (1.0 - alpha) * g.a;
      if (alpha > 0.97) break;
    }
  }

  if (captured) return vec4(col, 1.0);
  col += (1.0 - alpha) * sky(normalize(vel)) * uSky;
  return vec4(col, max(alpha, uSky));
}

vec3 throat() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / min(uRes.x, uRes.y);
  // The far end drifts, so the throat appears to curve ahead of the camera.
  vec2 bend = 0.09 * vec2(sin(uTravel * 0.35), cos(uTravel * 0.27)) * (1.0 - uExit);
  p -= bend * exp(-length(p) * 3.0);

  float r = length(p) + 1e-4;
  float z = 0.32 / r + uTravel;
  float a = atan(p.y, p.x) + z * 0.16;

  float wall = fbm(vec3(cos(a) * 5.0, sin(a) * 5.0, z * 0.55));
  float fine = noise(vec3(cos(a) * 22.0, sin(a) * 22.0, z * 0.8));
  float flow = pow(smoothstep(0.32, 0.9, wall), 1.6) * (0.55 + 0.9 * fine);
  float hue = noise(vec3(cos(a) * 1.3, sin(a) * 1.3, z * 0.25 + 9.0));
  vec3 col = mix(VIOLET, BLUE, smoothstep(0.3, 0.7, hue)) * flow * 2.1;

  // Starlight smeared along the walls.
  float lane = a / 6.2831853 * 110.0;
  float id = mod(floor(lane), 110.0);
  float seed = hash(vec3(id, 3.0, 7.0));
  float streak = smoothstep(0.86, 1.0, fract(z * 0.22 + seed * 9.0)) * step(0.55, seed);
  col += vec3(0.85, 0.93, 1.0) * streak * smoothstep(0.5, 0.0, abs(fract(lane) - 0.5)) * 0.9;

  col *= smoothstep(0.02, 0.42, r);

  float size = 0.015 + 1.5 * uExit * uExit * uExit;
  float glow = size / (r + size * 0.6) * smoothstep(0.0, 0.15, uExit);
  col += mix(BLUE, vec3(0.93, 0.95, 1.0), clamp(glow * 0.75, 0.0, 1.0)) * glow * glow * 1.5;
  return col * uTunnel;
}

void main() {
  vec4 o = uTunnel > 0.0 ? vec4(throat(), 1.0) : hole();
  o.rgb = 1.0 - exp(-o.rgb * 1.35);
  o.rgb = mix(o.rgb, PAGE, uFade);
  gl_FragColor = vec4(o.rgb, clamp(max(o.a, max(o.r, max(o.g, o.b))), 0.0, 1.0));
}
`;

// Spaghettification. Each page element is a fine grid of points. Every point
// falls towards the hole on its own clock: points near the hole leave first and
// far ones hang on, so the element is drawn out into a noodle.
const NOODLE_VERTEX = `
precision highp float;
attribute vec2 aUv;
uniform vec2  uView;    // viewport, CSS px
uniform vec4  uRect;    // element's resting box
uniform vec2  uHole;
uniform vec2  uReach;   // nearest and farthest distance from the hole
uniform float uClock;   // seconds since this element began to fall
uniform float uLag;     // how much longer the far end holds on
uniform float uDur;     // time each point takes to fall
uniform float uTwist;
uniform float uPinch;   // 0 = keep width, 1 = squeeze thin
uniform float uJelly;   // wobble before the fall
uniform float uTime;
uniform float uSeed;
varying vec2 vUv;
varying vec2 vPos;
varying float vPull;

vec2 turn(vec2 v, float a) {
  float c = cos(a), s = sin(a);
  return vec2(c * v.x - s * v.y, s * v.x + c * v.y);
}

void main() {
  vec2 p = uRect.xy + aUv * uRect.zw;
  vec2 d = p - uHole;
  float r = max(length(d), 1.0);
  float s = clamp((r - uReach.x) / max(uReach.y - uReach.x, 1.0), 0.0, 1.0);
  float u = clamp((uClock - s * uLag) / uDur, 0.0, 1.0);
  float pull = pow(u, 2.1);
  float k = 1.0 - pull;

  // Squeeze sideways around the line from the hole to the element.
  vec2 axis = normalize(uRect.xy + 0.5 * uRect.zw - uHole + 0.001);
  vec2 across = vec2(-axis.y, axis.x);
  float squeeze = 1.0 - uPinch * 0.62 * smoothstep(0.0, 0.55, u);
  d = axis * dot(d, axis) + across * dot(d, across) * squeeze;

  // Lean away and wobble like jelly, then ripple like a slurped noodle.
  k *= 1.0 + 11.0 / r * uJelly * smoothstep(0.0, 90.0, r) * (1.0 - pull);
  float ripple = sin(r * 0.02 - uTime * 12.0 + uSeed) * 7.0 * uJelly * (1.0 - u)
               + sin(s * 10.0 - uTime * 15.0 + uSeed) * 15.0 * uPinch * sin(3.14159 * u) * k;

  vec2 side = normalize(vec2(-d.y, d.x) + 0.0001);
  vec2 pos = uHole + turn(d * k + side * ripple, uTwist * pull);
  vUv = aUv;
  vPos = pos;
  vPull = pull;
  gl_Position = vec4(pos.x / uView.x * 2.0 - 1.0, 1.0 - pos.y / uView.y * 2.0, 0.0, 1.0);
}
`;

const NOODLE_FRAGMENT = `
precision highp float;
uniform sampler2D uTex;
uniform vec2  uHole;
uniform float uShadow;  // radius of the black disc, CSS px
varying vec2 vUv;
varying vec2 vPos;
varying float vPull;
void main() {
  vec4 c = texture2D(uTex, vUv);
  vec2 d = vPos - uHole;
  float q = length(d) / uShadow;
  // Catch the glow of the disc on the way in, then vanish into the black.
  vec3 glow = mix(vec3(0.67, 0.36, 0.76), vec3(0.45, 0.88, 1.0), smoothstep(-1.0, 1.0, d.x / (length(d) + 1.0)));
  float heat = smoothstep(4.0, 1.0, q) * smoothstep(0.05, 0.6, vPull) * 0.6;
  c.rgb = mix(c.rgb, glow * c.a, heat);
  gl_FragColor = c * smoothstep(0.55, 0.98, q);
}
`;

// Lays the ray-traced hole over the page, with squash and stretch and
// hand-drawn style speed lines spiralling in.
const LAYER_FRAGMENT = `
precision highp float;
uniform sampler2D uTex;
uniform vec2  uRes;      // canvas px
uniform float uPx;       // canvas px per CSS px
uniform vec2  uHole;     // CSS px, top-left origin
uniform vec2  uSquash;
uniform float uShadow;
uniform float uWhoosh;
uniform float uTime;

float hash1(float n) { return fract(sin(n * 91.345) * 47453.5453); }

void main() {
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uPx;
  vec2 d = px - uHole;
  vec2 from = uHole + d / uSquash;
  vec4 c = texture2D(uTex, vec2(from.x, uRes.y / uPx - from.y) * uPx / uRes);

  if (uWhoosh > 0.0) {
    float r = length(d);
    float l = log(max(r / uShadow, 0.01)) / log(11.0);
    float lane = (atan(d.y, d.x) + 1.5 * l) / 6.2831853 * 44.0;
    float id = mod(floor(lane), 44.0);
    float seed = hash1(id + 1.0);
    float run = fract(l * 0.9 + uTime * (0.7 + seed * 0.7) + seed * 7.0) / 0.34;
    if (run < 1.0 && seed > 0.45 && l > 0.0) {
      float ink = 0.17 * sin(3.14159 * pow(run, 0.6));
      float soft = 44.0 / (6.2831853 * r) * 0.8;
      float line = smoothstep(ink + soft, ink - soft, abs(fract(lane) - 0.5)) * smoothstep(0.0, 0.03, ink);
      line *= smoothstep(0.12, 0.3, l) * smoothstep(1.15, 0.75, l) * uWhoosh;
      c = mix(c, vec4(mix(vec3(0.8, 0.62, 0.95), vec3(0.86, 0.97, 1.0), seed), 1.0), line * 0.8);
    }
  }
  gl_FragColor = c;
}
`;

const HOLE_UNIFORMS = [
  'uRes', 'uCenter', 'uFocal', 'uDist', 'uTilt', 'uRoll', 'uTime',
  'uSky', 'uTunnel', 'uTravel', 'uExit', 'uFade',
];
const NOODLE_UNIFORMS = [
  'uView', 'uRect', 'uHole', 'uReach', 'uClock', 'uLag', 'uDur', 'uTwist',
  'uPinch', 'uJelly', 'uTime', 'uSeed', 'uTex', 'uShadow',
];
const LAYER_UNIFORMS = ['uTex', 'uRes', 'uPx', 'uHole', 'uSquash', 'uShadow', 'uWhoosh', 'uTime'];

const GRID = 64; // cells per side of a noodle mesh

const compile = (gl, type, source) => {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return shader;
};

function createProgram(gl, vertex, fragment, uniforms, attribute) {
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, vertex));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, fragment));
  gl.bindAttribLocation(program, 0, attribute); // all programs share slot 0
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error('Black hole shader failed:', gl.getProgramInfoLog(program));
    return null;
  }
  const loc = {};
  uniforms.forEach((name) => { loc[name] = gl.getUniformLocation(program, name); });
  return { program, loc };
}

function createGrid(gl) {
  const points = [];
  const indices = [];
  for (let y = 0; y <= GRID; y++) {
    for (let x = 0; x <= GRID; x++) {
      points.push(x / GRID, y / GRID);
      if (x < GRID && y < GRID) {
        const i = y * (GRID + 1) + x;
        indices.push(i, i + 1, i + GRID + 1, i + 1, i + GRID + 2, i + GRID + 1);
      }
    }
  }
  const vertices = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(points), gl.STATIC_DRAW);
  const elements = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, elements);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
  return { vertices, count: indices.length };
}

/** Returns null when WebGL is unavailable; callers fall back to a plain link. */
export function createBlackHoleRenderer(canvas) {
  const options = { alpha: true, premultipliedAlpha: true, antialias: false };
  const webgl2 = canvas.getContext('webgl2', options);
  const gl = webgl2 || canvas.getContext('webgl', options);
  if (!gl) return null;

  const hole = createProgram(gl, VERTEX, FRAGMENT, HOLE_UNIFORMS, 'aPos');
  const noodle = createProgram(gl, NOODLE_VERTEX, NOODLE_FRAGMENT, NOODLE_UNIFORMS, 'aUv');
  const layer = createProgram(gl, VERTEX, LAYER_FRAGMENT, LAYER_UNIFORMS, 'aPos');
  if (!hole || !noodle || !layer) return null;

  const triangle = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, triangle);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const grid = createGrid(gl);
  gl.enableVertexAttribArray(0);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  // The ray-traced hole is costly, so during the dive it is drawn at its own
  // resolution here while the page elements stay sharp.
  const target = { texture: gl.createTexture(), buffer: gl.createFramebuffer(), w: 0, h: 0 };

  const setTextureFilter = (min) => {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  };

  const useShape = (buffer) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  };

  const resizeCanvas = (w, h) => {
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  };

  const drawHole = (view, w, h, scale) => {
    const { program, loc } = hole;
    gl.useProgram(program);
    useShape(triangle);
    gl.disable(gl.BLEND);
    gl.viewport(0, 0, w, h);
    gl.uniform2f(loc.uRes, w, h);
    gl.uniform2f(loc.uCenter, view.x * scale, h - view.y * scale);
    gl.uniform1f(loc.uFocal, view.focal * scale);
    gl.uniform1f(loc.uDist, view.dist);
    gl.uniform1f(loc.uTilt, view.tilt);
    gl.uniform1f(loc.uRoll, view.roll);
    gl.uniform1f(loc.uTime, view.time);
    gl.uniform1f(loc.uSky, view.sky || 0);
    gl.uniform1f(loc.uTunnel, view.tunnel || 0);
    gl.uniform1f(loc.uTravel, view.travel || 0);
    gl.uniform1f(loc.uExit, view.exit || 0);
    gl.uniform1f(loc.uFade, view.fade || 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const drawNoodle = (item, view, width, height, clock, jelly) => {
    const { loc } = noodle;
    const { rect } = item;
    gl.bindTexture(gl.TEXTURE_2D, item.texture);
    gl.uniform4f(loc.uRect, rect.x, rect.y, rect.w, rect.h);
    gl.uniform2f(loc.uReach, item.near, item.far);
    gl.uniform1f(loc.uClock, clock - item.start);
    gl.uniform1f(loc.uLag, item.lag);
    gl.uniform1f(loc.uDur, item.dur);
    gl.uniform1f(loc.uTwist, item.twist);
    gl.uniform1f(loc.uPinch, item.pinch);
    gl.uniform1f(loc.uJelly, jelly * item.jelly);
    gl.uniform1f(loc.uSeed, item.seed);
    gl.drawElements(gl.TRIANGLES, grid.count, gl.UNSIGNED_SHORT, 0);
  };

  const drawNoodles = (items, view, width, height, clock, jelly) => {
    if (!items.length) return;
    const { program, loc } = noodle;
    gl.useProgram(program);
    useShape(grid.vertices);
    gl.enable(gl.BLEND);
    gl.uniform1i(loc.uTex, 0);
    gl.uniform2f(loc.uView, width, height);
    gl.uniform2f(loc.uHole, view.x, view.y);
    gl.uniform1f(loc.uShadow, view.shadow);
    gl.uniform1f(loc.uTime, clock);
    items.forEach((item) => {
      if (clock < item.start + item.lag + item.dur) drawNoodle(item, view, width, height, clock, jelly);
    });
  };

  return {
    /**
     * The hole alone. Lengths in `view` are CSS px with a top-left origin;
     * `scale` is the number of canvas px per CSS px.
     */
    drawRest(view, width, height, scale) {
      const w = Math.max(1, Math.round(width * scale));
      const h = Math.max(1, Math.round(height * scale));
      resizeCanvas(w, h);
      drawHole(view, w, h, scale);
    },

    /** The whole screen: far noodles, then the hole, then near noodles. */
    drawDive({ view, width, height, scale, holeScale, behind, front, clock, jelly, squash, whoosh }) {
      const tw = Math.max(1, Math.round(width * holeScale));
      const th = Math.max(1, Math.round(height * holeScale));
      gl.bindTexture(gl.TEXTURE_2D, target.texture);
      if (target.w !== tw || target.h !== th) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, tw, th, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        setTextureFilter(gl.LINEAR);
        target.w = tw;
        target.h = th;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.buffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.texture, 0);
      gl.bindTexture(gl.TEXTURE_2D, null);
      drawHole(view, tw, th, holeScale);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);

      const w = Math.max(1, Math.round(width * scale));
      const h = Math.max(1, Math.round(height * scale));
      resizeCanvas(w, h);
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      drawNoodles(behind, view, width, height, clock, jelly);

      const { program, loc } = layer;
      gl.useProgram(program);
      useShape(triangle);
      gl.enable(gl.BLEND);
      gl.bindTexture(gl.TEXTURE_2D, target.texture);
      gl.uniform1i(loc.uTex, 0);
      gl.uniform2f(loc.uRes, w, h);
      gl.uniform1f(loc.uPx, scale);
      gl.uniform2f(loc.uHole, view.x, view.y);
      gl.uniform2f(loc.uSquash, squash.x, squash.y);
      gl.uniform1f(loc.uShadow, view.shadow);
      gl.uniform1f(loc.uWhoosh, whoosh);
      gl.uniform1f(loc.uTime, clock);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      drawNoodles(front, view, width, height, clock, jelly);
    },

    createTexture(source) {
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      // WebGL 1 can't mipmap odd sizes; WebGL 2 keeps thin noodles from sparkling.
      if (webgl2) gl.generateMipmap(gl.TEXTURE_2D);
      setTextureFilter(webgl2 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      return texture;
    },

    deleteTexture(texture) {
      gl.deleteTexture(texture);
    },

    dispose() {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
