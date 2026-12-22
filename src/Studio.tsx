import { useEffect, useMemo, useRef, useState } from 'react';
import type { Neuron3DNode } from './model';
import { useDraftStatus } from './Dialogs';
import { errorText } from './errors';
import { MathText } from './MathContent';
import { appendSectionFrame, checkedDraft, draftRequest, looksPrivate, modelInfo, modelStatus, prompts, sectionPrompts, sectionSchema,
  type Draft, type ModelInfo, type Section } from './research';
import { forgetSource, onSourceRemoved, readSource, writeSource } from './source-store';

type Props = {
  node: Neuron3DNode;
  onSave: (node: Neuron3DNode) => Promise<void>;
  onDirty: (dirty: boolean) => void;
  onIssue: (message: string) => void;
};

function Assistant({ kind, text, onUse }: { kind: Section['kind']; text: string; onUse: (draft: Draft) => void }) {
  const [config, setConfig] = useState<ModelInfo>();
  const [status, setStatus] = useState('正在读取本机配置…');
  const [approved, setApproved] = useState(false);
  const [draft, setDraft] = useState<Draft>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController>();
  useEffect(() => {
    const controller = new AbortController();
    async function check() {
      try {
        const response = await fetch('/api/model', {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]), cache: 'no-store',
        });
        if (!response.ok) throw new Error('本机模型服务不可用。');
        const info = modelStatus.parse(await response.json());
        if (!info.enabled) {
          setStatus(info.misconfigured ? '模型配置不完整，请检查服务端环境变量。' : '模型已关闭。仍可手动精读；可在服务端启用本机模型或 OpenAI。');
          return;
        }
        setConfig(modelInfo.parse({ provider: info.provider, model: info.model }));
      } catch (issue) {
        if (!controller.signal.aborted) setStatus(`无法读取模型配置：${errorText(issue)}`);
      }
    }
    void check();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    setApproved(false);
    setBusy(false);
    setDraft(undefined);
    setError('');
    return () => request.current?.abort();
  }, [kind, text]);

  async function generate() {
    const value = draftRequest.safeParse({ ...config, kind, consent: approved, excerpt: text });
    if (!value.success || looksPrivate(text)) { setError('请核对选段、脱敏并确认发送。'); return; }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); setApproved(false); setError(''); setDraft(undefined);
    try {
      const response = await fetch('/api/draft', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-PaperNeuron': '1' },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(95000)]), body: JSON.stringify(value.data),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `请求失败：HTTP ${response.status}`);
      if (!controller.signal.aborted) setDraft(checkedDraft(result, text));
    } catch (issue) {
      if (!controller.signal.aborted) setError(errorText(issue));
    } finally { if (!controller.signal.aborted) setBusy(false); }
  }

  if (!config) return <p className="annotation">{status}</p>;
  return <div className="assistant-box">
    <strong>{config.provider === 'local' ? '本机 Ollama' : '外部服务 OpenAI'} · {config.model}</strong>
    <p>仅发送下方选段和「{kind}」任务，不附原文件、标题、图谱或其他笔记。
      {config.provider === 'openai' && '内容将离开本机，服务商可能留存请求。请勿发送私密或未授权资料。'}</p>
    <pre>{text.trim() || '先在「原文选段」填写 16–6000 字。'}</pre>
    {looksPrivate(text) && <p role="alert" className="form-error">疑似含敏感信息，请手动脱敏后再试。</p>}
    <label><input type="checkbox" checked={approved} disabled={busy} onChange={event => setApproved(event.target.checked)} />
      已核对上方内容，同意本次发送</label>
    <button className="flat-button" type="button" disabled={!approved || busy || text.trim().length < 16 || looksPrivate(text)}
      onClick={() => void generate()}>{busy ? '整理中…' : '生成本节草稿'}</button>
    {error && <p className="form-error" role="alert">{error}</p>}
    {draft && <div className="draft-preview">
      <strong>待审核 · {draft.title}</strong>
      <blockquote>{draft.quote}</blockquote><pre>{draft.body}</pre><p>{draft.conclusion}</p>
      <button type="button" className="flat-button" onClick={() => onUse(draft)}>采用草稿到编辑区</button>
    </div>}
  </div>;
}

