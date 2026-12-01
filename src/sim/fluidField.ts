import { clamp } from './math';

export interface FluidSplatEvent {
  /** Normalized [0, 1] x, y coordinates in world space */
  nx: number;
  ny: number;
  /** Force vector in world units / sec */
  fx: number;
  fy: number;
  /** RGB bioluminescent dye intensity (0..2) */
  r: number;
  g: number;
  b: number;
  /** Radius in normalized world width */
  radius: number;
}

export interface ThermalVent {
  x: number;
  y: number;
  radius: number;
  strength: number; // positive = warm rising plume, negative = cold sinking eddy
  nutrientRate: number;
  hue: number;
}

/**
 * Coupled 2D Eulerian Navier-Stokes + Advection-Diffusion field on the CPU.
 *
 * Keeps organism sensing (local fluid velocity, nutrient density, chemical
 * pheromones, temperature) instantaneous with zero GPU readback stalls while
 * emitting synchronized splat events for the high-resolution WebGL2 fluid solver.
 */
export class FluidField {
  public readonly cols: number;
  public readonly rows: number;
  public readonly size: number;

  public vx: Float32Array;
  public vy: Float32Array;
  private vxTmp: Float32Array;
  private vyTmp: Float32Array;

  private curl: Float32Array;
  private div: Float32Array;
  private pressure: Float32Array;
  private pressureTmp: Float32Array;

  /** Diffusing plankton/nutrient concentration in [0, 1.5] */
  public nutrient: Float32Array;
  private nutrientTmp: Float32Array;

  /** Chemical signaling / pheromone attraction field in [0, 1.5] */
  public pheromone: Float32Array;
  private pheromoneTmp: Float32Array;

  /** Temperature anomaly in [-1, 1], 0 = ambient abyssal */
  public temperature: Float32Array;
  private temperatureTmp: Float32Array;

  public totalKineticEnergy = 0;
  public averageNutrient = 0;
  public maxDivergenceBeforeProject = 0;
  public maxDivergenceAfterProject = 0;

  public readonly splatQueue: FluidSplatEvent[] = [];

  constructor(
    public readonly worldWidth: number,
    public readonly worldHeight: number,
    cols = 64,
    rows = 38
  ) {
    this.cols = cols;
    this.rows = rows;
    this.size = cols * rows;

    this.vx = new Float32Array(this.size);
    this.vy = new Float32Array(this.size);
    this.vxTmp = new Float32Array(this.size);
    this.vyTmp = new Float32Array(this.size);

    this.curl = new Float32Array(this.size);
    this.div = new Float32Array(this.size);
    this.pressure = new Float32Array(this.size);
    this.pressureTmp = new Float32Array(this.size);

    this.nutrient = new Float32Array(this.size);
    this.nutrientTmp = new Float32Array(this.size);

    this.pheromone = new Float32Array(this.size);
    this.pheromoneTmp = new Float32Array(this.size);

    this.temperature = new Float32Array(this.size);
    this.temperatureTmp = new Float32Array(this.size);
  }

  reset(baseNutrient = 0.45): void {
    this.vx.fill(0);
    this.vy.fill(0);
    this.curl.fill(0);
    this.div.fill(0);
    this.pressure.fill(0);
    this.nutrient.fill(baseNutrient);
    this.pheromone.fill(0);
    this.temperature.fill(0);
    this.splatQueue.length = 0;
    this.totalKineticEnergy = 0;
    this.averageNutrient = baseNutrient;
  }

  /**
   * Lightweight GPU-only splat for high-frequency visual wakes (avoids CPU grid loop).
   */
  pushGpuSplat(
    worldX: number,
    worldY: number,
    fx: number,
    fy: number,
    radiusWorld: number,
    dyeRgb: [number, number, number]
  ): void {
    if (this.splatQueue.length >= 160) return;
    this.splatQueue.push({
      nx: clamp(worldX / this.worldWidth, 0, 1),
      ny: clamp(worldY / this.worldHeight, 0, 1),
      fx,
      fy,
      r: dyeRgb[0],
      g: dyeRgb[1],
      b: dyeRgb[2],
      radius: clamp(radiusWorld / this.worldWidth, 0.004, 0.14),
    });
  }

