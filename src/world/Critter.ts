import Phaser from 'phaser';
import { Picture } from '../art';
import { frac, randomBool, randomInt, randomRange, type Point } from '../util';
import { Countryside } from './Countryside';
import type { Anatomy, Creature } from './Creature';
import { BASE_SPEED_GROUND_Z, ROW_GROUND_Z, scaleAt } from './ground';
import { HitSpin } from './HitSpin';

interface CritterKind {
    /** Its animation. */
    name: string;
    /** Height at scale 1, in plane units, and speed at the base row, in plane units per second. */
    height: number;
    speed: number;
    points: number;
    /** The rows it crosses on, the nearest being 0. */
    rows: readonly [number, number];
    facesRight?: boolean;
    /** A shot at it only shows the notice. */
    shootable?: false;
    /** Those that fly: how high over the ground, and how far they drift up and down. */
    altitude?: readonly [number, number];
    bob?: number;
    /** Those that hop: how high, and how far through their animation they land. */
    hop?: number;
    hopLanding?: number;
    /** Torn apart, it bleeds oil. */
    machine?: true;
}

// The pictures are a quarter of the size of the horses', so the big ones keep off the nearest rows, where they would
// look blurred. The small and the fast score the most.
const KINDS: readonly CritterKind[] = [
    { name: 'Camel', height: 800, speed: 160, points: 50, rows: [1, 4] },
    { name: 'Sauropod', height: 1000, speed: 130, points: 50, rows: [2, 4] },
    { name: 'Camel2', height: 800, speed: 150, points: 50, rows: [1, 4] },
    { name: 'Badger', height: 330, speed: 140, points: 150, rows: [0, 2] },
    { name: 'BasketMan', height: 740, speed: 330, points: 150, rows: [1, 4] },
    { name: 'BasketWoman', height: 740, speed: 330, points: 150, rows: [1, 4] },
    { name: 'RunningMan2', height: 740, speed: 350, points: 150, rows: [1, 4] },
    { name: 'BlindMan', height: 720, speed: 130, points: 0, rows: [1, 4], shootable: false },
    { name: 'Wheelchair', height: 640, speed: 220, points: 0, rows: [1, 4], shootable: false },
    { name: 'ManBiking', height: 760, speed: 420, points: 150, rows: [1, 4] },
    { name: 'ManRunning', height: 700, speed: 330, points: 150, rows: [1, 4], facesRight: true },
    { name: 'Hedgehog', height: 260, speed: 110, points: 150, rows: [0, 2] },
    { name: 'HedgehogJump', height: 480, speed: 130, points: 200, rows: [0, 2] },
    { name: 'Snail', height: 280, speed: 80, points: 100, rows: [0, 1] },
    { name: 'Kangaroo', height: 600, speed: 380, points: 200, rows: [1, 4], hop: 170, hopLanding: 0.45 },
    { name: 'Copter', height: 620, speed: 380, points: 200, rows: [2, 4], altitude: [900, 1400], bob: 40, machine: true },
    { name: 'Dove', height: 330, speed: 300, points: 250, rows: [0, 3], altitude: [400, 1000], bob: 50 },
    { name: 'Fairy', height: 460, speed: 220, points: 250, rows: [0, 3], facesRight: true, altitude: [350, 900], bob: 70 },
    { name: 'Wasp', height: 260, speed: 330, points: 300, rows: [0, 2], facesRight: true, altitude: [300, 900], bob: 60 },
];

/** They are all drawn bigger than life, to be seen. */
const CRITTER_SCALE = 1.3;
/** Half the width of the view, with a little room for the camera's shake. */
export const VIEW_HALF_WIDTH = 1530;
/** Seconds of one drift up and down in flight. */
const BOB_SECONDS = 2.4;
/** Blinks per second, and what is left of the picture in between. Slow enough not to flicker. */
const BLINK_RATE = 2;
const BLINK_ALPHA = 0.15;

