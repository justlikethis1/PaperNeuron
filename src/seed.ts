import { graphSchema, nodeSchema, type ContextAnchor, type Neuron3DNode, type SynapticEdge3D } from './model.ts';

const math = (formula: string) => `\n\n$$\n${formula}\n$$\n\n`;
const f = {
  fm: String.raw`x_t=(1-t)x_0+t x_1,\qquad v_t=x_1-x_0`,
  ode: String.raw`\dot{x}_t=v_\theta(x_t,t)`,
  sit: String.raw`x_t=\alpha_t x_1+\sigma_t\epsilon`,
  score: String.raw`s_t(x)=\frac{\alpha_t v_t(x)-\dot\alpha_t x}{\sigma_t(\dot\alpha_t\sigma_t-\alpha_t\dot\sigma_t)}`,
  ito: String.raw`dg(X_t)=g'(X_t)\sigma_t\,dW_t+\bigl(g'(X_t)b_t+\tfrac12g''(X_t)\sigma_t^2\bigr)\,dt`,
  mean: String.raw`u(z_t,r,t)=v(z_t,t)-(t-r)\frac{d}{dt}u(z_t,r,t)`,
  meanJvp: String.raw`\frac{d}{dt}u(z_t,r,t)=D_z u\, v(z_t,t)+\partial_t u`,
  depth: String.raw`d_{t+\Delta t}=d_t+\Delta t\,v_\theta(d_t,t,I)`,
  normal: String.raw`n(z)=\frac{(-D_x z,-D_y z,1)}{\sqrt{1+(D_x z)^2+(D_y z)^2}}`,
  lotus: String.raw`\hat d=f_\theta(I,\xi),\qquad U(p)=\sqrt{\mathbb{E}_{\xi}[\hat d(p)^2]-\mathbb{E}_{\xi}[\hat d(p)]^2}`,
};

function anchor(node: string, name: string, latexSource: string, detail: Partial<ContextAnchor> = {}): ContextAnchor {
  return { id: `${node}__anchor_${name}`, type: 'formula', latexSource, ...detail };
}

type Seed = Pick<Neuron3DNode, 'id' | 'shortName' | 'title' | 'family' | 'position'> & Partial<Neuron3DNode>;
function paper(seed: Seed, markdown: string) {
  return nodeSchema.parse({ type: 'paper', radius: 1, velocity: [0, 0, 0], anchors: [], ...seed, markdownContent: markdown });
}

