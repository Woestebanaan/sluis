/**
 * Code as the app shows it (issue #12): shadcn's Code Block (components/ui/code-block.tsx, as the
 * shadcn CLI installed it), coloured by Shiki where its language is one lib/highlighter.tsx lists,
 * each language loaded the first time it shows, and plain until then. The copy button sits in its
 * corner, shown on hover and focus. Used for kubectl's lines in Settings › Terminals, a
 * terminal's task's file, the bug report's technical details, and fenced code in Markdown
 * (markdown.tsx).
 */
import { CodeBlock, CodeBlockActions, CodeBlockContent, CodeBlockCopyButton, CodeBlockLine } from "@/components/ui/code-block";
import { useHighlightedCode } from "@/hooks/use-highlighted-code";

interface CodeProps {
  code: string;
  /** A language lib/highlighter.tsx lists, such as bash or markdown; anything else shows as it is. */
  language?: string | undefined;
  /** What it is, for a screen reader: the scrolling text's name. */
  label?: string | undefined;
  /** Long lines wrap rather than scroll sideways. */
  wrap?: boolean | undefined;
  /** Its height, such as max-h-56, past which it scrolls. */
  className?: string | undefined;
}

export function Code({ code, language = "text", label, wrap = false, className }: CodeProps) {
  const lines = useHighlightedCode(code, language);
  return (
    <CodeBlock size="sm" className={className}>
      <CodeBlockActions>
        <CodeBlockCopyButton value={code.replace(/\n$/, "")} />
      </CodeBlockActions>
      <CodeBlockContent wrap={wrap} aria-label={label}>
        {/* A line has no identity of its own: its place is its key. */}
        {lines.map((line, index) => (
          <CodeBlockLine key={index}>{line}</CodeBlockLine>
        ))}
      </CodeBlockContent>
    </CodeBlock>
  );
}
