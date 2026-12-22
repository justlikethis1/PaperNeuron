import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { MathText } from './MathContent';
import { errorText } from './errors';
import { excerpt, studyLoader, type Chapter, type Plot, type Study } from './studies/library';
import './study.css';

export function useStudy(arxivId?: string) {
  const load = studyLoader(arxivId);
  const [study, setStudy] = useState<Study>();
  const [error, setError] = useState('');
  useEffect(() => {
    setStudy(undefined);
    setError('');
    if (!load) return;
    let current = true;
    load().then(book => {
      if (current) setStudy(book.default);
    }, issue => {
      if (current) setError(`精读章节加载失败，请刷新重试：${errorText(issue)}`);
    });
    return () => { current = false; };
  }, [load]);
  return { study, error, loading: Boolean(load && !study && !error) };
}

const number = (i: number) => String(i + 1).padStart(2, '0');
const readerFontScaleKey = 'paperneuron.reader-font-scale.v1';

function isReaderFontScale(value: number) {
  return Number.isInteger(value) && value >= 80 && value <= 150 && value % 10 === 0;
}

export function StudyCover({ study, index, onRead }: Pick<ReaderProps, 'study' | 'index' | 'onRead'>) {
  return <section className="study-cover" aria-label="逐篇精读">
    <strong>{study.question}</strong>
    <div>
      <button className="primary-button" onClick={() => onRead(index)}>{index ? `续读 ${number(index)} →` : '开始精读 →'}</button>
      <select aria-label="精读目录" value="" onChange={event => onRead(Number(event.target.value))}>
        <option disabled value="">{study.chapters.length} 节 · 跳转目录</option>
        {study.chapters.map((chapter, i) => <option key={i} value={i}>{number(i)} {chapter.title}</option>)}
      </select>
    </div>
  </section>;
}

const colors = ['#83eee3', '#ffc48e'];

function StudyPlot({ plot, position, onMove }: { plot: Plot; position: number; onMove: (x: number) => void }) {
  const { min, max, values, labels } = plot;
  const samples = Array.from({ length: 161 }, (_, i) => values(min + (max - min) * i / 160));
  const bottom = Math.min(0, ...samples.flat());
  const top = Math.max(0, ...samples.flat());
  const y = (v: number) => 146 - 128 * (v - bottom) / (top - bottom);
  const x = 42 + 300 * (position - min) / (max - min);
  const current = values(position);
  return <figure className="study-plot">
    <svg role="img" aria-label={plot.caption} viewBox="0 0 360 170">
      {[top, (bottom + top) / 2, bottom].map(v => <g key={v}>
        <text x="36" y={y(v) + 3} textAnchor="end">{v.toFixed(2)}</text>
        <path d={`M42 ${y(v)}h300`} stroke="#314960" />
      </g>)}
      <path d={`M42 18V146 M42 ${y(0)}h300`} stroke="#607d9b" />
      <text x="42" y="162">{min}</text><text x="342" y="162" textAnchor="end">{max}</text>
      <path d={`M${x} 18V146`} stroke="#a8bbdb" strokeDasharray="3 4" />
      {labels.map((label, k) => <g key={label}>
        <polyline points={samples.map((pair, i) => `${42 + 300 * i / 160},${y(pair[k])}`).join(' ')}
          fill="none" stroke={colors[k]} strokeWidth="1.8" strokeDasharray={k ? '5 3' : undefined} />
        <circle cx={x} cy={y(current[k])} r="3.5" fill={colors[k]} />
      </g>)}
    </svg>
    <label className="slider"><span>{plot.axis}<output>{position.toFixed(4)}</output></span>
      <input aria-label={plot.axis} type="range" min={min} max={max} step="any" value={position}
        onChange={event => onMove(event.target.valueAsNumber)} />
    </label>
    <div className="study-values">{labels.map((label, k) => <span key={label} style={{ color: colors[k] }}>
      {k ? '┄' : '━'} {label} <b>{current[k].toFixed(4)}</b>
    </span>)}</div>
    <figcaption>教学图 · {plot.caption}</figcaption>
  </figure>;
}

