import { cn } from "@/lib/utils";

type ToggleProps = {
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  id?: string;
  disabled?: boolean;
  "data-testid"?: string;
};

export function Toggle({
  checked,
  onCheckedChange,
  id,
  disabled,
  "data-testid": testId,
}: ToggleProps) {
  return (
    <button
      type="button"
      id={id}
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      data-testid={testId}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "glass-toggle relative h-6 w-10 shrink-0 rounded-full transition-colors",
        checked ? "bg-[var(--primary)]" : "bg-[color-mix(in_srgb,var(--muted-foreground)_38%,transparent)]",
        disabled && "cursor-not-allowed opacity-50",
      )}
    >
      <span
        className={cn(
          "absolute top-[3px] size-[18px] rounded-[9px] bg-white shadow transition-transform",
          checked ? "left-[19px]" : "left-[3px]",
        )}
      />
    </button>
  );
}
