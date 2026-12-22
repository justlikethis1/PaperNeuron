import { z } from 'zod';

// Avoid the JIT capability probe under the browser's no-eval CSP.
if (typeof window !== 'undefined') z.config({ jitless: true });

export const prompts = [
  ['问题与贡献', '已有方法在哪个输入条件下失败？新方法具体改变了什么？'],
  ['符号与假设', '列出双语术语、变量含义与单位、适用范围、独立性和边界条件；如适用，记录张量形状和时间方向。'],
  ['逐式推导', '标注原文公式号。每步说明所用定理、适用前提与省略的中间式。'],
  ['手算与反例', '代入一组小数值逐步复算；拿掉一个假设后哪一步失效？'],
  ['训练与推理', '记录方法流程、输入输出、实施或复现步骤；如涉及模型，分别记录训练、推理、稳定性和计算预算。'],
  ['实验与消融', '记录数据集、分辨率、样本数、指标方向与控制变量；算出绝对差和相对变化。'],
  ['局限与原文对照', '区分原文报告值、个人补算与待验证假设，附页码、图表号、链接与复现检查。'],
  ['跨论文关联', '比较两篇论文的假设、公式和实验证据，指出可迁移和不可迁移的条件。'],
] as const;

export const sectionPrompts = [...prompts,
  ['自定义专题', '围绕选定的专题或研究问题，整理原文证据、分步分析、可验证结论和未解决的问题。'],
] as const;

const kind = z.enum(sectionPrompts.map(([name]) => name));
const cell = z.string().trim().min(1).max(500);
const table = z.strictObject({
  caption: z.string().trim().min(1).max(300),
  columns: z.array(cell).min(2).max(16),
  rows: z.array(z.array(cell).min(2).max(16)).min(1).max(100),
}).refine(data => data.rows.every(row => row.length === data.columns.length), '每行的列数须与表头一致。');

export const sectionSchema = z.strictObject({
  kind,
  title: z.string().trim().min(1).max(120),
  basis: z.string().trim().min(1).max(300),
  quote: z.string().max(6000),
  body: z.string().trim().min(1).max(50000),
  conclusion: z.string().max(5000),
  assisted: z.boolean(),
  table: table.optional(),
});
export type Section = z.infer<typeof sectionSchema>;