const nodes = [
  paper({
    id: 'flow', shortName: 'Flow Matching', title: 'Flow Matching for Generative Modeling', arxivId: '2210.02747',
    year: 2022, family: 'flow_matching', position: [-4.3, 0, 0.2], radius: 1.18,
    sandboxConfig: { simulationType: 'trajectory_comparison', initialParams: { time: 0.55, noise: 0.64 } },
    code: {
      language: 'python', firstLine: 1, sourceUrl: 'https://github.com/facebookresearch/flow_matching',
      source: 'def straight_path(x0, x1, t):\n    z = (1 - t) * x0 + t * x1\n    target = x1 - x0\n    return z, target\n\ndef euler_step(x, t, dt, velocity):\n    return x + dt * velocity(x, t)',
      note: '在批训练中将 t 广播到样本的空间维度；生成时实际积分的是学习到的边际速度场。',
    },
    anchors: [anchor('flow', 'linear', f.fm, {
      description: '线性条件路径', codeLineRange: [2, 3],
      comparison: [{ role: '数据端系数', latex: 't' }, { role: '噪声端系数', latex: '1-t' }],
      unfolderData: { steps: [
        { stepTitle: '固定端点，展开插值', latex: String.raw`x_t=x_0+t(x_1-x_0)`, explanation: '这一展开对每对固定端点成立，不要求边际流中的所有轨迹都为直线。' },
        { stepTitle: '对时间求导', latex: String.raw`\frac{d x_t}{dt}=x_1-x_0`, explanation: '端点不随时间变化，因此条件速度为常向量。' },
      ], equivalent: { stepTitle: '速度的条件期望', latex: String.raw`v_t(x)=\mathbb E[x_1-x_0\mid x_t=x]`, explanation: '平方损失回归的总体最优解是给定位置的条件期望。' } },
    }), anchor('flow', 'ode', f.ode, {
      description: '边际速度场', codeLineRange: [6, 7],
      unfolderData: { steps: [{ stepTitle: '一阶时间离散化', latex: String.raw`x(t+\Delta t)=x(t)+\Delta t\,v_\theta(x(t),t)+O(\Delta t^2)`, explanation: '假定速度场足够光滑，显式欧拉法保留时间泰勒展开的一阶项。' }] },
    })],
  }, `## 条件概率路径\n\n先为一对端点选定容易采样的路径，再训练向量场预测该路径的瞬时速度。以下取噪声为起点、数据为终点。${math(f.fm)}## 从训练到积分\n\n训练无需运行求解器；生成时则沿学习到的边际速度场积分。${math(f.ode)}`),
  paper({
    id: 'sit', shortName: 'SiT', title: 'SiT: Exploring Flow and Diffusion-based Generative Models with Scalable Interpolant Transformers',
    family: 'diffusion_sde', position: [-0.9, 2.85, -0.8], year: 2024, arxivId: '2401.08740',
    sandboxConfig: { simulationType: 'vector_field', initialParams: { time: 0.62, diffusion: 0.45 } },
    code: {
      language: 'python', firstLine: 1, sourceUrl: 'https://github.com/willisma/SiT/tree/main/transport',
      source: 'def interpolate(x1, eps, a, s):\n    return a * x1 + s * eps\n\ndef velocity_to_score(x, v, a, s, da, ds):\n    denom = s * (da * s - a * ds)\n    if abs(denom) < 1e-8:\n        raise ValueError("use a non-singular time interval")\n    return (a * v - da * x) / denom',
      note: '实验中先选取避开奇异时间端点的积分区间，而不是把分母静默替换成任意常数。',
    },
    anchors: [anchor('sit', 'path', f.sit, {
      description: '参数化随机插值', codeLineRange: [1, 2],
      comparison: [{ role: '数据端系数', latex: String.raw`\alpha_t` }, { role: '噪声端系数', latex: String.raw`\sigma_t` }],
      unfolderData: { steps: [{ stepTitle: '对固定采样端点求导', latex: String.raw`\dot x_t=\dot\alpha_t x_1+\dot\sigma_t\epsilon`, explanation: '路径的切向量只取决于两个调度函数的时间导数与采样端点。' }] },
    }), anchor('sit', 'score', f.score, {
      description: '速度与得分等价', codeLineRange: [4, 8],
      unfolderData: { steps: [
        { stepTitle: '对插值和速度取条件期望', latex: String.raw`x=\alpha_t m+\sigma_t e,\qquad v_t(x)=\dot\alpha_t m+\dot\sigma_t e`, explanation: '令 m 和 e 分别为数据和高斯噪声在当前插值位置下的条件期望。' },
        { stepTitle: '消去数据端期望', latex: String.raw`\alpha_t v_t(x)-\dot\alpha_t x=(\alpha_t\dot\sigma_t-\dot\alpha_t\sigma_t)e`, explanation: '两个等式都乘上适当的调度系数，再相减。' },
      ], equivalent: { stepTitle: '高斯得分恒等式', latex: String.raw`s_t(x)=-e/\sigma_t`, explanation: '对加性高斯条件密度求对数梯度后再取条件期望。只适用于非奇异的时间点。' } },
    }), anchor('sit', 'ito', f.ito, {
      description: 'Itô 引理的二阶修正',
      unfolderData: { steps: [
        { stepTitle: '保留二阶泰勒项', latex: String.raw`\Delta g\approx g'(X_t)\Delta X+\tfrac12g''(X_t)(\Delta X)^2`, explanation: '假定 g 二阶连续可微，且漂移与扩散系数满足积分条件。布朗增量是平方根时间尺度，故不能只留一阶项。' },
        { stepTitle: '利用布朗运动二次变差', latex: String.raw`(dW_t)^2=dt,\qquad dt\,dW_t=(dt)^2=0`, explanation: '这些记号概括分割网格变细后二次变差和交叉变差的极限，不是逐个增量的代数恒等式。' },
        { stepTitle: '取期望时识别鞅项', latex: String.raw`\mathbb E\left[\int_0^t g'(X_s)\sigma_s\,dW_s\right]=0`, explanation: '在被积过程适应且平方可积时，Itô 积分是均值为零的鞅。二阶漂移修正不消失。' },
      ] },
    })],
  }, `## 将路径与采样器分离\n\n记数据样本为 $x_1$，噪声为 $\\epsilon$。按 SiT 的时钟，数据在 t=0，噪声在 t=1，生成时倒退。${math(f.sit)}## 用速度看得分\n\n高斯噪声与非奇异调度给出一个将边缘速度转换成边缘得分的代数关系。${math(f.score)}## 布朗扰动为何带来二阶项\n\n独立教程：对于满足 $dX_t=b_t\\,dt+\\sigma_t\\,dW_t$ 的一维过程，光滑观测函数的局部微分为：${math(f.ito)}`),
  paper({
    id: 'mean', shortName: 'MeanFlow', title: 'Mean Flows for One-step Generative Modeling',
    family: 'flow_matching', position: [1.25, -1.6, 0.95], year: 2025, arxivId: '2505.13447', radius: 1.22,
    sandboxConfig: { simulationType: 'orthogonal_dimension', initialParams: { dimension: 24 } },
    code: {
      language: 'python', firstLine: 1, sourceUrl: 'https://github.com/DrWeiChen/MeanFlow',
      source: 'def regression_target(net, z, r, t, v):\n    def current(z_t, t_end):\n        return net(z_t, r, t_end)\n    u, du = jax.jvp(current, (z, t), (v, jnp.ones_like(t)))\n    target = jax.lax.stop_gradient(v - (t - r) * du)\n    return jnp.mean((u - target) ** 2)',
      note: '这里 r 在 JVP 内保持固定。stop_gradient 阻止训练梯度沿回归目标再次经过 JVP。',
    },
    anchors: [anchor('mean', 'identity', f.mean, {
      description: 'MeanFlow 恒等式', codeLineRange: [4, 6],
      unfolderData: { steps: [
        { stepTitle: '定义区间位移', latex: String.raw`(t-r)u(z_t,r,t)=\int_r^t v(z_\tau,\tau)\,d\tau`, explanation: '沿同一条轨迹取平均，保持区间起点 r 固定。' },
        { stepTitle: '应用乘积法则与微积分基本定理', latex: String.raw`u+(t-r)\tfrac{d}{dt}u=v(z_t,t)`, explanation: '右边的积分只在上限处求导；左侧同时对区间长度和沿轨迹变化的平均速度求导。' },
      ], equivalent: { stepTitle: '零长度区间的连续极限', latex: String.raw`\lim_{r\uparrow t}u(z_t,r,t)=v(z_t,t)`, explanation: '沿轨迹的瞬时速度连续时，收缩区间上的平均值收敛到该速度。' } },
    }), anchor('mean', 'jvp', f.meanJvp, {
      description: '沿轨迹的 JVP', codeLineRange: [2, 4],
      unfolderData: { steps: [{ stepTitle: '用链式法则选择切向量', latex: String.raw`D_{(z,t)}u\,(v,1)`, explanation: '空间沿速度场移动，时间沿单位方向移动，区间下限固定。用 JVP 无须构造完整雅可比矩阵。' }] },
    })],
  }, `## 从瞬时速度到区间平均速度\n\n一步生成不一定要假设瞬时速度处处恒定。沿轨迹积分后，可以直接学习区间位移与区间长度的比值。${math(f.mean)}## 将全导数交给自动微分\n\n区间终点变化时，状态和时间同时移动。${math(f.meanJvp)}`),
  paper({
    id: 'depth', shortName: 'DepthFM', title: 'DepthFM: Fast Generative Monocular Depth Estimation with Flow Matching',
    family: 'dense_geometry', position: [4.1, 1.7, -0.5], year: 2024, arxivId: '2403.13788',
    code: {
      language: 'python', firstLine: 1, sourceUrl: 'https://github.com/CompVis/depth-fm',
      source: 'def depth_step(depth, image, time, dt, field):\n    drift = field(depth, time, image)\n    return depth + dt * drift\n\ndef normal_from_height(dx, dy):\n    scale = (dx * dx + dy * dy + 1) ** 0.5\n    return -dx / scale, -dy / scale, 1 / scale',
      note: '下面的法线计算是正交高度场示意，不等于透视相机反投影后的真实三维法线。',
    },
    anchors: [anchor('depth', 'update', f.depth, {
      description: '图像条件速度场的欧拉步', codeLineRange: [1, 3],
      unfolderData: { steps: [{ stepTitle: '将导数替换成单步差商', latex: String.raw`(d_{t+\Delta t}-d_t)/\Delta t\approx v_\theta(d_t,t,I)`, explanation: '固定图像条件 I，在当前步读取漂移。减小步长可降低局部截断误差。' }] },
    }), anchor('depth', 'normal', f.normal, {
      description: '高度场的一阶差分法线', codeLineRange: [5, 7],
      unfolderData: { steps: [
        { stepTitle: '构造两个切向量', latex: String.raw`(1,0,D_x z),\quad (0,1,D_y z)`, explanation: '这里以单位间距的正交高度图为教学示例。' },
        { stepTitle: '叉乘并单位化', latex: f.normal, explanation: '轻微的高频起伏经过差分会放大；观察法线有助于发现仅看深度图不显眼的波纹。' },
      ] },
    })],
  }, `## 图像条件的深度迁移\n\n在深度潜空间中，速度场由输入图像决定。下面用显式欧拉表示常见的一阶更新。${math(f.depth)}## 用法线观察局部边界\n\n辅助舱演示像素一阶差分如何将深度的微小波纹放大。此公式是独立的几何示例，不是对论文损失函数的逐字转录。${math(f.normal)}`),
  paper({
    id: 'lotus', shortName: 'Lotus', title: 'Lotus: Diffusion-based Visual Foundation Model for High-quality Dense Prediction',
    family: 'dense_geometry', position: [4.65, -2.35, -0.7], year: 2024, arxivId: '2409.18124',
    code: {
      language: 'python', firstLine: 1,
      source: 'def uncertainty(predictions):\n    mean = predictions.mean(dim=0)\n    centered = predictions - mean\n    return centered.square().mean(dim=0).sqrt()',
      note: '以第 0 维堆叠同一图像的 K 次 Lotus-G 预测，先统一深度尺度。此处描述样本集合，用 K 而不是 K−1 作分母。',
    },
    anchors: [anchor('lotus', 'variance', f.lotus, {
      description: '多种子深度不确定性', codeLineRange: [2, 4],
      unfolderData: { steps: [
        { stepTitle: '固定输入图像，重复采样', latex: String.raw`\overline d(p)=\tfrac1K\sum_{k=1}^{K}\hat d_k(p)`, explanation: '随机种子会改变预测；固定输入可将该变化与场景内容分离。' },
        { stepTitle: '作逐像素平方偏差平均', latex: String.raw`\widehat U(p)=\sqrt{\tfrac1K\sum_k(\hat d_k(p)-\overline d(p))^2}`, explanation: '颜色编码的是多样本预测离散度，不必然等同于有标注条件下的误差。' },
      ] },
    })],
  }, `## 单步密集预测与置信直觉\n\n随机初始化可对同一幅图产生一组逐像素预测。比较这些预测可以寻找视差边缘等不稳定区域，但不能代替校准。${math(f.lotus)}`),
  paper({
    id: 'manifold', shortName: '流形测地线？', title: '假说 · 直线流如何弯入流形',
    type: 'ghost', isGhost: true, family: 'foundations', position: [-3.1, -3.2, -1.1],
    predictiveHypothesis: '将欧氏直线条件路径换成流形测地线，再比较局部切空间的训练目标。',
  }, '## 前向假说\n\n还没有选定论文。可以先留下一个突触，再用 arXiv 论文就地激活。'),
];

