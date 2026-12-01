import { Ecosystem, Organism } from '../sim/ecosystem';
import { clamp, hslCss, Rng } from '../sim/math';
import { drawOrganism } from './organismRenderer';

interface ProjectedHit {
  org: Organism;
  sx: number;
  sy: number;
  radius: number;
  depth: number;
}

interface Mote3D {
  x: number;
  y: number;
  z: number;
  size: number;
  alpha: number;
  phase: number;
}

/**
 * 3D Bathyscaphe Dive Perspective Renderer.
 * Projects the live Ecosystem (organisms, Leviathans, seafloor kelp,
 * Harmonic Gates, volumetric light shafts, and 3D marine snow) into
 * an interactive orbiting/diving 3D perspective camera with depth fog.
 */
export class Bathyscaphe3DRenderer {
  public yaw = 0; // -0.75 .. 0.75 rad
  public pitch = -0.14; // -0.45 .. 0.35 rad
  public targetYaw = 0;
  public targetPitch = -0.14;
  public diveDepthOffset = 0; // zoom in/out along Z

  private motes: Mote3D[] = [];
  private projectedHits: ProjectedHit[] = [];

  constructor() {
    const rng = new Rng(303099);
    for (let i = 0; i < 180; i++) {
      this.motes.push({
        x: rng.range(-1.1, 1.1),
        y: rng.range(-0.75, 0.75),
        z: rng.range(-1.0, 1.0),
        size: rng.range(0.8, 2.4),
        alpha: rng.range(0.14, 0.48),
        phase: rng.range(0, Math.PI * 2),
      });
    }
  }

  public lookByDelta(dx: number, dy: number): void {
    this.targetYaw = clamp(this.targetYaw + dx * 0.0042, -0.82, 0.82);
    this.targetPitch = clamp(this.targetPitch + dy * 0.0032, -0.48, 0.36);
  }

  public resetCamera(): void {
    this.targetYaw = 0;
    this.targetPitch = -0.12;
    this.diveDepthOffset = 0;
  }

  public pickOrganism(screenX: number, screenY: number): Organism | null {
    // Search front-to-back (smallest depth first)
    let best: Organism | null = null;
    let bestDist = Infinity;
    for (let i = this.projectedHits.length - 1; i >= 0; i--) {
      const h = this.projectedHits[i]!;
      const d = Math.hypot(h.sx - screenX, h.sy - screenY);
      if (d <= Math.max(26, h.radius * 1.4) && d < bestDist) {
        bestDist = d;
        best = h.org;
      }
    }
    return best;
  }

  private project(
    nx: number,
    ny: number,
    nz: number,
    w: number,
    h: number,
    cosY: number,
    sinY: number,
    cosP: number,
    sinP: number
  ): { sx: number; sy: number; scale: number; depth: number } | null {
    // Rotate around Y (yaw) then X (pitch)
    const rx = nx * cosY - nz * sinY;
    const rz0 = nx * sinY + nz * cosY;
    const ry = ny * cosP - rz0 * sinP;
    const rz = ny * sinP + rz0 * cosP;

    const camDist = 2.05 + this.diveDepthOffset;
    const depth = camDist + rz;
    if (depth < 0.25) return null;

    const fov = Math.min(w, h) * 1.15;
    const scale = fov / (depth * 920);
    return {
      sx: w * 0.5 + (rx * fov) / depth,
      sy: h * 0.5 + (ry * fov) / depth,
      scale,
      depth,
    };
  }

