export function SeedButton({ value, max, label, onChange }: {
    value: number;
    max: number;
    label: string;
    onChange: (seed: number) => void;
}) {
    function roll() {
        const [random] = crypto.getRandomValues(new Uint32Array(1));
        const count = max + 1;
        const seed = random % count;
        onChange(seed === value ? (seed + 1) % count : seed);
    }

    return <button type="button" aria-label={label} title={label} onClick={roll}>
        <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">
            <rect x="2" y="2" width="16" height="16" rx="3" fill="none" stroke="currentColor" strokeWidth="1.5"/>
            <circle cx="6" cy="6" r="1.25"/><circle cx="14" cy="6" r="1.25"/><circle cx="10" cy="10" r="1.25"/>
            <circle cx="6" cy="14" r="1.25"/><circle cx="14" cy="14" r="1.25"/>
        </svg>
    </button>;
}
