export const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
export const clamp01 = (value: number): number => clamp(value, 0, 1);
export const lerp = (from: number, to: number, share: number): number => from + (to - from) * share;
export const frac = (value: number): number => value - Math.floor(value);
/** The remainder from 0 up to divisor, for negative values too. */
export const wrap = (value: number, divisor: number): number => value - Math.floor(value / divisor) * divisor;

export function smoothStep(from: number, to: number, value: number): number {
    const share = clamp01((value - from) / (to - from));
    return share * share * (3 - 2 * share);
}

export const randomRange = (low: number, high: number): number => low + Math.random() * (high - low);
/** A whole number from low to high, both included. */
export const randomInt = (low: number, high: number): number => low + Math.floor(Math.random() * (high - low + 1));
export const randomBool = (): boolean => Math.random() < 0.5;

export interface Point {
    x: number;
    z: number;
}

/** A colour of light, as Unreal has them: 1 is full, and half the light is 0.5. */
export type Linear = readonly [r: number, g: number, b: number];

const encodeChannel = (value: number): number => {
    const v = clamp01(value);
    return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
};

/** The 0xrrggbb a screen shows a colour of light with. */
export const encode = ([r, g, b]: Linear): number => (encodeChannel(r) << 16) | (encodeChannel(g) << 8) | encodeChannel(b);

/** A fully saturated colour of light, by hue from 0 to 1. */
export function hueColor(hue: number): Linear {
    const channel = (offset: number): number => clamp01(Math.abs(wrap(hue * 6 + offset, 6) - 3) - 1);
    return [channel(0), channel(4), channel(2)];
}