function StudyTable({ table }: { table: NonNullable<Chapter['table']> }) {
  const [metric, setMetric] = useState(0);
  const numeric = table.columns.flatMap((name, i) => i && table.rows.length > 1 && table.rows.every(row =>
    /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(row[i]) && Number.isFinite(Number(row[i]))) ? [{ name, i }] : []);
  const values = metric ? table.rows.map(row => Number(row[metric])) : [];
  const scale = Math.max(...values.map(Math.abs)) || 1;
  return <div className="study-table" tabIndex={0}>
    <table>
      <caption>{table.caption}</caption>
      <thead><tr>{table.columns.map((column, i) => <th key={i} scope="col">{column}</th>)}</tr></thead>
      <tbody>{table.rows.map(([label, ...cells], row) => <tr key={row}>
        <th scope="row">{label}</th>{cells.map((cell, i) => <td key={i}>{cell}</td>)}
      </tr>)}</tbody>
    </table>
    {numeric.length > 0 && <label>对比数值列
      <select value={metric} onChange={event => setMetric(Number(event.target.value))}>
        <option value="0">仅表格</option>
        {numeric.map(({ name, i }) => <option value={i} key={i}>{name}</option>)}
      </select>
    </label>}
    {metric > 0 && <figure className="study-bars">
      <figcaption>{table.columns[metric]} · 中线为零，按最大绝对值等比显示</figcaption>
      {values.map((value, i) => <div key={i}>
        <span>{table.rows[i][0]}</span>
        <span className="bar-track"><i style={{ left: `${50 + Math.min(0, value / scale) * 50}%`, width: `${Math.abs(value / scale) * 50}%` }} /></span>
        <span>{table.rows[i][metric]}</span>
      </div>)}
    </figure>}
  </div>;
}

type ReaderProps = {
  study: Study;
  index: number;
  onRead: (index: number) => void;
  onExcerpt: (text: string) => void;
  onBack: () => void;
  onIssue: (message: string) => void;
  formula?: { label: string; onLocate: () => void };
};

type ChapterPageProps = ReaderProps & {
  fontScale: number;
  onFontScale: (fontScale: number) => void;
};

type ReaderStyle = CSSProperties & { '--reader-scale': number };

function ChapterPage({ study, index, onRead, onExcerpt, onBack, formula, fontScale, onFontScale }: ChapterPageProps) {
  const chapter = study.chapters[index];
  const source = chapter.source ?? study.source;
  const [position, setPosition] = useState(chapter.plot?.initial);
  const last = index === study.chapters.length - 1;
  return <div className="prose-note">
    <div className="study-title-row">
      <div className="eyebrow">精读 / {number(index)} · {study.chapters.length}</div>
      <div className="study-font-controls" role="group" aria-label="阅读字号">
        <button className="flat-button" type="button" aria-label="缩小阅读字号" disabled={fontScale <= 80}
          onClick={() => onFontScale(fontScale - 10)}>A−</button>
        <button className="study-font-reset" type="button" aria-label={`恢复默认字号，当前 ${fontScale}%`}
          title="恢复默认字号" onClick={() => onFontScale(100)}>{fontScale}%</button>
        <button className="flat-button" type="button" aria-label="放大阅读字号" disabled={fontScale >= 150}
          onClick={() => onFontScale(fontScale + 10)}>A+</button>
      </div>
    </div>
    <h2>{chapter.title}</h2>
    {source ? <a className="study-source" href={source} target="_blank" rel="noreferrer">{chapter.basis} · 原论文 ↗</a>
      : <p className="study-source">{chapter.basis}</p>}
    {chapter.assisted && <p className="annotation">模型辅助整理 · 请核查原文</p>}
    {chapter.quote && <blockquote>{chapter.quote}</blockquote>}
    {formula && <div><button className="flat-button" onClick={formula.onLocate}>定位公式 · {formula.label}</button></div>}
    <MathText markdown={chapter.body} />
    {chapter.table && <StudyTable table={chapter.table} />}
    {chapter.plot && position !== undefined && <StudyPlot plot={chapter.plot} position={position} onMove={setPosition} />}
    <aside><MathText markdown={chapter.conclusion} /></aside>
    <div className="study-buttons">
      <button className="flat-button" onClick={() => onExcerpt(excerpt(study, chapter, position))}>摘录到笔记</button>
      <button className="primary-button" onClick={() => last ? onBack() : onRead(index + 1)}>
        {last ? '返回笔记' : '下一节 →'}
      </button>
    </div>
  </div>;
}

