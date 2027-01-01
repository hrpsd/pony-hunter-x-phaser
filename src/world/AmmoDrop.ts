import Phaser from 'phaser';
import { Picture } from '../art';
import { clamp01, lerp, randomRange, type Point } from '../util';
import { Countryside, FLIGHT_DEPTH } from './Countryside';
import type { Creature } from './Creature';
import { ROW_GROUND_Z, groundSpeed, scaleAt } from './ground';

/** Sizes at scale 1, in plane units. */
const PARACHUTE_HEIGHT = 560;
const CRATE_HEIGHT = 270;
/** Plane units per second at scale 1. */
const FALL_SPEED = 420;
/** How far it swings to each side, and the seconds of one swing, there and back. */
const SWING_ANGLE = 9 * Math.PI / 180;
const SWING_SECONDS = 2.6;
/** Height over the ground, at scale 1, under which the swing dies away. */
const SETTLE_HEIGHT = 350;
/** Top of the view, with a little room for the camera's shake. */
const VIEW_TOP_Z = 880;
/** Seconds the crate stays on the ground, the last of them fading. */
const GROUND_SECONDS = 4;
const FADE_SECONDS = 0.6;
/** Seconds the parachute takes to fold on the ground, or to blow away once the crate is caught. */
const FOLD_SECONDS = 0.7;
/** Seconds the crate takes to fly to the gauge. */
const FLIGHT_SECONDS = 0.45;
/** How fast the parachute rises once it is rid of the crate, in plane units per second at scale 1. */
const RISE_SPEED = 500;

/** A crate of cartridges under a parachute. Shot, it flies to the ammo gauge. */
export class AmmoDrop implements Creature {
    gone = false;
    readonly groundZ: number;
    private readonly groundScale: number;
    private readonly parachute: Picture;
    private readonly crate: Picture;
    private readonly parachuteScale: number;
    private readonly crateScale: number;
    private readonly swingStart = randomRange(0, SWING_SECONDS);
    private phase: 'falling' | 'landed' | 'caught' = 'falling';
    private age = 0;
    /** The top of the canopy, that it hangs from, and the knot between the parachute and the crate. */
    private readonly top: Point;
    private knot: Point = { x: 0, z: 0 };
    private tilt = 0;
    private caughtFrom: Point = { x: 0, z: 0 };
    private caughtTo: Point = { x: 0, z: 0 };

    constructor(scene: Phaser.Scene, readonly row: number, x: number, index: number) {
        this.groundZ = ROW_GROUND_Z[row];
        this.groundScale = scaleAt(this.groundZ);
        this.parachute = new Picture(scene, 'props', 'parachute');
        this.crate = new Picture(scene, 'props', 'crate');
        const depth = Countryside.depthOf(row, index);
        this.parachute.image.setDepth(depth);
        this.crate.image.setDepth(depth + 1);
        const scaleTo = ({ bounds }: Picture, height: number): number => height * this.groundScale / (bounds.bottom - bounds.top);
        this.parachuteScale = scaleTo(this.parachute, PARACHUTE_HEIGHT);
        this.crateScale = scaleTo(this.crate, CRATE_HEIGHT);
        this.top = { x, z: VIEW_TOP_Z + (PARACHUTE_HEIGHT + CRATE_HEIGHT) * this.groundScale };
        this.hang();
    }

    get isTarget(): boolean {
        return this.phase !== 'caught' && !this.gone;
    }

    get depth(): number {
        return this.crate.image.depth;
    }

    hits(point: Point): boolean {
        return this.crate.hits(point) || this.parachute.hits(point);
    }

    catch(destination: Point): void {
        this.phase = 'caught';
        this.age = 0;
        this.caughtFrom = { ...this.knot };
        this.caughtTo = destination;
        this.crate.image.setAlpha(1).setDepth(FLIGHT_DEPTH);
    }

    update(deltaSeconds: number): void {
        this.age += deltaSeconds;
        // Goes by with the ground it falls to, as the scenery there.
        this.top.x += groundSpeed(this.groundZ) * deltaSeconds;
        if (this.phase === 'falling') {
            // The crate's foot a little into the grass, as the horses' hooves.
            const landed = this.groundZ + (PARACHUTE_HEIGHT + CRATE_HEIGHT - 10) * this.groundScale;
            this.top.z = Math.max(landed, this.top.z - FALL_SPEED * this.groundScale * deltaSeconds);
            if (this.top.z <= landed) {
                this.phase = 'landed';
                this.age = 0;
            }
            this.hang();
        } else if (this.phase === 'landed') {
            this.lie();
        } else {
            this.fly(deltaSeconds);
        }
    }

    destroy(): void {
        this.gone = true;
        this.parachute.destroy();
        this.crate.destroy();
    }

    private hang(): void {
        // It swings less and less as it comes near the ground.
        const length = PARACHUTE_HEIGHT * this.groundScale;
        const height = this.top.z - length - CRATE_HEIGHT * this.groundScale - this.groundZ;
        const calm = clamp01(height / (SETTLE_HEIGHT * this.groundScale));
        this.tilt = this.phase === 'falling' ? SWING_ANGLE * calm * Math.sin((this.swingStart + this.age) * 2 * Math.PI / SWING_SECONDS) : 0;
        this.knot = { x: this.top.x - length * Math.sin(this.tilt), z: this.top.z - length * Math.cos(this.tilt) };
        // Both pictures are seen from the back, as all that Unreal shows on this plane.
        this.parachute.place(this.knot.x, this.knot.z, -this.parachuteScale, this.parachuteScale, this.tilt);
        this.crate.place(this.knot.x, this.knot.z, -this.crateScale, this.crateScale, this.tilt);
    }

    private lie(): void {
        this.hang();
        // The canopy sinks onto the crate and goes; a while later, so does the crate.
        const fold = clamp01(this.age / FOLD_SECONDS);
        this.parachute.place(this.knot.x, this.knot.z, -this.parachuteScale * (1 + 0.25 * fold), this.parachuteScale * (1 - 0.8 * fold * fold));
        this.parachute.image.setAlpha(clamp01((1 - fold) * 2)).setVisible(fold < 1);
        this.crate.image.setAlpha(clamp01((GROUND_SECONDS - this.age) / FADE_SECONDS));
        if (this.age >= GROUND_SECONDS) {
            this.destroy();
        }
    }

    private fly(deltaSeconds: number): void {
        // Freed of its load, the parachute rises and fades.
        const away = clamp01(this.age / FOLD_SECONDS);
        const rise = RISE_SPEED * this.groundScale * deltaSeconds;
        const { x, z, scaleX, scaleZ, image } = this.parachute;
        this.parachute.place(x + rise * Math.sin(this.tilt), z + rise * Math.cos(this.tilt), scaleX, scaleZ, this.tilt);
        image.setAlpha(Math.min(image.alpha, 1 - away));

        // The crate goes to the gauge, faster and faster, and shrinks on the way.
        const flight = clamp01(this.age / FLIGHT_SECONDS);
        const scale = this.crateScale * lerp(1, 0.35, flight);
        this.crate.place(
            lerp(this.caughtFrom.x, this.caughtTo.x, flight * flight),
            lerp(this.caughtFrom.z, this.caughtTo.z, flight * flight),
            -scale, scale, this.tilt,
        );
        this.crate.image.setVisible(flight < 1);
        if (away >= 1 && flight >= 1) {
            this.destroy();
        }
    }
}
