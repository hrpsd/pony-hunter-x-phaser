import Phaser from 'phaser';
import { Picture } from '../art';
import { clamp, randomBool, randomRange, type Point } from '../util';
import type { Anatomy, Creature } from './Creature';
import { VIEW_HALF_WIDTH } from './Critter';
import type { GoreBurst } from './GoreBurst';
import { groundSpeed, scaleAt } from './ground';

const DEGREES = Math.PI / 180;
/** Size of the organs at scale 1, in plane units per art unit. */
const ART_SCALE = 1.25;
/** Fall, at scale 1, in plane units per second per second: as the torn pieces. */
const GRAVITY = 2300;
/** Seconds after which the wobble cannot be seen any more. */
const WOBBLE_SECONDS = 1.2;
/** Drops shed per second on the way. */
const DROPS_PER_SECOND = 30;

/** An organ that fell out of a pony. It flops down, goes by with the ground, and can be shot in turn. */
export class Guts implements Creature {
    static readonly numOrgans = 6;
    gone = false;
    readonly isTarget = true;
    private readonly picture: Picture;
    private readonly groundScale: number;
    private readonly spin: number = randomRange(150, 480) * DEGREES * (randomBool() ? 1 : -1);
    private readonly restAngle = randomRange(-14, 14) * DEGREES;
    private readonly restZ: number;
    private readonly edgeX: number;
    private angle = randomRange(-Math.PI, Math.PI);
    private landed = false;
    private resting = false;
    private wobbleAge = 0;
    private wobbleSize = 0;

    constructor(
        scene: Phaser.Scene,
        organ: number,
        private readonly position: Point,
        private readonly velocity: Point,
        readonly groundZ: number,
        readonly row: number,
        depth: number,
        private readonly source: GoreBurst,
    ) {
        this.groundScale = scaleAt(groundZ);
        this.picture = new Picture(scene, 'props', `organ-${organ}`);
        this.picture.image.setDepth(depth);
        const { left, top, right, bottom } = this.picture.bounds;
        const scale = ART_SCALE * this.groundScale;
        this.edgeX = VIEW_HALF_WIDTH + Math.hypot(right - left, bottom - top) / 2 * scale;
        // A little sunk into the grass, which stands in front of what lies lower.
        this.restZ = groundZ + (bottom - top) / 2 * scale * 0.85 + randomRange(10, 55) * this.groundScale;
        this.place();
    }

    get isInAir(): boolean {
        return !this.landed;
    }

    get depth(): number {
        return this.picture.image.depth;
    }

    get anatomy(): Anatomy {
        return { pictures: [this.picture], pieces: 5, guts: 0, blood: 0.45, machine: false };
    }

    hits(point: Point): boolean {
        return this.picture.hits(point);
    }

    update(deltaSeconds: number): void {
        this.position.x += groundSpeed(this.groundZ) * deltaSeconds;
        if (this.landed && this.position.x < -this.edgeX) {
            this.destroy();
            return;
        }
        if (!this.resting) {
            // A long frame must not throw it through the ground.
            this.fly(Math.min(deltaSeconds, 0.05));
        }
        if (this.landed) {
            this.wobbleAge += deltaSeconds;
            this.angle += (this.restAngle - this.angle) * clamp(9 * deltaSeconds, 0, 1);
        }
        this.place();
    }

    destroy(): void {
        this.gone = true;
        this.picture.destroy();
    }

    private fly(deltaSeconds: number): void {
        this.velocity.z -= GRAVITY * this.groundScale * deltaSeconds;
        this.position.x += this.velocity.x * deltaSeconds;
        this.position.z += this.velocity.z * deltaSeconds;
        if (!this.landed) {
            this.angle += this.spin * deltaSeconds;
            if (Math.random() < DROPS_PER_SECOND * deltaSeconds) {
                this.source.drip(this.position, { x: this.velocity.x * 0.4, z: this.velocity.z * 0.4 }, randomRange(12, 26) * this.groundScale);
            }
        }
        if (this.position.z > this.restZ || this.velocity.z >= 0) {
            return;
        }
        // It flops down: hardly a bounce, but a wobble, the stronger the harder it falls.
        this.position.z = this.restZ;
        this.wobbleSize = clamp(-this.velocity.z / (1400 * this.groundScale), 0.08, 0.45);
        this.wobbleAge = 0;
        if (!this.landed) {
            this.landed = true;
            // By the shorter way to the angle it lies at.
            this.angle = this.restAngle + Phaser.Math.Angle.Wrap(this.angle - this.restAngle);
            this.source.splash({ x: this.position.x, z: this.groundZ + 30 * this.groundScale }, 330 * this.groundScale);
        }
        this.velocity.x *= 0.35;
        this.velocity.z *= -0.25;
        this.resting = this.velocity.z < 90 * this.groundScale;
    }

    private place(): void {
        // Squashed and stretched in turn, about its foot, until the wobble dies away.
        const wobble = this.landed && this.wobbleAge < WOBBLE_SECONDS ? this.wobbleSize * Math.exp(-5 * this.wobbleAge) * Math.cos(20 * this.wobbleAge) : 0;
        const scale = ART_SCALE * this.groundScale;
        const sink = (this.restZ - this.groundZ) * wobble;
        this.picture.place(this.position.x, this.position.z - sink, -scale * (1 + 0.7 * wobble), scale * (1 - wobble), this.angle);
    }
}
