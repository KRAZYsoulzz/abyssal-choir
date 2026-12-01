export const NN_INPUT_COUNT = 12;
export const NN_HIDDEN_COUNT = 10;
export const NN_OUTPUT_COUNT = 5;

export const NN_WEIGHT_COUNT =
  NN_INPUT_COUNT * NN_HIDDEN_COUNT +
  NN_HIDDEN_COUNT +
  NN_HIDDEN_COUNT * NN_OUTPUT_COUNT +
  NN_OUTPUT_COUNT;

export const NN_INPUT_LABELS = [
  'Food Prox',
  'Food Angle',
  'Prey Prox',
  'Prey Angle',
  'Pred Prox',
  'Pred Angle',
  'Kin Prox',
  'Kin Angle',
  'Pheromone',
  'Current',
  'Energy',
  'Pacemaker',
] as const;

export const NN_OUTPUT_LABELS = [
  'Thrust',
  'Steer',
  'Biolum Pulse',
  'Chem Signal',
  'Reproduce',
] as const;

export interface NeuralActivationState {
  inputs: Float32Array;
  hidden: Float32Array;
  outputs: Float32Array;
}

/**
 * Lightweight 3-layer feedforward neural network (12 -> 10 -> 5)
 * with explicit activation buffers for live Microscope visualization.
 */
export class NeuralNet {
  public readonly inputs = new Float32Array(NN_INPUT_COUNT);
  public readonly hidden = new Float32Array(NN_HIDDEN_COUNT);
  public readonly outputs = new Float32Array(NN_OUTPUT_COUNT);

  /**
   * Forward pass using flat weights array stored inside an organism's genome.
   * Layout:
   *  - [0 .. 119]: W1 (10 rows x 12 cols)
   *  - [120 .. 129]: B1 (10)
   *  - [130 .. 179]: W2 (5 rows x 10 cols)
   *  - [180 .. 184]: B2 (5)
   */
  forward(weights: Float32Array, rawInputs: readonly number[] | Float32Array): Float32Array {
    for (let i = 0; i < NN_INPUT_COUNT; i++) {
      const v = rawInputs[i] ?? 0;
      this.inputs[i] = Number.isFinite(v) ? (v < -1 ? -1 : v > 1 ? 1 : v) : 0;
    }

    const b1Offset = NN_INPUT_COUNT * NN_HIDDEN_COUNT;
    const w2Offset = b1Offset + NN_HIDDEN_COUNT;
    const b2Offset = w2Offset + NN_HIDDEN_COUNT * NN_OUTPUT_COUNT;

    // Input -> Hidden (tanh)
    for (let h = 0; h < NN_HIDDEN_COUNT; h++) {
      let sum = weights[b1Offset + h]!;
      const row = h * NN_INPUT_COUNT;
      for (let i = 0; i < NN_INPUT_COUNT; i++) {
        sum += weights[row + i]! * this.inputs[i]!;
      }
      this.hidden[h] = Math.tanh(sum);
    }

    // Hidden -> Output (tanh for bipolar outputs, sigmoid-like mapping handled by consumers)
    for (let o = 0; o < NN_OUTPUT_COUNT; o++) {
      let sum = weights[b2Offset + o]!;
      const row = w2Offset + o * NN_HIDDEN_COUNT;
      for (let h = 0; h < NN_HIDDEN_COUNT; h++) {
        sum += weights[row + h]! * this.hidden[h]!;
      }
      this.outputs[o] = Math.tanh(sum);
    }

    return this.outputs;
  }

  /** Helper to read W1 weight from input i to hidden h */
  static getW1(weights: Float32Array, inputIdx: number, hiddenIdx: number): number {
    return weights[hiddenIdx * NN_INPUT_COUNT + inputIdx]!;
  }

  /** Helper to read W2 weight from hidden h to output o */
  static getW2(weights: Float32Array, hiddenIdx: number, outputIdx: number): number {
    const w2Offset = NN_INPUT_COUNT * NN_HIDDEN_COUNT + NN_HIDDEN_COUNT;
    return weights[w2Offset + outputIdx * NN_HIDDEN_COUNT + hiddenIdx]!;
  }
}