  /**
   * Inject velocity impulse + optional luminous dye into both CPU and GPU fluid.
   */
  addForce(
    worldX: number,
    worldY: number,
    fx: number,
    fy: number,
    radiusWorld: number,
    dyeRgb?: [number, number, number],
    emitGpuSplat = true
  ): void {
    const gx = (worldX / this.worldWidth) * (this.cols - 1);
    const gy = (worldY / this.worldHeight) * (this.rows - 1);
    const cellRadius = Math.max(1.2, (radiusWorld / this.worldWidth) * this.cols);
    const r2 = cellRadius * cellRadius;
    const minX = Math.max(1, Math.floor(gx - cellRadius * 1.8));
    const maxX = Math.min(this.cols - 2, Math.ceil(gx + cellRadius * 1.8));
    const minY = Math.max(1, Math.floor(gy - cellRadius * 1.8));
    const maxY = Math.min(this.rows - 2, Math.ceil(gy + cellRadius * 1.8));

    const maxSpeed = 360;
    for (let y = minY; y <= maxY; y++) {
      const dy = y - gy;
      const row = y * this.cols;
      for (let x = minX; x <= maxX; x++) {
        const dx = x - gx;
        const dist2 = dx * dx + dy * dy;
        const w = Math.exp(-dist2 / (r2 * 1.1));
        if (w < 0.01) continue;
        const idx = row + x;
        this.vx[idx] = clamp(this.vx[idx]! + fx * w, -maxSpeed, maxSpeed);
        this.vy[idx] = clamp(this.vy[idx]! + fy * w, -maxSpeed, maxSpeed);
      }
    }

    if (emitGpuSplat && this.splatQueue.length < 180) {
      this.splatQueue.push({
        nx: clamp(worldX / this.worldWidth, 0, 1),
        ny: clamp(worldY / this.worldHeight, 0, 1),
        fx,
        fy,
        r: dyeRgb ? dyeRgb[0] : 0,
        g: dyeRgb ? dyeRgb[1] : 0,
        b: dyeRgb ? dyeRgb[2] : 0,
        radius: clamp(radiusWorld / this.worldWidth, 0.004, 0.14),
      });
    }
  }

  addNutrient(worldX: number, worldY: number, amount: number, radiusWorld: number): void {
    this.splatScalar(this.nutrient, worldX, worldY, amount, radiusWorld, 0, 1.45);
  }

  addPheromone(worldX: number, worldY: number, amount: number, radiusWorld: number): void {
    this.splatScalar(this.pheromone, worldX, worldY, amount, radiusWorld, 0, 1.5);
  }

  addTemperature(worldX: number, worldY: number, deltaTemp: number, radiusWorld: number): void {
    this.splatScalar(this.temperature, worldX, worldY, deltaTemp, radiusWorld, -1.0, 1.0);
  }

  private splatScalar(
    field: Float32Array,
    worldX: number,
    worldY: number,
    amount: number,
    radiusWorld: number,
    minVal: number,
    maxVal: number
  ): void {
    const gx = (worldX / this.worldWidth) * (this.cols - 1);
    const gy = (worldY / this.worldHeight) * (this.rows - 1);
    const cellRadius = Math.max(1.2, (radiusWorld / this.worldWidth) * this.cols);
    const r2 = cellRadius * cellRadius;
    const minX = Math.max(0, Math.floor(gx - cellRadius * 1.8));
    const maxX = Math.min(this.cols - 1, Math.ceil(gx + cellRadius * 1.8));
    const minY = Math.max(0, Math.floor(gy - cellRadius * 1.8));
    const maxY = Math.min(this.rows - 1, Math.ceil(gy + cellRadius * 1.8));

    for (let y = minY; y <= maxY; y++) {
      const dy = y - gy;
      const row = y * this.cols;
      for (let x = minX; x <= maxX; x++) {
        const dx = x - gx;
        const w = Math.exp(-(dx * dx + dy * dy) / (r2 * 1.15));
        if (w < 0.01) continue;
        const idx = row + x;
        field[idx] = clamp(field[idx]! + amount * w, minVal, maxVal);
      }
    }
  }

  /**
   * Consume nutrient around a creature's mouth and return actual consumed amount.
   */
  consumeNutrient(worldX: number, worldY: number, maxAmount: number): number {
    const gx = clamp(Math.round((worldX / this.worldWidth) * (this.cols - 1)), 0, this.cols - 1);
    const gy = clamp(Math.round((worldY / this.worldHeight) * (this.rows - 1)), 0, this.rows - 1);
    const idx = gy * this.cols + gx;
    const avail = this.nutrient[idx]!;
    const taken = Math.min(avail, maxAmount);
    this.nutrient[idx] = Math.max(0, avail - taken);
    return taken;
  }

  sampleVelocity(worldX: number, worldY: number): [number, number] {
    return [
      this.sampleBilinear(this.vx, worldX, worldY),
      this.sampleBilinear(this.vy, worldX, worldY),
    ];
  }

  sampleNutrient(worldX: number, worldY: number): number {
    return this.sampleBilinear(this.nutrient, worldX, worldY);
  }

