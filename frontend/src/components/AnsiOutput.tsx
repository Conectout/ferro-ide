import React from "react";

interface AnsiOutputProps {
  lines: string[];
  onOpenLocation: (file: string, line: number, column: number) => void;
}

const ANSI_COLORS: Record<number, string> = {
  30: "#545d6e",
  31: "#f16d6d",
  32: "#4ec98b",
  33: "#e5b567",
  34: "#58a6ff",
  35: "#c678dd",
  36: "#56b6c2",
  37: "#dce2ec",
  90: "#7a8499",
  91: "#ff8585",
  92: "#6ee7aa",
  93: "#ffd080",
  94: "#7cc0ff",
  95: "#e09eff",
  96: "#73d6e2",
  97: "#ffffff",
};

interface Segment {
  text: string;
  color?: string;
  bold?: boolean;
  dim?: boolean;
}

function parseAnsiLine(line: string): Segment[] {
  const segments: Segment[] = [];
  // eslint-disable-next-line no-control-regex
  const re = /\x1b\[([0-9;]*)m/g;
  let lastIndex = 0;
  let color: string | undefined;
  let bold = false;
  let dim = false;

  let match: RegExpExecArray | null;
  while ((match = re.exec(line)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: line.slice(lastIndex, match.index), color, bold, dim });
    }
    const codes = match[1].split(";").map((n) => parseInt(n || "0", 10));
    for (const c of codes) {
      if (c === 0) {
        color = undefined;
        bold = false;
        dim = false;
      } else if (c === 1) {
        bold = true;
      } else if (c === 2) {
        dim = true;
      } else if (c === 22) {
        bold = false;
        dim = false;
      } else if (c === 39) {
        color = undefined;
      } else if (ANSI_COLORS[c]) {
        color = ANSI_COLORS[c];
      }
    }
    lastIndex = re.lastIndex;
  }

  if (lastIndex < line.length) {
    segments.push({ text: line.slice(lastIndex), color, bold, dim });
  }
  if (segments.length === 0) {
    segments.push({ text: line });
  }
  return segments;
}

const FILE_LOC_RE = /([A-Za-z0-9_.\-/\\]+\.(?:rs|toml)):(\d+):(\d+)/g;

function renderTextWithFileLinks(
  text: string,
  onOpenLocation: (file: string, line: number, column: number) => void,
) {
  const parts: React.ReactNode[] = [];
  let lastIdx = 0;
  FILE_LOC_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  let key = 0;

  while ((m = FILE_LOC_RE.exec(text)) !== null) {
    if (m.index > lastIdx) {
      parts.push(text.slice(lastIdx, m.index));
    }
    const file = m[1].replace(/\\/g, "/");
    const line = parseInt(m[2], 10);
    const col = parseInt(m[3], 10);
    parts.push(
      <span
        key={key++}
        className="file-link"
        title={`Open ${file}:${line}:${col}`}
        onClick={() => onOpenLocation(file, line, col)}
      >
        {m[0]}
      </span>,
    );
    lastIdx = FILE_LOC_RE.lastIndex;
  }

  if (lastIdx < text.length) {
    parts.push(text.slice(lastIdx));
  }
  return parts;
}

export const AnsiOutput: React.FC<AnsiOutputProps> = ({ lines, onOpenLocation }) => {
  return (
    <div style={{ padding: "8px 12px" }}>
      {lines.length === 0 ? (
        <div style={{ color: "var(--text-dim)", fontStyle: "italic" }}>
          No build output yet. Click Run, Build, Check, Clippy, or Test in the toolbar.
        </div>
      ) : (
        lines.map((line, i) => (
          <div key={i} className="ansi-line">
            {parseAnsiLine(line).map((seg, j) => (
              <span
                key={j}
                style={{
                  color: seg.color,
                  fontWeight: seg.bold ? 700 : undefined,
                  opacity: seg.dim ? 0.72 : undefined,
                }}
              >
                {renderTextWithFileLinks(seg.text, onOpenLocation)}
              </span>
            ))}
          </div>
        ))
      )}
    </div>
  );
};