function SectionEditor({ initial, pages, sections, save, remove, onDirty }: {
  initial?: Section; pages: string[]; sections: Section[]; save: (next: Section, place: number) => Promise<void>;
  remove?: () => void;
  onDirty: Props['onDirty'];
}) {
  const missing = prompts.filter(([name]) => !sections.some(section => section.kind === name));
  const initialKind = initial?.kind ?? missing[0]?.[0] ?? prompts[0][0];
  const [kind, setKind] = useState<Section['kind']>(initialKind);
  const [title, setTitle] = useState(initial?.title ?? '');
  const [basis, setBasis] = useState(initial?.basis ?? '');
  const [quote, setQuote] = useState(initial?.quote ?? '');
  const [body, setBody] = useState(initial?.body ?? '');
  const [conclusion, setConclusion] = useState(initial?.conclusion ?? '');
  const [assisted, setAssisted] = useState(initial?.assisted ?? false);
  const [caption, setCaption] = useState(initial?.table?.caption ?? '');
  const initialTable = useMemo(() => initial?.table ?
    [initial.table.columns, ...initial.table.rows].map(row => row.join(' | ')).join('\n') : '', [initial]);
  const [tableText, setTableText] = useState(initialTable);
  const dirty = kind !== initialKind || title !== (initial?.title ?? '') || basis !== (initial?.basis ?? '') ||
    quote !== (initial?.quote ?? '') || body !== (initial?.body ?? '') || conclusion !== (initial?.conclusion ?? '') ||
    assisted !== (initial?.assisted ?? false) || caption !== (initial?.table?.caption ?? '') || tableText !== initialTable;
  useDraftStatus(onDirty, dirty);
  const [error, setError] = useState('');
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const matches = useMemo(() => {
    const term = search.trim().toLowerCase();
    return term ? pages.flatMap((text, i) => {
      const offset = text.toLowerCase().indexOf(term);
      return offset < 0 ? [] : [{ page: i, offset }];
    }) : [];
  }, [pages, search]);
  const [assistant, setAssistant] = useState(false);
  const source = useRef<HTMLTextAreaElement>(null);
  const hint = sectionPrompts.find(([name]) => name === kind)![1];

  function findNext() {
    const match = matches.find(item => item.page > page) ?? matches[0];
    if (!match) return;
    setPage(match.page);
    requestAnimationFrame(() => {
      source.current?.focus();
      source.current?.setSelectionRange(match.offset, match.offset + search.trim().length);
    });
  }

  function copy() {
    const input = source.current!;
    const text = input.value.slice(input.selectionStart, input.selectionEnd).trim();
    if (!text || text.length > 6000) { setError('请在原文框中选中 1–6000 字。'); return; }
    if (quote && !window.confirm('用选中文字替换当前引文和页码？')) return;
    setQuote(text); setBasis(`PDF p.${page + 1}`); setError('');
  }

  async function submit(place: number) {
    const [columns, ...rows] = tableText.trim().split('\n').map(row => row.split('|').map(value => value.trim()));
    const next = sectionSchema.safeParse({ kind, title: title || kind, basis, quote, body, conclusion, assisted,
      ...(caption.trim() || tableText.trim() ? { table: { caption, columns, rows } } : {}) });
    if (!next.success) {
      setError(!basis.trim() || !body.trim() ? '请填写出处与精读正文。' : '请检查标题、字数与表格：需图表题、至少两列、一行数据，行列数一致。');
      return;
    }
    try { await save(next.data, place); } catch (issue) { setError(errorText(issue)); }
  }

  return <form className="section-editor" onSubmit={event => { event.preventDefault(); submit(0); }}>
    <div className="source-pane">
      {pages.length > 0 && <>
        <div className="paper-tools">
          <input type="search" aria-label="搜索本机 PDF" placeholder="在全文中查找术语或表号" maxLength={120}
            value={search} onChange={e => setSearch(e.target.value)} onKeyDown={e => {
              if (e.key === 'Enter') { e.preventDefault(); findNext(); }
            }} />
          <button type="button" className="flat-button" disabled={!matches.length} onClick={findNext}>
            下一匹配页 · {matches.length} 页
          </button>
        </div>
        <label>PDF 原文 · {pages.length} 页<select value={page} onChange={event => setPage(Number(event.target.value))}>
          {pages.map((text, i) => <option key={i} value={i}>p.{i + 1} · {text.slice(0, 36)}</option>)}
        </select></label>
        <textarea key={page} ref={source} rows={10} readOnly aria-label="本机原文" value={pages[page]}
          placeholder="本页未提取到文字，可能是扫描图。" />
        <button type="button" className="flat-button" onClick={copy}>选中文字作为引文</button>
        <p className="annotation">提取可能打乱分栏、公式与页码，请对照原件核查。</p>
      </>}
      <label>出处 / 页码 / 公式号<input value={basis} maxLength={300} onChange={e => setBasis(e.target.value)}
        placeholder="例如 §3 式 (5)；或个人补算" /></label>
      <label>原文选段（可选）<textarea value={quote} maxLength={6000} rows={5} onChange={e => setQuote(e.target.value)}
        placeholder="仅粘贴需要引用或分析的片段" /></label>
      <button type="button" className="flat-button" aria-expanded={assistant}
        onClick={() => setAssistant(!assistant)}>{assistant ? '关闭模型辅助' : '可选模型辅助 · 检查配置'}</button>
      {assistant && <Assistant kind={kind} text={quote} onUse={draft => {
        if ((title || body || conclusion) && !window.confirm('用草稿替换标题、正文和结论？')) return;
        setTitle(draft.title); setQuote(draft.quote); setBody(draft.body); setConclusion(draft.conclusion);
        setAssisted(true); setAssistant(false);
      }} />}
    </div>
    <div className="editor-pane">
      <p className="annotation">已覆盖 {prompts.length - missing.length} / {prompts.length} 类
        {missing.length ? ` · 待补充：${missing.map(([name]) => name).join('、')}` : ' · 可继续细分章节'}</p>
      <label>章节类型<select value={kind} onChange={e => {
        const prompt = sectionPrompts.find(([label]) => label === e.target.value);
        if (prompt) setKind(prompt[0]);
      }}>{sectionPrompts.map(([label]) => <option key={label}>{label}</option>)}</select></label>
      <p className="annotation">{hint}</p>
      <label>章节标题<input value={title} maxLength={120} placeholder={kind} onChange={e => setTitle(e.target.value)} /></label>
      <button type="button" className="flat-button" onClick={() => {
        const next = appendSectionFrame(body, kind);
        if (next.length > 50000) { setError('追加框架后超过 50000 字，请先精简正文或另建一节。'); return; }
        setBody(next);
      }}>补齐分步精读框架 · 保留已有正文</button>
      <p className="annotation">框架只补充待核对问题，不生成论文结论。可修改标题，自由拆分每个公式、实验或论证。</p>
      <label>精读正文 · Markdown / LaTeX<textarea className="note-editor" value={body} rows={10} maxLength={50000}
        placeholder={'### 定义与前提\n\n$$\n公式\n$$\n\n解释变换依据、数值检查和失败情形。'} onChange={e => setBody(e.target.value)} /></label>
      {assisted && <p className="annotation">模型辅助整理 · 保存后仍会标注，请核查数学推导和证据。</p>}
      <details open={Boolean(initial?.table)}>
        <summary>添加结构化表格</summary>
        <label>表题与实验条件<input value={caption} maxLength={300} onChange={e => setCaption(e.target.value)} /></label>
        <label>首行表头，每行用 | 分列<textarea rows={4} value={tableText} onChange={e => setTableText(e.target.value)}
          placeholder={'方法 | 预算 | 误差 ↓\n基线 | 4 NFE | 0.12'} /></label>
      </details>
      <label>结论、局限与复现检查<textarea value={conclusion} maxLength={5000} rows={3} onChange={e => setConclusion(e.target.value)} /></label>
      <details><summary>正文排版预览</summary><div className="prose-note note-preview"><MathText markdown={body} /></div></details>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="paper-tools">
        <button type="submit" className="primary-button">保存章节</button>
        {initial && <>
          <button type="button" className="flat-button" onClick={() => submit(-1)}>保存并上移</button>
          <button type="button" className="flat-button" onClick={() => submit(1)}>保存并下移</button>
          <button type="button" className="flat-button" onClick={remove}>删除章节</button>
        </>}
      </div>
    </div>
  </form>;
}

