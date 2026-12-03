"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";

import { cn } from "@/lib/utils";
import { truncateAddr } from "./lib";

interface CopyTextProps {
  value: string;
  /** What to render as the visible text (defaults to a truncated address). */
  display?: string;
  /** Custom content instead of plain text (the copy icon is appended after it). */
  children?: React.ReactNode;
  className?: string;
  title?: string;
}

/** Mono text with click-to-copy + Check-icon feedback. */
export function CopyText({ value, display, children, className, title }: CopyTextProps) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      title={title ?? "Copy to clipboard"}
      aria-label={`Copy ${display ?? truncateAddr(value)} to clipboard`}
      className={cn(
        "group inline-flex max-w-full items-center gap-1.5 rounded-md px-1 py-0.5 text-xs transition-colors hover:bg-accent/50 focus-visible:outline-none",
        className,
      )}
    >
      {children ?? <span className="font-mono">{display ?? truncateAddr(value)}</span>}
      {copied ? (
        <Check className="size-3 shrink-0 text-emerald-400" aria-hidden />
      ) : (
        <Copy
          className="size-3 shrink-0 text-muted-foreground opacity-50 transition-opacity group-hover:opacity-100"
          aria-hidden
        />
      )}
    </button>
  );
}
