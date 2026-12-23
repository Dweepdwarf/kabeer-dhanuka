import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface MessageMarkdownProps {
  content: string;
  compact?: boolean;
}

const SAFE_URL_REGEX = /^https?:\/\//i;

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Matches **bold**, *italic*, `code`, or [label](url)
  const tokenRegex = /(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let i = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}-${i++}`;

    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={key} className="font-semibold text-[#F4F4F7]">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={key} className="italic text-[#E4E4EA]">
          {token.slice(1, -1)}
        </em>,
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key}
          className="rounded bg-white/[0.08] px-1.5 py-0.5 font-mono text-[0.86em] text-[#F2F2F5]"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch && SAFE_URL_REGEX.test(linkMatch[2])) {
        nodes.push(
          <a
            key={key}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#EF4444] underline decoration-[#EF4444]/40 underline-offset-2 transition hover:decoration-[#EF4444]"
          >
            {linkMatch[1]}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    } else {
      nodes.push(token);
    }

    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

const CodeBlock: React.FC<{ language: string; code: string }> = ({ language, code }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="my-2.5 overflow-hidden rounded-lg border border-white/[0.08] bg-[#060609]">
      <div className="flex items-center justify-between border-b border-white/[0.06] px-3 py-1.5 text-[11px] text-[#8B8B96]">
        <span className="font-mono">{language || 'code'}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 text-[11px] text-[#A1A1AA] transition hover:text-[#F2F2F5]"
        >
          {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[12px] leading-[1.6] text-[#E4E4EA]">
        <code>{code}</code>
      </pre>
    </div>
  );
};

/**
 * Pure React, XSS-safe Markdown renderer for chat responses.
 * Never uses dangerouslySetInnerHTML.
 */
export const MessageMarkdown: React.FC<MessageMarkdownProps> = ({ content, compact = false }) => {
  const blocks: React.ReactNode[] = [];
  const fenceRegex = /```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let segIndex = 0;

  const renderTextSegment = (segment: string, baseKey: string) => {
    const lines = segment.split('\n');
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i += 1;
        continue;
      }

      // Horizontal rule
      if (/^([-*_]){3,}$/.test(trimmed)) {
        blocks.push(<hr key={`${baseKey}-hr-${i}`} className="my-2 border-white/[0.08]" />);
        i += 1;
        continue;
      }

      // Blockquote
      if (/^>\s?/.test(trimmed)) {
        const quoteLines: string[] = [];
        while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i += 1;
        }
        blocks.push(
          <blockquote
            key={`${baseKey}-bq-${i}`}
            className="my-1.5 border-l-2 border-violet-400/45 bg-white/[0.02] px-3 py-1.5 text-[#CFCBD9]"
          >
            {renderInline(quoteLines.join(' '), `${baseKey}-bqi-${i}`)}
          </blockquote>,
        );
        continue;
      }

      // Markdown pipe table (header row + separator row + body rows)
      if (
        trimmed.includes('|') &&
        i + 1 < lines.length &&
        /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1])
      ) {
        const parseRow = (rowLine: string): string[] =>
          rowLine
            .trim()
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((cell) => cell.trim());

        const headers = parseRow(trimmed);
        i += 2; // skip header + separator
        const bodyRows: string[][] = [];
        while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim().length > 1) {
          bodyRows.push(parseRow(lines[i]));
          i += 1;
        }
        blocks.push(
          <div
            key={`${baseKey}-tbl-${i}`}
            className="my-2 overflow-x-auto rounded-lg border border-white/[0.08] bg-white/[0.02]"
          >
            <table className="w-full min-w-[360px] border-collapse text-left text-[12px]">
              <thead className="border-b border-white/[0.08] bg-white/[0.03]">
                <tr>
                  {headers.map((h, hi) => (
                    <th key={hi} className="px-3 py-2 font-semibold text-[#F4F4F7]">
                      {renderInline(h, `${baseKey}-th-${i}-${hi}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {bodyRows.map((row, ri) => (
                  <tr key={ri} className="hover:bg-white/[0.02]">
                    {headers.map((_, ci) => (
                      <td key={ci} className="px-3 py-2 align-top text-[#D8D8E0]">
                        {renderInline(row[ci] ?? '', `${baseKey}-td-${i}-${ri}-${ci}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
        continue;
      }

      // Headings
      const headingMatch = trimmed.match(/^(#{1,3})\s+(.*)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const sizeClass =
          level === 1
            ? 'text-[15.5px] font-semibold text-[#F4F4F7]'
            : level === 2
              ? 'text-[14.5px] font-semibold text-[#F2F2F5]'
              : 'text-[13.5px] font-medium text-[#E8E8EE]';
        blocks.push(
          <div key={`${baseKey}-h-${i}`} className={`${sizeClass} pt-1.5 pb-0.5`}>
            {renderInline(headingMatch[2], `${baseKey}-hi-${i}`)}
          </div>,
        );
        i += 1;
        continue;
      }

      // Unordered bullet list
      if (/^[-*•]\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
          i += 1;
        }
        blocks.push(
          <ul key={`${baseKey}-ul-${i}`} className="my-1.5 list-disc space-y-1 pl-5 text-[#D8D8E0]">
            {items.map((item, idx) => (
              <li key={idx} className="leading-[1.6]">
                {renderInline(item, `${baseKey}-li-${i}-${idx}`)}
              </li>
            ))}
          </ul>,
        );
        continue;
      }

      // Ordered list
      if (/^\d+\.\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
          i += 1;
        }
        blocks.push(
          <ol key={`${baseKey}-ol-${i}`} className="my-1.5 list-decimal space-y-1 pl-5 text-[#D8D8E0]">
            {items.map((item, idx) => (
              <li key={idx} className="leading-[1.6]">
                {renderInline(item, `${baseKey}-oli-${i}-${idx}`)}
              </li>
            ))}
          </ol>,
        );
        continue;
      }

      // Regular paragraph lines grouped until blank line or block starter
      const paraLines: string[] = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#{1,3}\s+|[-*•]\s+|\d+\.\s+|>\s?|([-*_]){3,}$)/.test(lines[i].trim()) &&
        !(
          lines[i].trim().includes('|') &&
          i + 1 < lines.length &&
          /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1])
        )
      ) {
        paraLines.push(lines[i]);
        i += 1;
      }
      blocks.push(
        <p key={`${baseKey}-p-${i}`} className="leading-[1.66] text-[#DFDFE6] whitespace-pre-wrap">
          {renderInline(paraLines.join('\n'), `${baseKey}-pi-${i}`)}
        </p>,
      );
    }
  };

  while ((match = fenceRegex.exec(content)) !== null) {
    if (match.index > lastIndex) {
      renderTextSegment(content.slice(lastIndex, match.index), `seg-${segIndex++}`);
    }
    blocks.push(
      <CodeBlock
        key={`code-${segIndex++}`}
        language={match[1]}
        code={match[2].replace(/\n$/, '')}
      />,
    );
    lastIndex = fenceRegex.lastIndex;
  }

  if (lastIndex < content.length) {
    renderTextSegment(content.slice(lastIndex), `seg-${segIndex++}`);
  }

  if (blocks.length === 0) {
    return null;
  }

  return (
    <div className={compact ? 'space-y-1.5 text-[13.5px]' : 'space-y-2 text-[14px]'}>
      {blocks}
    </div>
  );
};
