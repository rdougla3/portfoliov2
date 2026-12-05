export const FLIGHT_VERTEX_SHADER = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[3](
  vec2(-1.0, -1.0),
  vec2( 3.0, -1.0),
  vec2(-1.0,  3.0)
);
out vec2 v_uv;
void main() {
  vec2 p = POS[gl_VertexID];
  v_uv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

export const FLIGHT_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform vec2 u_res;
uniform float u_time;
uniform float u_travel;
uniform float u_roll;
uniform float u_pitch;
uniform float u_yaw;
uniform int u_mode;           // 0 = bench, 1 = hdzero, 2 = analog
uniform int u_alert;          // 0 = normal, 1 = warn, 2 = crit
uniform float u_burst;        // 0..1 transient hop/crash burst
uniform float u_load;         // 0..1 compute / amp load
uniform float u_gateGlow;
uniform float u_hdzeroSparkle;
uniform float u_analogBarrel;
uniform float u_analogMultipath;
uniform float u_analogChroma;

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float hash31(vec3 p3) {
  p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

mat2 rot2(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}

vec2 barrelWarp(vec2 uv, float k) {
  vec2 d = uv * 2.0 - 1.0;
  float r2 = dot(d, d);
  d *= 1.0 + k * r2 + (k * 0.35) * r2 * r2;
  return d * 0.5 + 0.5;
}

vec3 sampleFlightWorld(vec2 uv) {
  float aspect = u_res.x / max(u_res.y, 1.0);
  vec2 ndc = (uv * 2.0 - 1.0);
  ndc.x *= aspect;

  // Apply roll & pitch to camera ray
  ndc = rot2(u_roll) * ndc;
  vec3 rd = normalize(vec3(ndc.x + u_yaw * 0.25, ndc.y + u_pitch, 1.35));
  vec3 ro = vec3(u_yaw * 0.9, 0.0, 0.0);

  vec3 phosphor = vec3(0.65, 1.0, 0.30);
  vec3 cyan = vec3(0.0, 1.0, 0.53);
  if (u_alert == 1) {
    phosphor = mix(phosphor, vec3(1.0, 0.69, 0.12), 0.72);
  } else if (u_alert == 2) {
    phosphor = mix(phosphor, vec3(1.0, 0.16, 0.30), 0.85);
    cyan = vec3(1.0, 0.32, 0.18);
  }

  float modeDim = u_mode == 0 ? 0.42 : 1.0;

  // Deep night-cam sky + crisp horizon glow
  vec3 col = vec3(0.018, 0.032, 0.024);
  float horizonGlow = exp(-abs(rd.y) * 26.0);
  col += phosphor * horizonGlow * 0.16 * modeDim;

  // Subtle upper sky radar azimuth ticks
  if (rd.y > 0.0) {
    float az = rd.x / max(rd.z, 0.001) * 6.0 + u_yaw * 2.0;
    float azGrid = abs(fract(az) - 0.5);
    float skyDots = smoothstep(0.02, 0.0, azGrid) * smoothstep(0.35, 0.02, rd.y) * 0.12;
    col += phosphor * skyDots * modeDim;
  }

  // Ground Plane Wireframe + Canyon Berms
  if (rd.y < -0.003) {
    float groundY = -1.75;
    float t = (groundY - ro.y) / rd.y;
    if (t > 0.0 && t < 110.0) {
      vec3 hit = ro + rd * t;
      float wx = hit.x;
      float wz = hit.z + u_travel;

      // Raised outer canyon/makerspace berms outside the race lane
      float lane = smoothstep(3.4, 9.5, abs(wx));
      float ridge = sin(wz * 0.22) * cos(wx * 0.45) * lane * 1.4;
      wx += ridge * 0.22;

      vec2 gridCoord = vec2(wx * 0.65, wz * 0.38);
      vec2 fw = fwidth(gridCoord);
      vec2 gridDist = abs(fract(gridCoord - 0.5) - 0.5) / max(fw, vec2(0.0001));
      float line = 1.0 - min(min(gridDist.x, gridDist.y), 1.0);

      // Sub-grid detail close to camera
      vec2 subCoord = gridCoord * 4.0;
      vec2 subDist = abs(fract(subCoord - 0.5) - 0.5) / max(fwidth(subCoord), vec2(0.0001));
      float subLine = (1.0 - min(min(subDist.x, subDist.y), 1.0)) * smoothstep(26.0, 4.0, t) * 0.22;

      // Centerline FPV runway dashes
      float centerLine = smoothstep(0.09, 0.02, abs(hit.x)) * step(0.45, fract(wz * 0.25)) * 0.65;

      float distFade = exp(-t * 0.038);
      vec3 gridTint = mix(phosphor, cyan, lane * 0.6);
      col += gridTint * (line * 0.58 + subLine + centerLine) * distFade * modeDim;
    }
  }

  // 3D Slalom FPV Race Gates Flying Past Camera
  float gateSpacing = 15.0;
  float baseIdx = floor(u_travel / gateSpacing);
  for (int i = 1; i <= 5; i++) {
    float idx = baseIdx + float(i);
    float gateWorldZ = idx * gateSpacing;
    float relZ = gateWorldZ - u_travel;
    if (relZ <= 0.4 || rd.z <= 0.01) continue;

    float tGate = relZ / rd.z;
    vec2 pGate = ro.xy + rd.xy * tGate;

    // Slalom gate offsets
    float gx = sin(idx * 1.65) * 2.15;
    float gy = -0.52 + cos(idx * 1.15) * 0.28;
    vec2 local = pGate - vec2(gx, gy);

    // Outer & inner rectangular arch bounds
    vec2 halfSize = vec2(1.65, 1.18);
    vec2 dBox = abs(local) - halfSize;
    float boxEdge = abs(max(dBox.x, dBox.y));

    // Only keep arch top + side pylons (open bottom below -1.15)
    float maskArch = step(-halfSize.y - 0.15, local.y);
    float stroke = smoothstep(0.065, 0.014, boxEdge) * maskArch;
    float halo = exp(-boxEdge * 7.5) * 0.34 * maskArch;

    // Corner reticle brackets inside gate
    vec2 cornerD = abs(abs(local) - (halfSize - vec2(0.22)));
    float corners = smoothstep(0.04, 0.008, max(cornerD.x, cornerD.y)) * 0.55;

    float gateFade = exp(-relZ * 0.032) * smoothstep(0.4, 2.2, relZ);
    float pulse = 0.85 + 0.15 * sin(u_time * 5.0 - idx);
    vec3 gateCol = mix(cyan, phosphor, 0.65);

    col += gateCol * (stroke * 1.15 + halo + corners) * gateFade * pulse * u_gateGlow * modeDim;
  }

  return col;
}

void main() {
  vec2 uv = v_uv;

  // BENCH MODE: crisp, calm, zero signal distortion
  if (u_mode == 0) {
    vec3 clean = sampleFlightWorld(uv);
    outColor = vec4(clean, 1.0);
    return;
  }

  // ANALOG MODE: barrel warp + 5.8GHz multipath horizontal sync-tearing + composite chroma bleed
  if (u_mode == 2) {
    vec2 wuv = barrelWarp(uv, u_analogBarrel);
    if (wuv.x < 0.0 || wuv.x > 1.0 || wuv.y < 0.0 || wuv.y > 1.0) {
      outColor = vec4(0.01, 0.015, 0.012, 1.0);
      return;
    }

    float stress = clamp(u_load * 0.65 + u_burst * 1.15, 0.0, 1.5);
    float barWave = sin(wuv.y * 14.0 - u_time * 3.8) * 0.5 + 0.5;
    float barWave2 = sin(wuv.y * 43.0 + u_time * 9.5) * 0.5 + 0.5;
    float tearBand = smoothstep(0.78 - stress * 0.25, 0.99, barWave * barWave2);

    float lineRow = floor(gl_FragCoord.y * 0.5);
    float jitter = (hash11(lineRow + floor(u_time * 48.0) * 17.3) - 0.5) * 0.038 * tearBand * u_analogMultipath * (0.45 + stress);
    wuv.x += jitter;

    float edgeDist = length(wuv - 0.5);
    float chromaShift = (0.0025 + edgeDist * 0.008 + tearBand * 0.009) * u_analogChroma * (0.6 + stress * 0.5);

    float r = sampleFlightWorld(wuv + vec2(chromaShift, 0.0)).r;
    float g = sampleFlightWorld(wuv).g;
    float b = sampleFlightWorld(wuv - vec2(chromaShift * 1.15, 0.0)).b;
    vec3 col = vec3(r, g, b);

    // Ephemeral 5.8GHz FM threshold clicks (appear for 1 field and vanish, zero directional drift)
    float fieldTick = floor(u_time * 50.0);
    float streakCell = floor(gl_FragCoord.x / 6.0);
    float streakPhase = fract(gl_FragCoord.x / 6.0);
    float clickRow = floor(gl_FragCoord.y);
    float snow = hash31(vec3(streakCell, clickRow, fieldTick * 19.31));
    float snowThresh = 0.992 - tearBand * 0.055 * u_analogMultipath - u_burst * 0.08;
    float snowMask = step(snowThresh, snow) * (1.0 - streakPhase * 0.65);
    float polarity = step(0.22, hash31(vec3(streakCell + 71.0, clickRow, fieldTick * 7.13)));
    vec3 clickTint = mix(vec3(0.01, 0.02, 0.015), vec3(0.82, 0.95, 0.85), polarity);
    col = mix(col, clickTint, snowMask * 0.62);
    col += vec3(0.05, 0.08, 0.06) * tearBand * u_analogMultipath * 0.42;

    outColor = vec4(col, 1.0);
    return;
  }

  // HDZERO MODE: locked crystal-clear digital link during reading/scrolling;
  // subtle 1px peripheral pixel specks ONLY during brief channel-hop / failsafe transients
  vec3 col = sampleFlightWorld(uv);

  if (u_burst > 0.04 && u_hdzeroSparkle > 0.01) {
    float edgeMask = smoothstep(0.22, 0.50, abs(uv.x - 0.5));
    float hopTick = floor(u_time * 24.0);
    float py = floor(gl_FragCoord.y);
    float rowGate = hash21(vec2(py * 1.73, hopTick * 11.3));
    float rowBudget = u_burst * 0.08 * u_hdzeroSparkle * (0.35 + edgeMask * 0.65);

    if (rowGate < rowBudget) {
      float px = floor(gl_FragCoord.x * 0.5);
      float speck = hash31(vec3(px, py, hopTick * 23.7));
      if (speck > 0.62) {
        vec3 tint = mix(vec3(0.65, 1.0, 0.45), vec3(0.88, 0.96, 0.92), hash11(speck * 91.7));
        col = mix(col, tint, 0.30 * edgeMask * min(1.0, u_burst * 1.4));
      }
    }
  }

  outColor = vec4(col, 1.0);
}
`;
