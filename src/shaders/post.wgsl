struct Post { a: vec4f } // xy: texel of the source, z: mode
@group(1) @binding(0) var srcT: texture_2d<f32>;
@group(1) @binding(1) var bloomT: texture_2d<f32>;
@group(1) @binding(2) var raysT: texture_2d<f32>;
@group(1) @binding(3) var<uniform> P: Post;

fn tap(uv: vec2f) -> vec3f { return textureSampleLevel(srcT, clampS, uv, 0.0).rgb; }

@fragment fn down(in: FullOut) -> @location(0) vec4f {
  let t = P.a.xy;
  var c = tap(in.uv) * 0.25;
  c += (tap(in.uv + t * vec2f(-1, -1)) + tap(in.uv + t * vec2f(1, -1)) + tap(in.uv + t * vec2f(-1, 1)) + tap(in.uv + t * vec2f(1, 1))) * 0.125;
  c += (tap(in.uv + t * vec2f(-2, 0)) + tap(in.uv + t * vec2f(2, 0)) + tap(in.uv + t * vec2f(0, -2)) + tap(in.uv + t * vec2f(0, 2))) * 0.0625;
  if (P.a.z > 0.5) {
    c = min(c, vec3f(24.0));
    let l = max(c.r, max(c.g, c.b));
    c *= smoothstep(0.7, 2.2, l);
  }
  return vec4f(c, 1.0);
}
/// Halves a texture and keeps its alpha.
@fragment fn shrink(in: FullOut) -> @location(0) vec4f { return textureSampleLevel(srcT, clampS, in.uv, 0.0); }
@fragment fn up(in: FullOut) -> @location(0) vec4f {
  let t = P.a.xy;
  var c = tap(in.uv) * 0.25;
  c += (tap(in.uv + t * vec2f(-1, 0)) + tap(in.uv + t * vec2f(1, 0)) + tap(in.uv + t * vec2f(0, -1)) + tap(in.uv + t * vec2f(0, 1))) * 0.125;
  c += (tap(in.uv + t * vec2f(-1, -1)) + tap(in.uv + t * vec2f(1, -1)) + tap(in.uv + t * vec2f(-1, 1)) + tap(in.uv + t * vec2f(1, 1))) * 0.0625;
  return vec4f(c, 1.0);
}

fn sunUV() -> vec3f {
  let q = F.viewProj * vec4f(F.cam.xyz + F.sun.xyz * 1000.0, 1.0);
  return vec3f(q.xy / max(q.w, 1e-3) * vec2f(0.5, -0.5) + 0.5, q.w);
}
/// Light shafts: march toward the sun and collect whatever sky is visible.
@fragment fn rays(in: FullOut) -> @location(0) vec4f {
  let s = sunUV();
  if (s.z <= 0.0) { return vec4f(0.0); }
  let N = select(44, 16, LITE);
  let fade = pow(0.965, 44.0 / f32(N));
  let step1 = (s.xy - in.uv) / f32(N);
  var uv = in.uv + step1 * dither(in.pos.xy);
  var acc = 0.0;
  var w = 1.0;
  for (var i = 0; i < N; i++) {
    let d = textureSampleLevel(srcT, clampS, uv, 0.0).a;
    let q = (uv - s.xy) * vec2f(F.fx2.z, 1.0);
    acc += w * smoothstep(3000.0, 9000.0, d) * exp(-dot(q, q) * 7.0);
    w *= fade;
    uv += step1;
  }
  let off = max(abs(s.x - 0.5), abs(s.y - 0.5));
  return vec4f(vec3f(1.0, 0.74, 0.45) * acc / f32(N) * (1.0 - smoothstep(0.6, 1.3, off)), 1.0);
}

fn aces(v0: vec3f) -> vec3f {
  let m1 = mat3x3f(0.59719, 0.076, 0.0284, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  let m2 = mat3x3f(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  let v = m1 * v0;
  let a = v * (v + 0.0245786) - 0.000090537;
  let b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return clamp(m2 * (a / b), vec3f(0.0), vec3f(1.0));
}

@fragment fn final_(in: FullOut) -> @location(0) vec4f {
  var uv = in.uv;
  let centered = uv - 0.5;
  // The air itself bends as a shockwave passes the camera.
  let shock = F.fx.x;
  uv -= centered * shock * 0.05 * sin(length(centered) * 26.0 - F.fx2.x * 34.0);
  let depth = textureSampleLevel(srcT, clampS, uv, 0.0).a;
  let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  var vel = vec2f(0.0);
  if (depth > 0.6) {
    let world = F.cam.xyz + (F.fwd.xyz + F.right.xyz * ndc.x + F.up.xyz * ndc.y) * min(depth, 4000.0);
    let prev = F.prevViewProj * vec4f(world, 1.0);
    vel = (ndc - prev.xy / max(prev.w, 1e-3)) * vec2f(0.5, -0.5) * F.fx.y;
    let l = length(vel);
    vel *= min(1.0, 0.075 / max(l, 1e-5));
  }
  var c = vec3f(0.0);
  let j = dither(in.pos.xy) - 0.5;
  let split = centered * (0.0006 + shock * 0.012);
  // Motion blur is too costly for phones, so they take one sample.
  let N = select(12, 1, LITE);
  if (LITE) { vel = vec2f(0.0); }
  for (var i = 0; i < N; i++) {
    let q = uv - vel * ((f32(i) + 0.5 + j) / f32(N) - 0.5);
    let s = tap(q);
    c += min(vec3f(tap(q + split).r, s.g, tap(q - split).b), vec3f(40.0));
  }
  c /= f32(N);
  c += textureSampleLevel(bloomT, clampS, uv, 0.0).rgb * 0.055;
  c += textureSampleLevel(raysT, clampS, uv, 0.0).rgb * F.fx2.w;
  c += vec3f(1.0, 0.78, 0.5) * pow(shock, 9.0) * 5.0;

  c = aces(c * 1.12);
  // Grade: warm highlights, cool shadows, a touch more color.
  let l = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  c = mix(vec3f(l), c, 1.13 - F.fx2.y * 0.95);
  c = mix(c * vec3f(0.95, 1.0, 1.07), c * vec3f(1.03, 1.0, 0.95), smoothstep(0.1, 0.75, l));
  let vig = dot(centered, centered);
  c *= 1.0 - vig * 0.55;
  c = pow(max(c, vec3f(0.0)), vec3f(1.0 / 2.2));
  let grain = fract(sin(dot(in.pos.xy + fract(F.fx2.x) * 61.0, vec2f(12.9898, 78.233))) * 43758.5453) - 0.5;
  return vec4f(c + grain * 0.022, 1.0);
}
