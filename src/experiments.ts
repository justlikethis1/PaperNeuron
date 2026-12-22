export type Point = [number, number];

export function randomFrom(seed: number) {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let n = Math.imul(state ^ (state >>> 15), 1 | state);
    n ^= n + Math.imul(n ^ (n >>> 7), 61 | n);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(random: () => number) {
  return Math.sqrt(-2 * Math.log(Math.max(Number.EPSILON, random()))) * Math.cos(2 * Math.PI * random());
}

function gamma(shape: number, random: () => number): number {
  if (shape < 1) return gamma(shape + 1, random) * random() ** (1 / shape);
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const x = gaussian(random);
    const w = 1 + c * x;
    if (w <= 0) continue;
    const v = w ** 3;
    if (Math.log(random()) < x * x / 2 + d * (1 - v + Math.log(v))) return d * v;
  }
}

const trajectorySteps = 64;
const kappa = 1.7;
const center = 0.5;

function bridgeResidual(particle: number): Point[] {
  const rng = randomFrom(1031 + 137 * particle);
  const damping = Math.exp(-kappa / trajectorySteps);
  const sigma = Math.sqrt(1 - damping * damping);
  let x = 0, y = 0;
  const residual: Point[] = [[0, 0]];
  for (let i = 0; i < trajectorySteps; i++) {
    x = x * damping + sigma * gaussian(rng);
    y = y * damping + sigma * gaussian(rng);
    residual.push([x, y]);
  }
  return residual.map(([u, v], i) => {
    const weight = bridgeWeight(i / trajectorySteps);
    return [u - weight * x, v - weight * y];
  });
}

function bridgeWeight(t: number) {
  return Math.exp(-kappa * (1 - t)) * (-Math.expm1(-2 * kappa * t)) / (-Math.expm1(-2 * kappa));
}

const trajectories = Array.from({ length: 7 }, (_, i) => bridgeResidual(i));

export function trajectory(t: number, particle: number, noise: number): { straight: Point; curved: Point } {
  const start = 0.33 + particle * 0.045;
  const end = 0.68 - particle * 0.043;
  const trace = trajectories[particle] ?? bridgeResidual(particle);
  const sample = t * trajectorySteps;
  const lower = Math.floor(sample);
  const upper = Math.min(trajectorySteps, lower + 1);
  const weight = bridgeWeight(t);
  function conditioned(initial: number, final: number, axis: number) {
    const mean = center + Math.exp(-kappa * t) * (initial - center);
    const terminalMean = center + Math.exp(-kappa) * (initial - center);
    const residual = trace[lower][axis] + (sample - lower) * (trace[upper][axis] - trace[lower][axis]);
    return mean + weight * (final - terminalMean) + noise * 0.18 * residual;
  }
  return {
    straight: [0.09 + t * 0.82, start * (1 - t) + end * t],
    curved: [conditioned(0.09, 0.91, 0), conditioned(start, end, 1)],
  };
}

export function cosineSamples(dimension: number, count: number) {
  const random = randomFrom(714);
  return Array.from({ length: count }, () => {
    // The remaining d-1 squared Gaussian components sum to a chi-square variable.
    const x = gaussian(random);
    return x / Math.sqrt(x * x + 2 * gamma((dimension - 1) / 2, random));
  });
}

export function particlesAt(t: number, diffusion: number, count = 36): Point[][] {
  const dt = 1 / 80;
  return Array.from({ length: count }, (_, id) => {
    const random = randomFrom(801 + id * 37);
    let x = -0.78, y = 0.23;
    const path: Point[] = [[x, y]];
    for (let i = 0; i < Math.round(t / dt); i++) {
      const w = diffusion * Math.sqrt(0.15 + i * dt);
      x += (0.92 - 0.18 * y) * dt + w * Math.sqrt(dt) * gaussian(random);
      y += (0.52 * x - 0.65 * y) * dt + w * Math.sqrt(dt) * gaussian(random);
      path.push([x, y]);
    }
    return path;
  });
}

export function geometryField(width: number, height: number, count: number, noise: number, smoothing: number, normalBlend: number) {
  const samples = Array.from({ length: count }, (_, index) => {
    const rng = randomFrom(31 + index * 919);
    return { phase: rng() * 2 * Math.PI, bias: gaussian(rng) };
  });
  const depth = (x: number, y: number) => {
    const boundary = 0.48 + 0.12 * Math.sin(y * 6);
    const shape = 0.34 + 0.28 * Math.tanh((x - boundary) * 28);
    return shape + (1 - smoothing) * 0.044 * Math.sin(x * 91 + y * 42);
  };
  return Array.from({ length: width * height }, (_, i) => {
    const x = (i % width) / width;
    const y = Math.floor(i / width) / height;
    const z = depth(x, y);
    const edge = Math.exp(-((x - 0.48 - 0.12 * Math.sin(y * 6)) ** 2) * 530);
    let mean = 0, m2 = 0;
    samples.forEach(({ phase, bias }, index) => {
      const prediction = z + noise * (0.25 * edge * bias + 0.05 * Math.sin(x * 18 + y * 23 + phase));
      const delta = prediction - mean;
      mean += delta / (index + 1);
      m2 += delta * (prediction - mean);
    });
    const dx = (depth(x + 1 / width, y) - z) * 5.2;
    const dy = (depth(x, y + 1 / height) - z) * 5.2;
    const scale = Math.hypot(dx, dy, 1);
    return { deviation: Math.sqrt(Math.max(0, m2 / count)), shade: (1 - normalBlend) * z + normalBlend * (0.42 * dx - 0.4 * dy + 0.72) / scale };
  });
}
