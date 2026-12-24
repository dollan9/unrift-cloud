import { Fragment, type ReactNode } from "react";

/**
 * Lightweight, XSS-safe Markdown renderer (zero dangerouslySetInnerHTML).
 * Strips optional leading YAML front matter so metadata is shown separately in detail panels.
 */
export function SafeMarkdown({ content }: { content: string }) {
  const cleaned = stripFrontMatter(content || "");
  const lines = cleaned.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";

    // Fenced code block
    if (line.trim().startsWith("```")) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? "").trim().startsWith("```")) {
        codeLines.push(lines[i] ?? "");
        i += 1;
      }
      i += 1;
      blocks.push(
        <pre key={`code-${i}`}>
          <code>{codeLines.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,4})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1]?.length ?? 2;
      const text = headingMatch[2] ?? "";
      if (level === 1) blocks.push(<h1 key={`h-${i}`}>{renderInline(text)}</h1>);
      else if (level === 2) blocks.push(<h2 key={`h-${i}`}>{renderInline(text)}</h2>);
      else if (level === 3) blocks.push(<h3 key={`h-${i}`}>{renderInline(text)}</h3>);
      else blocks.push(<h4 key={`h-${i}`}>{renderInline(text)}</h4>);
      i += 1;
      continue;
    }

    // Blockquote
    if (line.trim().startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && (lines[i] ?? "").trim().startsWith(">")) {
        quoteLines.push((lines[i] ?? "").replace(/^\s*>\s?/, ""));
        i += 1;
      }
      blocks.push(<blockquote key={`q-${i}`}>{renderInline(quoteLines.join(" "))}</blockquote>);
      continue;
    }

    // Tables
    if (line.includes("|") && i + 1 < lines.length && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] ?? "")) {
      const rows: string[][] = [];
      while (i < lines.length && (lines[i] ?? "").includes("|")) {
        const raw = (lines[i] ?? "").trim();
        if (/^\|?\s*:?-{3,}/.test(raw.replace(/\|/g, "").trim()) || /^[\s|:-]+$/.test(raw)) {
          i += 1;
          continue;
        }
        const cells = raw.replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
        rows.push(cells);
        i += 1;
      }
      const [header, ...body] = rows;
      blocks.push(
        <table key={`tbl-${i}`}>
          {header ? (
            <thead>
              <tr>
                {header.map((cell, idx) => (
                  <th key={idx}>{renderInline(cell)}</th>
                ))}
              </tr>
            </thead>
          ) : null}
          <tbody>
            {body.map((row, ridx) => (
              <tr key={ridx}>
                {row.map((cell, cidx) => (
                  <td key={cidx}>{renderInline(cell)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>,
      );
      continue;
    }

    // Unordered list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i] ?? "")) {
        items.push((lines[i] ?? "").replace(/^\s*[-*+]\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`}>
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i] ?? "")) {
        items.push((lines[i] ?? "").replace(/^\s*\d+\.\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${i}`}>
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph
    const para: string[] = [];
    while (
      i < lines.length &&
      (lines[i] ?? "").trim() &&
      !(lines[i] ?? "").trim().startsWith("```") &&
      !/^(#{1,4})\s+/.test(lines[i] ?? "") &&
      !(lines[i] ?? "").trim().startsWith(">") &&
      !/^\s*[-*+]\s+/.test(lines[i] ?? "") &&
      !/^\s*\d+\.\s+/.test(lines[i] ?? "") &&
      !((lines[i] ?? "").includes("|") && i + 1 < lines.length && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] ?? ""))
    ) {
      para.push((lines[i] ?? "").trim());
      i += 1;
    }
    blocks.push(<p key={`p-${i}`}>{renderInline(para.join(" "))}</p>);
  }

  return <div className="lib-md">{blocks}</div>;
}

function stripFrontMatter(content: string): string {
  const trimmed = content.trim();
  if (!trimmed.startsWith("---")) return trimmed;
  const end = trimmed.indexOf("---", 3);
  if (end === -1) return trimmed;
  return trimmed.slice(end + 3).trim();
}

function renderInline(text: string): ReactNode[] {
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g);
  return tokens.map((tok, idx) => {
    if (!tok) return null;
    if (tok.startsWith("`") && tok.endsWith("`") && tok.length >= 2) {
      return <code key={idx}>{tok.slice(1, -1)}</code>;
    }
    if (tok.startsWith("**") && tok.endsWith("**") && tok.length >= 4) {
      return <strong key={idx}>{tok.slice(2, -2)}</strong>;
    }
    const linkMatch = tok.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
    if (linkMatch) {
      return (
        <a
          key={idx}
          href={linkMatch[2]}
          target="_blank"
          rel="noopener noreferrer"
          style={{ textDecoration: "underline", color: "var(--text)" }}
        >
          {linkMatch[1]}
        </a>
      );
    }
    return <Fragment key={idx}>{tok}</Fragment>;
  });
}
