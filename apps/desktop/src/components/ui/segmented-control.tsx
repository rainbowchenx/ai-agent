import { useLayoutEffect, useRef, type ButtonHTMLAttributes } from "react";
import { SegmentedControl as GlassSegmentedControl } from "open-glass-ui";

type DataAttributes = {
  [key: `data-${string}`]: string | number | boolean | undefined;
};

export type SegmentedOption<T extends string> = {
  value: T;
  label: string;
  buttonProps?: ButtonHTMLAttributes<HTMLButtonElement> & DataAttributes;
};

type SegmentedControlProps<T extends string> = {
  value: T;
  options: Array<SegmentedOption<T>>;
  onValueChange: (value: T) => void;
  ariaLabel: string;
};

export function SegmentedControl<T extends string>({
  value,
  options,
  onValueChange,
  ariaLabel,
}: SegmentedControlProps<T>) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const buttons = ref.current?.querySelectorAll("button");
    options.forEach((option, index) => {
      const button = buttons?.[index];
      if (!button || !option.buttonProps) {
        return;
      }
      for (const [key, raw] of Object.entries(option.buttonProps)) {
        if (key.startsWith("data-") && raw != null) {
          button.setAttribute(key, String(raw));
        }
      }
    });
  }, [options, value]);

  return (
    <div className="segmented-host" ref={ref}>
      <GlassSegmentedControl
        aria-label={ariaLabel}
        value={value}
        items={options.map((option) => ({
          value: option.value,
          label: option.label,
        }))}
        onValueChange={onValueChange}
      />
    </div>
  );
}
