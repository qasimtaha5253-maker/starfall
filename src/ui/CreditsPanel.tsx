import { useEffect, useState, type ReactNode } from 'react';
import { useStore } from '../state/store';

/** Inline markdown: links ([t](u), <u>), **bold**, `code`. Text is never injected as HTML. */
function inline(text: string, key = 0): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\[([^\]]+)\]\((https?:[^)\s]+)\)|<(https?:[^>\s]+)>|\*\*([^*]+)\*\*|`([^`]+)`/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = key;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] && m[2]) {
      out.push(
        <a key={k++} href={m[2]} target="_blank" rel="noreferrer">
          {m[1]}
        </a>,
      );
    } else if (m[3]) {
      out.push(
        <a key={k++} href={m[3]} target="_blank" rel="noreferrer">
          {m[3].replace(/^https?:\/\//, '')}
        </a>,
      );
    } else if (m[4]) out.push(<strong key={k++}>{m[4]}</strong>);
    else if (m[5]) out.push(<code key={k++}>{m[5]}</code>);
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Minimal renderer for CREDITS.md: headings, paragraphs and pipe tables. */
export function renderCredits(md: string): ReactNode[] {
  const blocks: ReactNode[] = [];
  const lines = md.split(/\r?\n/);
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^#{1,3} /.test(line)) {
      const level = line.indexOf(' ');
      const text = line.slice(level + 1);
      blocks.push(level === 1 ? <h2 key={key++}>{text}</h2> : <h3 key={key++}>{text}</h3>);
      i++;
    } else if (line.startsWith('|')) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].startsWith('|')) {
        const cells = lines[i]
          .replace(/^\||\|$/g, '')
          .split('|')
          .map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells);
        i++;
      }
      const [head, ...body] = rows;
      blocks.push(
        <table key={key++}>
          <thead>
            <tr>
              {head.map((h, j) => (
                <th key={j}>{inline(h)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.map((r, j) => (
              <tr key={j}>
                {r.map((c, n) => (
                  <td key={n}>{inline(c)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>,
      );
    } else if (line.trim()) {
      const para: string[] = [];
      while (i < lines.length && lines[i].trim() && !lines[i].startsWith('|') && !/^#{1,3} /.test(lines[i]))
        para.push(lines[i++]);
      blocks.push(<p key={key++}>{inline(para.join(' '))}</p>);
    } else i++;
  }
  return blocks;
}

/** In-app credits: every data source and licence (from /data/CREDITS.md). */
export function CreditsPanel() {
  const open = useStore((s) => s.creditsOpen);
  const [md, setMd] = useState<string | null>(null);
  useEffect(() => {
    if (!open || md) return;
    fetch(`${import.meta.env.BASE_URL}data/CREDITS.md`)
      .then((r) => (r.ok ? r.text() : Promise.reject(r.status)))
      .then(setMd)
      .catch(() => setMd('# Credits\n\nCredits could not be loaded.'));
  }, [open, md]);
  if (!open) return null;
  const close = () => useStore.getState().setCreditsOpen(false);
  return (
    <div className="modal-backdrop" onClick={close}>
      <div
        className="credits glass"
        role="dialog"
        aria-modal="true"
        aria-label="Credits"
        onClick={(e) => e.stopPropagation()}
      >
        <button className="icon-button credits-close" aria-label="Close credits" onClick={close}>
          ×
        </button>
        {md ? renderCredits(md) : <p>Loading…</p>}
      </div>
    </div>
  );
}
