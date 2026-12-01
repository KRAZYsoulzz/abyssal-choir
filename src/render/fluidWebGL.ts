import { BiomePreset } from '../sim/biomes';
import { FluidField, FluidSplatEvent } from '../sim/fluidField';

interface FBO {
  texture: WebGLTexture;
  fbo: WebGLFramebuffer;
  width: number;
  height: number;
  texelX: number;
  texelY: number;
}

interface DoubleFBO {
  read: FBO;
  write: FBO;
  swap(): void;
}

interface ProgramInfo {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

const VERT_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const SPLAT_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uTarget;
uniform vec2 uPoint;
uniform vec3 uColor;
uniform float uRadius;
uniform float uAspect;
void main() {
  vec2 d = vUv - uPoint;
  d.x *= uAspect;
  float splat = exp(-dot(d, d) / max(uRadius * uRadius, 0.00004));
  vec3 base = texture(uTarget, vUv).rgb;
  fragColor = vec4(base + splat * uColor, 1.0);
}
`;

const CURL_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uVelocity;
uniform vec2 uTexelSize;
void main() {
  float L = texture(uVelocity, vUv - vec2(uTexelSize.x, 0.0)).y;
  float R = texture(uVelocity, vUv + vec2(uTexelSize.x, 0.0)).y;
  float T = texture(uVelocity, vUv + vec2(0.0, uTexelSize.y)).x;
  float B = texture(uVelocity, vUv - vec2(0.0, uTexelSize.y)).x;
  float vorticity = 0.5 * (R - L - T + B);
  fragColor = vec4(vorticity, 0.0, 0.0, 1.0);
}
`;

const VORTICITY_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uVelocity;
uniform sampler2D uCurl;
uniform vec2 uTexelSize;
uniform float uCurlStrength;
uniform float uDt;
void main() {
  float L = abs(texture(uCurl, vUv - vec2(uTexelSize.x, 0.0)).x);
  float R = abs(texture(uCurl, vUv + vec2(uTexelSize.x, 0.0)).x);
  float T = abs(texture(uCurl, vUv + vec2(0.0, uTexelSize.y)).x);
  float B = abs(texture(uCurl, vUv - vec2(0.0, uTexelSize.y)).x);
  float C = texture(uCurl, vUv).x;

  vec2 force = 0.5 * vec2(T - B, L - R);
  force /= length(force) + 0.0001;
  force *= uCurlStrength * C;
  vec2 vel = texture(uVelocity, vUv).xy;
  vel += force * uDt;
  vel = clamp(vel, vec2(-4.5), vec2(4.5));
  fragColor = vec4(vel, 0.0, 1.0);
}
`;

const DIVERGENCE_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uVelocity;
uniform vec2 uTexelSize;
void main() {
  float L = texture(uVelocity, vUv - vec2(uTexelSize.x, 0.0)).x;
  float R = texture(uVelocity, vUv + vec2(uTexelSize.x, 0.0)).x;
  float T = texture(uVelocity, vUv + vec2(0.0, uTexelSize.y)).y;
  float B = texture(uVelocity, vUv - vec2(0.0, uTexelSize.y)).y;
  vec2 C = texture(uVelocity, vUv).xy;
  if (vUv.x - uTexelSize.x < 0.0) L = -C.x;
  if (vUv.x + uTexelSize.x > 1.0) R = -C.x;
  if (vUv.y - uTexelSize.y < 0.0) B = -C.y;
  if (vUv.y + uTexelSize.y > 1.0) T = -C.y;
  float div = 0.5 * (R - L + T - B);
  fragColor = vec4(div, 0.0, 0.0, 1.0);
}
`;

const PRESSURE_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uPressure;
uniform sampler2D uDivergence;
uniform vec2 uTexelSize;
void main() {
  float L = texture(uPressure, vUv - vec2(uTexelSize.x, 0.0)).x;
  float R = texture(uPressure, vUv + vec2(uTexelSize.x, 0.0)).x;
  float T = texture(uPressure, vUv + vec2(0.0, uTexelSize.y)).x;
  float B = texture(uPressure, vUv - vec2(0.0, uTexelSize.y)).x;
  float div = texture(uDivergence, vUv).x;
  float p = (L + R + B + T - div) * 0.25;
  fragColor = vec4(p, 0.0, 0.0, 1.0);
}
`;

const GRADIENT_SUB_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uPressure;
uniform sampler2D uVelocity;
uniform vec2 uTexelSize;
void main() {
  float L = texture(uPressure, vUv - vec2(uTexelSize.x, 0.0)).x;
  float R = texture(uPressure, vUv + vec2(uTexelSize.x, 0.0)).x;
  float T = texture(uPressure, vUv + vec2(0.0, uTexelSize.y)).x;
  float B = texture(uPressure, vUv - vec2(0.0, uTexelSize.y)).x;
  vec2 vel = texture(uVelocity, vUv).xy;
  vel -= 0.5 * vec2(R - L, T - B);
  fragColor = vec4(vel, 0.0, 1.0);
}
`;

const ADVECT_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uVelocity;
uniform sampler2D uSource;
uniform vec2 uTexelSize;
uniform float uDt;
uniform float uDissipation;
void main() {
  vec2 coord = vUv - uDt * texture(uVelocity, vUv).xy * uTexelSize * 26.0;
  vec4 result = texture(uSource, clamp(coord, vec2(0.002), vec2(0.998)));
  fragColor = result * uDissipation;
}
`;

const CLEAR_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uTexture;
uniform float uScale;
void main() {
  fragColor = texture(uTexture, vUv) * uScale;
}
`;

const BLOOM_PREFILTER_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uDye;
void main() {
  vec3 c = texture(uDye, vUv).rgb;
  float br = max(c.r, max(c.g, c.b));
  float soft = smoothstep(0.08, 0.55, br);
  fragColor = vec4(c * soft * 1.15, 1.0);
}
`;

const BLOOM_BLUR_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uTex;
uniform vec2 uDirection;
void main() {
  vec3 sum = texture(uTex, vUv).rgb * 0.227027;
  sum += texture(uTex, vUv + uDirection * 1.384615).rgb * 0.316216;
  sum += texture(uTex, vUv - uDirection * 1.384615).rgb * 0.316216;
  sum += texture(uTex, vUv + uDirection * 3.230769).rgb * 0.070270;
  sum += texture(uTex, vUv - uDirection * 3.230769).rgb * 0.070270;
  fragColor = vec4(sum, 1.0);
}
`;

const COMPOSITE_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uDye;
uniform sampler2D uBloom;
uniform sampler2D uVelocity;
uniform sampler2D uEnv;
uniform float uTime;
uniform vec3 uBgDeep;
uniform vec3 uBgMid;
uniform vec3 uCausticTint;
uniform vec2 uCamMin;
uniform vec2 uCamSize;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.345);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

