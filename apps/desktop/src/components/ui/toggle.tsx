import { Switch } from "open-glass-ui";

type ToggleProps = {
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  id?: string;
  disabled?: boolean;
  compact?: boolean;
  "aria-label"?: string;
  "data-testid"?: string;
};

export function Toggle({
  checked,
  onCheckedChange,
  id,
  disabled,
  compact = false,
  "aria-label": ariaLabel,
  "data-testid": testId,
}: ToggleProps) {
  return (
    <Switch
      id={id}
      className={`glass-toggle${compact ? " glass-toggle-compact" : ""}`}
      label={ariaLabel ?? "开关"}
      checked={checked}
      disabled={disabled}
      aria-label={ariaLabel}
      data-testid={testId}
      onCheckedChange={onCheckedChange}
    />
  );
}