const sectionFrames: Record<Section['kind'], readonly (readonly [string, string])[]> = {
  '问题与贡献': [
    ['研究问题与适用范围', '用自己的话定义问题、研究对象和评价目标，并定位原文依据。'],
    ['既有方法与具体缺口', '写明比较对象、失败条件及证据；区分作者主张和个人判断。'],
    ['贡献与证据对应', '逐项对应新定义、方法或结论与原文公式、图表、实验或论证。'],
    ['不适用情形与待验证项', '标出尚无证据支持的推广，不把摘要改写当作精读结论。'],
  ],
  '符号与假设': [
    ['术语与符号表', '逐项记录原文写法、中文解释、定义域、形状或单位，避免同符号异义。'],
    ['假设及其使用位置', '列出显式和隐含前提，并说明每项前提在哪个推理步骤中被使用。'],
    ['边界与约定', '核对初终条件、正负号、归一化、索引或时间方向；不适用项说明原因。'],
    ['量纲与一致性检查', '检查等式两侧的形状、单位、概率范围和符号约定。'],
  ],
  '逐式推导': [
    ['原文目标与前提', '定位原文公式号或命题；明确要证明什么、从哪些定义出发。'],
    ['符号、维度与定义域', '为每个量给出含义、范围和形状或单位。'],
    ['逐步变换与依据', '每次只做一个变换，写出中间式、使用的定理及适用前提。'],
    ['可复算数值检验', '选择小规模数值，列出代入、计算过程、结果和误差；标记为个人补算。'],
    ['边界、反例与未解问题', '检查极限、退化或违反假设的情况，说明哪一步不再成立。'],
  ],
  '手算与反例': [
    ['算例设定与来源', '区分原文算例与个人构造，列出全部参数及预期检查的问题。'],
    ['逐项代入与结果', '保留可复算中间值、单位、舍入和误差，不只给最终数字。'],
    ['去掉一个假设', '构造最小反例，指出结论改变及失效的具体步骤。'],
    ['可重复检查', '记录复算步骤或不自动执行的短代码，以及结果的适用边界。'],
  ],
  '训练与推理': [
    ['流程与输入输出', '记录方法执行顺序、输入输出、数据依赖和前置条件。'],
    ['逐步实现与代码对应', '用伪代码或步骤表对应原文；如有代码，记录版本、文件和行号。'],
    ['实施与求值协议', '区分训练、推理或其他实施阶段，记录参数、预算、随机性与停止条件。'],
    ['稳定性、成本与失败处理', '说明数值或操作风险、复杂度、复现障碍和异常情形。'],
  ],
  '实验与消融': [
    ['研究设计与数据', '记录数据来源、样本量、划分、预处理及纳入排除条件。'],
    ['基线与控制变量', '列出对照方法、共享条件、变动因素和公平比较的前提。'],
    ['原文结果与个人复算', '注明表号、指标方向、单位、方差或置信区间；单独计算绝对差和相对变化。'],
    ['消融、解释与局限', '区分相关性与因果证据，分析结果是否支持主张及尚未控制的因素。'],
  ],
  '局限与原文对照': [
    ['主张与证据清单', '逐项记录结论、原文页码或公式图表号，以及支持程度。'],
    ['作者承认的局限', '准确记录原文限制，不将个人推测归于作者。'],
    ['个人质疑与替代解释', '写出可检验的问题、反证条件和所需补充材料。'],
    ['复现清单与未解决项', '记录数据、代码、配置和结果的可获得性；未知内容明确标注待核对。'],
  ],
  '跨论文关联': [
    ['比较对象与原文位置', '明确两篇论文的版本与所比较的命题、方法或实验。'],
    ['共同点与关键差异', '对齐术语、假设、目标、输入输出及实验条件，避免仅凭名称关联。'],
    ['可迁移条件与反例', '说明一个结论迁移到另一个场景所需前提及不成立的情形。'],
    ['网络关系与后续验证', '记录引用、支持、反驳或共享方法等关系，给出证据和下一步验证。'],
  ],
  '自定义专题': [
    ['专题问题与范围', '在章节标题中命名你的专题，写明本节要回答的问题及不讨论的范围。'],
    ['原文材料与出处', '列出相关页码、引文、图表或资料版本，区分原始证据与转述。'],
    ['分步分析与替代解释', '展开论证、方法、计算或案例对照，明确每一步的依据与适用前提。'],
    ['结论、反证条件与待核对项', '给出证据能支持的结论、可能推翻它的材料，以及下一步验证。'],
  ],
};

export function appendSectionFrame(body: string, sectionKind: Section['kind']) {
  const headings = new Set(body.split(/\r?\n/).map(line => line.trim()));
  const missing = sectionFrames[sectionKind].filter(([title]) => !headings.has(`### ${title}`));
  return [body, ...missing.map(([title, hint]) => `### ${title}\n\n> 待核对：${hint}`)].filter(Boolean).join('\n\n');
}

export const modelInfo = z.strictObject({
  provider: z.enum(['local', 'openai']),
  model: z.string().regex(/^[a-zA-Z0-9._:/-]{1,96}$/),
});
export type ModelInfo = z.infer<typeof modelInfo>;
export const modelStatus = z.discriminatedUnion('enabled', [
  modelInfo.extend({ enabled: z.literal(true), misconfigured: z.literal(false).optional() }),
  z.strictObject({ enabled: z.literal(false), misconfigured: z.boolean() }),
]);
export const draftRequest = modelInfo.extend({
  consent: z.literal(true),
  kind,
  excerpt: z.string().trim().min(16).max(6000),
});
export const draftSchema = z.strictObject({
  title: z.string().trim().min(1).max(120),
  quote: z.string().trim().min(8).max(800),
  body: z.string().trim().min(1).max(12000),
  conclusion: z.string().trim().min(1).max(2000),
});
export type Draft = z.infer<typeof draftSchema>;

export function checkedDraft(raw: unknown, excerpt: string) {
  const draft = draftSchema.parse(raw);
  if (!excerpt.includes(draft.quote)) throw new Error('引文无法在选段中定位。');
  if (/https?:\/\/|]\s*\(|<\/?[a-z][\w-]*(?:\s+[^<>]*)?\/?>/i.test(`${draft.title}\n${draft.body}\n${draft.conclusion}`)) {
    throw new Error('草稿不得含外部链接或 HTML。');
  }
  return draft;
}

export function looksPrivate(text: string) {
  return /[\w.+-]+@[\w.-]+\.\w+|-----BEGIN [A-Z ]*PRIVATE KEY|(?:api[_-]?key|password|secret|token|密码|密钥)\s*[:=：]|bearer\s+\S+|sk-[\w-]{12,}|\b1[3-9]\d{9}\b/i.test(text);
}
