import { metrics, type Study } from './library.ts';

const study: Study = {
  source: 'https://arxiv.org/html/2505.13447v1',
  question: '如果轨迹会弯，一次网络求值能否直接给出整段位移？',
  chapters: [
    {
      title: '问题与符号 · 一步不等于大步欧拉',
      basis: '原文 §3–4.1 式 (3)、(12) · 精读报告 p.114–118',
      body: String.raw`### 给网络换一个问题
Flow Matching 预测经过当前点的切向量。把求解器硬改成一步，相当于用终点切线代替整段曲线。MeanFlow 让网络多接收一个时间 r，直接预测从 r 到 t 的平均速度（average velocity），不要求真实速度恒定。

时钟为 **0 数据 → 1 噪声**。给定 $z_t\in\mathbb R^d$，假设 $\dot z_\tau=v(z_\tau,\tau)$ 在区间上有唯一可回溯解。瞬时场 v 取一个时间，平均场 u 取两个，输出形状都与状态相同。

$$
u(z_t,r,t)=\frac{1}{t-r}\int_r^t v(z_\tau,\tau)\,d\tau
=\frac{z_t-z_r}{t-r},\qquad 0\le r<t\le1.
$$

积分沿穿过 $z_t$ 的同一条 ODE 轨迹，不能固定空间点对时间做平均，也不是把小批量中的速度求均值。重排得到反向更新 $z_r=z_t-(t-r)u$；令 r=0、t=1，就有 $z_0=\epsilon-u(\epsilon,0,1)$。

### 误差怎么看
若给定准确终点，网络在该区间的速度误差为 $\delta$，则回推位置误差恰为 $-(t-r)\delta$。这消除了对已知平均场做数值求积的需要，却没有消除学习误差。`,
      table: {
        caption: '哪些对象可以直接取得',
        columns: ['量', '时间条件', '来源'],
        rows: [['样本速度 ε − x', '给定两端', '训练直接可算'], ['边缘 v', 't', '对样本速度取后验平均'], ['区间 u', 'r, t', '沿边缘轨迹积分，训练时未知']],
      },
      conclusion: '把直线训练对的端点差直接当作任意区间的平均边缘速度，会把条件路径和生成路径混为一谈。核心难题是在没有轨迹积分标签的情况下学习 u。',
    },
    {
      title: '证明 · 恒等式、逆向积分与边界',
      anchorId: 'mean__anchor_identity',
      basis: '原文式 (4)–(8)、附录 B.3 · 补充必要的边界检查',
      body: String.raw`### 1 · 先乘回长度
令 $F(t)=(t-r)u(z_t,r,t)$，固定 r。若 v 沿轨迹连续，微积分基本定理给出 $F'(t)=v(z_t,t)$。另一方面乘积法则给出

$$
F'(t)=u(z_t,r,t)+(t-r)\frac{d}{dt}u(z_t,r,t).
$$

假定 u 沿轨迹可微。按输入 $(z,r,t)$ 展开链式法则，$dz_t/dt=v$、$dr/dt=0$：

$$
\frac{du}{dt}=J_z u\,v+0\cdot\partial_r u+\partial_t u,
\qquad u=v-(t-r)(J_z u\,v+\partial_t u).
$$

### 2 · 为什么不能同时移动下限
若改用 $r(t)$，Leibniz 法则在右侧产生 $-v(z_r,r)r'(t)$，左侧的长度导数也变成 $1-r'(t)$。移动下限却照搬原目标，左右两边不再是同一次求导。

### 3 · 从微分式走回定义
把恒等式重新组合为 $F'=v$，从 $r+\eta$ 积到 t，令 $\eta\downarrow0$。若对角附近 u 有界，则 $\eta u(z_{r+\eta},r,r+\eta)\to0$，积分常数消失。再除以 $t-r$ 恢复平均速度定义。由连续性，对角延拓为 $u(z_t,t,t)=v(z_t,t)$。

### 反例
取 $v=0$，$u=C/(t-r)$。当 $t>r$ 它满足微分式，但位移恒为 C，与静止轨迹矛盾。问题出在对角不有限，不能把下端边界丢掉。`,
      conclusion: '训练时要直接处理 r=t 的样本：这时目标退化为瞬时速度，不能计算一个 0/0 的数值积分商。',
    },
    {
      title: '手算 · 割线、切线与 JVP 自检',
      anchorId: 'mean__anchor_jvp',
      basis: '教学复算 · 精读报告第 22 章与附录 C4',
      body: String.raw`### 在抛物线上走回去
取 $z_\tau=\tau^2,\ r=1/4,\ t=3/4$。位置为 $z_r=1/16,\ z_t=9/16$。因平方差分解，割线斜率 $u=(t^2-r^2)/(t-r)=t+r=1$，切线斜率 $v=2t=3/2$。固定 r 有 $du/dt=1$，代回 $v-(t-r)du/dt=1$。

$$
\begin{aligned}
\hat z_r^\mathrm{avg}&=9/16-(1/2)\cdot1=1/16,\\
\hat z_r^\mathrm{Euler}&=9/16-(1/2)\cdot(3/2)=-3/16.
\end{aligned}
$$

两结果之差为 $(t-r)^2$。把区间缩半，欧拉单步误差变成四分之一。

### 独立检查自动微分接口
另设标量测试函数 $g(z,r,t)=z^2+3r+4t$，不是上面的真实平均场。在 $z=2,v=3$，梯度为 $(4,3,4)$，与 $(3,0,1)$ 内积得 16。只动 t 得 4，同时移动 r 得 19。可用中心差分核验：

$$
\frac{g(z+hv,r,t+h)-g(z-hv,r,t-h)}{2h}=2zv+4.
$$

这里 v 固定在基点；用双精度、多组 h，避开对角与时间边界。`,
      plot: {
        axis: '上限 t', min: 0.25, max: 1, initial: 0.75,
        caption: '固定 r = 1/4。纵轴是回推到 r 的位置，不是速度。左端使用连续极限。',
        labels: ['平均场回推', '欧拉回推'],
        values: t => [t * t - (t - 0.25) * (t + 0.25), t * t - (t - 0.25) * 2 * t],
      },
      conclusion: '仅在 r=t 测试时两种更新总是一致，无法发现符号或切向量错误。真正有效的检查要包含非零区间和空间依赖。',
    },
    {
      title: '实现 · 时间对、JVP 与停止梯度',
      anchorId: 'mean__anchor_jvp',
      basis: '原文算法 1–2、式 (9)–(12) · 基础版教学伪代码',
      body: String.raw`### 为什么训练可以只采一对端点
独立采数据 x 与高斯噪声 $\epsilon$，令 $z=(1-t)x+t\epsilon$，样本切向量 $V=\epsilon-x$。固定当前网络与 $(z,r,t)$，下式对 V 是仿射的：

$$
T(V)=[I-(t-r)J_z u_\theta]V-(t-r)\partial_t u_\theta.
$$

若 r 的抽样给定 t 不再泄漏端点信息，则 $\mathbb E[T(V)|z,r,t]=T(v)$。这解释了为什么同一个 V 既用作首项又用作方向。停止梯度（stop-gradient）把该步的目标当常量，不是说它与网络参数永远无关。

### 批维与时间编码
ImageNet 256² 经 VAE 得 [B,4,32,32]。B/4 用 4×4 patch，共 64 个 token，每个含 64 个输入数。时间对各为 [B]，嵌入后注入主干；与状态相乘前要扩为 [B,1,1,1]。

~~~python
r, t = sort_pair(draw_times(B), draw_times(B))
r = where(diagonal_mask, t, r)
h = expand(t - r)
V = eps - data
z = data + expand(t)*V
u, du = jvp(net, (z, r, t), (V, zeros_like(r), ones_like(t)))
target = stop_gradient(V - h*du)
e2 = sum_flat((u - target)**2)
loss = mean(stop_gradient((e2 + c)**(-p))*e2)
~~~

取 $c>0$ 稳定小残差。自适应权重也要停止梯度，否则 $p=1$ 时实际微分的是 $e^2/(e^2+c)$，大误差区梯度会额外衰减。基础平方损失可取 p=0。`,
      conclusion: 'JVP 直接产生与输出同形的方向导数，不需要存 d×d 矩阵。若内部用 (t,t−r) 编码，固定 r 时二者都以 1 变化；最好对外部 (z,r,t) 接口求导，让链式法则穿过重参数化。',
    },
    {
      title: '扩展 · 把 CFG 写进训练目标',
      basis: '原文 §4.2 式 (13)–(18) · 条件场与无条件对角场',
      body: String.raw`### 引导改变的是要积分的场
常规无分类器引导（classifier-free guidance）在采样时组合条件与无条件预测。若每个分支都跑一次网络，单步也要两次求值。这里先定义真实引导场

$$
v^g_c=\omega v_c+(1-\omega)v,\qquad
v=\mathbb E[v_c|z,t].
$$

对当前状态下的类别分布再平均，$\mathbb E[v^g_c|z,t]=v$。借用对角边界，把无条件项写为 $u^g(z,t,t)$。注意对角处没有有限区间的积分歧义。

### 训练时的替代
用带条件丢弃训练的无条件对角预测构造 $\tilde V$，再用它同时替换瞬时项与 JVP 的空间方向：

$$
\begin{aligned}
\tilde V&=\omega V+(1-\omega)u_\theta^g(z,t,t,\varnothing),\\
T_g&=\tilde V-(t-r)(J_z u_\theta^g\,\tilde V+\partial_t u_\theta^g).
\end{aligned}
$$

取 $\omega=1$，应退化为基础目标。若样本速度是 2，无条件对角预测是 0.5，$\omega=3$，则 $\tilde V=5$，不是 3.5；大于 1 的引导是外推，不是凸组合。

### 附录式 (20) · 混合系数
若再引入条件对角场，替代项为 $\omega V+\kappa u^g_{\theta,c}+(1-\omega-\kappa)u^g_{\theta,\varnothing}$，两个网络输出都在 $(z,t,t)$。理想固定点处，条件对角场正是待求的引导速度，把它移到左边再除以 $1-\kappa$，得到有效强度 $\omega'=\omega/(1-\kappa)$。例如固定有效强度 2，取 $\kappa=0.25$ 时应把 $\omega$ 改成 1.5，而不是仍设为 2。表 1(f) 取 $\kappa=0$。

### 为什么不能直接混合两条长割线
不同的速度场通常走过不同位置。先混合速度再沿新轨迹积分，和分别积分两条旧轨迹再加权并不交换。这里只在对角使用无条件场，有限区间由受引导的网络学习。`,
      conclusion: '推理用已学习的条件平均场一次回推，不再额外请求无条件分支。1-NFE 只计采样主干，训练的额外对角求值、JVP 和 VAE 解码仍有成本。',
    },
    {
      title: '实验 · 错一个切向量会怎样',
      basis: '论文报告值 · §5.1 表 1(a–f)；精读报告表 15',
      body: String.raw`### 固定实验协议
ImageNet 256²，B/4 从零训练 80 轮，1-NFE，FID-50K 越低越好。表 1(b) 在相同输入顺序 $(z,r,t)$ 下改变切向量。最后一列是相对正确方向的 FID 绝对增量。`,
      table: {
        caption: 'JVP 消融 · 不要把 t 和 r 的位置互换',
        columns: ['方向', '实际动作', 'FID ↓', '增量'],
        rows: [['(v,0,1)', '沿轨迹移动上限', '61.06', '0'], ['(v,0,0)', '漏显式时间', '268.06', '+207.00'], ['(v,1,0)', '只移动下限与状态', '329.22', '+268.16'], ['(v,1,1)', '固定区间长度', '137.96', '+76.90']],
      },
      conclusion: String.raw`### 拆开其他因素
非对角比例为 0%、25%、50%、100% 时分别为 328.91、61.06、63.14、67.32。全对角只学到局部速度，完全丢掉对角监督也不是本组最优。这里说明的是 **一步** 生成，不能推出普通 FM 多步采样也很差。

表 1(d) 均匀采样为 65.90，logit-normal 参数 (−0.4,1.0) 为 61.06，相差 4.84。表 1(e) 从 p=0 到 1 降 18.69；表 1(f) 引导强度从 1 到 3 降到 15.53，再到 5 反升至 20.75。各消融分别以基准配置为参照，收益不能相加。最终 XL/2 一步 FID 3.43 不属于上面的短训练对照。`,
    },
    metrics,
  ],
};

export default study;
