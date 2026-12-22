import { metrics, type Study } from './library.ts';

const study: Study = {
  source: 'https://arxiv.org/html/2401.08740v1',
  question: '保持 Transformer 不变，路径、训练目标和随机采样各改变了什么？',
  chapters: [
    {
      title: '问题与符号 · 先统一两种时钟',
      anchorId: 'sit__anchor_path',
      basis: '原文 §2.1、§2.5 · 精读报告 p.90–94',
      body: String.raw`### 固定骨干，拆开四个旋钮
从 DiT 出发，离散时间网格、噪声预测、方差保持扩散、随机反推通常一起出现。SiT 用随机插值（stochastic interpolant）把它们拆成四个问题：在哪些 t 训练、预测什么量、两端怎么连接、推理是否重新注入噪声。改变其一不一定要重写主干。

### 数据在零端
令 $X_*$ 为数据潜表示，$\epsilon\sim\mathcal N(0,I)$ 独立。$X_*,\epsilon,X_t\in\mathbb R^d$。理想边界为 $(\alpha_0,\sigma_0)=(1,0)$、$(\alpha_1,\sigma_1)=(0,1)$。笔记里的 $x_1$ 是数据样本的名字，不代表在本节的 t=1。

$$
X_t=\alpha_t X_*+\sigma_t\epsilon,\qquad
U_t=\dot\alpha_t X_*+\dot\sigma_t\epsilon.
$$

对固定两端求导得到 U。固定插值位置再求条件平均，得 $v_t(x)=\mathbb E[U_t|X_t=x]$。前者可直接做标签，后者才是网络要逼近的场。训练在数据到噪声的正向定义导数，生成用负步长从 1 走到 0。

换成 Flow Matching 的生成时间 $s=1-t$，有 $dX_{1-s}/ds=-v_{1-s}(X_{1-s})$（沿边缘 ODE）。线性时数据系数从 $1-t$ 变成 s；不能只把时间倒过来而保留同号速度。`,
      table: {
        caption: '复现前的控制变量表',
        columns: ['维度', '一种选择', '对照'],
        rows: [['时间', '离散网格求和', '连续均匀采样'], ['目标', '加权 score 回归', '速度回归'], ['路径', 'SBDM-VP', 'Linear / GVP'], ['积分', '确定性 ODE', '反向 SDE']],
      },
      conclusion: '连续时间训练并不意味着生成时无限次计算。它允许求解器在训练网格以外取值；最后仍需指定离散步长和预算。',
    },
    {
      title: '推导 · 速度如何转换成 score',
      anchorId: 'sit__anchor_score',
      basis: '原文 §2.1–2.2 · 高斯核微分与二元消元',
      body: String.raw`### 1 · 对高斯混合求梯度
得分函数（score）是空间梯度 $s_t(x)=\nabla_x\log p_t(x)$。给定数据 y，条件核为 $\mathcal N(\alpha_t y,\sigma_t^2 I)$。对 $\sigma_t>0$，微分可在可积控制下穿过混合积分：

$$
\begin{aligned}
\nabla_x\log p_t(x)&=\frac{\int \nabla_x p_t(x|y)q(dy)}{p_t(x)}\\
&=\mathbb E\left[-\frac{x-\alpha_t X_*}{\sigma_t^2}\mid X_t=x\right]
=-\frac{e}{\sigma_t}.
\end{aligned}
$$

这里 $e=\mathbb E[\epsilon|X_t=x]$，不是刚才抽到的单个噪声。令 $m=\mathbb E[X_*|X_t=x]$。

### 2 · 消去不可见的数据端
对插值和导数同时取后验均值：

$$
x=\alpha m+\sigma e,\qquad v=\dot\alpha m+\dot\sigma e.
$$

第二式乘 $\alpha$ 减第一式乘 $\dot\alpha$，得 $\alpha v-\dot\alpha x=(\alpha\dot\sigma-\dot\alpha\sigma)e$。代回高斯得分：

$$
s_t(x)=\frac{\alpha v-\dot\alpha x}{\sigma(\dot\alpha\sigma-\alpha\dot\sigma)}.
$$

### 3 · 检查条件数
线性时 $\alpha=1-t,\sigma=t$，括号为 −1，故 $s=-(x+(1-t)v)/t$。取 $t=0.5,x=0.3,v=-0.2$，解得 $m=0.4,e=0.2,s=-0.4$。若速度偏了 0.01，在 $t=0.01$ 得分就偏 0.99。`,
      conclusion: '必须同时检查噪声尺度和行列式。若两列成比例，位置与速度提供的是同一条信息；加一个很小的常数不能使缺失信息恢复。选择非奇异积分区间并单独记录最后一步的处理。',
    },
    {
      title: '推导 · 反向 SDE 的一半从哪里来',
      anchorId: 'sit__anchor_ito',
      basis: '原文式 (2)、(4) · 补算 Itô 引理与 Fokker–Planck 方程',
      body: String.raw`### 先改成递增的采样钟
写 $\tau=1-t,\ \rho_\tau=p_{1-\tau}$，下式的 v、s、w 均取在 $t=1-\tau$。连续性方程变成 $\partial_\tau\rho=\nabla\cdot(v\rho)$。希望用 $dX=b\,d\tau+\sqrt{w_t}\,dW_\tau$ 保留同一族边缘，其中 $w_t\ge0$ 只随时间变化。

### 从单条路径到密度
对光滑紧支撑函数 f 用 Itô 引理。布朗增量协方差为 $I\,d\tau$，二阶项不能删；梯度乘布朗增量的积分在平方可积时均值为零。因此

$$
\frac{d}{d\tau}\mathbb E f(X)=\mathbb E[b\cdot\nabla f+\tfrac{w}{2}\Delta f].
$$

第一项分部积分一次，第二项两次，边界项消失，得到 $\partial_\tau\rho=-\nabla\cdot(b\rho)+w\Delta\rho/2$。因为 $\rho s=\nabla\rho$，令 $b=-v+ws/2$，新增通量恰好抵消扩散项。

### 回到论文的递减时间
写成原时钟的反向 SDE，漂移为 $v-ws/2$。用正数 h 表示倒退的长度：

$$
x_{t-h}=x_t-h(v_t-w_t s_t/2)+\sqrt{w_t h}\,\xi,\quad \xi\sim\mathcal N(0,I).
$$

验算标准高斯平稳路径：$v=0,s=-x,w=2$。采样钟下 $dX=-X\,d\tau+\sqrt2\,dW$，方差满足 $V'=-2V+2$，从 1 出发保持 1。若只加噪声，方差变成 $1+2\tau$。`,
      conclusion: '这里 v 已经是概率流速度，不能直接套用从前向 SDE 漂移出发的整倍 score 修正。即便连续极限边缘一致，有限步误差、近似网络和单粒子轨迹都可以不同。',
    },
    {
      title: '手算 · 三条路径的中点方差',
      basis: '原文 §2.3 · 单位方差独立端点的教学对照',
      body: String.raw`### 为什么会出现细腰
对一个坐标展开方差，有 $\alpha^2 V_*+\sigma^2 V_\epsilon+2\alpha\sigma\,\mathrm{Cov}(X_*,\epsilon)$。端点独立且各有单位方差时，剩下 $\alpha^2+\sigma^2$。这不是所有真实潜码都满足的性质。

1. Linear：$(1-t,t)$。中点两端各贡献 0.25，总方差 0.5。求导 $4t-2=0$ 正好给出最窄处。
2. GVP：$(\cos(\pi t/2),\sin(\pi t/2))$。中点各贡献 0.5，总和恒为 1。导数向量长度为 $\pi/2$，并不意味着边缘速度处处等于它。
3. SBDM-VP：以 $\beta(t)=0.1+19.9t$ 为例，均值衰减满足 $\dot\alpha=-\beta\alpha/2$，积分得

$$
\alpha_t^2=\exp(-0.1t-9.95t^2),\qquad \sigma_t^2=1-\alpha_t^2.
$$

在 0.5，指数为 −2.5375，数据与噪声分别约占 0.079 和 0.921。有限终点的 $\alpha_1$ 仍约为 0.00657，并不严格为零。`,
      plot: {
        axis: '时间 t', min: 0, max: 1, initial: 0.5,
        caption: '纵轴为每个坐标的总方差。两端相同不代表中间尺度相同。',
        labels: ['Linear', 'GVP'],
        values: t => [(1 - t) ** 2 + t ** 2, Math.cos(Math.PI * t / 2) ** 2 + Math.sin(Math.PI * t / 2) ** 2],
      },
      conclusion: '反例：若两端其实是同一个随机变量，Linear 的结果始终等于它，方差根本不收缩。复现时确认噪声独立、潜码尺度一致，再讨论路径的影响。',
    },
    {
      title: '实现 · 从潜码到采样循环',
      basis: '原文 §2.5–2.6 表 3 · SiT-B 张量追踪与伪代码',
      body: String.raw`### 条件与主干
固定预训练 VAE，将 RGB 压缩到潜空间。把每个不重叠的 2×2 patch 展平，投影到隐藏维并加入位置编码。时间和类别作为条件，经 adaLN-Zero 调节归一化与残差门；不是把标签当成第五个图像通道。

### 速度目标的一个批次
~~~python
t = uniform(B)                       # [B]
a, s, da, ds = schedule(t)           # [B,1,1,1]
eps = randn_like(data)
x = a*data + s*eps
loss = mean((net(x, t, label) - (da*data + ds*eps))**2)
~~~

离散训练则从指定网格采样时间。若训练 score，用 $\|\sigma_t s_\theta+\epsilon\|^2$，相当于给原始去噪得分误差乘 $\sigma_t^2$；参数化可转换不等于优化权重不变。

### 推理独立选择求解器
~~~python
x = randn(shape)
for t, prev in descending_pairs(grid):
    h = t - prev
    v = net(x, t, label)
    if stochastic:
        score = velocity_to_score(x, v, *schedule(t))
        x = x - h*(v - w(t)*score/2) + sqrt(h*w(t))*randn_like(x)
    else:
        x = x - h*v
image = decode(unscale(x))
~~~

此处用一阶更新解释符号，不是原表的求解器配置。若 w 在端点发散，需要截断或专门的端点步骤。`,
      table: {
        caption: 'ImageNet 256² · 速度头，批量 B，通道在前',
        columns: ['模块', '输出形状', '自检'],
        rows: [['VAE', 'B × 4 × 32 × 32', '边长 ÷8'], ['切块', 'B × 256 × 16', '16² 个块'], ['12 层 SiT-B', 'B × 256 × 768', '12 头，每头 64'], ['投影与还原', 'B × 4 × 32 × 32', '每块 16 个数']],
      },
      conclusion: '先跑零扩散系数 w=0 的同输入对照，SDE 更新应退化到欧拉 ODE。再固定噪声种子测试随机分支。若每步复用同一噪声，独立增量假设已被破坏。',
    },
    {
      title: '实验 · 路径与采样器的交叉对照',
      basis: '论文报告值 · §3 表 6–7、图 5；精读报告表 12',
      body: String.raw`### 先固定规模与预算
SiT-B，ImageNet 256²，训练 400k 步，速度回归，250 NFE，FID-50K 越低越好。表中 SDE 使用相应的 SBDM 扩散系数。沿列看路径变化，沿行看给定路径下的求解方式。最后一列为本地相减。`,
      table: {
        caption: '同一训练规模 · FID-50K',
        columns: ['插值', 'ODE ↓', 'SDE ↓', 'ODE − SDE'],
        rows: [['SBDM-VP', '39.8', '37.8', '2.0'], ['Linear', '34.8', '33.6', '1.2'], ['GVP', '34.6', '32.9', '1.7']],
      },
      conclusion: String.raw`### 归因与边界
从 VP+ODE 到 GVP+SDE 总差为 6.9。先换路径再换采样器得到 $5.2+1.7$，先换采样器则为 $2.0+4.9$。差分之差 0.3 提醒我们，效果依赖搭配。Linear 与 GVP 的 ODE 只差 0.2，没有重复运行方差时不能据此宣布稳定领先。

图 5 提示低预算下 ODE 可能收敛更快。表 1 中的 2.06 来自 SiT-XL、7M 训练步、CFG=1.5 和 SDE 采样；同规模无引导为 8.6。不要把 2.06 接在上表后当成只改采样器的收益。复现实验需锁定 VAE、引导强度、实际前向次数和末步去噪策略。`,
    },
    metrics,
  ],
};

export default study;
