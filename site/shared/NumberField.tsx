import { useEffect, useId, useRef, useState } from 'react';

export function NumberField({
  label,
  value,
  min,
  max,
  step = 1,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  onChange: (v: number) => void;
}) {
  const labelId = useId();
  // Local text state so the field can be cleared / partially typed (e.g. "", "-",
  // "1.") without ever pushing a NaN into the store. Only finite values commit;
  // the value is clamped and normalized on blur.
  const [text, setText] = useState(String(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(String(value));
  }, [value]);

  const clamp = (v: number) => {
    if (min !== undefined) v = Math.max(min, v);
    if (max !== undefined) v = Math.min(max, v);
    return v;
  };

  return (
    <div className="field">
      <div className="field__label">
        <span id={labelId}>{label}</span>
      </div>
      <input
        type="number"
        aria-labelledby={labelId}
        value={text}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onFocus={() => {
          focused.current = true;
        }}
        onBlur={() => {
          focused.current = false;
          const v = parseFloat(text);
          const c = Number.isFinite(v) ? clamp(v) : value;
          if (c !== value) onChange(c);
          setText(String(c));
        }}
        onChange={(e) => {
          setText(e.target.value);
          const v = parseFloat(e.target.value);
          if (Number.isFinite(v)) onChange(v); // commit raw while typing; clamp on blur
        }}
      />
    </div>
  );
}
