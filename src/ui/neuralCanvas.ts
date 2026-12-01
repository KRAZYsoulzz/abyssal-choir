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

  const xIn = 58;
  const xHid = width * 0.52;
  const xOut = width - 62;
  const padY = 14;
  const spanY = height - padY * 2;

  const yPos = (idx: number, count: number): number => {
    if (count <= 1) return height * 0.5;
    return padY + (idx / (count - 1)) * spanY;
  };

  // 1. Synapses: Input -> Hidden
  for (let h = 0; h < NN_HIDDEN_COUNT; h++) {
    const hy = yPos(h, NN_HIDDEN_COUNT);
    for (let i = 0; i < NN_INPUT_COUNT; i++) {
      const w = NeuralNet.getW1(weights, i, h);
      if (Math.abs(w) < 0.24) continue;
      const signal = inputs[i]! * w;
      const strength = clamp(Math.abs(signal) * 0.65 + Math.abs(w) * 0.14, 0.05, 1);
      const iy = yPos(i, NN_INPUT_COUNT);

      ctx.strokeStyle =
        w >= 0
          ? `rgba(92, 225, 230, ${(strength * 0.55).toFixed(3)})`
          : `rgba(242, 146, 98, ${(strength * 0.52).toFixed(3)})`;
      ctx.lineWidth = 0.55 + strength * 1.45;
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
      const w = NeuralNet.getW2(weights, h, o);
      if (Math.abs(w) < 0.22) continue;
      const signal = hidden[h]! * w;
      const strength = clamp(Math.abs(signal) * 0.72 + Math.abs(w) * 0.16, 0.06, 1);
      const hy = yPos(h, NN_HIDDEN_COUNT);

      ctx.strokeStyle =
        w >= 0
          ? `rgba(116, 240, 224, ${(strength * 0.68).toFixed(3)})`
          : `rgba(244, 152, 98, ${(strength * 0.62).toFixed(3)})`;
      ctx.lineWidth = 0.65 + strength * 1.75;
      ctx.beginPath();
      ctx.moveTo(xHid, hy);
      ctx.bezierCurveTo((xHid + xOut) * 0.5, hy, (xHid + xOut) * 0.5, oy, xOut, oy);
      ctx.stroke();
    }
  }

  // Helper to draw neuron circle with live activation glow
  const drawNode = (x: number, y: number, act: number, radius: number) => {
    const mag = clamp(Math.abs(act), 0, 1);
    const pos = act >= 0;
    if (mag > 0.25) {
      ctx.fillStyle = pos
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
    ctx.strokeStyle = 'rgba(210, 242, 250, 0.45)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  };

  ctx.font = '500 9px "JetBrains Mono", monospace';
  ctx.textBaseline = 'middle';

  // 3. Draw Input Nodes & Labels
  ctx.textAlign = 'right';
  for (let i = 0; i < NN_INPUT_COUNT; i++) {
    const y = yPos(i, NN_INPUT_COUNT);
    const val = inputs[i]!;
    drawNode(xIn, y, val, 3.6);
    ctx.fillStyle =
      Math.abs(val) > 0.45 ? 'rgba(212, 244, 252, 0.92)' : 'rgba(156, 194, 210, 0.62)';
    ctx.fillText(SHORT_INPUTS[i] ?? NN_INPUT_LABELS[i]!, xIn - 8, y);
  }

  // 4. Draw Hidden Nodes
  for (let h = 0; h < NN_HIDDEN_COUNT; h++) {
    const y = yPos(h, NN_HIDDEN_COUNT);
    drawNode(xHid, y, hidden[h]!, 4.2);
  }

  // 5. Draw Output Nodes & Labels
  ctx.textAlign = 'left';
  for (let o = 0; o < NN_OUTPUT_COUNT; o++) {
    const y = yPos(o, NN_OUTPUT_COUNT);
    const val = outputs[o]!;
    drawNode(xOut, y, val, 4.8);
    ctx.fillStyle =
      Math.abs(val) > 0.35 ? 'rgba(224, 248, 255, 0.95)' : 'rgba(156, 194, 210, 0.68)';
    ctx.fillText(SHORT_OUTPUTS[o] ?? NN_OUTPUT_LABELS[o]!, xOut + 9, y);
  }

  ctx.restore();
}
