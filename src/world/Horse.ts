import Phaser from 'phaser';
import { Picture } from '../art';
import { clamp, encode, hueColor, lerp, randomBool, randomRange, smoothStep, type Point } from '../util';
import { Countryside } from './Countryside';
import type { Anatomy, Creature } from './Creature';
import { BASE_SPEED_GROUND_Z, HORSE_FOOT_DROP, NUM_ROWS, ROW_GROUND_Z, scaleAt } from './ground';
import { HitSpin } from './HitSpin';

/** Base walking speed at the base row, in plane units per second. */
const WALK_SPEED = 150;
/** Walking time before a jumper's first jump, and between its jumps, in seconds. */
const JUMP_INTERVAL = [2, 7] as const;
/** Seconds a row change takes. */
const ROW_CHANGE_SECONDS = 1.6;
/** How much faster a startled horse goes, and for how long. */
const STARTLE_BOOST = 1.7;
const STARTLE_SECONDS = 2.5;
/** Horses come and go this far from the middle of the view. */
const EDGE_X = 2000;

/** Where the body sits in the first and last jump frames relative to the walk frames, in art units, right and up. */
const JUMP_FITS = {
    male: { first: [87, -125], last: [67, -125] },
    female: { first: [89, -104], last: [67, -104] },
} as const;
/** The unicorn line art is bigger than the pony body it covers, so it is shifted onto the body. */
const UNICORN_OFFSETS = {
    male: { walk: [-49, 38], jump: [-65, 48] },
    female: { walk: [-48, 40], jump: [-65, 70] },
} as const;

/** Each new horse is of another hue, far from the last one's. */
let nextHue = Math.floor(Math.random() * 256);

export class Horse implements Creature {
    gone = false;
    groundZ: number;
    scale = 1;
    x: number;
    z = 0;

    private readonly body: Picture;
    private readonly lines: Picture;
    private readonly unicorn = randomBool();
    private readonly gender = randomBool() ? 'male' : 'female';
    /** 1 to the right of the view, -1 to the left. */
    private readonly direction: number;
    private currentRow: number;
    private targetRow: number;
    private rowChangeDelay = 0;
    /** Progress of the row change from 0 to 1; 0 when none is under way. */
    private rowBlend = 0;
    /** Seconds left of hurrying after a startle, and whether it still owes a jump. */
    private startleTime = 0;
    private startleJump = false;
    private readonly jumper: boolean;
    private jumpCountdown = randomRange(...JUMP_INTERVAL);
    private action: 'walk' | 'jump' = 'walk';
    /** How far it is raised while it jumps, in art units, as the jump frames sit lower on their canvas. */
    private jumpLift = 0;
    private lastWalkFrame = 0;
    private speed = 0;
    private spin?: HitSpin;

    constructor(private readonly scene: Phaser.Scene, row: number, private readonly pace: number, jumperShare: number, private readonly index: number) {
        this.currentRow = this.targetRow = row;
        this.groundZ = ROW_GROUND_Z[row];
        // Odd rows go left, even rows right.
        this.direction = row % 2 === 1 ? -1 : 1;
        this.x = -this.direction * EDGE_X;
        this.jumper = Math.random() < jumperShare;
        // A unicorn is the pony's body under line art of its own.
        this.body = new Picture(scene, 'horses', `pony_${this.gender}_walk_bg`);
        this.lines = new Picture(scene, 'horses', this.linesName());
        this.body.image.setTint(encode(hueColor(nextHue / 255)));
        nextHue = (nextHue + 157) & 255;
        this.setAction('walk');
        this.setDepth(row);
        this.updateGait(0);
        this.place();
    }

    get isTarget(): boolean {
        return !this.spin && !this.gone;
    }

    get isJumping(): boolean {
        return this.action === 'jump';
    }

    /** The row it walks on, or is heading for once past the middle of a row change. */
    get row(): number {
        return this.rowBlend >= 0.5 ? this.targetRow : this.currentRow;
    }

    get depth(): number {
        return this.lines.image.depth;
    }

    get anatomy(): Anatomy {
        return { pictures: [this.body, this.lines], pieces: 13, guts: 5, blood: 1, machine: false };
    }

    /** After a while, it drifts over to another row, growing or shrinking on the way. */
    planRowChange(row: number, delay: number): void {
        this.targetRow = clamp(row, 0, NUM_ROWS - 1);
        this.rowChangeDelay = delay;
    }

    /** Frightened by a shot nearby, it jumps at once and hurries for a while. */
    startle(): void {
        this.startleTime = STARTLE_SECONDS;
        if (!this.isJumping) {
            this.startleJump = true;
            this.jumpCountdown = 0;
        }
    }