const edge = (id: string, sourceNodeId: string, targetNodeId: string, synapseType: SynapticEdge3D['synapseType'],
  thoughtBarrage: string, synapticWeight: number, sourceAnchorId?: string, targetAnchorId?: string): SynapticEdge3D =>
  ({ id, sourceNodeId, targetNodeId, sourceAnchorId, targetAnchorId, synapseType, thoughtBarrage, synapticWeight, hebbianPulseCount: 0, lastActivatedTimestamp: 0 });

export const seedGraph = graphSchema.parse({ version: 1, nodes, edges: [
  edge('path-sit', 'flow', 'sit', 'equivalent_proof', 'SiT 线性插值取 $\\alpha_t=1-t,\\ \\sigma_t=t$。反转时钟后得到 FM 的直线条件路径，速度也要变号。', 0.69, 'flow__anchor_linear', 'sit__anchor_path'),
  edge('mean-flow', 'flow', 'mean', 'straighten_path', '从瞬时速度场走向一个时间区间的平均速度。', 0.8, 'flow__anchor_ode', 'mean__anchor_identity'),
  edge('transport-depth', 'mean', 'depth', 'domain_transfer', 'DepthFM 从图像潜码出发并保留干净图像条件；少步积分与直接学习区间平均速度有何区别？', 0.46, 'mean__anchor_identity', 'depth__anchor_update'),
  edge('depth-lotus', 'depth', 'lotus', 'domain_transfer', '可把逐像素预测离散度与法线边缘并排检查。', 0.54, 'depth__anchor_normal', 'lotus__anchor_variance'),
  edge('ghost-bridge', 'flow', 'manifold', 'predictive_bridge', '下一步：在有曲率的空间上定义相应的条件速度。', 0.27, 'flow__anchor_linear'),
] });