export default function Studio({ node, onSave, onDirty, onIssue }: Props) {
  const sections = node.sections ?? [];
  const [index, setIndex] = useState(sections.length);
  const [pages, setPages] = useState<string[]>([]);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const controller = useRef(new AbortController());
  useEffect(() => {
    const task = new AbortController();
    controller.current = task;
    if (node.pdfId) {
      setBusy(true);
      let removed = false;
      const unsubscribe = onSourceRemoved(node.pdfId, () => {
        removed = true;
        setPages([]);
        setStatus('本机原文已清除，请重新关联 PDF。');
      });
      void readSource(node.pdfId).then(value => {
        if (!removed) setPages(value);
      }, issue => setStatus(errorText(issue))).finally(() => setBusy(false));
      return () => { unsubscribe(); task.abort(); };
    }
    return () => task.abort();
  }, [node.pdfId]);

  async function attach(file: File) {
    setBusy(true);
    let id: string | undefined;
    try {
      const { extractPdf } = await import('./pdf');
      const parsed = await extractPdf(file, setStatus, controller.current.signal);
      id = await writeSource(parsed);
      controller.current.signal.throwIfAborted();
      await onSave({ ...node, pdfId: id });
    } catch (issue) {
      const message = errorText(issue);
      if (id) {
        try { await forgetSource(id); }
        catch (problem) {
          setStatus(`${message}；本地原文清理失败：${errorText(problem)}`);
          return;
        }
      }
      setStatus(message);
    } finally { setBusy(false); }
  }

  function update(next?: Section, offset = 0) {
    const list = [...sections];
    list.splice(index, 1);
    if (next) list.splice(Math.max(0, index + offset), 0, next);

    let { studyChapter } = node;
    if (studyChapter !== undefined) {
      if (studyChapter >= sections.length) {
        // Built-in chapters follow all personal chapters.
        studyChapter += list.length - sections.length;
      } else {
        const current = studyChapter === index ? next : sections[studyChapter];
        if (current) studyChapter = list.indexOf(current);
        else studyChapter = list.length ? Math.min(index, list.length - 1) : undefined;
      }
    }
    return onSave({ ...node, sections: list, studyChapter });
  }

  return <div className="studio">
    <div className="paper-tools">
      <label>我的章节<select value={index} disabled={busy} onChange={e => {
        if (window.confirm('切换章节会放弃当前未保存的编辑，继续？')) setIndex(Number(e.target.value));
      }}>
        <option value={sections.length}>＋ 新建章节</option>
        {sections.map((section, i) => <option value={i} key={i}>{i + 1} · {section.title}</option>)}
      </select></label>
      {pages.length ? <button className="flat-button" disabled={busy} onClick={async () => {
        if (!node.pdfId || !window.confirm('清除本机原文并关闭编辑器？笔记引文保留，未保存的编辑将丢失。')) return;
        setBusy(true);
        try { await onSave({ ...node, pdfId: undefined }); }
        catch (issue) { setBusy(false); setStatus(errorText(issue)); return; }
        try { await forgetSource(node.pdfId); }
        catch (issue) { onIssue(`已取消关联，但原文清理失败：${errorText(issue)}。请在本地备份中清理缓存。`); }
      }}>清除本机原文</button> : <label>关联本地 PDF（保存后关闭编辑器）
        <input type="file" accept=".pdf" disabled={busy} onChange={e => {
          const file = e.target.files?.[0];
          if (file && window.confirm('关联并关闭编辑器？当前未保存的章节编辑将丢失。')) void attach(file);
        }} /></label>}
    </div>
    {status && <p className="annotation" role="status">{status}</p>}
    <fieldset disabled={busy}>
      <SectionEditor key={index} pages={pages} sections={sections} initial={sections[index]} save={update} onDirty={onDirty} remove={async () => {
        if (!window.confirm('删除该精读章节？已另存的笔记与公式不受影响。')) return;
        try { await update(); }
        catch (issue) { setStatus(errorText(issue)); }
      }} />
    </fieldset>
  </div>;
}
