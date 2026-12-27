import { Slider as GlassSlider } from "open-glass-ui";

type SliderProps = {
  id?: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  onValueChange: (value: number) => void;
  disabled?: boolean;
  label?: string;
  "aria-label"?: string;
  "aria-valuetext"?: string;
};

export function Slider({
  id,
  min,
  max,
  step = 1,
  value,
  onValueChange,
  disabled,
  label,
  "aria-label": ariaLabel,
  "aria-valuetext": ariaValueText,
}: SliderProps) {
  const emit = (raw: string) => onValueChange(Number(raw));

  return (
    <GlassSlider
      id={id}
      className="ui-slider"
      label={label ?? ariaLabel ?? "调节"}
      min={min}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      valueText={ariaValueText}
      aria-label={ariaLabel}
      onInput={(event) => emit(event.currentTarget.value)}
      onChange={(event) => emit(event.currentTarget.value)}
    />
  );
}
