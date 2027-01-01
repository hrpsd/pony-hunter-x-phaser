import type { Picture } from '../art';
import type { Point } from '../util';

/** What a creature is made of, to tear it apart in gore mode. */
export interface Anatomy {
    /** Back to front. */
    pictures: Picture[];
    pieces: number;
    /** Organs that fall out of it. */
    guts: number;
    /** How much it bleeds, a whole creature being 1. */
    blood: number;
    /** It bleeds oil. */
    machine: boolean;
}

/** Anything of the field that can be shot at. */
export interface Creature {
    /** Whether it is over, and to be forgotten: it has cleaned up after itself. */
    readonly gone: boolean;
    /** Whether a shot can hit it. */
    readonly isTarget: boolean;
    readonly row: number;
    /** Height of the ground it is on: what stands in front of this covers it. */
    readonly groundZ: number;
    /** The higher is in front. */
    readonly depth: number;
    update(deltaSeconds: number): void;
    hits(point: Point): boolean;
    destroy(): void;
}
