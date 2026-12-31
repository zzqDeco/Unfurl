import { HudButton } from "./HudPrimitives.tsx";

export interface SegmentedOption<T extends string> {
  readonly value: T;
  readonly label: string;
}

export interface SegmentedControlProps<T extends string> {
  readonly value: T;
  readonly options: readonly SegmentedOption<T>[];
  readonly onChange: (value: T) => void;
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
}: SegmentedControlProps<T>) {
  return (
    <div className="segmented-group" role="radiogroup">
      {options.map((opt) => (
        <HudButton
          key={opt.value}
          role="radio"
          aria-checked={value === opt.value}
          variant={value === opt.value ? "primary" : "subtle"}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </HudButton>
      ))}
    </div>
  );
}
