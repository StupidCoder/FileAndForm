export function patternHash(value: number): number {
    value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
    value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
    return (value ^ (value >>> 16)) >>> 0;
}

export function seededRange(seed: number) {
    let sample = 0;
    return (min: number, max: number) =>
        min + (max - min) * patternHash(seed ^ Math.imul(++sample, 0x9e3779b1)) / 0x100000000;
}
