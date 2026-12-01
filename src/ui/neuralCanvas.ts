import { Organism } from '../sim/ecosystem';
import { clamp } from '../sim/math';
import {
  NeuralNet,
  NN_HIDDEN_COUNT,
  NN_INPUT_COUNT,
  NN_INPUT_LABELS,
  NN_OUTPUT_COUNT,
  NN_OUTPUT_LABELS,
} from '../sim/neuralNet';

const SHORT_INPUTS = [
  'FOOD',
  'FD ANG',
  'PREY',
  'PR ANG',
  'THREAT',
  'TH ANG',
  'KIN',
  'KN ANG',
  'CHEM',
  'FLOW',
  'ENERGY',
  'CLOCK',
];

const SHORT_OUTPUTS = ['THRUST', 'STEER', 'BIOLUM', 'SIGNAL', 'REPRO'];

export interface BrainSurgeryResult {
  kind: 'synapse' | 'neuron';
  weightIndex: number;
  label: string;
  newValue: number;
}

interface HighlightFlash {
  weightIndex: number;
  expiresAt: number;
}

let lastFlash: HighlightFlash | null = null;

function computeLayout(width: number, height: number) {
  const xIn = 58;
  const xHid = width * 0.52;
  const xOut = width - 62;
  const padY = 14;
  const spanY = height - padY * 2;
  const yPos = (idx: number, count: number): number =>
    count <= 1 ? height * 0.5 : padY + (idx / (count - 1)) * spanY;
  return { xIn, xHid, xOut, yPos };
}

/**
 * Interactive Brain Surgery hit-test!
 * Clicking a neuron boosts its bias; clicking a synapse cycles Amplify -> Invert -> Sever -> Restore.
 */