void main() {
  vec2 screenTopUv = vec2(vUv.x, 1.0 - vUv.y);
  vec2 worldUv = uCamMin + screenTopUv * uCamSize;
  float inBounds =
    step(0.0, worldUv.x) * step(worldUv.x, 1.0) *
    step(0.0, worldUv.y) * step(worldUv.y, 1.0);

  vec2 clampedUv = clamp(worldUv, vec2(0.001), vec2(0.999));
  vec2 fluidUv = vec2(clampedUv.x, 1.0 - clampedUv.y);

  // 1. Deep pelagic depth gradient
  float depthFactor = clamp(clampedUv.y, 0.0, 1.0);
  vec3 col = mix(uBgMid, uBgDeep, pow(depthFactor, 0.76));

  // Subtle sunlit abyssal god-rays from surface
  float rayX = clampedUv.x * 4.4 + sin(clampedUv.y * 1.8 - uTime * 0.14) * 0.28;
  float rays = pow(0.5 + 0.5 * sin(rayX * 2.1 + uTime * 0.1), 3.0) *
               pow(0.5 + 0.5 * cos(rayX * 3.4 - uTime * 0.08), 2.0);
  float topMask = exp(-depthFactor * 2.4);
  col += uCausticTint * rays * topMask * 0.085;

  // 2. Fast organic dual-layer noise for caustics, plankton mist & silky currents
  vec2 vel = texture(uVelocity, fluidUv).xy;
  float speed = length(vel);
  float nA = valueNoise(clampedUv * vec2(7.5, 4.6) - vel * 0.22 + vec2(uTime * 0.14, -uTime * 0.09));
  float nB = valueNoise(clampedUv * vec2(13.5, 8.2) + vel * 0.16 + vec2(-uTime * 0.11, uTime * 0.13) + 7.3);
  float caust = pow(clamp(1.0 - abs(nA - nB) * 2.3, 0.0, 1.0), 4.0);
  col += uCausticTint * caust * (0.042 + 0.065 * topMask) * inBounds;

  // 3. Ecological scalar fields: R = nutrient, G = pheromone, B = temperature
  vec4 env = texture(uEnv, clampedUv);
  float nutrient = env.r;
  float pheromone = env.g;
  float temp = (env.b - 0.5) * 2.0;

  // Organic drifting plankton clouds (zero regular grid artifacts)
  float planktonMist = smoothstep(0.16, 0.92, nutrient) * (0.55 + 0.65 * (0.6 * nA + 0.4 * nB));
  col += vec3(0.032, 0.28, 0.29) * planktonMist * 0.44 * inBounds;

  // Faint luminous pheromone veil
  col += vec3(0.09, 0.34, 0.52) * smoothstep(0.08, 0.72, pheromone) * 0.26 * inBounds;

  // Hydrothermal warmth (amber) & cold abyssal eddy (glacial blue)
  float warmMask = smoothstep(0.08, 0.78, temp);
  float coldMask = smoothstep(0.08, 0.78, -temp);
  col += vec3(0.72, 0.26, 0.07) * warmMask * 0.28 * inBounds;
  col += vec3(0.07, 0.34, 0.60) * coldMask * 0.26 * inBounds;

  // 4. Silky velocity-reactive fluid current shimmer (artifact-free)
  float currentGlow = smoothstep(0.05, 0.85, speed) * smoothstep(0.32, 0.88, nB);
  col += uCausticTint * currentGlow * 0.14 * inBounds;

  // 5. Bioluminescent fluid wakes + multi-pass bloom with jewel-like saturation rolloff
  vec3 dye = texture(uDye, fluidUv).rgb;
  vec3 bloom = texture(uBloom, fluidUv).rgb;
  vec3 bioLight = dye * 0.68 + bloom * 0.74;
  bioLight = bioLight / (1.0 + bioLight * 0.72);
  col += bioLight * inBounds;

  // Darken outside basin gently when zoomed out
  col *= mix(0.28, 1.0, inBounds);

  // Subtle basin edge frame
  float edgeDist = min(min(clampedUv.x, 1.0 - clampedUv.x), min(clampedUv.y, 1.0 - clampedUv.y));
  float border = (1.0 - smoothstep(0.0, 0.01, edgeDist)) * inBounds;
  col += vec3(0.12, 0.32, 0.42) * border * 0.24;

  // Subtle museum vignette & anti-banding dither
  vec2 vc = vUv - 0.5;
  col *= 1.0 - dot(vc, vc) * 0.46;
  col = col / (1.0 + col * 0.28);
  col += (hash21(gl_FragCoord.xy + fract(uTime) * 100.0) - 0.5) / 255.0;

  fragColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;

export class FluidWebGLRenderer {
  public readonly isWebGL2: boolean;
  private gl: WebGL2RenderingContext | null = null;
  private canvas: HTMLCanvasElement;
  private quadVao: WebGLVertexArrayObject | null = null;

  private programs: Record<string, ProgramInfo> = {};
  private velocity!: DoubleFBO;
  private dye!: DoubleFBO;
  private divergence!: FBO;
  private curl!: FBO;
  private pressure!: DoubleFBO;
  private bloomA!: FBO;
  private bloomB!: FBO;
  private envTex: WebGLTexture | null = null;
  private envBytes: Uint8Array | null = null;

  private simWidth = 224;
  private simHeight = 134;
  private dyeWidth = 448;
  private dyeHeight = 268;
  private floatSupported = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });

    if (!gl) {
      this.isWebGL2 = false;
      return;
    }

    this.gl = gl;
    const extFloat =
      gl.getExtension('EXT_color_buffer_float') ||
      gl.getExtension('EXT_color_buffer_half_float');
    gl.getExtension('OES_texture_float_linear');
    gl.getExtension('OES_texture_half_float_linear');
    this.floatSupported = Boolean(extFloat);

    try {
      this.initGeometry();
      this.initPrograms();
      try {
        this.initFramebuffers();
      } catch {
        // Fallback to RGBA8 if half-float FBOs are unsupported on mobile GPU
        this.floatSupported = false;
        this.initFramebuffers();
      }
      this.isWebGL2 = true;
    } catch (err) {
      console.error('FluidWebGLRenderer initialization failed:', err);
      this.isWebGL2 = false;
      this.gl = null;
    }
  }

  public resize(width: number, height: number, dpr = Math.min(window.devicePixelRatio || 1, 1.25)): void {
    const w = Math.max(1, Math.floor(width * dpr));
    const h = Math.max(1, Math.floor(height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  public clearFluid(): void {
    if (!this.gl || !this.isWebGL2) return;
    const clearFbo = (fbo: FBO) => {
      const gl = this.gl!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo.fbo);
      gl.viewport(0, 0, fbo.width, fbo.height);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    };
    clearFbo(this.velocity.read);
    clearFbo(this.velocity.write);
    clearFbo(this.dye.read);
    clearFbo(this.dye.write);
    clearFbo(this.pressure.read);
    clearFbo(this.pressure.write);
  }

  public stepAndRender(
    fluid: FluidField,
    biome: BiomePreset,
    dt: number,
    time: number,
    camMinX: number,
    camMinY: number,
    camSizeX: number,
    camSizeY: number
  ): void {
    if (!this.gl || !this.isWebGL2) return;
    const gl = this.gl;
    const safeDt = Math.min(Math.max(dt, 0.004), 0.033);
    const aspect = fluid.worldWidth / fluid.worldHeight;

    gl.bindVertexArray(this.quadVao);

    // 1. Drain splats from simulation into GPU velocity & luminous dye FBOs
    const splats = fluid.splatQueue;
    if (splats.length > 0) {
      for (let i = 0; i < splats.length; i++) {
        this.applySplat(splats[i]!, aspect);
      }
      splats.length = 0;
    }

    // 2. Curl (vorticity)
    const pCurl = this.programs.curl!;
    gl.useProgram(pCurl.program);
    gl.uniform2f(pCurl.uniforms.uTexelSize!, this.velocity.read.texelX, this.velocity.read.texelY);
    this.bindTex(0, this.velocity.read.texture, pCurl.uniforms.uVelocity!);
    this.blit(this.curl);

    // 3. Vorticity confinement
    const pVort = this.programs.vorticity!;
    gl.useProgram(pVort.program);
    gl.uniform2f(pVort.uniforms.uTexelSize!, this.velocity.read.texelX, this.velocity.read.texelY);
    gl.uniform1f(pVort.uniforms.uCurlStrength!, biome.vorticityStrength * 0.48);
    gl.uniform1f(pVort.uniforms.uDt!, safeDt);
    this.bindTex(0, this.velocity.read.texture, pVort.uniforms.uVelocity!);
    this.bindTex(1, this.curl.texture, pVort.uniforms.uCurl!);
    this.blit(this.velocity.write);
    this.velocity.swap();

    // 4. Divergence
    const pDiv = this.programs.divergence!;
    gl.useProgram(pDiv.program);
    gl.uniform2f(pDiv.uniforms.uTexelSize!, this.velocity.read.texelX, this.velocity.read.texelY);
    this.bindTex(0, this.velocity.read.texture, pDiv.uniforms.uVelocity!);
    this.blit(this.divergence);

    // 5. Decay pressure slightly then solve 16 Jacobi iterations
    const pClear = this.programs.clear!;
    gl.useProgram(pClear.program);
    gl.uniform1f(pClear.uniforms.uScale!, 0.78);
    this.bindTex(0, this.pressure.read.texture, pClear.uniforms.uTexture!);
    this.blit(this.pressure.write);
    this.pressure.swap();

    const pPress = this.programs.pressure!;
    gl.useProgram(pPress.program);
    gl.uniform2f(pPress.uniforms.uTexelSize!, this.velocity.read.texelX, this.velocity.read.texelY);
    this.bindTex(1, this.divergence.texture, pPress.uniforms.uDivergence!);
    for (let i = 0; i < 16; i++) {
      this.bindTex(0, this.pressure.read.texture, pPress.uniforms.uPressure!);
      this.blit(this.pressure.write);
      this.pressure.swap();
    }

    // 6. Subtract pressure gradient -> divergence-free velocity
    const pGrad = this.programs.gradientSub!;
    gl.useProgram(pGrad.program);
    gl.uniform2f(pGrad.uniforms.uTexelSize!, this.velocity.read.texelX, this.velocity.read.texelY);
    this.bindTex(0, this.pressure.read.texture, pGrad.uniforms.uPressure!);
    this.bindTex(1, this.velocity.read.texture, pGrad.uniforms.uVelocity!);
    this.blit(this.velocity.write);
    this.velocity.swap();

    // 7. Advect velocity & luminous bioluminescent dye
    const pAdv = this.programs.advect!;
    gl.useProgram(pAdv.program);
    gl.uniform2f(pAdv.uniforms.uTexelSize!, this.velocity.read.texelX, this.velocity.read.texelY);
    gl.uniform1f(pAdv.uniforms.uDt!, safeDt);
    gl.uniform1f(pAdv.uniforms.uDissipation!, Math.pow(0.986, safeDt * 60));
    this.bindTex(0, this.velocity.read.texture, pAdv.uniforms.uVelocity!);
    this.bindTex(1, this.velocity.read.texture, pAdv.uniforms.uSource!);
    this.blit(this.velocity.write);
    this.velocity.swap();

    gl.uniform2f(pAdv.uniforms.uTexelSize!, this.dye.read.texelX, this.dye.read.texelY);
    gl.uniform1f(pAdv.uniforms.uDissipation!, Math.pow(0.968, safeDt * 60));
    this.bindTex(0, this.velocity.read.texture, pAdv.uniforms.uVelocity!);
    this.bindTex(1, this.dye.read.texture, pAdv.uniforms.uSource!);
    this.blit(this.dye.write);
    this.dye.swap();

    // 8. Multi-pass Bloom on bioluminescent dye
    const pBloomPre = this.programs.bloomPre!;
    gl.useProgram(pBloomPre.program);
    this.bindTex(0, this.dye.read.texture, pBloomPre.uniforms.uDye!);
    this.blit(this.bloomA);

    const pBlur = this.programs.bloomBlur!;
    gl.useProgram(pBlur.program);
    for (let pass = 0; pass < 2; pass++) {
      gl.uniform2f(pBlur.uniforms.uDirection!, this.bloomA.texelX * 1.4, 0);
      this.bindTex(0, this.bloomA.texture, pBlur.uniforms.uTex!);
      this.blit(this.bloomB);

      gl.uniform2f(pBlur.uniforms.uDirection!, 0, this.bloomB.texelY * 1.4);
      this.bindTex(0, this.bloomB.texture, pBlur.uniforms.uTex!);
      this.blit(this.bloomA);
    }

    // 9. Upload CPU ecological fields (nutrient, pheromone, temperature)
    this.uploadEnvTexture(fluid);

    // 10. Composite final abyssal frame to screen
    const pComp = this.programs.composite!;
    gl.useProgram(pComp.program);
    this.bindTex(0, this.dye.read.texture, pComp.uniforms.uDye!);
    this.bindTex(1, this.bloomA.texture, pComp.uniforms.uBloom!);
    this.bindTex(2, this.velocity.read.texture, pComp.uniforms.uVelocity!);
    this.bindTex(3, this.envTex!, pComp.uniforms.uEnv!);
    gl.uniform1f(pComp.uniforms.uTime!, time);
    gl.uniform3fv(pComp.uniforms.uBgDeep!, biome.bgDeep);
    gl.uniform3fv(pComp.uniforms.uBgMid!, biome.bgMid);
    gl.uniform3fv(pComp.uniforms.uCausticTint!, biome.causticTint);
    gl.uniform2f(pComp.uniforms.uCamMin!, camMinX, camMinY);
    gl.uniform2f(pComp.uniforms.uCamSize!, camSizeX, camSizeY);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private applySplat(s: FluidSplatEvent, aspect: number): void {
    const gl = this.gl!;
    const pSplat = this.programs.splat!;
    gl.useProgram(pSplat.program);
    gl.uniform1f(pSplat.uniforms.uAspect!, aspect);
    // Flip Y for OpenGL bottom-left coordinates
    gl.uniform2f(pSplat.uniforms.uPoint!, s.nx, 1.0 - s.ny);
    gl.uniform1f(pSplat.uniforms.uRadius!, s.radius);

    // Velocity splat
    if (Math.abs(s.fx) > 0.01 || Math.abs(s.fy) > 0.01) {
      gl.uniform3f(pSplat.uniforms.uColor!, s.fx * 0.0085, -s.fy * 0.0085, 0);
      this.bindTex(0, this.velocity.read.texture, pSplat.uniforms.uTarget!);
      this.blit(this.velocity.write);
      this.velocity.swap();
    }

    // Dye splat
    if (s.r > 0.001 || s.g > 0.001 || s.b > 0.001) {
      gl.uniform3f(pSplat.uniforms.uColor!, s.r * 0.85, s.g * 0.85, s.b * 0.85);
      this.bindTex(0, this.dye.read.texture, pSplat.uniforms.uTarget!);
      this.blit(this.dye.write);
      this.dye.swap();
    }
  }

  private uploadEnvTexture(fluid: FluidField): void {
    const gl = this.gl!;
    const size = fluid.size;
    if (!this.envBytes || this.envBytes.length !== size * 4) {
      this.envBytes = new Uint8Array(size * 4);
    }
    const bytes = this.envBytes;
    for (let i = 0; i < size; i++) {
      const o = i * 4;
      bytes[o] = Math.min(255, Math.max(0, Math.round((fluid.nutrient[i]! / 1.35) * 255)));
      bytes[o + 1] = Math.min(255, Math.max(0, Math.round((fluid.pheromone[i]! / 1.2) * 255)));
      bytes[o + 2] = Math.min(
        255,
        Math.max(0, Math.round((fluid.temperature[i]! * 0.5 + 0.5) * 255))
      );
      bytes[o + 3] = 255;
    }

    if (!this.envTex) {
      this.envTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.envTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        fluid.cols,
        fluid.rows,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        bytes
      );
    } else {
      gl.bindTexture(gl.TEXTURE_2D, this.envTex);
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        0,
        0,
        fluid.cols,
        fluid.rows,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        bytes
      );
    }
  }

  private bindTex(unit: number, texture: WebGLTexture, location: WebGLUniformLocation | null): void {
    const gl = this.gl!;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if (location !== null) gl.uniform1i(location, unit);
  }

  private blit(target: FBO): void {
    const gl = this.gl!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, target.width, target.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private initGeometry(): void {
    const gl = this.gl!;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    // Fullscreen triangle covering [-1, 1] clip space
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.quadVao = vao;
  }

  private initPrograms(): void {
    this.programs = {
      splat: this.compile(SPLAT_FRAG, ['uTarget', 'uPoint', 'uColor', 'uRadius', 'uAspect']),
      curl: this.compile(CURL_FRAG, ['uVelocity', 'uTexelSize']),
      vorticity: this.compile(VORTICITY_FRAG, [
        'uVelocity',
        'uCurl',
        'uTexelSize',
        'uCurlStrength',
        'uDt',
      ]),
      divergence: this.compile(DIVERGENCE_FRAG, ['uVelocity', 'uTexelSize']),
      pressure: this.compile(PRESSURE_FRAG, ['uPressure', 'uDivergence', 'uTexelSize']),
      gradientSub: this.compile(GRADIENT_SUB_FRAG, ['uPressure', 'uVelocity', 'uTexelSize']),
      advect: this.compile(ADVECT_FRAG, [
        'uVelocity',
        'uSource',
        'uTexelSize',
        'uDt',
        'uDissipation',
      ]),
      clear: this.compile(CLEAR_FRAG, ['uTexture', 'uScale']),
      bloomPre: this.compile(BLOOM_PREFILTER_FRAG, ['uDye']),
      bloomBlur: this.compile(BLOOM_BLUR_FRAG, ['uTex', 'uDirection']),
      composite: this.compile(COMPOSITE_FRAG, [
        'uDye',
        'uBloom',
        'uVelocity',
        'uEnv',
        'uTime',
        'uBgDeep',
        'uBgMid',
        'uCausticTint',
        'uCamMin',
        'uCamSize',
      ]),
    };
  }

  private initFramebuffers(): void {
    const gl = this.gl!;
    const internalFmt = this.floatSupported ? gl.RGBA16F : gl.RGBA8;
    const type = this.floatSupported ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    const filter = gl.LINEAR;

    this.velocity = this.createDoubleFBO(this.simWidth, this.simHeight, internalFmt, type, filter);
    this.dye = this.createDoubleFBO(this.dyeWidth, this.dyeHeight, internalFmt, type, filter);
    this.divergence = this.createFBO(this.simWidth, this.simHeight, internalFmt, type, gl.NEAREST);
    this.curl = this.createFBO(this.simWidth, this.simHeight, internalFmt, type, gl.NEAREST);
    this.pressure = this.createDoubleFBO(
      this.simWidth,
      this.simHeight,
      internalFmt,
      type,
      gl.NEAREST
    );
    this.bloomA = this.createFBO(
      Math.floor(this.dyeWidth / 2),
      Math.floor(this.dyeHeight / 2),
      internalFmt,
      type,
      filter
    );
    this.bloomB = this.createFBO(
      Math.floor(this.dyeWidth / 2),
      Math.floor(this.dyeHeight / 2),
      internalFmt,
      type,
      filter
    );
  }

  private createFBO(
    width: number,
    height: number,
    internalFormat: number,
    type: number,
    filter: number
  ): FBO {
    const gl = this.gl!;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, gl.RGBA, type, null);

    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);

    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error(`WebGL2 FBO incomplete: 0x${status.toString(16)}`);
    }

    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    return {
      texture,
      fbo,
      width,
      height,
      texelX: 1 / width,
      texelY: 1 / height,
    };
  }

  private createDoubleFBO(
    width: number,
    height: number,
    internalFormat: number,
    type: number,
    filter: number
  ): DoubleFBO {
    let read = this.createFBO(width, height, internalFormat, type, filter);
    let write = this.createFBO(width, height, internalFormat, type, filter);
    return {
      get read() {
        return read;
      },
      get write() {
        return write;
      },
      swap() {
        const tmp = read;
        read = write;
        write = tmp;
      },
    };
  }

  private compile(fragSrc: string, uniformNames: string[]): ProgramInfo {
    const gl = this.gl!;
    const vs = this.compileShader(gl.VERTEX_SHADER, VERT_SRC);
    const fs = this.compileShader(gl.FRAGMENT_SHADER, fragSrc);
    const program = gl.createProgram()!;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program) ?? 'Unknown link error';
      throw new Error(`Shader link failed: ${log}`);
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    const uniforms: Record<string, WebGLUniformLocation | null> = {};
    for (const name of uniformNames) {
      uniforms[name] = gl.getUniformLocation(program, name);
    }
    return { program, uniforms };
  }

  private compileShader(type: number, src: string): WebGLShader {
    const gl = this.gl!;
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader) ?? 'Unknown compile error';
      throw new Error(`Shader compile failed: ${log}`);
    }
    return shader;
  }
}
