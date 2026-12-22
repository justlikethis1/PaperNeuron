import { metrics, type Study } from './library.ts';

const study: Study = {
  source: 'https://arxiv.org/html/2210.02747v2',
  question: '训练只看一对端点，为什么生成时不需要知道终点？',
  chapters: [
    {
      title: '问题与符号 · 速度如何搬运概率',
      anchorId: 'flow__anchor_ode',
      basis: '原文 §2–3 · 连续归一化流；精读报告 p.78–86',
      body: String.raw`### 从似然训练的代价出发
连续归一化流（Continuous Normalizing Flow, CNF）用常微分方程把简单分布推到图像分布。直接最大化似然通常要在训练循环里解方程并追踪体积变化。Flow Matching 改问：能否预先指定一族容易采样的密度，再把训练变成局部速度回归？

时钟从 **0 噪声到 1 数据**。$X_0\sim\mathcal N(0,I_d)$，$Y\sim q$ 为独立数据端点，$X_t$ 是随机状态，$x$ 是一处固定坐标。$p_t$ 是概率密度，$v_t:\mathbb R^d\to\mathbb R^d$ 是生成速度，$v_\theta$ 是近似它的网络。

### 固定体积与随体导数
对任意固定光滑区域 $A$，内部质量变化等于穿过边界的净流入。设 $n$ 是外法线，由散度定理，

$$
\frac{d}{dt}\int_A p_t\,dx=-\int_{\partial A}p_t v_t\cdot n\,dS
=-\int_A\nabla\cdot(p_tv_t)\,dx.
$$

若密度、通量足够光滑，区域任意就给出逐点的连续性方程。沿 $\dot x_t=v_t(x_t)$ 用链式法则：

$$
\begin{aligned}
\partial_t p_t&=-v_t\cdot\nabla p_t-p_t\nabla\cdot v_t,\\
\frac{d}{dt}\log p_t(x_t)&=\frac{\partial_t p_t+v_t\cdot\nabla p_t}{p_t}
=-\nabla\cdot v_t(x_t).
\end{aligned}
$$

最后一步只在正密度处成立。验算：一维 $v=x$ 时 $x_t=e^t x_0$，长度放大 $e^t$，沿途密度缩小 $e^{-t}$，对数变化率刚好是 $-1$。`,
      table: {
        caption: '对象速查 · 不要把三种速度混用',
        columns: ['对象', '可见信息', '用途'],
        rows: [['样本切向量 U', '两端与时间', '监督标签'], ['条件场 u', '位置、时间、数据端', '构造可解路径'], ['边缘场 v', '位置、时间', '求解生成 ODE']],
      },
      conclusion: '训练不解 ODE 不等于生成不解 ODE。网络的输入不含目标图像；若训练时把 Y 也送进去，生成时就缺少一个必要条件。',
    },
    {
      title: '定理 3 · 高斯流与正终端噪声',
      anchorId: 'flow__anchor_linear',
      basis: '原文 §4 定理 3、式 (20)–(23) · 代数展开',
      body: String.raw`### 先固定流映射，再谈速度
固定 $Y=y$。给同一粒子一个初始坐标 $z$，令 $\psi_t(z)=\mu_t+\sigma_t z$。当标量 $\sigma_t>0$ 时，逆像唯一。先在固定 $z$ 下求导，再用 $z=(x-\mu_t)/\sigma_t$ 代回：

$$
u_t(x|y)=\partial_t\psi_t(\psi_t^{-1}(x))
=\dot\mu_t+\frac{\dot\sigma_t}{\sigma_t}(x-\mu_t).
$$

这里的偏导只作用于映射；若对复合恒等式 $\psi_t(\psi_t^{-1}(x))=x$ 整体求导反而得到零。唯一性指这个可逆映射规定了速度，不是说高斯密度只能有一种流。

### 条件最优传输（OT）
记 $\kappa=1-\sigma_{\min}$，取 $\mu_t=ty,\ \sigma_t=1-\kappa t$。两端是单位高斯与中心在 y、标准差为 $\sigma_{\min}$ 的球形高斯；缩放加平移把相同分位一一对应。对每对固定端点，

$$
X_t=(1-\kappa t)X_0+tY,\qquad U=Y-\kappa X_0.
$$

消去噪声：

$$
u_t(x|y)=y-\kappa\frac{x-ty}{1-\kappa t}
=\frac{y-\kappa x}{1-\kappa t}.
$$

检查 $t=1$：$X_1=Y+\sigma_{\min}X_0$，末端是数据与窄高斯的卷积。笔记中的直线式取零噪声极限，不能在该极限直接把 1 代入有分母的式子。训练有端点时直接用 U 可避开小分母。

### 与 VP 路径对照
一种反向方差保持路径取 $\mu_t=\alpha_{1-t}y,\ \sigma_t=\sqrt{1-\alpha_{1-t}^2}$。均值与标准差沿圆弧变化，切向量随时间变；OT 则在这两个系数间走线段。条件高斯之间的最短路不保证把随机数据和独立噪声配对就是整个数据分布的最优耦合。`,
      conclusion: '反例：二维标准高斯绕原点匀速旋转和完全静止有相同的每时刻密度，但前者的粒子在运动。只有密度路径，无法反推出唯一的逐粒子轨迹。',
    },
    {
      title: '定理 1–2 · 边缘通量与损失等价',
      basis: '原文 §3 定理 1、2 · 数学补算 C2、C3',
      body: String.raw`### 对通量积分，而不是对速度直接积分
每个 y 各自满足连续性方程。设条件密度记作 $p_t^y$，其时间导数、通量的空间导数局部有对 q 可积的控制函数，因而可交换微分和积分。将条件方程对端点分布求平均：

$$
\partial_t\underbrace{\int p_t^y(x)q(dy)}_{p_t(x)}
=-\nabla\cdot\underbrace{\int p_t^y(x)u_t(x|y)q(dy)}_{j_t(x)}.
$$

在 $p_t(x)>0$ 处令 $v_t=j_t/p_t$，贝叶斯公式把权重改写为端点后验：

$$
v_t(x)=\int u_t(x|y)\frac{p_t^y(x)}{p_t(x)}q(dy)
=\mathbb E[U\mid X_t=x,t].
$$

若用弱形式，先乘光滑紧支撑测试函数再分部积分，可避免直接对混合密度逐点求导。连续性方程本身不等于 ODE 适定性；空间局部 Lipschitz、时间连续可给局部唯一性，再加一致线性增长可阻止有限时间爆炸。

### 为什么未知的后验不妨碍训练
令 $H=(X_t,t)$，$a=v_\theta(H)$，$v=\mathbb E[U|H]$。假定平方可积。拆出条件均值并展开：

$$
\begin{aligned}
\mathbb E[\|a-U\|^2|H]&=\|a-v\|^2+\mathbb E[\|U-v\|^2|H]\\
&\quad+2(a-v)^\top\mathbb E[v-U|H].
\end{aligned}
$$

最后一项为零，因为 a 与 v 给定 H 后是常量。再平均得 $\mathcal L_{CFM}=\mathcal L_{FM}+\mathbb E\,\mathrm{tr}\,\mathrm{Cov}(U|H)$。当采样路径与参数无关、梯度有可积上界时，二者期望梯度相同。`,
      conclusion: '若把路径调度也作为待学习参数，方差项就可能依赖参数。即使固定路径，单样本梯度也不必相同；下一节可直接算出符号相反的两个值。',
    },
    {
      title: '手算 · 双峰后验与梯度噪声',
      basis: '教学复算 · 精读报告第 16 章，非论文实测',
      body: String.raw`### 1 · 一个位置对应两种解释
令 $Y=\pm1$ 各占一半，$\sigma_{\min}=1/4,\ t=2/3$。于是 $\kappa=3/4,\ \sigma_t=1/2$，两个条件高斯中心为 $\pm2/3$。正负分量的对数后验比为

$$
\ell(x)=\frac{(x+2/3)^2-(x-2/3)^2}{2(1/2)^2}=\frac{16x}{3}.
$$

在 $x_*=3\ln(3)/16\approx0.206$，赔率是 3:1，正分量概率 $p_+=3/4$。两个条件速度为 $u_\pm=\pm2-1.5x_*$，约为 1.691 与 −2.309。按先验等权得到 −0.309；按后验得到 $v=4p_+-2-1.5x_*\approx0.691$，方向都变了。

### 2 · 代回损失
预测写成 $a=v+e$。相对正、负标签分别差 $e-1$ 与 $e+3$：

$$
\tfrac34(e-1)^2+\tfrac14(e+3)^2=e^2+3.
$$

在 $e=0$，两个样本对预测值的斜率为 −2 和 6，均值为零而方差为 12。注意 3 是标签条件方差，不是网络还能消除的误差。`,
      plot: {
        axis: '位置 x', min: -1, max: 1, initial: 3 * Math.log(3) / 16,
        caption: '固定 t = 2/3。纵轴为速度；拖过原点，比较使用后验和误用先验后的方向。',
        labels: ['后验边缘速度', '先验等权速度'],
        values: x => [2 * Math.tanh(8 * x / 3) - 1.5 * x, -1.5 * x],
      },
      conclusion: '在原点两种速度恰好都为零，单测若只选原点就测不出权重错误。曲线画的是固定时刻不同位置的速度，不是粒子的运动轨迹。',
    },
    {
      title: '实现 · 批训练与等预算求解器',
      anchorId: 'flow__anchor_ode',
      basis: '原文式 (23)、§6 图 4 · 教学伪代码与数值检查',
      body: String.raw`### 从数据到一次更新
图像 Y 为 [B,C,H,W]，时间向量 t 为 [B]，计算路径时重排为 [B,1,1,1]。每个样本共享一个时间而不是每像素独立抽时间。网络输出与图像同形，先按样本汇总再对批次平均。

~~~python
t = uniform(B)
s = t[:, None, None, None]
z = randn_like(y)
x = (1 - kappa*s)*z + s*y
target = y - kappa*z
loss = mean(sum_flat((net(x, t) - target)**2))
~~~

### 从噪声到图像
推理重新抽噪声，不持有训练对。设 $h=1/N$，每步欧拉只算一次 v；显式中点先预测半步，再用半步位置的速度更新整步：

$$
k_1=v_\theta(x,t),\quad k_2=v_\theta(x+hk_1/2,t+h/2),\quad x'=x+hk_2.
$$

### 固定 4 NFE 的独立标量测试
取 $\dot x=x,\ x(0)=1$，真值 $e$。欧拉单步因子为 $1+h$，中点为 $1+h+h^2/2$，经典 RK4 再加 $h^3/6+h^4/24$。连乘到终点：`,
      table: {
        caption: '教学补算 · 同样 4 次场求值，非生成质量评测',
        columns: ['方法', '更新次数', '终值', '绝对误差'],
        rows: [['Euler', '4', '2.44141', '0.27688'], ['Midpoint', '2', '2.64063', '0.07766'], ['RK4', '1', '2.70833', '0.00995']],
      },
      conclusion: '固定随机起点、记录实际网络调用数、对每条轨迹与高精度参考解取差，再看中位数和尾部分位。高阶法依赖光滑性；这个例子的误差排序不能用来预测图像 FID 排序。',
    },
    {
      title: '实验 · 路径改变了哪些成本',
      basis: '论文报告值 · §6 表 1；精读报告表 11',
      body: String.raw`### 只对比 FM 内的路径选择
每格按 **扩散路径 → OT 条件路径** 排列。使用自适应 dopri5，绝对和相对容差均为 $10^{-5}$。FID 用 50,000 个生成样本。NLL 是负对数似然（bits/dim），FID 比较特征分布，平均 NFE 是函数求值次数，三者都越低越好。`,
      table: {
        caption: '图像生成 · 同一行内比较，不跨分辨率排名',
        columns: ['数据集', 'NLL ↓', 'FID ↓', '平均 NFE ↓'],
        rows: [['CIFAR-10', '3.10 → 2.99', '8.06 → 6.35', '183 → 142'], ['ImageNet 32²', '3.54 → 3.53', '6.37 → 5.02', '193 → 122'], ['ImageNet 64²', '3.33 → 3.31', '16.88 → 14.45', '187 → 138']],
      },
      conclusion: String.raw`### 读表补算
CIFAR-10 的 FID 降 1.71，即 $1.71/8.06=21.2\%$，NFE 降 $41/183=22.4\%$。ImageNet 32² 的 NLL 只降 0.01，但 NFE 降 $71/193=36.8\%$。64² 的 FID 降 2.43，相对降幅约 14.4%，反而小于 32² 的 21.2%。

求解器按局部误差调步，拒绝一步也会产生求值。相同容差不代表相同 NFE；NFE 更少也不直接等于墙钟时间同比缩短。与 SiT 对照时先反转时钟，再核对是否采用固定预算、相同主干与相同数据空间。`,
    },
    metrics,
  ],
};

export default study;