export function performBrainSurgeryClick(
  canvas: HTMLCanvasElement,
  org: Organism,
  clientX: number,
  clientY: number
): BrainSurgeryResult | null {
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(240, rect.width || 304);
  const height = Math.max(210, rect.height || 236);
  const px = clientX - rect.left;
  const py = clientY - rect.top;

  const { xIn, xHid, xOut, yPos } = computeLayout(width, height);
  const weights = org.genome.weights;
  const b1Offset = NN_INPUT_COUNT * NN_HIDDEN_COUNT;
  const w2Offset = b1Offset + NN_HIDDEN_COUNT;
  const b2Offset = w2Offset + NN_HIDDEN_COUNT * NN_OUTPUT_COUNT;

  // 1. Hit-test Output Neurons (boost bias)
  for (let o = 0; o < NN_OUTPUT_COUNT; o++) {
    const oy = yPos(o, NN_OUTPUT_COUNT);
    if (Math.hypot(px - xOut, py - oy) <= 13) {
      const idx = b2Offset + o;
      const cur = weights[idx]!;
      const next = cur > 1.6 ? -1.2 : clamp(cur + 0.75, -2.5, 2.5);
      weights[idx] = next;
      lastFlash = { weightIndex: idx, expiresAt: performance.now() + 900 };
      return {
        kind: 'neuron',
        weightIndex: idx,
        label: `Stimulated ${SHORT_OUTPUTS[o]} bias (${next >= 0 ? '+' : ''}${next.toFixed(2)})`,
        newValue: next,
      };
    }
  }

  // 2. Hit-test Hidden Neurons (boost bias)
  for (let h = 0; h < NN_HIDDEN_COUNT; h++) {
    const hy = yPos(h, NN_HIDDEN_COUNT);
    if (Math.hypot(px - xHid, py - hy) <= 12) {
      const idx = b1Offset + h;
      const cur = weights[idx]!;
      const next = cur > 1.6 ? -1.2 : clamp(cur + 0.75, -2.5, 2.5);
      weights[idx] = next;
      lastFlash = { weightIndex: idx, expiresAt: performance.now() + 900 };
      return {
        kind: 'neuron',
        weightIndex: idx,
        label: `Stimulated Hidden #${h + 1} bias (${next >= 0 ? '+' : ''}${next.toFixed(2)})`,
        newValue: next,
      };
    }
  }

  // 2b. Hit-test Input Neurons (amplify or invert strongest outgoing sensory synapse)
  for (let i = 0; i < NN_INPUT_COUNT; i++) {
    const iy = yPos(i, NN_INPUT_COUNT);
    if (Math.hypot(px - xIn, py - iy) <= 12) {
      let bestH = 0;
      let bestAbs = -1;
      for (let h = 0; h < NN_HIDDEN_COUNT; h++) {
        const val = Math.abs(weights[h * NN_INPUT_COUNT + i]!);
        if (val > bestAbs) {
          bestAbs = val;
          bestH = h;
        }
      }
      const idx = bestH * NN_INPUT_COUNT + i;
      const cur = weights[idx]!;
      const next = Math.abs(cur) > 1.7 ? -cur * 0.75 : clamp((cur >= 0 ? 1 : -1) * (Math.abs(cur) + 0.85), -2.6, 2.6);
      weights[idx] = next;
      lastFlash = { weightIndex: idx, expiresAt: performance.now() + 950 };
      return {
        kind: 'neuron',
        weightIndex: idx,
        label: `Boosted ${SHORT_INPUTS[i]} → H${bestH + 1} (${next >= 0 ? '+' : ''}${next.toFixed(2)})`,
        newValue: next,
      };
    }
  }

  // 3. Hit-test Synapses (closest bezier midpoint/segment, including recently severed)
  let bestDist = 16;
  let bestIdx = -1;
  let bestName = '';

  const distToSegment = (ax: number, ay: number, bx: number, by: number): number => {
    const vx = bx - ax;
    const vy = by - ay;
    const l2 = vx * vx + vy * vy || 1;
    const t = clamp(((px - ax) * vx + (py - ay) * vy) / l2, 0, 1);
    return Math.hypot(px - (ax + vx * t), py - (ay + vy * t));
  };

  for (let h = 0; h < NN_HIDDEN_COUNT; h++) {
    const hy = yPos(h, NN_HIDDEN_COUNT);
    for (let i = 0; i < NN_INPUT_COUNT; i++) {
      const idx = h * NN_INPUT_COUNT + i;
      const recentlyFlashed = lastFlash?.weightIndex === idx;
      if (Math.abs(weights[idx]!) < 0.24 && !recentlyFlashed) continue;
      const d = distToSegment(xIn, yPos(i, NN_INPUT_COUNT), xHid, hy);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = idx;
        bestName = `${SHORT_INPUTS[i]} → H${h + 1}`;
      }
    }
  }

  for (let o = 0; o < NN_OUTPUT_COUNT; o++) {
    const oy = yPos(o, NN_OUTPUT_COUNT);
    for (let h = 0; h < NN_HIDDEN_COUNT; h++) {
      const idx = w2Offset + o * NN_HIDDEN_COUNT + h;
      const recentlyFlashed = lastFlash?.weightIndex === idx;
      if (Math.abs(weights[idx]!) < 0.22 && !recentlyFlashed) continue;
      const d = distToSegment(xHid, yPos(h, NN_HIDDEN_COUNT), xOut, oy);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = idx;
        bestName = `H${h + 1} → ${SHORT_OUTPUTS[o]}`;
      }
    }
  }

  if (bestIdx >= 0) {
    const cur = weights[bestIdx]!;
    let next: number;
    let action: string;
    if (cur > 0.25 && cur < 2.1) {
      next = clamp(cur * 1.65, 0.8, 2.8);
      action = 'Amplified';
    } else if (cur >= 2.1) {
      next = -1.75;
      action = 'Inverted';
    } else if (cur < -0.25) {
      next = 0;
      action = 'Severed';
    } else {
      next = 1.45;
      action = 'Rewired';
    }
    weights[bestIdx] = next;
    lastFlash = { weightIndex: bestIdx, expiresAt: performance.now() + 950 };
    return {
      kind: 'synapse',
      weightIndex: bestIdx,
      label: `${action} ${bestName} (${next >= 0 ? '+' : ''}${next.toFixed(2)})`,
      newValue: next,
    };
  }

  return null;
}

/**
 * Renders an organism's live firing 12 -> 10 -> 5 neural network onto a crisp high-DPI canvas.
 */
