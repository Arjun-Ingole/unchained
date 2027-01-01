import { Copy, Download } from "lucide-react";
import { Button, toast } from "../../components/index.ts";
import { day } from "../../lib/format.ts";
import { useSignInInfo } from "../session/use-sign-in-info.ts";

const download = (name: string, text: string) => {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  link.click();
  // Some browsers start reading only after the click is handled.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

/** The only time these codes are shown. */
export function RecoveryCodes({ codes, onSaved }: { codes: string[]; onSaved: () => void }) {
  const app = useSignInInfo().data?.app ?? "this app";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      onSaved();
      toast({ title: "Recovery codes copied", tone: "good" });
    } catch {
      toast({ title: "Couldn't copy", description: "Select the codes instead.", tone: "bad" });
    }
  };
  const file = () => {
    const about = `Recovery codes for ${app}, made on ${day.format(new Date())}.`;
    const text = `${about}\nEach one works once. Keep them somewhere private.\n\n${codes.join("\n")}\n`;
    download(`${app.toLowerCase().replace(/\W+/g, "-")}-recovery-codes.txt`, text);
    onSaved();
  };
  return (
    <>
      <ul
        aria-label="Recovery codes"
        className="grid grid-cols-[repeat(auto-fill,minmax(19ch,1fr))] gap-x-4 gap-y-1.5 rounded-lg border border-line bg-canvas px-4 py-3 font-mono text-small"
      >
        {codes.map((code) => (
          <li key={code} className="whitespace-nowrap">
            {code}
          </li>
        ))}
      </ul>
      <div className="mt-3 flex gap-2">
        <Button icon={Copy} onClick={copy}>
          Copy
        </Button>
        <Button icon={Download} onClick={file}>
          Download
        </Button>
      </div>
    </>
  );
}

/** Asked when someone leaves without copying or downloading the codes. */
export const LEAVE_CODES = {
  title: "Leave without saving your codes?",
  text: "They won't be shown again. If you lose your authenticator app without them, an admin has to reset your two-factor authentication.",
  confirm: "Leave without saving",
  cancel: "Go back",
  danger: true,
};