  public render(
    ctx: CanvasRenderingContext2D,
    eco: Ecosystem,
    width: number,
    height: number,
    selectedOrganismId: number | null,
    time: number,
    dt: number,
    autoOrbit = false
  ): void {
    if (autoOrbit) {
      this.targetYaw = Math.sin(time * 0.22) * 0.36;
      this.targetPitch = -0.14 + Math.cos(time * 0.18) * 0.08;
    }

    const t = clamp(dt * 5.5, 0, 1);
    this.yaw += (this.targetYaw - this.yaw) * t;
    this.pitch += (this.targetPitch - this.pitch) * t;

    const cosY = Math.cos(this.yaw);
    const sinY = Math.sin(this.yaw);
    const cosP = Math.cos(this.pitch);
    const sinP = Math.sin(this.pitch);

    // 1. Deep volumetric pelagic gradient backdrop
    const bg = ctx.createLinearGradient(0, 0, 0, height);
    bg.addColorStop(0, '#072233');
    bg.addColorStop(0.45, '#03111c');
    bg.addColorStop(1, '#01060b');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    // 2. Volumetric 3D surface god-rays descending through depth
    ctx.save();
    for (let r = 0; r < 6; r++) {
      const rx = ((r + 0.5) / 6) * width + Math.sin(time * 0.25 + r * 1.7 - this.yaw * 2) * 90;
      const spread = 85 + (r % 3) * 45;
      const grad = ctx.createLinearGradient(rx, 0, rx - 60, height * 0.82);
      grad.addColorStop(0, 'rgba(92, 225, 230, 0.085)');
      grad.addColorStop(0.6, 'rgba(42, 148, 178, 0.028)');
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(rx - spread * 0.35, 0);
      ctx.lineTo(rx + spread * 0.35, 0);
      ctx.lineTo(rx + spread * 1.4, height * 0.85);
      ctx.lineTo(rx - spread * 0.9, height * 0.85);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // 3. Perspective 3D Bathymetric Seabed Contour Grid (receding into abyssal fog)
    const floorY = 0.56;
    ctx.save();
    ctx.lineWidth = 1;
    for (let gz = -1.0; gz <= 1.01; gz += 0.25) {
      const fog = clamp(1 - (gz + 1.0) * 0.42, 0.12, 0.72);
      ctx.strokeStyle = `rgba(68, 174, 198, ${(0.16 * fog).toFixed(3)})`;
      ctx.beginPath();
      let started = false;
      for (let gx = -1.2; gx <= 1.21; gx += 0.2) {
        const ridge = Math.sin(gx * 3.1 + gz * 2.4) * 0.035;
        const p = this.project(gx, floorY + ridge, gz, width, height, cosY, sinY, cosP, sinP);
        if (!p) continue;
        if (!started) {
          ctx.moveTo(p.sx, p.sy);
          started = true;
        } else {
          ctx.lineTo(p.sx, p.sy);
        }
      }
      ctx.stroke();
    }
    ctx.restore();

    // 4. 3D Projected Seafloor Bioluminescent Kelp & Anemone Groves
    for (let i = 0; i < eco.flora.plants.length; i++) {
      const plant = eco.flora.plants[i]!;
      const nz = ((plant.id * 0.37) % 1.6) - 0.8;
      const baseNx = (plant.rootX / eco.worldWidth - 0.5) * 1.9;
      const rootP = this.project(baseNx, floorY, nz, width, height, cosY, sinY, cosP, sinP);
      if (!rootP) continue;
      const tip = plant.nodes[plant.nodes.length - 1]!;
      const dxWorld = (tip.x - plant.rootX) / eco.worldWidth;
      const dyWorld = (tip.y - plant.rootY) / eco.worldHeight;
      const tipP = this.project(
        baseNx + dxWorld * 1.9,
        floorY + dyWorld * 1.15,
        nz,
        width,
        height,
        cosY,
        sinY,
        cosP,
        sinP
      );
      if (!tipP) continue;

      const fogAlpha = clamp(1.35 - rootP.depth * 0.36, 0.15, 0.9);
      ctx.strokeStyle = hslCss(plant.hue, 0.72, 0.48, 0.48 * fogAlpha);
      ctx.lineWidth = Math.max(1, plant.thickness * rootP.scale * 1.15);
      ctx.beginPath();
      ctx.moveTo(rootP.sx, rootP.sy);
      ctx.quadraticCurveTo(
        (rootP.sx + tipP.sx) * 0.5,
        (rootP.sy + tipP.sy) * 0.5,
        tipP.sx,
        tipP.sy
      );
      ctx.stroke();

      const glowR = Math.max(2.5, (5 + plant.glow * 5) * tipP.scale * 1.5);
      ctx.fillStyle = hslCss(plant.hue, 0.95, 0.8, 0.55 * fogAlpha * plant.glow);
      ctx.beginPath();
      ctx.arc(tipP.sx, tipP.sy, glowR, 0, Math.PI * 2);
      ctx.fill();
    }

    // 5. 3D Drifting Parallax Marine Snow
    for (let i = 0; i < this.motes.length; i++) {
      const m = this.motes[i]!;
      m.y += dt * 0.022;
      if (m.y > 0.65) m.y = -0.68;
      const p = this.project(m.x, m.y, m.z, width, height, cosY, sinY, cosP, sinP);
      if (!p) continue;
      const fog = clamp(1.4 - p.depth * 0.4, 0.08, 0.85);
      const r = clamp(m.size * p.scale * 1.5, 0.5, 4.2);
      ctx.fillStyle = `rgba(178, 234, 248, ${(m.alpha * fog).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 6. 3D Projected Harmonic Gates floating in depth space
    for (let i = 0; i < eco.gates.length; i++) {
      const gate = eco.gates[i]!;
      const nx = (gate.x / eco.worldWidth - 0.5) * 1.85;
      const ny = (gate.y / eco.worldHeight - 0.5) * 1.12;
      const p = this.project(nx, ny, 0, width, height, cosY, sinY, cosP, sinP);
      if (!p) continue;
      const r = gate.radius * p.scale * 1.35;
      ctx.save();
      ctx.translate(p.sx, p.sy);
      ctx.strokeStyle = hslCss(gate.hue, 0.95, 0.78, 0.58 + gate.pulse * 0.4);
      ctx.lineWidth = 2 + gate.pulse * 2;
      ctx.beginPath();
      ctx.ellipse(0, 0, r, r * 0.72, Math.sin(time * 0.5 + gate.id) * 0.2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 7. Depth-Sort ALL Live Organisms (back-to-front painter's order) & draw in true 3D perspective!
    this.projectedHits.length = 0;
    const renderList: Array<{
      org: Organism;
      sx: number;
      sy: number;
      scale: number;
      depth: number;
    }> = [];

    for (let i = 0; i < eco.organisms.length; i++) {
      const org = eco.organisms[i]!;
      const nx = (org.x / eco.worldWidth - 0.5) * 1.85;
      const ny = (org.y / eco.worldHeight - 0.5) * 1.12;
      const p = this.project(nx, ny, org.z * 0.85, width, height, cosY, sinY, cosP, sinP);
      if (!p) continue;
      renderList.push({ org, sx: p.sx, sy: p.sy, scale: p.scale, depth: p.depth });
    }

    // Sort farthest depth first
    renderList.sort((a, b) => b.depth - a.depth);

    for (let i = 0; i < renderList.length; i++) {
      const item = renderList[i]!;
      const org = item.org;
      const fogAlpha = clamp(1.45 - item.depth * 0.36, 0.24, 1.0);
      const drawScale = clamp(item.scale * 1.48, 0.22, 3.6);

      ctx.save();
      ctx.globalAlpha = fogAlpha;
      ctx.translate(item.sx, item.sy);
      ctx.scale(drawScale, drawScale);
      ctx.translate(-org.x, -org.y);
      drawOrganism(ctx, org, time, {
        isSelected: org.id === selectedOrganismId,
        showSensory: org.id === selectedOrganismId,
        isPiloted: eco.pilot.organismId === org.id,
      });
      ctx.restore();

      this.projectedHits.push({
        org,
        sx: item.sx,
        sy: item.sy,
        radius: 14 * org.genome.bodySize * drawScale,
        depth: item.depth,
      });
    }

    // 8. Subtle Bathyscaphe Depth & Heading Telemetry Vignette
    ctx.save();
    ctx.font = '500 10px "JetBrains Mono", monospace';
    ctx.fillStyle = 'rgba(154, 218, 236, 0.55)';
    const depthMeters = Math.round(4080 + this.pitch * 320 + this.diveDepthOffset * 180);
    const headingDeg = Math.round(((this.yaw * 180) / Math.PI + 360) % 360);
    if (width < 640) {
      ctx.textAlign = 'center';
      ctx.fillText(`3D DIVE · ${depthMeters}m · HDG ${headingDeg}° · DRAG TO ORBIT`, width * 0.5, height - 84);
    } else {
      ctx.textAlign = 'left';
      ctx.fillText(`BATHYSCAPHE 3D · DEPTH ${depthMeters}m · HDG ${headingDeg}°`, 18, height - 88);
      ctx.textAlign = 'right';
      ctx.fillText('DRAG TO ORBIT · TAP ORGANISM TO INSPECT', width - 18, height - 88);
    }
    ctx.restore();
  }
}