export function drawNeuralNetwork(canvas: HTMLCanvasElement, org: Organism): void {
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(240, rect.width || 304);
  const height = Math.max(210, rect.height || 236);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const weights = org.genome.weights;
  const inputs = org.brain.inputs;
  const hidden = org.brain.hidden;
  const outputs = org.brain.outputs;
  const now = performance.now();
  const flashIdx = lastFlash && lastFlash.expiresAt > now ? lastFlash.weightIndex : -1;

  const { xIn, xHid, xOut, yPos } = computeLayout(width, height);
  const b1Offset = NN_INPUT_COUNT * NN_HIDDEN_COUNT;
  const w2Offset = b1Offset + NN_HIDDEN_COUNT;

  // 1. Synapses: Input -> Hidden
  for (let h = 0; h < NN_HIDDEN_COUNT; h++) {
    const hy = yPos(h, NN_HIDDEN_COUNT);
    for (let i = 0; i < NN_INPUT_COUNT; i++) {
      const idx = h * NN_INPUT_COUNT + i;
      const w = NeuralNet.getW1(weights, i, h);
      const isFlashed = idx === flashIdx;
      if (Math.abs(w) < 0.24 && !isFlashed) continue;
      const signal = inputs[i]! * w;
      const strength = clamp(Math.abs(signal) * 0.65 + Math.abs(w) * 0.14, 0.05, 1);
      const iy = yPos(i, NN_INPUT_COUNT);

      ctx.strokeStyle = isFlashed
        ? 'rgba(255, 224, 120, 0.96)'
        : w >= 0
        ? `rgba(92, 225, 230, ${(strength * 0.55).toFixed(3)})`
        : `rgba(242, 146, 98, ${(strength * 0.52).toFixed(3)})`;
      ctx.lineWidth = isFlashed ? 2.6 : 0.55 + strength * 1.45;
      ctx.beginPath();
      ctx.moveTo(xIn, iy);
      ctx.bezierCurveTo((xIn + xHid) * 0.5, iy, (xIn + xHid) * 0.5, hy, xHid, hy);
      ctx.stroke();
    }
  }

  // 2. Synapses: Hidden -> Output
  for (let o = 0; o < NN_OUTPUT_COUNT; o++) {
    const oy = yPos(o, NN_OUTPUT_COUNT);
    for (let h = 0; h < NN_HIDDEN_COUNT; h++) {
      const idx = w2Offset + o * NN_HIDDEN_COUNT + h;
      const w = NeuralNet.getW2(weights, h, o);
      const isFlashed = idx === flashIdx;
      if (Math.abs(w) < 0.22 && !isFlashed) continue;
      const signal = hidden[h]! * w;
      const strength = clamp(Math.abs(signal) * 0.72 + Math.abs(w) * 0.16, 0.06, 1);
      const hy = yPos(h, NN_HIDDEN_COUNT);

      ctx.strokeStyle = isFlashed
        ? 'rgba(255, 224, 120, 0.96)'
        : w >= 0
        ? `rgba(116, 240, 224, ${(strength * 0.68).toFixed(3)})`
        : `rgba(244, 152, 98, ${(strength * 0.62).toFixed(3)})`;
      ctx.lineWidth = isFlashed ? 2.8 : 0.65 + strength * 1.75;
      ctx.beginPath();
      ctx.moveTo(xHid, hy);
      ctx.bezierCurveTo((xHid + xOut) * 0.5, hy, (xHid + xOut) * 0.5, oy, xOut, oy);
      ctx.stroke();
    }
  }

  const drawNode = (x: number, y: number, act: number, radius: number, highlighted = false) => {
    const mag = clamp(Math.abs(act), 0, 1);
    const pos = act >= 0;
    if (mag > 0.25 || highlighted) {
      ctx.fillStyle = highlighted
        ? 'rgba(255, 224, 120, 0.45)'
        : pos
        ? `rgba(92, 225, 230, ${(mag * 0.26).toFixed(3)})`
        : `rgba(242, 146, 98, ${(mag * 0.26).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, y, radius + 3.5 + mag * 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = pos
      ? `rgba(${Math.round(40 + mag * 140)}, ${Math.round(115 + mag * 135)}, ${Math.round(
          135 + mag * 115
        )}, 0.95)`
      : `rgba(${Math.round(135 + mag * 115)}, ${Math.round(84 + mag * 82)}, ${Math.round(
          68 + mag * 40
        )}, 0.95)`;
    ctx.strokeStyle = highlighted ? '#ffe28a' : 'rgba(210, 242, 250, 0.45)';
    ctx.lineWidth = highlighted ? 1.8 : 0.9;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  };

  ctx.font = '500 9px "JetBrains Mono", monospace';
  ctx.textBaseline = 'middle';

  ctx.textAlign = 'right';
  for (let i = 0; i < NN_INPUT_COUNT; i++) {
    const y = yPos(i, NN_INPUT_COUNT);
    const val = inputs[i]!;
    drawNode(xIn, y, val, 3.6);
    ctx.fillStyle =
      Math.abs(val) > 0.45 ? 'rgba(212, 244, 252, 0.92)' : 'rgba(156, 194, 210, 0.62)';
    ctx.fillText(SHORT_INPUTS[i] ?? NN_INPUT_LABELS[i]!, xIn - 8, y);
  }

  for (let h = 0; h < NN_HIDDEN_COUNT; h++) {
    const y = yPos(h, NN_HIDDEN_COUNT);
    drawNode(xHid, y, hidden[h]!, 4.2, flashIdx === b1Offset + h);
  }

  const b2Offset = w2Offset + NN_HIDDEN_COUNT * NN_OUTPUT_COUNT;
  ctx.textAlign = 'left';
  for (let o = 0; o < NN_OUTPUT_COUNT; o++) {
    const y = yPos(o, NN_OUTPUT_COUNT);
    const val = outputs[o]!;
    drawNode(xOut, y, val, 4.8, flashIdx === b2Offset + o);
    ctx.fillStyle =
      Math.abs(val) > 0.35 ? 'rgba(224, 248, 255, 0.95)' : 'rgba(156, 194, 210, 0.68)';
    ctx.fillText(SHORT_OUTPUTS[o] ?? NN_OUTPUT_LABELS[o]!, xOut + 9, y);
  }

  ctx.restore();
}
