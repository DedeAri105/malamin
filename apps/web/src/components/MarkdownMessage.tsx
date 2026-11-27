import { Fragment, type ReactNode } from "react";

export interface MarkdownMessageProps {
  content: string;
  className?: string;
}

type TableAlign = "left" | "center" | "right";

type Block =
  | { type: "heading"; level: 1 | 2 | 3 | 4; text: string }
  | { type: "hr" }
  | { type: "code"; lang: string; code: string }
  | { type: "blockquote"; lines: string[] }
  | { type: "ul"; items: string[] }
  | { type: "ol"; start: number; items: string[] }
  | { type: "table"; headers: string[]; aligns: TableAlign[]; rows: string[][] }
  | { type: "paragraph"; lines: string[] };

const HEADING_RE = /^\s*(#{1,4})\s+(.*)$/;
const HR_RE = /^\s*(?:---+|___+|\*\*\*+)\s*$/;
const CODE_FENCE_RE = /^\s*```([^\s`]*)\s*$/;
const UL_RE = /^\s*[-*]\s+(.*)$/;
const OL_RE = /^\s*(\d+)\.\s+(.*)$/;
const TABLE_SEP_CELL_RE = /^:?-{3,}:?$/;

function splitTableRow(line: string): string[] {
  const trimmed = line.trim();
  const withoutOuterPipes = trimmed.replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < withoutOuterPipes.length; i += 1) {
    const ch = withoutOuterPipes[i]!;
    if (ch === "\\" && withoutOuterPipes[i + 1] === "|") {
      current += "|";
      i += 1;
      continue;
    }
    if (ch === "|") {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function parseTableSeparator(line: string): TableAlign[] | null {
  if (!line.includes("|")) return null;
  const cells = splitTableRow(line);
  if (cells.length === 0) return null;
  const aligns: TableAlign[] = [];
  for (const cell of cells) {
    const cleaned = cell.replace(/\s+/g, "");
    if (!TABLE_SEP_CELL_RE.test(cleaned)) {
      return null;
    }
    if (cleaned.startsWith(":") && cleaned.endsWith(":")) {
      aligns.push("center");
    } else if (cleaned.endsWith(":")) {
      aligns.push("right");
    } else {
      aligns.push("left");
    }
  }
  return aligns;
}

function startsBlock(lines: string[], index: number): boolean {
  const line = lines[index] ?? "";
  if (line.trim() === "") return true;
  if (CODE_FENCE_RE.test(line)) return true;
  if (HEADING_RE.test(line)) return true;
  if (HR_RE.test(line)) return true;
  if (line.trimStart().startsWith(">")) return true;
  if (UL_RE.test(line)) return true;
  if (OL_RE.test(line)) return true;
  if (
    line.includes("|") &&
    index + 1 < lines.length &&
    parseTableSeparator(lines[index + 1]!) !== null
  ) {
    return true;
  }
  return false;
}

function parseBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    if (line.trim() === "") {
      i += 1;
      continue;
    }

    const fenceMatch = CODE_FENCE_RE.exec(line);
    if (fenceMatch) {
      const lang = fenceMatch[1] ?? "";
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i]!)) {
        codeLines.push(lines[i]!);
        i += 1;
      }
      if (i < lines.length && /^\s*```\s*$/.test(lines[i]!)) {
        i += 1;
      }
      blocks.push({ type: "code", lang, code: codeLines.join("\n") });
      continue;
    }

    if (HR_RE.test(line)) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    const headingMatch = HEADING_RE.exec(line);
    if (headingMatch) {
      const level = Math.min(4, Math.max(1, headingMatch[1]!.length)) as 1 | 2 | 3 | 4;
      blocks.push({ type: "heading", level, text: headingMatch[2]!.trim() });
      i += 1;
      continue;
    }

    if (line.includes("|") && i + 1 < lines.length) {
      const aligns = parseTableSeparator(lines[i + 1]!);
      if (aligns !== null) {
        const headers = splitTableRow(line);
        const colCount = Math.max(headers.length, aligns.length);
        const normHeaders = Array.from({ length: colCount }, (_, c) => headers[c] ?? "");
        const normAligns = Array.from({ length: colCount }, (_, c) => aligns[c] ?? "left");
        const rows: string[][] = [];
        i += 2;
        while (i < lines.length) {
          const rowLine = lines[i]!;
          if (rowLine.trim() === "" || !rowLine.includes("|")) break;
          if (
            CODE_FENCE_RE.test(rowLine) ||
            HEADING_RE.test(rowLine) ||
            HR_RE.test(rowLine) ||
            rowLine.trimStart().startsWith(">")
          ) {
            break;
          }
          const rawCells = splitTableRow(rowLine);
          rows.push(Array.from({ length: colCount }, (_, c) => rawCells[c] ?? ""));
          i += 1;
        }
        blocks.push({ type: "table", headers: normHeaders, aligns: normAligns, rows });
        continue;
      }
    }

    if (line.trimStart().startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i]!.trimStart().startsWith(">")) {
        quoteLines.push(lines[i]!.replace(/^\s*>\s?/, ""));
        i += 1;
      }
      blocks.push({ type: "blockquote", lines: quoteLines });
      continue;
    }

    const ulMatch = UL_RE.exec(line);
    if (ulMatch) {
      const items: string[] = [];
      while (i < lines.length) {
        const m = UL_RE.exec(lines[i]!);
        if (!m) break;
        let itemText = m[1]!;
        i += 1;
        while (i < lines.length && lines[i]!.trim() !== "" && !startsBlock(lines, i)) {
          itemText += ` ${lines[i]!.trim()}`;
          i += 1;
        }
        items.push(itemText);
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    const olMatch = OL_RE.exec(line);
    if (olMatch) {
      const start = Math.max(1, Number.parseInt(olMatch[1]!, 10) || 1);
      const items: string[] = [];
      while (i < lines.length) {
        const m = OL_RE.exec(lines[i]!);
        if (!m) break;
        let itemText = m[2]!;
        i += 1;
        while (i < lines.length && lines[i]!.trim() !== "" && !startsBlock(lines, i)) {
          itemText += ` ${lines[i]!.trim()}`;
          i += 1;
        }
        items.push(itemText);
      }
      blocks.push({ type: "ol", start, items });
      continue;
    }

    const paraLines: string[] = [];
    while (i < lines.length && !startsBlock(lines, i)) {
      paraLines.push(lines[i]!);
      i += 1;
    }
    if (paraLines.length === 0) {
      paraLines.push(line);
      i += 1;
    }
    blocks.push({ type: "paragraph", lines: paraLines });
  }

  return blocks;
}

function toSafeHttpUrl(rawHref: string): string | null {
  try {
    const parsed = new URL(rawHref.trim());
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function findInlineDelimiterEnd(text: string, from: number, marker: string): number {
  let cursor = from;
  while (cursor < text.length) {
    const idx = text.indexOf(marker, cursor);
    if (idx === -1) return -1;
    if (idx > from && !/\s/.test(text[idx - 1]!)) {
      return idx;
    }
    cursor = idx + 1;
  }
  return -1;
}

function renderInline(text: string, keyPrefix = "in"): ReactNode[] {
  const nodes: ReactNode[] = [];
  let plain = "";
  let i = 0;
  let tokenIdx = 0;

  const flushPlain = () => {
    if (plain.length > 0) {
      nodes.push(plain);
      plain = "";
    }
  };

  while (i < text.length) {
    const ch = text[i]!;

    // Escaped markdown punctuation
    if (ch === "\\" && i + 1 < text.length && /[\\`*_{}[\]()#+\-.!~|]/.test(text[i + 1]!)) {
      plain += text[i + 1]!;
      i += 2;
      continue;
    }

    // Inline code: `...`
    if (ch === "`") {
      const end = text.indexOf("`", i + 1);
      if (end > i + 1) {
        flushPlain();
        nodes.push(
          <code
            key={`${keyPrefix}-c-${tokenIdx++}`}
            className="rounded bg-sand px-1.5 py-0.5 font-mono text-[12px] text-ink"
          >
            {text.slice(i + 1, end)}
          </code>
        );
        i = end + 1;
        continue;
      }
    }

    // Link: [label](url)
    if (ch === "[") {
      const closeBracket = text.indexOf("]", i + 1);
      if (closeBracket > i + 1 && text[closeBracket + 1] === "(") {
        const closeParen = text.indexOf(")", closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const label = text.slice(i + 1, closeBracket);
          const rawHref = text.slice(closeBracket + 2, closeParen);
          const safeHref = toSafeHttpUrl(rawHref);
          if (safeHref) {
            flushPlain();
            const k = `${keyPrefix}-a-${tokenIdx++}`;
            nodes.push(
              <a
                key={k}
                href={safeHref}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-primary underline underline-offset-2 hover:text-primary-hover break-all"
              >
                {renderInline(label, k)}
              </a>
            );
            i = closeParen + 1;
            continue;
          }
        }
      }
    }

    // Bold: **...**
    if (ch === "*" && text[i + 1] === "*" && i + 2 < text.length && !/\s/.test(text[i + 2]!)) {
      const end = findInlineDelimiterEnd(text, i + 2, "**");
      if (end > i + 2) {
        flushPlain();
        const k = `${keyPrefix}-b-${tokenIdx++}`;
        nodes.push(
          <strong key={k} className="font-semibold text-ink">
            {renderInline(text.slice(i + 2, end), k)}
          </strong>
        );
        i = end + 2;
        continue;
      }
    }

    // Strikethrough: ~~...~~
    if (ch === "~" && text[i + 1] === "~" && i + 2 < text.length && !/\s/.test(text[i + 2]!)) {
      const end = findInlineDelimiterEnd(text, i + 2, "~~");
      if (end > i + 2) {
        flushPlain();
        const k = `${keyPrefix}-s-${tokenIdx++}`;
        nodes.push(
          <del key={k} className="text-muted line-through">
            {renderInline(text.slice(i + 2, end), k)}
          </del>
        );
        i = end + 2;
        continue;
      }
    }

    // Italic: *...*
    if (ch === "*" && text[i + 1] !== "*" && i + 1 < text.length && !/\s/.test(text[i + 1]!)) {
      const end = findInlineDelimiterEnd(text, i + 1, "*");
      if (end > i + 1 && text[end + 1] !== "*") {
        flushPlain();
        const k = `${keyPrefix}-em-${tokenIdx++}`;
        nodes.push(
          <em key={k} className="italic">
            {renderInline(text.slice(i + 1, end), k)}
          </em>
        );
        i = end + 1;
        continue;
      }
    }

    // Italic: _..._ (bounded away from identifier word characters like snake_case)
    const prevWord = i > 0 && /[A-Za-z0-9_]/.test(text[i - 1]!);
    if (
      ch === "_" &&
      !prevWord &&
      text[i + 1] !== "_" &&
      i + 1 < text.length &&
      !/\s/.test(text[i + 1]!)
    ) {
      let cursor = i + 1;
      let end = -1;
      while (cursor < text.length) {
        const candidate = findInlineDelimiterEnd(text, cursor, "_");
        if (candidate === -1) break;
        const nextIsWord =
          candidate + 1 < text.length && /[A-Za-z0-9_]/.test(text[candidate + 1]!);
        if (!nextIsWord) {
          end = candidate;
          break;
        }
        cursor = candidate + 1;
      }
      if (end > i + 1) {
        flushPlain();
        const k = `${keyPrefix}-emu-${tokenIdx++}`;
        nodes.push(
          <em key={k} className="italic">
            {renderInline(text.slice(i + 1, end), k)}
          </em>
        );
        i = end + 1;
        continue;
      }
    }

    plain += ch;
    i += 1;
  }

  flushPlain();
  return nodes;
}

