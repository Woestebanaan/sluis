/**
 * The search box of a page that searches as I type, the Settings page's and the Activity page's
 * (PLAN.md section 15): a magnifying glass, a spinner in its place while the answer is on its way,
 * what's typed, and a button that clears it, as Escape does.
 */
import { Loader2, Search, X } from "lucide-react";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";

export function SearchBox({
  value,
  onChange,
  placeholder,
  label,
  clear,
  busy = false,
  className,
}: {
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
  /** What the box is called for a screen reader. */
  label: string;
  /** What the button that empties it is called: "Clear the search". */
  clear: string;
  busy?: boolean;
  className: string;
}) {
  return (
    <InputGroup className={className}>
      <InputGroupAddon>{busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Search aria-hidden />}</InputGroupAddon>
      <InputGroupInput
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && value) {
            event.preventDefault();
            onChange("");
          }
        }}
        placeholder={placeholder}
        aria-label={label}
        // The browser's own clear button would sit beside this one.
        className="[&::-webkit-search-cancel-button]:appearance-none"
        autoComplete="off"
        spellCheck={false}
      />
      {value && (
        <InputGroupAddon align="inline-end">
          <InputGroupButton size="icon-xs" aria-label={clear} title={clear} onClick={() => onChange("")}>
            <X />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}
