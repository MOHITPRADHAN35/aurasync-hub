import { useId, type CSSProperties } from "react";
import { Check, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
export function RangeControl({
  label,
  value,
  min,
  max,
  step = 1,
  unit = "",
  digits = 0,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  digits?: number;
  onChange: (n: number) => void;
}) {
  const id = useId();
  const format = (v: number) => `${v.toFixed(digits)}${unit}`;
  return (
    <div>
      <div className="slider-label">
        <label htmlFor={id}>{label}</label>
        <output htmlFor={id}>{format(value)}</output>
      </div>
      <Slider
        id={id}
        aria-label={label}
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={(v) => {
          const n = v[0];
          if (n !== undefined) onChange(n);
        }}
      />
      <div className="slider-limits">
        <span>{format(min)}</span>
        <span>{format(max)}</span>
      </div>
    </div>
  );
}
export type Choice = { value: string; title: string; subtitle?: string | undefined; icon: LucideIcon };
export function OptionTiles({
  label,
  choices,
  value,
  onChange,
}: {
  label: string;
  choices: Choice[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <div className="control-label">{label}</div>
      <div
        className="option-grid"
        role="group"
        aria-label={label}
        style={{ "--options": choices.length } as CSSProperties}
      >
        {choices.map((choice) => (
          <Button
            key={choice.value}
            variant="ghost"
            className={`option-tile ${value === choice.value ? "selected" : ""}`}
            aria-pressed={value === choice.value}
            onClick={() => onChange(choice.value)}
          >
            <choice.icon />
            <div>
              <div className="option-title">{choice.title}</div>
              {choice.subtitle && <div className="option-description">{choice.subtitle}</div>}
            </div>
          </Button>
        ))}
      </div>
    </div>
  );
}
export function Segments({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: string[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="transition-group">
      <div className="control-label">{label}</div>
      <div className="segmented" role="group" aria-label={label}>
        {options.map((option) => (
          <Button
            key={option}
            variant="ghost"
            className={`segment ${option === value ? "selected" : ""}`}
            aria-pressed={option === value}
            onClick={() => onChange(option)}
          >
            {option === value && <Check className="size-3" />}
            {option}
          </Button>
        ))}
      </div>
    </div>
  );
}
export function ToggleControl({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="toggle-row">
      <label htmlFor={id}>{label}</label>
      <Switch id={id} aria-label={label} checked={value} onCheckedChange={onChange} />
    </div>
  );
}
