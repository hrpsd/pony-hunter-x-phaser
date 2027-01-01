import Phaser from 'phaser';
import type { Point } from './util';

interface Animation {
    fps: number;
    /** Size of the pictures in art units, which are the texels of the original art. */
    size: [number, number];
    /** The point the pictures are placed by, from 0 to 1 right and down. */
    pivot: [number, number];
    /** The picture of each frame, by its name in the atlases. */
    frames: string[];
}

/** Bits, row by row, that tell where a picture is solid: cell size, first byte, then the box they cover, in cells. */
type Mask = [cell: number, offset: number, x: number, y: number, width: number, height: number];

export interface Rect {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

/** The pictures' animations and hit masks, shared by all the creatures. */
class Art {
    private animations: Record<string, Animation> = {};
    private masks: Record<string, Mask> = {};
    private bits = new Uint8Array();

    load(scene: Phaser.Scene): void {
        const data = scene.cache.json.get('art') as { animations: Record<string, Animation>; masks: Record<string, Mask> };
        this.animations = { ...data.animations };
        this.masks = data.masks;
        this.bits = new Uint8Array(scene.cache.binary.get('hitmasks') as ArrayBuffer);
        // The props are single pictures, at the scale of the original art but for the crosshair.
        const props = scene.textures.get('props');
        for (const name of props.getFrameNames()) {
            const frame = props.get(name);
            const pivot: [number, number] = name === 'parachute' ? [0.5, 1] : name === 'crate' ? [0.5, 0] : [0.5, 0.5];
            this.animations[name] = { fps: 1, size: [frame.realWidth, frame.realHeight], pivot, frames: [name] };
        }
    }

    animation(name: string): Animation {
        const animation = this.animations[name];
        if (!animation) {
            throw new Error(`No animation called ${name}`);
        }
        return animation;
    }

    /** Whether a picture is solid at a point given in art units from its top left corner. */
    isSolid(picture: string, u: number, v: number): boolean {
        const mask = this.masks[picture];
        if (!mask) {
            return false;
        }
        const [cell, offset, left, top, width, height] = mask;
        const x = Math.floor(u / cell) - left;
        const y = Math.floor(v / cell) - top;
        if (x < 0 || y < 0 || x >= width || y >= height) {
            return false;
        }
        const index = y * width + x;
        return (this.bits[offset + (index >> 3)] & (1 << (index & 7))) !== 0;
    }
}

export const art = new Art();

/** The box around what a picture shows, in art units from its top left corner. */
export function solidBox(frame: Phaser.Textures.Frame, size: readonly [number, number]): Rect {
    // Where the atlas says the picture was, before it was trimmed. Phaser's types leave it out.
    const trim = (frame as unknown as { data: { spriteSourceSize: { x: number; y: number; w: number; h: number } } }).data.spriteSourceSize;
    const unitX = size[0] / frame.realWidth;
    const unitY = size[1] / frame.realHeight;
    return { left: trim.x * unitX, top: trim.y * unitY, right: (trim.x + trim.w) * unitX, bottom: (trim.y + trim.h) * unitY };
}

/** An animated picture on the plane: what a flipbook component is in Unreal. */
export class Picture {
    readonly image: Phaser.GameObjects.Image;
    /** Animation speed, 1 being its own frame rate. */
    rate = 1;
    playing = false;
    /** The point it is placed by, on the plane. */
    x = 0;
    z = 0;
    /** Plane units per art unit; mirrored if scaleX is negative. */
    scaleX = 1;
    scaleZ = 1;
    /** Clockwise, in radians. */
    rotation = 0;
    private animation: Animation;
    private looping = true;
    private time = 0;

    constructor(private readonly scene: Phaser.Scene, private readonly texture: string, name: string) {
        this.animation = art.animation(name);
        this.image = scene.add.image(0, 0, texture, this.animation.frames[0]);
        this.play(name);
        this.playing = false;
    }

    /** Shows an animation from its start. */
    play(name: string, looping = true): void {
        this.animation = art.animation(name);
        this.looping = looping;
        this.playing = true;
        this.time = 0;
        this.image.setFrame(this.animation.frames[0]);
        this.image.setOrigin(...this.animation.pivot);
    }

    advance(deltaSeconds: number): void {
        if (!this.playing) {
            return;
        }
        this.time += deltaSeconds * this.rate;
        if (this.time >= this.duration) {
            if (this.looping) {
                this.time %= this.duration;
            } else {
                this.time = this.duration;
                this.playing = false;
            }
        }
        const name = this.frameName;
        if (this.image.frame.name !== name) {
            this.image.setFrame(name);
        }
    }

    get duration(): number {
        return this.animation.frames.length / this.animation.fps;
    }

    /** How far through the animation it is, from 0 to 1. */
    get phase(): number {
        return this.time / this.duration;
    }

    get frameIndex(): number {
        return Math.min(this.animation.frames.length - 1, Math.floor(this.time * this.animation.fps));
    }

    get frameName(): string {
        return this.animation.frames[this.frameIndex];
    }

    get size(): readonly [number, number] {
        return this.animation.size;
    }

    /** The box around all that the animation shows, in art units: what Unreal calls its render bounds. */
    get bounds(): Rect {
        const all: Rect = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
        for (const name of new Set(this.animation.frames)) {
            const box = solidBox(this.scene.textures.getFrame(this.texture, name), this.size);
            all.left = Math.min(all.left, box.left);
            all.top = Math.min(all.top, box.top);
            all.right = Math.max(all.right, box.right);
            all.bottom = Math.max(all.bottom, box.bottom);
        }
        return all;
    }

    get pivot(): Point {
        return { x: this.animation.pivot[0] * this.size[0], z: this.animation.pivot[1] * this.size[1] };
    }

    place(x: number, z: number, scaleX: number, scaleZ: number, rotation = 0): void {
        this.x = x;
        this.z = z;
        this.scaleX = scaleX;
        this.scaleZ = scaleZ;
        this.rotation = rotation;
        const frame = this.image.frame;
        this.image.setPosition(x, -z);
        this.image.setScale(scaleX * this.size[0] / frame.realWidth, scaleZ * this.size[1] / frame.realHeight);
        this.image.rotation = rotation;
    }

    /** Whether the plane is covered at a point by a solid part of the picture. */
    hits(point: Point): boolean {
        if (!this.image.visible || this.scaleX === 0 || this.scaleZ === 0) {
            return false;
        }
        const dx = point.x - this.x;
        const dy = this.z - point.z;
        const cos = Math.cos(this.rotation);
        const sin = Math.sin(this.rotation);
        const pivot = this.pivot;
        const u = pivot.x + (dx * cos + dy * sin) / this.scaleX;
        const v = pivot.z + (dy * cos - dx * sin) / this.scaleZ;
        return art.isSolid(this.frameName, u, v);
    }

    destroy(): void {
        this.image.destroy();
    }
}
