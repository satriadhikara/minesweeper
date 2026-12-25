struct Inst {
  model: mat4x4f,
  tint: vec4f,
  data: vec4f, // x: sign digit or cloth number, y: in the player's hands (1 tool, 2 real size), z: phase, w: glow
}
@group(1) @binding(0) var<storage, read> insts: array<Inst>;
@group(1) @binding(1) var digitT: texture_2d<f32>;
// Simulated sheets of (CW + 1) x (CH + 1) points. The size matches physics.ts.
@group(1) @binding(2) var<storage, read> cloths: array<vec4f>;
const CW = 14;
const CH = 8;

struct MeshIn {
  @location(0) pos: vec3f,
  @location(1) normal: vec3f,
  @location(2) color: vec4f,
  @location(3) uv: vec2f,
}
struct MeshOut {
  @builtin(position) pos: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) color: vec3f,
  @location(3) uv: vec2f,
  @location(4) @interpolate(flat) mat: u32,
  @location(5) @interpolate(flat) id: u32,
  @location(6) local: vec3f,
}

fn clothAt(sheet: i32, c: i32, r: i32) -> vec3f {
  return cloths[(sheet * (CH + 1) + clamp(r, 0, CH)) * (CW + 1) + clamp(c, 0, CW)].xyz;
}

struct Placed { world: vec3f, normal: vec3f }
fn place(v: MeshIn, id: u32) -> Placed {
  let I = insts[id];
  var p = v.pos;
  var n = v.normal;
  let mat = u32(v.color.w + 0.5);
  if (mat == 3u) {
    let s = i32(I.data.x + 0.5);
    let c = i32(v.uv.x * f32(CW) + 0.5);
    let r = i32(v.uv.y * f32(CH) + 0.5);
    p = clothAt(s, c, r);
    n = normalize(cross(clothAt(s, c + 1, r) - clothAt(s, c - 1, r), clothAt(s, c, r - 1) - clothAt(s, c, r + 1)) + vec3f(0.0, 0.0, 1e-6));
  } else if (mat == 7u) {
    let k = F.cam.w * 1.7 + I.data.z;
    p += vec3f(sin(k + p.x * 0.8), sin(k * 1.4 + p.z) * 0.7, cos(k * 0.9 + p.x)) * 0.07 * smoothstep(5.0, 9.0, p.y) ;
  }
  return Placed((I.model * vec4f(p, 1.0)).xyz, normalize((I.model * vec4f(n, 0.0)).xyz));
}

@vertex fn meshVS(v: MeshIn, @builtin(instance_index) id: u32) -> MeshOut {
  let q = place(v, id);
  var o: MeshOut;
  o.world = q.world;
  o.normal = q.normal;
  o.color = v.color.rgb * insts[id].tint.rgb;
  o.uv = v.uv;
  o.mat = u32(v.color.w + 0.5);
  o.id = id;
  o.local = v.pos;
  if (insts[id].data.y == 1.0) { o.pos = F.handViewProj * vec4f(q.world, 1.0); }
  else { o.pos = F.viewProj * vec4f(q.world, 1.0); }
  return o;
}
@vertex fn meshShadowVS(v: MeshIn, @builtin(instance_index) id: u32) -> @builtin(position) vec4f {
  return F.sunViewProj * vec4f(place(v, id).world, 1.0);
}

