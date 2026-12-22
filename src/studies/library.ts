export type Plot = {
  caption: string;
  axis: string;
  min: number;
  max: number;
  initial: number;
  labels: [string, string];
  values: (x: number) => [number, number];
};

export type Chapter = {
  title: string;
  source?: string;
  basis: string;
  body: string;
  quote?: string;
  assisted?: boolean;
  anchorId?: string;
  plot?: Plot;
  table?: { caption: string; columns: string[]; rows: string[][] };
  conclusion: string;
};

export type Study = {
  question: string;
  source: string;
  chapters: Chapter[];
};

const books = new Map<string, () => Promise<{ default: Study }>>([
  ['2210.02747', () => import('./flow.ts')],
  ['2401.08740', () => import('./sit.ts')],
  ['2505.13447', () => import('./mean.ts')],
  ['2403.13788', () => import('./depth.ts')],
  ['2409.18124', () => import('./lotus.ts')],
]);

export function studyLoader(arxivId?: string) {
  return arxivId ? books.get(arxivId.replace(/v\d+$/i, '')) : undefined;
}

export function excerpt(study: Study, chapter: Chapter, position = chapter.plot?.initial) {
  const { table, plot } = chapter;
  const source = chapter.source ?? study.source;
  const parts = [`## ${chapter.title}`, source ? `[${chapter.basis}](${source})` : chapter.basis];
  if (chapter.assisted) parts.push('模型辅助整理 · 请核查原文');
  if (chapter.quote) parts.push(chapter.quote.split('\n').map(line => `> ${line}`).join('\n'));
  parts.push(chapter.body);
  if (table) {
    parts.push(table.caption, ['```', table.columns.join(' · '), ...table.rows.map(row => row.join(' · ')), '```'].join('\n'));
  }
  if (plot && position !== undefined) {
    const values = plot.values(position);
    parts.push(`教学图 · ${plot.caption}`, `${plot.axis} = ${position.toFixed(4)}；` +
      plot.labels.map((label, i) => `${label} = ${values[i].toFixed(4)}`).join('；'));
  }
  parts.push(chapter.conclusion);
  return parts.join('\n\n');
}

export const metrics: Chapter = {
  title: '数学附录 · FID 与 KID',
  basis: '指标补算 · 精读报告 p.127–133；Heusel 等、Bińkowski 等',
  body: String.raw`### 在哪一层比较分布
先固定解码、裁剪、缩放、颜色范围和同一冻结的特征提取器。把真、假图像变成 $X\in\mathbb R^{m\times d},Y\in\mathbb R^{n\times d}$，一行一个样本。以下是特征统计，不在像素或生成潜空间中计算。

### FID：高斯近似下的平方运输代价
均值取列平均，中心化后用 $C_X=X_c^\top X_c/(m-1)$。任意耦合下展开平方距离，得到均值差平方加两协方差迹，再减两倍交叉协方差的迹。高斯情形允许写交叉项为 $C_X^{1/2}K C_Y^{1/2}$，其中 $K$ 的奇异值至多为 1。用奇异值分解把两个方向对齐，最大迹就是 $C_Y^{1/2}C_X^{1/2}$ 的奇异值之和。因此

$$
\mathrm{FID}=\|\mu_X-\mu_Y\|^2+\mathrm{tr}\left(C_X+C_Y-2(C_X^{1/2}C_Y C_X^{1/2})^{1/2}\right).
$$

一维下均值 0 和 1、标准差 2 和 3，得到 $1^2+(2-3)^2=2$，不能把方差差再平方。矩阵情形使用对称夹心矩阵和特征值分解，先检查非有限值与负特征值的量级，只为舍入产生的微小负值做修正。逐元素开根是错的。

### KID：为什么一次估计可以小于零
核均值之差的平方展开成两个组内期望减两倍组间期望。取 $k(x,y)=(1+x^\top y/d)^3$，去掉组内自配对，独立同分布抽样且各组至少两例时有无偏估计

$$
\frac{\sum_{i\ne j}k(X_i,X_j)}{m(m-1)}
+\frac{\sum_{i\ne j}k(Y_i,Y_j)}{n(n-1)}
-\frac{2\sum_{ij}k(X_i,Y_j)}{mn}.
$$

取两组独立抽样恰好都得到 $[0,1]$。两个组内均值均为 1，交叉均值为 $(1+1+1+8)/4=2.75$，结果为 $-3.5$。这不与总体平方非负矛盾；截为零反会改变期望。

### 反例与报告方式
等概率的 $\pm1$ 与取 $0,\pm\sqrt2$、概率分别为 $1/2,1/4,1/4$ 的分布，前三阶矩都是 $0,1,0$，四阶矩却为 1 和 2。总体 FID 与三次核 KID 都为零仍分不出它们。`,
  conclusion: '复核时记录特征网络版本、真实集统计、样本量、重复次数与波动。有限样本 FID 有偏；KID 分块时注明子集大小和是否乘了 1000。两者都不直接度量采样成本。参阅 [FID](https://arxiv.org/abs/1706.08500) 和 [KID](https://arxiv.org/abs/1801.01401)。',
};