    hit(): void {
        this.spin ??= new HitSpin(this.scene, [this.body, this.lines], this.x);
    }

    hits(point: Point): boolean {
        return this.lines.hits(point) || this.body.hits(point);
    }

    update(deltaSeconds: number): void {
        if (this.spin) {
            if (this.spin.advance(deltaSeconds)) {
                this.destroy();
            }
            return;
        }
        this.updateGait(deltaSeconds);
        this.body.advance(deltaSeconds);
        this.lines.advance(deltaSeconds);
        this.updateJump(deltaSeconds);
        this.x += this.speed * deltaSeconds;
        this.place();
        if (this.x * this.direction > EDGE_X) {
            this.destroy();
        }
    }

    destroy(): void {
        this.gone = true;
        this.spin?.destroy();
        this.body.destroy();
        this.lines.destroy();
    }

    private updateGait(deltaSeconds: number): void {
        if (this.targetRow !== this.currentRow) {
            this.updateRowChange(deltaSeconds);
        }
        // The lower the ground, the nearer it is, so the bigger and faster its horses.
        this.scale = scaleAt(this.groundZ);
        this.startleTime = Math.max(0, this.startleTime - deltaSeconds);
        const pace = this.pace * (this.startleTime > 0 ? STARTLE_BOOST : 1);
        this.speed = this.direction * WALK_SPEED * pace * this.scale / scaleAt(BASE_SPEED_GROUND_Z);
        // The hooves keep pace with the ground.
        this.body.rate = this.lines.rate = 1.5 * pace;
    }

    private updateRowChange(deltaSeconds: number): void {
        if (this.rowChangeDelay > 0) {
            this.rowChangeDelay -= deltaSeconds;
            return;
        }
        const wasBeforeHalf = this.rowBlend < 0.5;
        this.rowBlend = Math.min(1, this.rowBlend + deltaSeconds / ROW_CHANGE_SECONDS);
        this.groundZ = lerp(ROW_GROUND_Z[this.currentRow], ROW_GROUND_Z[this.targetRow], smoothStep(0, 1, this.rowBlend));
        if (wasBeforeHalf && this.rowBlend >= 0.5) {
            // Among the new row's scenery past halfway.
            this.setDepth(this.targetRow);
        }
        if (this.rowBlend >= 1) {
            this.currentRow = this.targetRow;
            this.rowBlend = 0;
        }
    }

    /**
     * Jumpers leap now and then, keeping their pace. A jump starts as the walk comes round to its first frame, the pose
     * closest to the jump's first one, and the walk starts again from there. The horse is moved at each switch to keep
     * its body in place, as the jump frames have it elsewhere on their canvas.
     */
    private updateJump(deltaSeconds: number): void {
        const fit = JUMP_FITS[this.gender];
        if (this.isJumping) {
            if (!this.body.playing) {
                this.jumpCountdown = randomRange(...JUMP_INTERVAL);
                this.setAction('walk');
                this.x += fit.last[0] * this.scale * this.mirror;
                this.jumpLift = 0;
                this.lastWalkFrame = 0;
            }
        } else if (this.jumper || this.startleJump) {
            this.jumpCountdown -= deltaSeconds;
            const frame = this.body.frameIndex;
            if (this.jumpCountdown < 0 && frame < this.lastWalkFrame) {
                this.startleJump = false;
                this.setAction('jump');
                this.x -= fit.first[0] * this.scale * this.mirror;
                this.jumpLift = -fit.first[1];
            }
            this.lastWalkFrame = frame;
        }
    }

    /** The art faces left. */
    private get mirror(): number {
        return -this.direction;
    }

    private linesName(): string {
        return `${this.unicorn ? 'unicorn' : 'pony'}_${this.gender}_${this.action}_fg`;
    }

    private setAction(action: 'walk' | 'jump'): void {
        this.action = action;
        this.body.play(`pony_${this.gender}_${action}_bg`, action === 'walk');
        this.lines.play(this.linesName(), action === 'walk');
    }

    private setDepth(row: number): void {
        const depth = Countryside.depthOf(row, this.index);
        this.body.image.setDepth(depth);
        this.lines.image.setDepth(depth + 1);
    }

    private place(): void {
        // Hooves a little into the grass.
        this.z = this.groundZ + (HORSE_FOOT_DROP - 10 + this.jumpLift) * this.scale;
        const scaleX = this.scale * this.mirror;
        this.body.place(this.x, this.z, scaleX, this.scale);
        const [offsetX, offsetZ] = this.unicorn ? UNICORN_OFFSETS[this.gender][this.action] : [0, 0];
        this.lines.place(this.x + offsetX * scaleX, this.z + offsetZ * this.scale, scaleX, this.scale);
    }
}
