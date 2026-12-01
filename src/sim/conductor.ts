export interface HarmonicGate {
  id: number;
  x: number;
  y: number;
  radius: number;
  angle: number;
  hue: number;
  noteDegree: number; // 0..1 pitch factor mapped onto active musical scale
  pulse: number; // 0..1 flash intensity when an organism swims through
  triggerCount: number;
  cooldownMap: Map<number, number>; // organismId -> remaining cooldown seconds
}

export interface VortexTurbine {
  id: number;
  x: number;
  y: number;
  radius: number;
  direction: 1 | -1; // 1 = clockwise, -1 = counter-clockwise
  strength: number;
  spinPhase: number;
  hue: number;
}

const GATE_HUES = [176, 194, 152, 42, 212, 166] as const;

export function createHarmonicGate(
  id: number,
  x: number,
  y: number,
  index: number
): HarmonicGate {
  const degrees = [0.18, 0.34, 0.5, 0.64, 0.78, 0.92];
  return {
    id,
    x,
    y,
    radius: 44,
    angle: (index * 0.55) % Math.PI,
    hue: GATE_HUES[index % GATE_HUES.length]!,
    noteDegree: degrees[index % degrees.length]!,
    pulse: 0.9,
    triggerCount: 0,
    cooldownMap: new Map(),
  };
}

export function createVortexTurbine(
  id: number,
  x: number,
  y: number,
  index: number
): VortexTurbine {
  const dir: 1 | -1 = index % 2 === 0 ? 1 : -1;
  return {
    id,
    x,
    y,
    radius: 52,
    direction: dir,
    strength: 165,
    spinPhase: 0,
    hue: dir === 1 ? 188 : 34,
  };
}