@fragment fn meshFS(in: MeshOut) -> @location(0) vec4f {
  let I = insts[in.id];
  let hand = I.data.y > 0.5;
  let digit = clamp(I.data.x, 1.0, 8.0) - 1.0;
  let ink = textureSample(digitT, clampS, vec2f((digit + clamp(in.uv.x, 0.01, 0.99)) / 8.0, in.uv.y));
  let q = in.local;
  let wood = textureSample(noiseT, samp, vec2f(in.uv.x * 0.35, in.uv.y * 0.12));
  let grit = textureSample(noiseT, samp, q.xy * 1.7 + q.z * 1.3 + I.data.z);
  let fineG = textureSample(noiseT, samp, q.xz * 9.0 + q.y * 7.0);
  let brushed = textureSample(noiseT, samp, vec2f(in.uv.x * 0.9, in.uv.y * 0.05));
  let weave = textureSample(noiseT, samp, in.uv * vec2f(1.6, 1.1));

  let V = normalize(F.cam.xyz - in.world);
  var n = normalize(in.normal);
  if (dot(n, V) < 0.0 && (in.mat == 3u || in.mat == 7u || in.mat == 2u)) { n = -n; }
  var alb = in.color;
  var gloss = 20.0;
  var spec = 0.04;
  var metal = 0.0;
  var through = 0.0;
  var lift = 0.0;
  switch in.mat {
    case 1u: {
      alb *= 0.5 + 0.95 * wood.r;
      alb = mix(alb, alb * 0.45, smoothstep(0.55, 0.8, wood.b));
      n = normalize(n + (wood.gbr - 0.5) * 0.35);
      gloss = 30.0; spec = 0.07;
    }
    case 2u: {
      let rust = smoothstep(0.5, 0.72, grit.r * 0.75 + fineG.g * 0.35) * select(0.85, 0.4, hand);
      alb = mix(alb * (0.75 + 0.5 * brushed.r), vec3f(0.23, 0.105, 0.045), rust);
      metal = 1.0 - rust;
      n = normalize(n + (brushed.rgb - 0.5) * 0.12 + (fineG.rgb - 0.5) * 0.16);
      gloss = mix(130.0, 12.0, rust); spec = mix(0.7, 0.05, rust);
    }
    case 3u: {
      alb *= 0.82 + 0.36 * weave.b;
      through = 0.6; spec = 0.01; lift = 0.1;
    }
    case 4u: {
      let chip = smoothstep(0.72, 0.8, grit.r * 0.6 + fineG.b * 0.42) ;
      let edge = max(abs(in.uv.x - 0.5), abs(in.uv.y - 0.5));
      let grime = smoothstep(0.3, 0.5, edge) * grit.g * 0.35;
      // The ink is stored as it looks on a screen; light needs it linear.
      alb = mix(alb, pow(ink.rgb, vec3f(2.2)) * 1.4, ink.a);
      let wear = max(chip, smoothstep(0.445, 0.47, edge + (fineG.r - 0.5) * 0.02) * 0.65);
      alb = mix(alb * (1.0 - grime), vec3f(0.2, 0.1, 0.055), wear * 0.85);
      gloss = 90.0; alb *= 0.38; spec = 0.03 * (1.0 - wear); lift = 1.1;
    }
    case 5u: {
      alb *= 0.82 + 0.36 * grit.r;
      n = normalize(n + (fineG.rgb - 0.5) * 0.16);
      gloss = 26.0; spec = 0.09;
    }
    case 6u: {
      let thread = 0.5 + 0.5 * sin(q.x * 900.0 + q.y * 500.0) * sin(q.z * 900.0 - q.y * 500.0);
      alb *= 0.65 + 0.35 * thread + 0.35 * fineG.g;
      n = normalize(n + (fineG.rgb - 0.5) * 0.3);
      spec = 0.0;
    }
    case 7u: { through = 0.8; spec = 0.06; gloss = 40.0; }
    default: { alb *= 0.8 + 0.4 * grit.r; }
  }

  var sh = shadow(in.world, n, 2.4, dither(in.pos.xy)) * cloudShade(in.world);
  if (hand) { sh = max(sh, 0.3); }
  let L = F.sun.xyz;
  let nl = dot(n, L);
  if (through == 0.0) { sh *= smoothstep(0.0, 0.2, nl); }
  // Signs glow a little to stay readable, but only in the shade.
  if (in.mat == 4u) { lift *= 1.0 - 0.8 * sh * sat(nl * 1.5); }
  var c = alb * (1.0 - metal * 0.75) * (SUN * sh * (sat(nl) + through * sat(-nl) * 0.8) + ambient(n) * 1.1 + lift);
  let H = normalize(L + V);
  let fr = pow(1.0 - sat(dot(n, V)), 5.0);
  c += SUN * sh * step(0.0, nl) * pow(sat(dot(n, H)), gloss) * (spec + fr * 0.2) * (gloss * 0.045 + 0.4) * mix(vec3f(1.0), alb * 1.3, metal);
  let R = reflect(-V, n);
  let env = skyAt(normalize(vec3f(R.x, abs(R.y) + 0.02, R.z)), 5.0) * select(0.35, 1.0, R.y > -0.1);
  c += env * (metal * alb * 0.85 + (spec * 0.5 + fr * 0.12) * (1.0 - metal));
  c += alb * blastLight(in.world, n) + alb * I.data.w;
  if (hand) { return vec4f(c, 0.4); }
  return vec4f(fog(c, in.world), dot(in.world - F.cam.xyz, F.fwd.xyz));
}
