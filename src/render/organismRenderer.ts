import { Ecosystem, Organism } from '../sim/ecosystem';
import { AbyssalFloraField } from '../sim/flora';
import { clamp, hslCss, Rng } from '../sim/math';
import { ViewportCamera } from './camera';

interface MarineMote {
  x: number;
  y: number;
  depth: number; // 0.4 .. 1.2 parallax depth
  size: number;
  alpha: number;
  phase: number;
}

/**
 * Draw a single procedurally articulated bioluminescent organism onto any 2D canvas.
 * Shared between the main abyssal viewport and the Gene Lab live petri-dish preview.
 */
export function drawOrganism(
  ctx: CanvasRenderingContext2D,
  org: Organism,
  time: number,
  options?: { isSelected?: boolean; showSensory?: boolean; isPiloted?: boolean }
): void {
  const g = org.genome;
  const spine = org.spine;
  const segCount = spine.length;
  if (segCount < 2) return;

  const head = spine[0]!;
  const baseRadius = 5.6 * g.bodySize;
  const hue = g.hue;
  const accentHue = (hue + g.accentHueOffset + 360) % 360;
  const glow = clamp(org.glow + org.eatFlash * 0.45, 0.12, 1.0);
  const isPredator = g.diet > 0.62;
  const isGrazer = g.diet < 0.36;

  // 1. Optional Microscope sensory FOV cone & target lock lines
  if (options?.showSensory) {
    drawSensoryOverlay(ctx, org, time);
  }

  // 2. Soft outer bioluminescent aura
  const auraRadius = baseRadius * (3.2 + glow * 2.2);
  const aura = ctx.createRadialGradient(head.x, head.y, baseRadius * 0.2, head.x, head.y, auraRadius);
  aura.addColorStop(0, hslCss(hue, 0.95, 0.68, 0.24 + glow * 0.24));
  aura.addColorStop(0.45, hslCss(accentHue, 0.88, 0.52, 0.08 + glow * 0.1));
  aura.addColorStop(1, hslCss(hue, 0.9, 0.45, 0));
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(head.x, head.y, auraRadius, 0, Math.PI * 2);
  ctx.fill();

  // Compute tangents, normals, and organic body width profile along spine
  const leftX: number[] = new Array(segCount);
  const leftY: number[] = new Array(segCount);
  const rightX: number[] = new Array(segCount);
  const rightY: number[] = new Array(segCount);
  const radii: number[] = new Array(segCount);

  for (let i = 0; i < segCount; i++) {
    const cur = spine[i]!;
    const prev = i > 0 ? spine[i - 1]! : cur;
    const next = i < segCount - 1 ? spine[i + 1]! : cur;
    let tx = prev.x - next.x;
    let ty = prev.y - next.y;
    const len = Math.hypot(tx, ty);
    if (len < 0.001) {
      tx = Math.cos(org.angle);
      ty = Math.sin(org.angle);
    } else {
      tx /= len;
      ty /= len;
    }
    const nx = -ty;
    const ny = tx;

    const u = i / (segCount - 1);
    // Smooth organic spindle/jellyfish profile: broad shoulder at u~0.18, tapering to sleek tail
    const bellBoost = isGrazer ? Math.sin(Math.pow(1 - u, 0.7) * Math.PI) * 0.35 : 0;
    const profile = Math.sin(Math.pow(u, 0.52) * Math.PI * 0.88 + 0.32) * (1 - u * 0.68) + bellBoost;
    const r = Math.max(1.2, baseRadius * clamp(profile, 0.14, 1.35));
    radii[i] = r;
    leftX[i] = cur.x + nx * r;
    leftY[i] = cur.y + ny * r;
    rightX[i] = cur.x - nx * r;
    rightY[i] = cur.y - ny * r;
  }

  // 3. Delicate trailing bioluminescent filaments (for pattern 3 or wide-fin signalers/grazers)
  if (g.pattern === 3 || (g.finSpan > 1.05 && !isPredator)) {
    const tentacleCount = g.pattern === 3 ? 4 : 2;
    const attachIdx = Math.min(2, segCount - 1);
    const anchor = spine[attachIdx]!;
    const tailAngle = Math.atan2(
      spine[segCount - 1]!.y - head.y,
      spine[segCount - 1]!.x - head.x
    );
    const tendrilLen = baseRadius * (2.6 + g.finLength * 2.1);

    ctx.lineCap = 'round';
    for (let t = 0; t < tentacleCount; t++) {
      const side = (t / (tentacleCount - 1) - 0.5) * 2;
      const sx = anchor.x + Math.cos(tailAngle + Math.PI * 0.5) * side * baseRadius * 0.78;
      const sy = anchor.y + Math.sin(tailAngle + Math.PI * 0.5) * side * baseRadius * 0.78;

      const wave1 = Math.sin(org.swimPhase * 0.9 + t * 1.4) * baseRadius * 0.85;
      const wave2 = Math.cos(org.swimPhase * 0.75 + t * 1.9) * baseRadius * 1.15;
      const perpX = -Math.sin(tailAngle);
      const perpY = Math.cos(tailAngle);

      const cp1x = sx + Math.cos(tailAngle) * tendrilLen * 0.45 + perpX * (side * baseRadius * 0.4 + wave1);
      const cp1y = sy + Math.sin(tailAngle) * tendrilLen * 0.45 + perpY * (side * baseRadius * 0.4 + wave1);
      const ex = sx + Math.cos(tailAngle) * tendrilLen + perpX * (side * baseRadius * 0.65 + wave2);
      const ey = sy + Math.sin(tailAngle) * tendrilLen + perpY * (side * baseRadius * 0.65 + wave2);

      ctx.strokeStyle = hslCss(accentHue, 0.92, 0.7, 0.24 + glow * 0.22);
      ctx.lineWidth = Math.max(0.8, baseRadius * 0.14);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo(cp1x, cp1y, ex, ey);
      ctx.stroke();
    }
  }

  // 4. Paired articulated pectoral swimming fins
  const finAnchorIdx = Math.min(1, segCount - 1);
  const finNode = spine[finAnchorIdx]!;
  const finLen = baseRadius * (1.2 + g.finSpan * 1.55);
  const finSweep = Math.sin(org.swimPhase) * 0.42;

  for (const side of [-1, 1] as const) {
    const baseAngle = org.angle + side * (Math.PI * 0.62 + finSweep * 0.35);
    const tipAngle = org.angle + side * (Math.PI * 0.78 + finSweep * 0.65);
    const rootX = finNode.x + Math.cos(org.angle + side * Math.PI * 0.5) * radii[finAnchorIdx]! * 0.7;
    const rootY = finNode.y + Math.sin(org.angle + side * Math.PI * 0.5) * radii[finAnchorIdx]! * 0.7;
    const ctrlX = rootX + Math.cos(baseAngle) * finLen * 0.72;
    const ctrlY = rootY + Math.sin(baseAngle) * finLen * 0.72;
    const tipX = rootX + Math.cos(tipAngle) * finLen;
    const tipY = rootY + Math.sin(tipAngle) * finLen;
    const backIdx = Math.min(finAnchorIdx + 2, segCount - 1);
    const backNode = spine[backIdx]!;

    const finGrad = ctx.createLinearGradient(rootX, rootY, tipX, tipY);
    finGrad.addColorStop(0, hslCss(hue, 0.85, 0.58, 0.36 + glow * 0.18));
    finGrad.addColorStop(1, hslCss(accentHue, 0.95, 0.74, 0.04));

    ctx.fillStyle = finGrad;
    ctx.strokeStyle = hslCss(accentHue, 0.92, 0.78, 0.3 + glow * 0.25);
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(rootX, rootY);
    ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
    ctx.quadraticCurveTo(
      (tipX + backNode.x) * 0.5,
      (tipY + backNode.y) * 0.5,
      backNode.x,
      backNode.y
    );
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // 5. Caudal tail fin (delicate luminous ribbon / fork)
  const tail = spine[segCount - 1]!;
  const preTail = spine[segCount - 2]!;
  const tailDir = Math.atan2(tail.y - preTail.y, tail.x - preTail.x);
  const caudalLen = baseRadius * (0.95 + g.finLength * 1.15);
  const caudalSpread = isPredator ? 0.52 : 0.36;
  const tailWave = Math.sin(org.swimPhase - segCount * 0.7) * 0.22;

  ctx.fillStyle = hslCss(accentHue, 0.9, 0.66, 0.28 + glow * 0.24);
  ctx.beginPath();
  ctx.moveTo(tail.x, tail.y);
  ctx.quadraticCurveTo(
    tail.x + Math.cos(tailDir + caudalSpread + tailWave) * caudalLen * 0.6,
    tail.y + Math.sin(tailDir + caudalSpread + tailWave) * caudalLen * 0.6,
    tail.x + Math.cos(tailDir + caudalSpread * 0.75 + tailWave) * caudalLen,
    tail.y + Math.sin(tailDir + caudalSpread * 0.75 + tailWave) * caudalLen
  );
  ctx.lineTo(
    tail.x + Math.cos(tailDir + tailWave) * caudalLen * (isPredator ? 0.45 : 0.85),
    tail.y + Math.sin(tailDir + tailWave) * caudalLen * (isPredator ? 0.45 : 0.85)
  );
  ctx.lineTo(
    tail.x + Math.cos(tailDir - caudalSpread * 0.75 + tailWave) * caudalLen,
    tail.y + Math.sin(tailDir - caudalSpread * 0.75 + tailWave) * caudalLen
  );
  ctx.quadraticCurveTo(
    tail.x + Math.cos(tailDir - caudalSpread + tailWave) * caudalLen * 0.6,
    tail.y + Math.sin(tailDir - caudalSpread + tailWave) * caudalLen * 0.6,
    tail.x,
    tail.y
  );
  ctx.closePath();
  ctx.fill();

  // 6. Translucent Glassy Organic Body Membrane Envelope
  const noseX = head.x + Math.cos(org.angle) * baseRadius * (isPredator ? 1.05 : 0.82);
  const noseY = head.y + Math.sin(org.angle) * baseRadius * (isPredator ? 1.05 : 0.82);

  const bodyGrad = ctx.createLinearGradient(noseX, noseY, tail.x, tail.y);
  bodyGrad.addColorStop(0, hslCss(hue, 0.86, 0.62, 0.56 + glow * 0.26));
  bodyGrad.addColorStop(0.5, hslCss(hue, 0.82, 0.46, 0.34 + glow * 0.18));
  bodyGrad.addColorStop(1, hslCss(accentHue, 0.85, 0.56, 0.18 + glow * 0.14));

  ctx.beginPath();
  ctx.moveTo(noseX, noseY);
  // Left flank
  for (let i = 0; i < segCount - 1; i++) {
    const mx = (leftX[i]! + leftX[i + 1]!) * 0.5;
    const my = (leftY[i]! + leftY[i + 1]!) * 0.5;
    ctx.quadraticCurveTo(leftX[i]!, leftY[i]!, mx, my);
  }
  ctx.lineTo(tail.x, tail.y);
  // Right flank back to nose
  for (let i = segCount - 1; i > 0; i--) {
    const mx = (rightX[i]! + rightX[i - 1]!) * 0.5;
    const my = (rightY[i]! + rightY[i - 1]!) * 0.5;
    ctx.quadraticCurveTo(rightX[i]!, rightY[i]!, mx, my);
  }
  ctx.quadraticCurveTo(rightX[0]!, rightY[0]!, noseX, noseY);
  ctx.closePath();

  ctx.fillStyle = bodyGrad;
  ctx.fill();

  // Crisp translucent outer membrane sheen
  ctx.strokeStyle = hslCss(hue, 0.96, 0.82, 0.48 + glow * 0.36);
  ctx.lineWidth = Math.max(0.9, baseRadius * 0.12);
  ctx.stroke();

  // 7. Internal Bioluminescent Organ Patterns
  if (g.pattern === 0) {
    // Pulsing photophore nodes along the spine
    for (let i = 0; i < segCount - 1; i++) {
      const node = spine[i]!;
      const wave = 0.55 + 0.45 * Math.sin(org.pacemakerPhase - i * 0.8);
      const r = Math.max(1.2, radii[i]! * 0.34 * (0.75 + wave * 0.45));
      ctx.fillStyle = hslCss(i % 2 === 0 ? accentHue : hue, 0.98, 0.86, (0.45 + glow * 0.5) * wave);
      ctx.beginPath();
      ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (g.pattern === 1) {
    // Iridescent comb-jelly ribs across body segments
    ctx.lineCap = 'round';
    for (let i = 1; i < segCount - 1; i++) {
      const wave = 0.5 + 0.5 * Math.sin(org.pacemakerPhase * 1.2 - i * 0.9);
      ctx.strokeStyle = hslCss(accentHue, 0.98, 0.8, (0.28 + glow * 0.55) * wave);
      ctx.lineWidth = Math.max(1.0, baseRadius * 0.16);
      ctx.beginPath();
      ctx.moveTo(leftX[i]!, leftY[i]!);
      ctx.lineTo(rightX[i]!, rightY[i]!);
      ctx.stroke();
    }
  } else if (g.pattern === 2) {
    // Luminous dorsal neural filament
    ctx.strokeStyle = hslCss(accentHue, 1.0, 0.86, 0.48 + glow * 0.48);
    ctx.lineWidth = Math.max(1.1, baseRadius * 0.22);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(spine[0]!.x, spine[0]!.y);
    for (let i = 1; i < segCount; i++) {
      ctx.lineTo(spine[i]!.x, spine[i]!.y);
    }
    ctx.stroke();
  } else {
    // Radiant central lantern core inside translucent bell
    const coreR = baseRadius * (0.58 + glow * 0.24);
    const core = ctx.createRadialGradient(head.x, head.y, 0.5, head.x, head.y, coreR);
    core.addColorStop(0, hslCss(accentHue, 1.0, 0.92, 0.85));
    core.addColorStop(0.55, hslCss(hue, 0.95, 0.66, 0.45));
    core.addColorStop(1, hslCss(hue, 0.9, 0.5, 0));
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(head.x, head.y, coreR, 0, Math.PI * 2);
    ctx.fill();
  }

  // 8. Specialized Mouth / Antennae / Predator Mandibles
  if (isPredator) {
    const jawLen = baseRadius * 0.72;
    const snap = org.biteCooldown > 0.75 ? 0.16 : 0.36;
    ctx.strokeStyle = hslCss(accentHue, 0.98, 0.82, 0.78);
    ctx.lineWidth = Math.max(1.1, baseRadius * 0.16);
    for (const side of [-1, 1] as const) {
      const a0 = org.angle + side * 0.45;
      const a1 = org.angle + side * snap;
      const mx = noseX + Math.cos(a0) * jawLen * 0.55;
      const my = noseY + Math.sin(a0) * jawLen * 0.55;
      const tx = noseX + Math.cos(a1) * jawLen;
      const ty = noseY + Math.sin(a1) * jawLen;
      ctx.beginPath();
      ctx.moveTo(head.x + Math.cos(org.angle + side * 0.6) * baseRadius * 0.6, head.y + Math.sin(org.angle + side * 0.6) * baseRadius * 0.6);
      ctx.quadraticCurveTo(mx, my, tx, ty);
      ctx.stroke();
    }
  } else if (isGrazer) {
    // Delicate sensory filter antennae
    const antLen = baseRadius * 1.15;
    const flutter = Math.sin(time * 5 + org.id) * 0.15;
    ctx.strokeStyle = hslCss(hue, 0.95, 0.84, 0.46);
    ctx.lineWidth = 0.85;
    for (const side of [-1, 1] as const) {
      const a = org.angle + side * (0.42 + flutter);
      ctx.beginPath();
      ctx.moveTo(noseX, noseY);
      ctx.quadraticCurveTo(
        noseX + Math.cos(a) * antLen * 0.6,
        noseY + Math.sin(a) * antLen * 0.6,
        noseX + Math.cos(a + side * 0.25) * antLen,
        noseY + Math.sin(a + side * 0.25) * antLen
      );
      ctx.stroke();
    }
  }

  // 9. Luminous Photoreceptor Eyes
  const eyeFwd = baseRadius * 0.38;
  const eyeSide = baseRadius * 0.44;
  const eyeR = Math.max(1.3, baseRadius * 0.2);
  const cosA = Math.cos(org.angle);
  const sinA = Math.sin(org.angle);

  for (const side of [-1, 1] as const) {
    const ex = head.x + cosA * eyeFwd - sinA * eyeSide * side;
    const ey = head.y + sinA * eyeFwd + cosA * eyeSide * side;
    ctx.fillStyle = hslCss(accentHue, 0.9, 0.94, 0.92);
    ctx.beginPath();
    ctx.arc(ex, ey, eyeR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(4, 12, 22, 0.88)';
    ctx.beginPath();
    ctx.arc(ex + cosA * eyeR * 0.28, ey + sinA * eyeR * 0.28, eyeR * 0.48, 0, Math.PI * 2);
    ctx.fill();
  }

  // 9b. Colossal Abyssal Leviathan royal lantern ribbons & secondary pelagic wings
  if (org.isLeviathan && segCount >= 8) {
    const midIdx = Math.floor(segCount * 0.42);
    const midNode = spine[midIdx]!;
    const wingLen = baseRadius * 2.55;
    const wingSweep = Math.sin(org.swimPhase - 1.2) * 0.35;

    for (const side of [-1, 1] as const) {
      const a0 = org.angle + side * (Math.PI * 0.64 + wingSweep * 0.3);
      const a1 = org.angle + side * (Math.PI * 0.8 + wingSweep * 0.55);
      const tipX = midNode.x + Math.cos(a1) * wingLen;
      const tipY = midNode.y + Math.sin(a1) * wingLen;
      const backNode = spine[Math.min(midIdx + 3, segCount - 1)]!;
      const wGrad = ctx.createLinearGradient(midNode.x, midNode.y, tipX, tipY);
      wGrad.addColorStop(0, hslCss(hue, 0.9, 0.64, 0.32 + glow * 0.22));
      wGrad.addColorStop(1, hslCss(accentHue, 1.0, 0.78, 0.04));

      ctx.fillStyle = wGrad;
      ctx.strokeStyle = hslCss(accentHue, 0.95, 0.82, 0.38);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(midNode.x, midNode.y);
      ctx.quadraticCurveTo(
        midNode.x + Math.cos(a0) * wingLen * 0.7,
        midNode.y + Math.sin(a0) * wingLen * 0.7,
        tipX,
        tipY
      );
      ctx.quadraticCurveTo(
        (tipX + backNode.x) * 0.5,
        (tipY + backNode.y) * 0.5,
        backNode.x,
        backNode.y
      );
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Trailing luminous lantern pearls streaming from wing tips
      for (let p = 1; p <= 4; p++) {
        const px = tipX - Math.cos(org.angle) * p * 16 + Math.sin(time * 2.2 + p + side) * 6;
        const py = tipY - Math.sin(org.angle) * p * 16 + Math.cos(time * 2.0 + p) * 6;
        const pr = Math.max(1.4, (4.2 - p * 0.65) * (0.7 + 0.3 * Math.sin(time * 3.2 - p)));
        ctx.fillStyle = hslCss(accentHue, 1.0, 0.88, (0.72 - p * 0.13) * (0.5 + glow * 0.5));
        ctx.beginPath();
        ctx.arc(px, py, pr, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // 10. Microscope Tracked Target Reticle & Pilot Heading Chevron
  if (options?.isSelected) {
    const reticleR = baseRadius * 2.5 + 8 + Math.sin(time * 3.5) * 2;
    ctx.save();
    ctx.translate(head.x, head.y);
    ctx.strokeStyle = options.isPiloted
      ? 'rgba(248, 196, 114, 0.9)'
      : 'rgba(186, 240, 255, 0.82)';
    ctx.lineWidth = options.isPiloted ? 1.6 : 1.25;
    ctx.setLineDash([7, 6]);
    ctx.beginPath();
    ctx.arc(0, 0, reticleR, time * 0.35, time * 0.35 + Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2 + Math.PI / 4;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * (reticleR - 3), Math.sin(a) * (reticleR - 3));
      ctx.lineTo(Math.cos(a) * (reticleR + 5), Math.sin(a) * (reticleR + 5));
      ctx.stroke();
    }

    if (options.isPiloted) {
      // Forward steering chevron in Pilot Mode
      ctx.rotate(org.angle);
      const cx = reticleR + 12;
      ctx.fillStyle = 'rgba(248, 196, 114, 0.92)';
      ctx.beginPath();
      ctx.moveTo(cx + 8, 0);
      ctx.lineTo(cx - 3, -5.5);
      ctx.lineTo(cx - 1, 0);
      ctx.lineTo(cx - 3, 5.5);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawAbyssalFlora(
  ctx: CanvasRenderingContext2D,
  flora: AbyssalFloraField,
  time: number
): void {
  const w = flora.worldWidth;
  const h = flora.worldHeight;

  // 1. Distant hazy seabed volcanic ridge
  if (flora.ridgeBack.length > 1) {
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let i = 0; i < flora.ridgeBack.length; i++) {
      const pt = flora.ridgeBack[i]!;
      ctx.lineTo(pt.x, pt.y);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fillStyle = 'rgba(3, 13, 22, 0.56)';
    ctx.fill();
  }

  // 2. Fluid-coupled swaying kelp fronds, lacy sea-fans & tube anemones
  for (let p = 0; p < flora.plants.length; p++) {
    const plant = flora.plants[p]!;
    const nodes = plant.nodes;
    if (nodes.length < 2) continue;

    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(nodes[0]!.x, nodes[0]!.y);
    for (let i = 1; i < nodes.length - 1; i++) {
      const cur = nodes[i]!;
      const next = nodes[i + 1]!;
      ctx.quadraticCurveTo(cur.x, cur.y, (cur.x + next.x) * 0.5, (cur.y + next.y) * 0.5);
    }
    const tip = nodes[nodes.length - 1]!;
    ctx.lineTo(tip.x, tip.y);

    ctx.strokeStyle = hslCss(plant.hue, 0.65, 0.36, 0.45 + plant.glow * 0.28);
    ctx.lineWidth = plant.thickness;
    ctx.stroke();

    if (plant.kind === 'kelp') {
      // Translucent leaf blades along stem + glowing lantern bladder at tip
      for (let i = 2; i < nodes.length - 1; i++) {
        const cur = nodes[i]!;
        const prev = nodes[i - 1]!;
        const ang = Math.atan2(cur.y - prev.y, cur.x - prev.x);
        const side = i % 2 === 0 ? 1 : -1;
        const leafAng = ang + side * 0.72 + Math.sin(time * 1.9 + plant.phase + i) * 0.14;
        const leafLen = 11 + (1 - i / nodes.length) * 9;
        ctx.fillStyle = hslCss(plant.hue, 0.74, 0.48, 0.24 + plant.glow * 0.2);
        ctx.beginPath();
        ctx.moveTo(cur.x, cur.y);
        ctx.quadraticCurveTo(
          cur.x + Math.cos(leafAng - side * 0.28) * leafLen * 0.6,
          cur.y + Math.sin(leafAng - side * 0.28) * leafLen * 0.6,
          cur.x + Math.cos(leafAng) * leafLen,
          cur.y + Math.sin(leafAng) * leafLen
        );
        ctx.quadraticCurveTo(
          cur.x + Math.cos(leafAng + side * 0.28) * leafLen * 0.5,
          cur.y + Math.sin(leafAng + side * 0.28) * leafLen * 0.5,
          cur.x,
          cur.y
        );
        ctx.fill();
      }
      // Glowing kelp bladder tip
      const bulbR = 3.2 + plant.glow * 2.6;
      const g = ctx.createRadialGradient(tip.x, tip.y, 0.5, tip.x, tip.y, bulbR * 3.2);
      g.addColorStop(0, hslCss(plant.hue, 0.95, 0.84, 0.65 * plant.glow));
      g.addColorStop(1, hslCss(plant.hue, 0.9, 0.5, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, bulbR * 3.2, 0, Math.PI * 2);
      ctx.fill();
    } else if (plant.kind === 'anemone') {
      // Luminous crown of swaying anemone tentacles
      const pre = nodes[nodes.length - 2]!;
      const baseAng = Math.atan2(tip.y - pre.y, tip.x - pre.x);
      ctx.lineWidth = 1.05;
      for (let t = -3; t <= 3; t++) {
        const a = baseAng + t * 0.28 + Math.sin(time * 2.6 + plant.phase + t) * 0.12;
        const len = 14 + (3 - Math.abs(t)) * 3.2;
        const ex = tip.x + Math.cos(a) * len;
        const ey = tip.y + Math.sin(a) * len;
        ctx.strokeStyle = hslCss(plant.hue, 0.9, 0.7, 0.36 + plant.glow * 0.36);
        ctx.beginPath();
        ctx.moveTo(tip.x, tip.y);
        ctx.lineTo(ex, ey);
        ctx.stroke();

        ctx.fillStyle = hslCss((plant.hue + 28) % 360, 1.0, 0.86, 0.5 + plant.glow * 0.45);
        ctx.beginPath();
        ctx.arc(ex, ey, 1.6 + plant.glow * 0.9, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // Delicate lacy bioluminescent sea-fan branches
      const pre = nodes[nodes.length - 2]!;
      const baseAng = Math.atan2(tip.y - pre.y, tip.x - pre.x);
      ctx.lineWidth = 1.0;
      for (const branch of [-0.58, -0.22, 0.22, 0.58]) {
        const a = baseAng + branch;
        const bx = tip.x + Math.cos(a) * 18;
        const by = tip.y + Math.sin(a) * 18;
        ctx.strokeStyle = hslCss(plant.hue, 0.82, 0.56, 0.32 + plant.glow * 0.3);
        ctx.beginPath();
        ctx.moveTo(tip.x, tip.y);
        ctx.lineTo(bx, by);
        ctx.stroke();
        for (const sub of [-0.35, 0.35]) {
          const sx = bx + Math.cos(a + sub) * 9;
          const sy = by + Math.sin(a + sub) * 9;
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.lineTo(sx, sy);
          ctx.stroke();
          ctx.fillStyle = hslCss(plant.hue, 0.95, 0.8, 0.42 + plant.glow * 0.42);
          ctx.beginPath();
          ctx.arc(sx, sy, 1.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  // 3. Foreground obsidian seafloor silhouette
  if (flora.ridgeFront.length > 1) {
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let i = 0; i < flora.ridgeFront.length; i++) {
      const pt = flora.ridgeFront[i]!;
      ctx.lineTo(pt.x, pt.y);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fillStyle = 'rgba(2, 8, 15, 0.82)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(105, 185, 210, 0.14)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

function drawSensoryOverlay(ctx: CanvasRenderingContext2D, org: Organism, time: number): void {
  const g = org.genome;
  const r = g.sensorRange;
  const fov = g.sensorFov;

  // Translucent sensory vision cone
  ctx.save();
  const coneGrad = ctx.createRadialGradient(org.x, org.y, 8, org.x, org.y, r);
  coneGrad.addColorStop(0, 'rgba(128, 225, 245, 0.14)');
  coneGrad.addColorStop(1, 'rgba(128, 225, 245, 0.01)');
  ctx.fillStyle = coneGrad;
  ctx.beginPath();
  ctx.moveTo(org.x, org.y);
  ctx.arc(org.x, org.y, r, org.angle - fov, org.angle + fov);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = 'rgba(145, 228, 245, 0.28)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Whisper-thin scientific lock lines to actively sensed targets
  const drawLock = (tx: number | null, ty: number | null, color: string, label: string) => {
    if (tx === null || ty === null) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(org.x, org.y);
    ctx.lineTo(tx, ty);
    ctx.stroke();
    ctx.setLineDash([]);

    const s = 4 + Math.sin(time * 5) * 0.8;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(tx, ty - s);
    ctx.lineTo(tx + s, ty);
    ctx.lineTo(tx, ty + s);
    ctx.lineTo(tx - s, ty);
    ctx.closePath();
    ctx.fill();

    ctx.font = '500 9px "JetBrains Mono", monospace';
    ctx.fillText(label, tx + 7, ty + 3);
  };

  drawLock(org.sensed.foodX, org.sensed.foodY, 'rgba(90, 232, 185, 0.72)', 'NUTRIENT');
  drawLock(org.sensed.preyX, org.sensed.preyY, 'rgba(255, 194, 96, 0.82)', 'PREY');
  drawLock(org.sensed.predX, org.sensed.predY, 'rgba(255, 108, 108, 0.85)', 'THREAT');
  drawLock(org.sensed.kinX, org.sensed.kinY, 'rgba(130, 218, 255, 0.65)', 'KIN');

  ctx.restore();
}

export class EcosystemOverlayRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private motes: MarineMote[] = [];
  private dpr = 1;

  constructor(canvas: HTMLCanvasElement, worldWidth: number, worldHeight: number) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Failed to acquire 2D overlay context');
    this.ctx = ctx;

    const rng = new Rng(884422);
    for (let i = 0; i < 160; i++) {
      this.motes.push({
        x: rng.range(0, worldWidth),
        y: rng.range(0, worldHeight),
        depth: rng.range(0.45, 1.18),
        size: rng.range(0.7, 2.0),
        alpha: rng.range(0.12, 0.42),
        phase: rng.range(0, Math.PI * 2),
      });
    }
  }

  public resize(width: number, height: number): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(width * this.dpr));
    const h = Math.max(1, Math.floor(height * this.dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  public render(
    eco: Ecosystem,
    camera: ViewportCamera,
    selectedOrganismId: number | null,
    time: number,
    dt: number,
    webglFallback: boolean
  ): void {
    const ctx = this.ctx;
    const w = this.canvas.width / this.dpr;
    const h = this.canvas.height / this.dpr;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    if (webglFallback) {
      const bg = ctx.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, '#071a26');
      bg.addColorStop(1, '#02080f');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
    } else {
      ctx.clearRect(0, 0, w, h);
    }

    const scale = camera.getScale();
    ctx.translate(w * 0.5, h * 0.5);
    ctx.scale(scale, scale);
    ctx.translate(-camera.x, -camera.y);

    // 0. Abyssal seafloor ridges & fluid-coupled swaying kelp, sea-fans & tube anemones
    drawAbyssalFlora(ctx, eco.flora, time);

    // 1. Subtle thermal vent seafloor structures & rising shimmering glow
    for (let i = 0; i < eco.vents.length; i++) {
      const v = eco.vents[i]!;
      const pulse = 0.75 + 0.25 * Math.sin(time * 2.1 + i * 1.9);
      const isWarm = v.strength >= 0;
      const g = ctx.createRadialGradient(v.x, v.y, 4, v.x, v.y, v.radius * 0.85);
      if (isWarm) {
        g.addColorStop(0, `rgba(255, 168, 92, ${(0.22 * pulse).toFixed(3)})`);
        g.addColorStop(0.45, `rgba(82, 214, 198, ${(0.08 * pulse).toFixed(3)})`);
        g.addColorStop(1, 'rgba(0, 0, 0, 0)');
      } else {
        g.addColorStop(0, `rgba(92, 195, 255, ${(0.2 * pulse).toFixed(3)})`);
        g.addColorStop(1, 'rgba(0, 0, 0, 0)');
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(v.x, v.y, v.radius * 0.85, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = isWarm ? 'rgba(255, 185, 118, 0.28)' : 'rgba(118, 210, 255, 0.28)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(v.x, v.y, 12 + pulse * 4, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 2. Drifting abyssal marine snow advected gently by the live fluid field
    for (let i = 0; i < this.motes.length; i++) {
      const m = this.motes[i]!;
      const [vx, vy] = eco.fluid.sampleVelocity(m.x, m.y);
      m.x += (vx * 0.42 + Math.sin(time * 0.4 + m.phase) * 4) * dt * m.depth;
      m.y += (vy * 0.42 + 3.5 * m.depth) * dt;
      if (m.x < 0) m.x += eco.worldWidth;
      if (m.x > eco.worldWidth) m.x -= eco.worldWidth;
      if (m.y < 0) m.y += eco.worldHeight;
      if (m.y > eco.worldHeight) m.y -= eco.worldHeight;

      const twinkle = 0.65 + 0.35 * Math.sin(time * 1.6 + m.phase);
      ctx.fillStyle = `rgba(182, 232, 245, ${(m.alpha * twinkle).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.size, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. Active Bioluminescent Lure Beacons
    for (let i = 0; i < eco.lures.length; i++) {
      const lure = eco.lures[i]!;
      const lifeRatio = clamp(lure.life / lure.maxLife, 0, 1);
      const ringPhase = (time * 0.9 + i * 0.3) % 1;
      const ringR = 14 + ringPhase * 92;

      const core = ctx.createRadialGradient(lure.x, lure.y, 1, lure.x, lure.y, 26);
      core.addColorStop(0, hslCss(lure.hue, 1, 0.92, 0.95 * lifeRatio));
      core.addColorStop(0.45, hslCss(lure.hue, 0.95, 0.62, 0.42 * lifeRatio));
      core.addColorStop(1, hslCss(lure.hue, 0.9, 0.5, 0));
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(lure.x, lure.y, 26, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = hslCss(lure.hue, 0.95, 0.78, (1 - ringPhase) * 0.52 * lifeRatio);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(lure.x, lure.y, ringR, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 3b. Conductor Mode: Spinning Vortex Turbines
    for (let i = 0; i < eco.turbines.length; i++) {
      const t = eco.turbines[i]!;
      ctx.save();
      ctx.translate(t.x, t.y);
      const aura = ctx.createRadialGradient(0, 0, 4, 0, 0, t.radius * 1.35);
      aura.addColorStop(0, hslCss(t.hue, 0.9, 0.6, 0.22));
      aura.addColorStop(1, hslCss(t.hue, 0.9, 0.5, 0));
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(0, 0, t.radius * 1.35, 0, Math.PI * 2);
      ctx.fill();

      ctx.rotate(t.spinPhase);
      ctx.strokeStyle = hslCss(t.hue, 0.92, 0.72, 0.62);
      ctx.lineWidth = 1.6;
      for (let b = 0; b < 4; b++) {
        const a = (b * Math.PI) / 2;
        ctx.beginPath();
        ctx.arc(0, 0, t.radius * 0.62, a, a + 0.85 * t.direction, t.direction < 0);
        ctx.stroke();
      }
      ctx.fillStyle = hslCss(t.hue, 0.95, 0.86, 0.85);
      ctx.beginPath();
      ctx.arc(0, 0, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 3c. Conductor Mode: Resonant Harmonic Gates
    for (let i = 0; i < eco.gates.length; i++) {
      const gate = eco.gates[i]!;
      const p = gate.pulse;
      ctx.save();
      ctx.translate(gate.x, gate.y);

      const haloR = gate.radius * (1.35 + p * 0.75);
      const halo = ctx.createRadialGradient(0, 0, gate.radius * 0.55, 0, 0, haloR);
      halo.addColorStop(0, hslCss(gate.hue, 0.96, 0.68, 0.08 + p * 0.34));
      halo.addColorStop(1, hslCss(gate.hue, 0.96, 0.6, 0));
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(0, 0, haloR, 0, Math.PI * 2);
      ctx.fill();

      // Expanding harmonic ripple on trigger
      if (p > 0.04) {
        const ripR = gate.radius + (1 - p) * 62;
        ctx.strokeStyle = hslCss(gate.hue, 1.0, 0.82, p * 0.78);
        ctx.lineWidth = 2.4 * p;
        ctx.beginPath();
        ctx.arc(0, 0, ripR, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Outer resonant crystal ring
      ctx.strokeStyle = hslCss(gate.hue, 0.94, 0.76, 0.58 + p * 0.42);
      ctx.lineWidth = 1.8 + p * 1.4;
      ctx.beginPath();
      ctx.arc(0, 0, gate.radius, 0, Math.PI * 2);
      ctx.stroke();

      // Rotating inner harmonic arc segments
      ctx.rotate(time * 0.55 + gate.angle);
      ctx.strokeStyle = hslCss(gate.hue, 0.95, 0.88, 0.38 + p * 0.5);
      ctx.lineWidth = 1.1;
      ctx.setLineDash([12, 10]);
      ctx.beginPath();
      ctx.arc(0, 0, gate.radius * 0.82, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // 4. Expanding Shockwave Rings
    for (let i = 0; i < eco.shockwaves.length; i++) {
      const sw = eco.shockwaves[i]!;
      const alpha = clamp(sw.life / sw.maxLife, 0, 1);
      ctx.strokeStyle = hslCss(sw.hue, 0.95, 0.78, alpha * 0.72);
      ctx.lineWidth = 2.6 * alpha;
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, sw.radius, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 5. Render all articulated bioluminescent organisms (selected organism drawn last on top)
    let selectedOrg: Organism | null = null;
    for (let i = 0; i < eco.organisms.length; i++) {
      const org = eco.organisms[i]!;
      if (org.id === selectedOrganismId) {
        selectedOrg = org;
        continue;
      }
      drawOrganism(ctx, org, time);
    }

    if (selectedOrg) {
      drawOrganism(ctx, selectedOrg, time, {
        isSelected: true,
        showSensory: true,
        isPiloted: eco.pilot.organismId === selectedOrg.id,
      });
    }

    ctx.restore();
  }
}
