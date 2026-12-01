import { FluidField } from './fluidField';
import { clamp, Rng } from './math';

export type FloraKind = 'kelp' | 'seafan' | 'anemone';

export interface FloraNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export interface SeaFlora {
  id: number;
  kind: FloraKind;
  rootX: number;
  rootY: number;
  segLen: number;
  hue: number;
  thickness: number;
  stiffness: number;
  glow: number;
  phase: number;
  nodes: FloraNode[];
}

export interface RidgePoint {
  x: number;
  y: number;
}

/**
 * Procedural abyssal seafloor ridge & fluid-coupled bioluminescent flora
 * (kelp fronds, glowing sea-fans, and tube anemones that physically bend
 * in the live Navier-Stokes current and flash when brushed by surges).
 */
export class AbyssalFloraField {
  public ridgeBack: RidgePoint[] = [];
  public ridgeFront: RidgePoint[] = [];
  public plants: SeaFlora[] = [];

  constructor(
    public readonly worldWidth: number,
    public readonly worldHeight: number
  ) {}

  public generate(seed: number, paletteHue: number): void {
    const rng = new Rng(seed ^ 0x51a7b3);
    this.ridgeBack = [];
    this.ridgeFront = [];
    this.plants = [];

    const steps = 42;
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const x = u * this.worldWidth;
      const backH =
        54 +
        Math.sin(u * Math.PI * 3.2 + 0.6) * 28 +
        Math.cos(u * Math.PI * 7.5 + 1.4) * 14 +
        rng.range(-5, 5);
      const frontH =
        28 +
        Math.sin(u * Math.PI * 4.4 + 2.1) * 18 +
        Math.cos(u * Math.PI * 9.0) * 9 +
        rng.range(-4, 4);
      this.ridgeBack.push({ x, y: this.worldHeight - backH });
      this.ridgeFront.push({ x, y: this.worldHeight - frontH });
    }

    // Spawn 28 organic seafloor clusters (kelp groves, coral sea-fans, tube anemones)
    let id = 1;
    const count = 28;
    for (let i = 0; i < count; i++) {
      const u = (i + rng.range(0.15, 0.85)) / count;
      const rootX = clamp(u * this.worldWidth, 44, this.worldWidth - 44);
      const rootY = this.sampleFrontRidgeY(rootX) + 4;

      const roll = rng.next();
      const kind: FloraKind = roll < 0.48 ? 'kelp' : roll < 0.78 ? 'anemone' : 'seafan';
      const segCount = kind === 'kelp' ? rng.int(7, 11) : kind === 'seafan' ? rng.int(5, 7) : rng.int(4, 6);
      const segLen = kind === 'kelp' ? rng.range(14, 21) : kind === 'seafan' ? rng.range(10, 15) : rng.range(8, 12);

      const nodes: FloraNode[] = [];
      for (let s = 0; s < segCount; s++) {
        nodes.push({
          x: rootX,
          y: rootY - s * segLen,
          vx: 0,
          vy: 0,
        });
      }

      const hueShift =
        kind === 'anemone' ? rng.range(-30, 45) : kind === 'seafan' ? rng.range(120, 175) : rng.range(-25, 25);

      this.plants.push({
        id: id++,
        kind,
        rootX,
        rootY,
        segLen,
        hue: (paletteHue + hueShift + 360) % 360,
        thickness: kind === 'kelp' ? rng.range(2.2, 3.6) : rng.range(1.6, 2.8),
        stiffness: kind === 'seafan' ? 13.5 : kind === 'anemone' ? 10.5 : 6.8,
        glow: 0.25,
        phase: rng.range(0, Math.PI * 2),
        nodes,
      });
    }
  }

  public sampleFrontRidgeY(x: number): number {
    if (this.ridgeFront.length < 2) return this.worldHeight - 28;
    const u = clamp(x / this.worldWidth, 0, 1) * (this.ridgeFront.length - 1);
    const i0 = Math.floor(u);
    const i1 = Math.min(this.ridgeFront.length - 1, i0 + 1);
    const t = u - i0;
    return this.ridgeFront[i0]!.y * (1 - t) + this.ridgeFront[i1]!.y * t;
  }

  /**
   * Step spring-coupled aquatic flora in response to the live Navier-Stokes velocity field.
   */
  public step(fluid: FluidField, dt: number, time: number): void {
    const safeDt = clamp(dt, 0.004, 0.035);
    const damp = Math.pow(0.86, safeDt * 60);

    for (let p = 0; p < this.plants.length; p++) {
      const plant = this.plants[p]!;
      const nodes = plant.nodes;
      nodes[0]!.x = plant.rootX;
      nodes[0]!.y = plant.rootY;

      let tipFlowSpeed = 0;
      for (let i = 1; i < nodes.length; i++) {
        const node = nodes[i]!;
        const prev = nodes[i - 1]!;
        const [fvx, fvy] = fluid.sampleVelocity(node.x, node.y);
        const speed = Math.hypot(fvx, fvy);
        if (i === nodes.length - 1) tipFlowSpeed = speed;

        // Buoyant upward lift + gentle organic sway + real Navier-Stokes current drag
        const swayX = Math.sin(time * 1.15 + plant.phase + i * 0.45) * 14;
        const buoyancyY = -plant.stiffness * 14;
        const fx = (fvx * 2.1 + swayX) * safeDt;
        const fy = (fvy * 1.4 + buoyancyY) * safeDt;

        node.vx = (node.vx + fx) * damp;
        node.vy = (node.vy + fy) * damp;
        node.x += node.vx * safeDt * 2.4;
        node.y += node.vy * safeDt * 2.4;

        // Distance constraint to parent segment
        let dx = node.x - prev.x;
        let dy = node.y - prev.y;
        const dist = Math.hypot(dx, dy) || 0.001;
        dx /= dist;
        dy /= dist;
        node.x = prev.x + dx * plant.segLen;
        node.y = Math.min(this.worldHeight - 4, prev.y + dy * plant.segLen);
      }

      // Flora tips glow brighter when currents surge past them!
      const targetGlow = clamp(0.22 + tipFlowSpeed / 110 + 0.14 * Math.sin(time * 1.8 + plant.phase), 0.16, 1.0);
      plant.glow += (targetGlow - plant.glow) * clamp(safeDt * 4.5, 0, 1);
    }
  }
}