export function StudyReader(props: ReaderProps) {
  const { study, index, onRead, onBack, onIssue } = props;
  const activeChapter = useRef<HTMLButtonElement>(null);
  const page = useRef<HTMLElement>(null);
  const [chapterQuery, setChapterQuery] = useState('');
  const [fontScale, setFontScale] = useState(100);
  const storageWarning = useRef(false);
  const term = chapterQuery.trim().toLocaleLowerCase();
  const chapters = study.chapters.map((chapter, i) => ({ chapter, i }))
    .filter(({ chapter }) => !term || chapter.title.toLocaleLowerCase().includes(term));
  useEffect(() => {
    let saved: string | null;
    try {
      saved = window.localStorage.getItem(readerFontScaleKey);
    } catch (issue) {
      onIssue(`无法读取字号偏好，本次使用默认字号：${errorText(issue)}`);
      return;
    }
    if (saved === null) return;
    const parsed = Number(saved);
    if (isReaderFontScale(parsed)) {
      setFontScale(parsed);
      return;
    }
    try {
      window.localStorage.removeItem(readerFontScaleKey);
      onIssue('字号偏好无效，已恢复默认字号。');
    } catch (issue) {
      onIssue(`字号偏好无效且无法清除：${errorText(issue)}`);
    }
  }, [onIssue]);

  function changeFontScale(next: number) {
    const bounded = Math.max(80, Math.min(150, next));
    setFontScale(bounded);
    try {
      window.localStorage.setItem(readerFontScaleKey, String(bounded));
      storageWarning.current = false;
    } catch (issue) {
      if (!storageWarning.current) {
        onIssue(`字号已调整，但无法保存偏好：${errorText(issue)}`);
        storageWarning.current = true;
      }
    }
  }

  useLayoutEffect(() => {
    page.current?.scrollTo(0, 0);
    if (activeChapter.current?.getClientRects().length) {
      activeChapter.current.scrollIntoView({ block: 'nearest' });
    }
  }, [index]);

  function navigate(next: number) {
    if (next < 0 || next >= study.chapters.length) return;
    if (term && !chapters.some(item => item.i === next)) setChapterQuery('');
    onRead(next);
  }

  const style: ReaderStyle = { '--reader-scale': fontScale / 100 };
  return <div className="study-reader">
    <nav aria-label="章节导航">
      <div className="study-nav-actions">
        <button className="flat-button" onClick={onBack}>← 返回笔记</button>
        <select aria-label="当前章节" value={index} onChange={event => navigate(Number(event.target.value))}>
          {study.chapters.map((chapter, i) => <option key={i} value={i}>{number(i)} {chapter.title}</option>)}
        </select>
        <button className="flat-button" onClick={() => navigate(index - 1)} disabled={!index}
          aria-label="上一节" title="上一节 · 正文聚焦后按 ←">←</button>
        <button className="flat-button" onClick={() => navigate(index + 1)} disabled={index === study.chapters.length - 1}
          aria-label="下一节" title="下一节 · 正文聚焦后按 →">→</button>
      </div>
      {study.chapters.length > 8 && <input className="study-search" type="search" aria-label="搜索章节"
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape' && chapterQuery) {
            event.preventDefault();
            setChapterQuery('');
          } else if (event.key === 'Enter' && chapters.length) {
            event.preventDefault();
            onRead(chapters[0].i);
            page.current?.focus();
          }
        }}
        placeholder="查找章节标题" value={chapterQuery} onChange={event => setChapterQuery(event.currentTarget.value)} />}
      <div className="study-contents">
        {chapters.map(({ chapter, i }) => <button key={i} ref={index === i ? activeChapter : undefined}
          aria-current={index === i ? 'page' : undefined}
          onClick={() => onRead(i)}><span>{number(i)}</span>{chapter.title}</button>)}
        {!chapters.length && <p className="annotation" role="status">没有匹配的章节。</p>}
      </div>
    </nav>
    <section ref={page} tabIndex={0} className="study-page" aria-label={study.chapters[index].title} style={style}
      aria-keyshortcuts="ArrowLeft ArrowRight" onKeyDown={event => {
        if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey ||
            event.nativeEvent.isComposing || event.repeat || window.getSelection()?.isCollapsed === false) return;
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          navigate(index + (event.key === 'ArrowLeft' ? -1 : 1));
        }
      }}>
      <ChapterPage key={index} {...props} onRead={navigate} fontScale={fontScale} onFontScale={changeFontScale} />
    </section>
  </div>;
}