const ALIGN_CLASS: Record<TableAlign, string> = {
  left: "text-left",
  center: "text-center",
  right: "text-right"
};

export function MarkdownMessage({ content, className = "" }: MarkdownMessageProps) {
  const blocks = parseBlocks(content);

  if (blocks.length === 0) {
    return null;
  }

  return (
    <div className={`space-y-2.5 text-sm leading-5 text-ink break-words ${className}`}>
      {blocks.map((block, index) => {
        const key = `blk-${index}`;

        if (block.type === "heading") {
          const headingClass =
            block.level <= 2
              ? "text-[15px] font-semibold leading-6 text-ink"
              : "text-sm font-semibold leading-5 text-ink";
          if (block.level <= 3) {
            return (
              <h3 key={key} className={headingClass}>
                {renderInline(block.text, key)}
              </h3>
            );
          }
          return (
            <h4 key={key} className={headingClass}>
              {renderInline(block.text, key)}
            </h4>
          );
        }

        if (block.type === "hr") {
          return <hr key={key} className="border-t border-border/80 my-2" />;
        }

        if (block.type === "code") {
          return (
            <pre
              key={key}
              className="overflow-x-auto rounded-lg border border-border bg-canvas px-3 py-2 font-mono text-xs leading-5 text-ink"
            >
              <code data-lang={block.lang || undefined}>{block.code}</code>
            </pre>
          );
        }

        if (block.type === "blockquote") {
          return (
            <blockquote
              key={key}
              className="border-l-2 border-primary/45 pl-3 text-sm leading-5 text-muted space-y-1"
            >
              {block.lines.map((qLine, qi) => (
                <p key={`${key}-${qi}`}>{renderInline(qLine, `${key}-${qi}`)}</p>
              ))}
            </blockquote>
          );
        }

        if (block.type === "ul") {
          return (
            <ul key={key} className="list-disc pl-5 space-y-1 text-sm leading-5 text-ink">
              {block.items.map((item, ii) => (
                <li key={`${key}-${ii}`}>{renderInline(item, `${key}-${ii}`)}</li>
              ))}
            </ul>
          );
        }

        if (block.type === "ol") {
          return (
            <ol
              key={key}
              start={block.start !== 1 ? block.start : undefined}
              className="list-decimal pl-5 space-y-1 text-sm leading-5 text-ink"
            >
              {block.items.map((item, ii) => (
                <li key={`${key}-${ii}`}>{renderInline(item, `${key}-${ii}`)}</li>
              ))}
            </ol>
          );
        }

        if (block.type === "table") {
          return (
            <div key={key} className="overflow-x-auto rounded-lg border border-border bg-canvas">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-sand/70 text-[11px] font-semibold text-muted">
                    {block.headers.map((header, hi) => (
                      <th
                        key={`${key}-h-${hi}`}
                        scope="col"
                        className={`px-3 py-2 ${ALIGN_CLASS[block.aligns[hi] ?? "left"]}`}
                      >
                        {renderInline(header, `${key}-h-${hi}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, ri) => (
                    <tr
                      key={`${key}-r-${ri}`}
                      className="border-b border-border/70 last:border-b-0"
                    >
                      {row.map((cell, ci) => (
                        <td
                          key={`${key}-r-${ri}-c-${ci}`}
                          className={`tabular-time px-3 py-2 align-top text-ink ${ALIGN_CLASS[block.aligns[ci] ?? "left"]}`}
                        >
                          {renderInline(cell, `${key}-r-${ri}-c-${ci}`)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        return (
          <p key={key} className="text-sm leading-5 text-ink break-words">
            {block.lines.map((pLine, pi) => (
              <Fragment key={`${key}-${pi}`}>
                {pi > 0 && <br />}
                {renderInline(pLine, `${key}-${pi}`)}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
