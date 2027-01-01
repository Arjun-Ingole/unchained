import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, toast } from "../../components/index.ts";

export const MCP_ADDRESS = `${location.origin}/mcp`;

/** Copies text and says so on the button itself. */
export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      toast({
        title: "Couldn't copy",
        description: "Select the text and copy it yourself.",
        tone: "bad",
      });
    }
  };
  return (
    <Button icon={copied ? Check : Copy} onClick={copy}>
      {copied ? "Copied" : label}
    </Button>
  );
}

/** One line of text to paste somewhere else. */
export const CopyLine = ({ text, label }: { text: string; label: string }) => (
  <div className="flex gap-2 max-sm:flex-col">
    <code className="field flex min-w-0 flex-1 select-all items-center overflow-x-auto whitespace-nowrap font-sans">
      {text}
    </code>
    <CopyButton text={text} label={label} />
  </div>
);