  samplePheromone(worldX: number, worldY: number): number {
    return this.sampleBilinear(this.pheromone, worldX, worldY);
  }

  sampleTemperature(worldX: number, worldY: number): number {
    return this.sampleBilinear(this.temperature, worldX, worldY);
  }

  /** Returns local gradient (gx, gy) of a scalar field for chemotaxis / nutrient seeking. */
  sampleGradient(field: Float32Array, worldX: number, worldY: number): [number, number] {
    const stepX = this.worldWidth / this.cols;
    const stepY = this.worldHeight / this.rows;
    const l = this.sampleBilinear(field, worldX - stepX, worldY);
    const r = this.sampleBilinear(field, worldX + stepX, worldY);
    const u = this.sampleBilinear(field, worldX, worldY - stepY);
    const d = this.sampleBilinear(field, worldX, worldY + stepY);
    return [(r - l) * 0.5, (d - u) * 0.5];
  }

  private sampleBilinear(field: Float32Array, worldX: number, worldY: number): number {
    const fx = clamp((worldX / this.worldWidth) * (this.cols - 1), 0, this.cols - 1.001);
    const fy = clamp((worldY / this.worldHeight) * (this.rows - 1), 0, this.rows - 1.001);
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const x1 = Math.min(this.cols - 1, x0 + 1);
    const y1 = Math.min(this.rows - 1, y0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;

    const r0 = y0 * this.cols;
    const r1 = y1 * this.cols;
    const v00 = field[r0 + x0]!;
    const v10 = field[r0 + x1]!;
    const v01 = field[r1 + x0]!;
    const v11 = field[r1 + x1]!;
    const top = v00 + (v10 - v00) * tx;
    const bot = v01 + (v11 - v01) * tx;
    return top + (bot - top) * ty;
  }

  /**
   * Advance incompressible 2D Navier-Stokes + advection-diffusion by dt seconds.
   */
  step(
    dt: number,
    options: {
      vorticityStrength: number;
      velocityDamping: number;
      nutrientRegen: number;
      vents: readonly ThermalVent[];
      ambientSwirl: number;
      time: number;
    }
  ): void {
    const safeDt = clamp(dt, 0.001, 0.05);
    const cols = this.cols;
    const rows = this.rows;

    // 1. Ambient gentle abyssal gyre + buoyancy from temperature field
    if (options.ambientSwirl > 0) {
      const t = options.time * 0.18;
      for (let y = 1; y < rows - 1; y++) {
        const ny = y / (rows - 1) - 0.5;
        const row = y * cols;
        for (let x = 1; x < cols - 1; x++) {
          const nx = x / (cols - 1) - 0.5;
          const idx = row + x;
          // Gentle two-lobe oceanic drift
          const swirlX = -Math.sin(ny * Math.PI * 2 + t * 0.7) * options.ambientSwirl;
          const swirlY = Math.sin(nx * Math.PI * 2 - t * 0.5) * options.ambientSwirl * 0.75;
          // Thermal buoyancy (warm rises -> negative y, cold sinks -> positive y)
          const buoyancyY = -this.temperature[idx]! * 48;
          this.vx[idx] = clamp(this.vx[idx]! + swirlX * safeDt, -360, 360);
          this.vy[idx] = clamp(this.vy[idx]! + (swirlY + buoyancyY) * safeDt, -360, 360);
        }
      }
    }

    // 2. Thermal vents inject warm/cold plumes and rising nutrients
    for (let i = 0; i < options.vents.length; i++) {
      const vent = options.vents[i]!;
      const pulse = 0.8 + 0.2 * Math.sin(options.time * 1.4 + i * 2.1);
      this.addTemperature(vent.x, vent.y, vent.strength * 0.45 * safeDt * pulse, vent.radius);
      this.addNutrient(vent.x, vent.y, vent.nutrientRate * safeDt * pulse, vent.radius * 1.25);
      // Slight upward/swirling convection push
      const swayX = Math.sin(options.time * 1.1 + i * 1.7) * 28;
      const pushY = -vent.strength * 95 * pulse;
      this.addForce(vent.x, vent.y, swayX * safeDt * 6, pushY * safeDt * 6, vent.radius, undefined, false);
    }

    // 3. Vorticity confinement (keeps swirls lively and curling instead of over-damped)
    this.computeCurl();
    const vort = options.vorticityStrength;
    if (vort > 0) {
      for (let y = 1; y < rows - 1; y++) {
        const row = y * cols;
        for (let x = 1; x < cols - 1; x++) {
          const idx = row + x;
          const cL = Math.abs(this.curl[idx - 1]!);
          const cR = Math.abs(this.curl[idx + 1]!);
          const cU = Math.abs(this.curl[idx - cols]!);
          const cD = Math.abs(this.curl[idx + cols]!);
          let dx = (cR - cL) * 0.5;
          let dy = (cD - cU) * 0.5;
          const len = Math.hypot(dx, dy) + 1e-5;
          dx /= len;
          dy /= len;
          const c = this.curl[idx]!;
          this.vx[idx] = clamp(this.vx[idx]! + dy * c * vort * safeDt, -360, 360);
          this.vy[idx] = clamp(this.vy[idx]! - dx * c * vort * safeDt, -360, 360);
        }
      }
    }

    // 4. Incompressible projection (compute divergence -> Jacobi pressure -> subtract gradient)
    this.project(8);

    // 5. Semi-Lagrangian advection of velocity
    const damp = Math.pow(options.velocityDamping, safeDt * 60);
    this.advect(this.vx, this.vxTmp, safeDt, damp);
    this.advect(this.vy, this.vyTmp, safeDt, damp);
    [this.vx, this.vxTmp] = [this.vxTmp, this.vx];
    [this.vy, this.vyTmp] = [this.vyTmp, this.vy];
    this.applyBoundaryVelocity();

    // Re-project to maintain divergence-free velocity after advection
    this.project(6);

    // 6. Advect & gently diffuse/decay scalar ecological fields
    this.advect(this.nutrient, this.nutrientTmp, safeDt, 0.9992);
    this.diffuseScalar(this.nutrientTmp, this.nutrient, 0.045 * safeDt * 60);

    this.advect(this.pheromone, this.pheromoneTmp, safeDt, Math.pow(0.968, safeDt * 60));
    this.diffuseScalar(this.pheromoneTmp, this.pheromone, 0.08 * safeDt * 60);

    this.advect(this.temperature, this.temperatureTmp, safeDt, Math.pow(0.985, safeDt * 60));
    this.diffuseScalar(this.temperatureTmp, this.temperature, 0.06 * safeDt * 60);

    // 7. Gentle background nutrient photosynthesis / abyssal marine snow regeneration + stats
    let ke = 0;
    let nutSum = 0;
    const regen = options.nutrientRegen * safeDt;
    for (let i = 0; i < this.size; i++) {
      const vx = this.vx[i]!;
      const vy = this.vy[i]!;
      ke += vx * vx + vy * vy;

      const curN = this.nutrient[i]!;
      // Logistic growth toward soft equilibrium of ~0.62
      const nextN = clamp(curN + regen * (0.65 - curN * 0.85), 0, 1.45);
      this.nutrient[i] = nextN;
      nutSum += nextN;
    }

    this.totalKineticEnergy = ke / this.size;
    this.averageNutrient = nutSum / this.size;
  }

  private computeCurl(): void {
    const cols = this.cols;
    const rows = this.rows;
    this.curl.fill(0);
    for (let y = 1; y < rows - 1; y++) {
      const row = y * cols;
      for (let x = 1; x < cols - 1; x++) {
        const idx = row + x;
        const dvydx = (this.vy[idx + 1]! - this.vy[idx - 1]!) * 0.5;
        const dvxdy = (this.vx[idx + cols]! - this.vx[idx - cols]!) * 0.5;
        this.curl[idx] = dvydx - dvxdy;
      }
    }
  }

  private project(iterations: number): void {
    const cols = this.cols;
    const rows = this.rows;

    let maxBefore = 0;
    this.div.fill(0);
    for (let y = 1; y < rows - 1; y++) {
      const row = y * cols;
      for (let x = 1; x < cols - 1; x++) {
        const idx = row + x;
        const d =
          -0.5 *
          (this.vx[idx + 1]! -
            this.vx[idx - 1]! +
            this.vy[idx + cols]! -
            this.vy[idx - cols]!);
        this.div[idx] = d;
        const ad = Math.abs(d);
        if (ad > maxBefore) maxBefore = ad;
      }
    }
    this.maxDivergenceBeforeProject = maxBefore;

    // Warm-start pressure with gentle decay for faster convergence
    for (let i = 0; i < this.size; i++) {
      this.pressure[i] = this.pressure[i]! * 0.75;
    }

    for (let iter = 0; iter < iterations; iter++) {
      for (let y = 1; y < rows - 1; y++) {
        const row = y * cols;
        for (let x = 1; x < cols - 1; x++) {
          const idx = row + x;
          this.pressureTmp[idx] =
            (this.div[idx]! +
              this.pressure[idx - 1]! +
              this.pressure[idx + 1]! +
              this.pressure[idx - cols]! +
              this.pressure[idx + cols]!) *
            0.25;
        }
      }
      // Neumann boundary on pressure
      for (let x = 0; x < cols; x++) {
        this.pressureTmp[x] = this.pressureTmp[cols + x]!;
        this.pressureTmp[(rows - 1) * cols + x] = this.pressureTmp[(rows - 2) * cols + x]!;
      }
      for (let y = 0; y < rows; y++) {
        this.pressureTmp[y * cols] = this.pressureTmp[y * cols + 1]!;
        this.pressureTmp[y * cols + cols - 1] = this.pressureTmp[y * cols + cols - 2]!;
      }
      [this.pressure, this.pressureTmp] = [this.pressureTmp, this.pressure];
    }

    for (let y = 1; y < rows - 1; y++) {
      const row = y * cols;
      for (let x = 1; x < cols - 1; x++) {
        const idx = row + x;
        this.vx[idx] = clamp(
          this.vx[idx]! - 0.5 * (this.pressure[idx + 1]! - this.pressure[idx - 1]!),
          -360,
          360
        );
        this.vy[idx] = clamp(
          this.vy[idx]! - 0.5 * (this.pressure[idx + cols]! - this.pressure[idx - cols]!),
          -360,
          360
        );
      }
    }

    this.applyBoundaryVelocity();

    let maxAfter = 0;
    for (let y = 1; y < rows - 1; y++) {
      const row = y * cols;
      for (let x = 1; x < cols - 1; x++) {
        const idx = row + x;
        const d = Math.abs(
          0.5 *
            (this.vx[idx + 1]! -
              this.vx[idx - 1]! +
              this.vy[idx + cols]! -
              this.vy[idx - cols]!)
        );
        if (d > maxAfter) maxAfter = d;
      }
    }
    this.maxDivergenceAfterProject = maxAfter;
  }

  private advect(src: Float32Array, dst: Float32Array, dt: number, damping: number): void {
    const cols = this.cols;
    const rows = this.rows;
    const scaleX = (cols - 1) / this.worldWidth;
    const scaleY = (rows - 1) / this.worldHeight;

    for (let y = 0; y < rows; y++) {
      const row = y * cols;
      for (let x = 0; x < cols; x++) {
        const idx = row + x;
        const bx = clamp(x - this.vx[idx]! * scaleX * dt, 0, cols - 1.001);
        const by = clamp(y - this.vy[idx]! * scaleY * dt, 0, rows - 1.001);
        const x0 = Math.floor(bx);
        const y0 = Math.floor(by);
        const x1 = Math.min(cols - 1, x0 + 1);
        const y1 = Math.min(rows - 1, y0 + 1);
        const tx = bx - x0;
        const ty = by - y0;

        const r0 = y0 * cols;
        const r1 = y1 * cols;
        const top = src[r0 + x0]! + (src[r0 + x1]! - src[r0 + x0]!) * tx;
        const bot = src[r1 + x0]! + (src[r1 + x1]! - src[r1 + x0]!) * tx;
        dst[idx] = (top + (bot - top) * ty) * damping;
      }
    }
  }

  private diffuseScalar(src: Float32Array, dst: Float32Array, alpha: number): void {
    const a = clamp(alpha, 0, 0.22);
    const cols = this.cols;
    const rows = this.rows;
    for (let y = 0; y < rows; y++) {
      const row = y * cols;
      const yU = Math.max(0, y - 1) * cols;
      const yD = Math.min(rows - 1, y + 1) * cols;
      for (let x = 0; x < cols; x++) {
        const xL = Math.max(0, x - 1);
        const xR = Math.min(cols - 1, x + 1);
        const center = src[row + x]!;
        const avg = (src[row + xL]! + src[row + xR]! + src[yU + x]! + src[yD + x]!) * 0.25;
        dst[row + x] = center + (avg - center) * a;
      }
    }
  }

  private applyBoundaryVelocity(): void {
    const cols = this.cols;
    const rows = this.rows;
    for (let x = 0; x < cols; x++) {
      this.vx[x] = this.vx[cols + x]! * 0.5;
      this.vy[x] = 0;
      const b = (rows - 1) * cols + x;
      this.vx[b] = this.vx[(rows - 2) * cols + x]! * 0.5;
      this.vy[b] = 0;
    }
    for (let y = 0; y < rows; y++) {
      const l = y * cols;
      this.vx[l] = 0;
      this.vy[l] = this.vy[l + 1]! * 0.5;
      const r = y * cols + cols - 1;
      this.vx[r] = 0;
      this.vy[r] = this.vy[r - 1]! * 0.5;
    }
  }
}