/** Someone or something that crosses the field on its own business. */
export class Critter implements Creature {
    gone = false;
    readonly row: number;
    readonly groundZ: number;
    private readonly kind: CritterKind;
    private readonly picture: Picture;
    private readonly groundScale: number;
    private readonly scaleX: number;
    private readonly scaleZ: number;
    private readonly speed: number;
    private readonly baseZ: number;
    /** Out of view past this. */
    private readonly edgeX: number;
    private x: number;
    private age = randomRange(0, BOB_SECONDS);
    private spin?: HitSpin;

    static readonly numKinds = KINDS.length;
    static kindNames(): string[] {
        return KINDS.map((kind) => kind.name);
    }

    constructor(private readonly scene: Phaser.Scene, kindIndex: number, index: number, row?: number) {
        this.kind = KINDS[kindIndex];
        this.row = row ?? randomInt(...this.kind.rows);
        this.groundZ = ROW_GROUND_Z[this.row];
        this.groundScale = scaleAt(this.groundZ);
        const goesRight = randomBool();
        const pace = randomRange(0.9, 1.15);
        // Bigger, those on the ground take longer steps: their feet must not slide.
        const speed = this.kind.speed * (this.kind.altitude ? 1 : CRITTER_SCALE);
        this.speed = (goesRight ? 1 : -1) * speed * pace * this.groundScale / scaleAt(BASE_SPEED_GROUND_Z);

        this.picture = new Picture(scene, 'critters', this.kind.name);
        this.picture.playing = true;
        this.picture.rate = pace;
        this.picture.image.setDepth(Countryside.depthOf(this.row, index));
        const { left, top, right, bottom } = this.picture.bounds;
        this.scaleZ = this.kind.height * CRITTER_SCALE * this.groundScale / (bottom - top);
        this.scaleX = goesRight === (this.kind.facesRight ?? false) ? this.scaleZ : -this.scaleZ;

        // Feet a little into the grass, as the horses' hooves.
        this.baseZ = this.groundZ + (randomRange(...(this.kind.altitude ?? [0, 0])) - 10) * this.groundScale;
        this.edgeX = VIEW_HALF_WIDTH + (right - left) * this.scaleZ * 0.5;
        this.x = goesRight ? -this.edgeX : this.edgeX;
        this.place();
    }

    get isTarget(): boolean {
        return !this.spin && !this.gone;
    }

    get isShootable(): boolean {
        return this.kind.shootable ?? true;
    }

    get points(): number {
        return this.kind.points;
    }

    get depth(): number {
        return this.picture.image.depth;
    }

    get anatomy(): Anatomy {
        return { pictures: [this.picture], pieces: 9, guts: 0, blood: 1, machine: this.kind.machine ?? false };
    }

    hit(): void {
        this.spin ??= new HitSpin(this.scene, [this.picture], this.x);
    }

    hits(point: Point): boolean {
        return this.picture.hits(point);
    }

    /** Shows who the notice is about, for as long as it is up. */
    blink(seconds: number): void {
        this.picture.image.setAlpha(frac(seconds * BLINK_RATE) < 0.5 ? BLINK_ALPHA : 1);
    }

    stopBlinking(): void {
        this.picture.image.setAlpha(1);
    }

    update(deltaSeconds: number): void {
        if (this.spin) {
            if (this.spin.advance(deltaSeconds)) {
                this.destroy();
            }
            return;
        }
        this.age += deltaSeconds;
        this.picture.advance(deltaSeconds);
        this.x += this.speed * deltaSeconds;
        this.place();
        if (this.x * Math.sign(this.speed) > this.edgeX) {
            this.destroy();
        }
    }

    destroy(): void {
        this.gone = true;
        this.spin?.destroy();
        this.picture.destroy();
    }

    private place(): void {
        const { bob = 0, hop = 0, hopLanding = 0 } = this.kind;
        const lift = bob * Math.sin(this.age * 2 * Math.PI / BOB_SECONDS)
            + hop * CRITTER_SCALE * Math.sin((this.picture.phase - hopLanding) * Math.PI) ** 2;
        this.picture.place(this.x, this.baseZ + lift * this.groundScale, this.scaleX, this.scaleZ);
    }
}
