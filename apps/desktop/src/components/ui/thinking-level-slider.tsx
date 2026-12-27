import type { ThinkingLevel } from "@agent2026/shared";
import { Slider } from "@/components/ui/slider";
import {
  thinkingLevelFromIndex,
  thinkingLevelIndex,
  thinkingLevelLabel,
} from "@/lib/thinking-level";

type ThinkingLevelSliderProps = {
  id?: string;
  value: ThinkingLevel;
  onValueChange: (value: ThinkingLevel) => void;
  compact?: boolean;
};

export function ThinkingLevelSlider({
  id,
  value,
  onValueChange,
  compact = false,
}: ThinkingLevelSliderProps) {
  const label = thinkingLevelLabel(value);
  return (
    <div className={`thinking-level-slider${compact ? " compact" : ""}`}>
      <Slider
        id={id}
        min={0}
        max={6}
        step={1}
        value={thinkingLevelIndex(value)}
        label="思考强度"
        aria-label="思考强度"
        aria-valuetext={label}
        onValueChange={(index) => onValueChange(thinkingLevelFromIndex(index))}
      />
    </div>
  );
}
