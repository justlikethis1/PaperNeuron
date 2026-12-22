import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { cosineSamples, geometryField, particlesAt, trajectory, type Point } from './experiments';
import type { Neuron3DNode, SimulationType } from './model';

const width = 480;
const height = 220;
const options: Record<SimulationType, string> = {
  trajectory_comparison: '路径对比',
  orthogonal_dimension: '高维正交',
  vector_field: 'ODE / SDE',
};

function Plot({ draw, label }: { draw: (ctx: CanvasRenderingContext2D) => void; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) { setUnavailable(true); return; }
    ctx.fillStyle = '#091221';
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = '#14243b';
    ctx.lineWidth = 1;
    for (let x = 20; x < width; x += 22) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
    }
    for (let y = 12; y < height; y += 22) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
    }
    draw(ctx);
  }, [draw]);
  return <>{unavailable && <p role="alert">无法初始化 2D 画布。</p>}
    <canvas className="lab-canvas" ref={ref} width={width} height={height} role="img" aria-label={label} />
  </>;
}

function path(ctx: CanvasRenderingContext2D, points: Point[], color: string, weight = 1) {
  ctx.beginPath();
  points.forEach(([x, y], i) => { if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
  ctx.strokeStyle = color;
  ctx.lineWidth = weight;
  ctx.stroke();
}

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, radius: number) {
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fill();
}

function Slider({ name, value, min = 0, max = 1, step = 0.01, onChange }: {
  name: string; value: number; min?: number; max?: number; step?: number; onChange: (value: number) => void;
}) {
  const id = useId();
  return <div className="slider">
    <span><label htmlFor={id}>{name}</label><output htmlFor={id}>{step >= 1 ? value : value.toFixed(2)}</output></span>
    <input id={id} type="range" min={min} max={max} step={step} value={value}
      onChange={(event) => onChange(event.currentTarget.valueAsNumber)} />
  </div>;
}

export function Sandbox({ config }: { config?: Neuron3DNode['sandboxConfig'] }) {
  const clamp = (name: string, fallback: number, min: number, max: number) =>
    Math.min(max, Math.max(min, config?.initialParams[name] ?? fallback));
  const [kind, setKind] = useState<SimulationType>(config?.simulationType ?? 'trajectory_comparison');
  const [time, setTime] = useState(() => clamp('time', 0.55, 0, 1));
  const [noise, setNoise] = useState(() => clamp('noise', 0.62, 0, 1));
  const [dim, setDim] = useState(() => Math.round(clamp('dimension', 12, 2, 10000)));
  const [diffusion, setDiffusion] = useState(() => clamp('diffusion', 0.45, 0, 1));
  const cosines = useMemo(() => kind === 'orthogonal_dimension' ? cosineSamples(dim, 144) : [], [dim, kind]);
  const std = cosines.length && Math.sqrt(cosines.reduce((sum, value) => sum + value ** 2, 0) / cosines.length);

  function draw(ctx: CanvasRenderingContext2D) {
    if (kind === 'trajectory_comparison') {
      for (let p = 0; p < 7; p++) {
        const samples = Array.from({ length: 65 }, (_, i) => trajectory(i / 64, p, noise));
        path(ctx, samples.map(({ straight: [x, y] }) => [x * width, y * height]), '#266781');
        path(ctx, samples.map(({ curved: [x, y] }) => [x * width, y * height]), '#76502a');
        const { straight: [x, y], curved: [a, b] } = trajectory(time, p, noise);
        dot(ctx, x * width, y * height, '#6cddf6', 3.2);
        dot(ctx, a * width, b * height, '#f5ae56', 3.1);
      }
    } else if (kind === 'orthogonal_dimension') {
      const bins = new Array<number>(41).fill(0);
      cosines.forEach((value) => { bins[Math.min(40, Math.floor((value + 1) * 20.5))]++; });
      const max = Math.max(12, ...bins);
      const bar = (width - 48) / bins.length;
      bins.forEach((n, i) => {
        const h = (n / max) * 154;
        ctx.fillStyle = i === 20 ? '#c1abff' : '#8064cc';
        ctx.fillRect(24 + i * bar, 183 - h, bar - 2, h);
      });
      ctx.fillStyle = '#a4b2cc'; ctx.font = '12px monospace';
      ctx.fillText('−1', 18, 204); ctx.fillText('0', 237, 204); ctx.fillText('+1', 444, 204);
    } else {
      const coords = ([x, y]: Point): Point => [(x * 0.5 + 0.5) * width, (0.5 - y * 0.5) * height];
      for (let x = -0.8; x < 0.9; x += 0.24) for (let y = -0.75; y < 0.85; y += 0.3) {
        const at = coords([x, y]);
        const to = coords([x + (0.92 - 0.18 * y) * 0.093, y + (0.52 * x - 0.65 * y) * 0.093]);
        const [u, v] = to;
        path(ctx, [at, to, [u - 3, v - 3]], '#26435a');
      }
      particlesAt(time, diffusion).forEach((line) => {
        const trace = line.map(coords);
        const last = trace[trace.length - 1];
        path(ctx, trace, '#b183ed55'); dot(ctx, ...last, '#c6a9ffbb', 2);
      });
      const deterministic = particlesAt(time, 0, 1)[0].map(coords);
      path(ctx, deterministic, '#5ef2d4', 2);
    }
  }

  const legends: Record<SimulationType, ReactNode> = {
    trajectory_comparison: <>青色：线性条件路径 · 琥珀色：常系数 VP-SDE 的条件桥</>,
    orthogonal_dimension: <>144 组各向同性随机方向 · 均方根余弦 <strong>{std.toFixed(3)}</strong>（理论值 {(1 / Math.sqrt(dim)).toFixed(3)}）</>,
    vector_field: <>青色：确定性轨迹 · 紫色：Euler–Maruyama 粒子样本</>,
  };
  return <div className="lab">
    <div className="segmented" aria-label="仿真实验">
      {Object.entries(options).map(([key, label]) => <button key={key} type="button" aria-pressed={kind === key}
        onClick={() => setKind(simulationType(key))}>{label}</button>)}
    </div>
    <Plot draw={draw} label={options[kind]} />
    <p className="lab-legend">{legends[kind]}</p>
    {kind === 'orthogonal_dimension' ? <Slider name="随机向量维度 d" value={dim} min={2} max={10000} step={1} onChange={setDim} /> :
      <><Slider name="时间 t" value={time} onChange={setTime} />
        {kind === 'trajectory_comparison' ? <Slider name="噪声扰动" value={noise} onChange={setNoise} /> :
          <Slider name="扩散系数" value={diffusion} onChange={setDiffusion} />}</>}
    <p className="annotation">教学仿真；不是论文模型的推理结果。{kind === 'trajectory_comparison' && ' 两类轨迹共享起终点；噪声滑块缩放 OU 桥的随机残差。'}</p>
  </div>;
}

function simulationType(value: string): SimulationType {
  if (value === 'trajectory_comparison' || value === 'orthogonal_dimension' || value === 'vector_field') return value;
  throw new Error(`Unknown simulation: ${value}`);
}

export function GeometryProbe() {
  const [count, setCount] = useState(8);
  const [noise, setNoise] = useState(0.65);
  const [smooth, setSmooth] = useState(0.1);
  const [blend, setBlend] = useState(1);
  const gridWidth = 60;
  const gridHeight = 44;
  const field = useMemo(() => geometryField(gridWidth, gridHeight, count, noise, smooth, blend), [blend, count, noise, smooth]);
  const max = field.reduce((largest, point) => Math.max(largest, point.deviation), 0);

  function draw(ctx: CanvasRenderingContext2D) {
    const w = width / (2 * gridWidth), h = height / gridHeight;
    field.forEach(({ deviation, shade }, i) => {
      const x = (i % gridWidth) * w;
      const y = Math.floor(i / gridWidth) * h;
      const u = Math.min(1, deviation * 3.6), v = Math.max(0, Math.min(1, shade));
      ctx.fillStyle = `rgb(${22 + u * 225} ${28 + u * 130} ${60 + u * 107})`;
      ctx.fillRect(x, y, Math.ceil(w), Math.ceil(h));
      ctx.fillStyle = `rgb(${12 + v * 151} ${23 + v * 201} ${44 + v * 172})`;
      ctx.fillRect(x + width / 2, y, Math.ceil(w), Math.ceil(h));
    });
    path(ctx, [[width / 2, 0], [width / 2, height]], '#b6cbdd');
  }
  return <div className="lab">
    <Plot draw={draw} label="逐像素不确定性热力图与高度场差分法线" />
    <p className="lab-legend">左：多种子标准差（最大 {max.toFixed(3)}） · 右：深度与法线混合</p>
    <Slider name="随机种子数" value={count} min={2} max={32} step={1} onChange={setCount} />
    <Slider name="初始噪声" value={noise} onChange={setNoise} />
    <Slider name="波纹平滑强度" value={smooth} onChange={setSmooth} />
    <Slider name="高度 → 法线" value={blend} onChange={setBlend} />
    <p className="annotation">合成高度场上的一阶空间差分，不需要上传图片或下载模型。</p>
  </div>;
}
