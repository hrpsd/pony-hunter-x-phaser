import Phaser from 'phaser';
import type { Picture } from '../art';
import { solidBox } from '../art';
import { CAMERA_DISTANCE } from './ground';

const DEGREES = Math.PI / 180;
/** Spin speed at the hit, and the one at which the creature goes, in radians per second. */
const START_SPEED = 1800 * DEGREES;
const END_SPEED = 150 * DEGREES;
/** How fast the spin dies away, per second. */
const SLOWDOWN = 1.5;
/** Upright strips a picture is cut into, each flat, to show it in perspective. */
const STRIPS = 20;

/** The end of a creature that was hit: frozen in its pose, it spins about its upright axis, and goes edge-on. */
export class HitSpin {
    private angle = 0;
    private speed = START_SPEED;
    /** The angle at which it is seen edge-on: a quarter turn, but for the camera seeing what is off to the side aslant. */
    private readonly edgeOn: number;
    private readonly meshes: { mesh: Phaser.GameObjects.Mesh2D; picture: Picture }[];

    /** Takes the place of the pictures, which turn about x. */
    constructor(scene: Phaser.Scene, pictures: Picture[], private readonly x: number) {
        this.edgeOn = Math.atan2(CAMERA_DISTANCE, x);
        this.meshes = pictures.map((picture) => {
            const { frame, texture, depth, tintTopLeft } = picture.image;
            const box = solidBox(frame, picture.size);
            const vertices: number[] = [];
            const indices: number[] = [];
            for (let strip = 0; strip <= STRIPS; ++strip) {
                const u = Phaser.Math.Linear(frame.u0, frame.u1, strip / STRIPS);
                vertices.push(0, 0, u, frame.v0, 0, 0, u, frame.v1);
                if (strip < STRIPS) {
                    const at = strip * 2;
                    indices.push(at, at + 1, at + 2, frame.sourceIndex, at + 2, at + 1, at + 3, frame.sourceIndex);
                }
            }
            const mesh = scene.add.mesh2d(0, 0, texture, vertices, indices);
            mesh.setRenderAsTriangles(true).setTint(tintTopLeft).setDepth(depth);
            mesh.setData('box', box);
            picture.image.setVisible(false);
            return { mesh, picture };
        });
        this.draw();
    }

    /** Returns whether it is gone. */
    advance(deltaSeconds: number): boolean {
        // Never slower than END_SPEED. Once that slow, it goes as it turns edge-on, which comes every half turn.
        this.speed = Math.max(this.speed, END_SPEED);
        const turned = this.angle + this.speed * deltaSeconds;
        if (this.speed <= END_SPEED && turned >= this.edgeOn + Math.ceil((this.angle - this.edgeOn) / Math.PI) * Math.PI) {
            return true;
        }
        this.angle = turned;
        this.speed *= Math.exp(-SLOWDOWN * deltaSeconds);
        this.draw();
        return false;
    }

    destroy(): void {
        for (const { mesh } of this.meshes) {
            mesh.destroy();
        }
    }

    private draw(): void {
        const cos = Math.cos(this.angle);
        const sin = Math.sin(this.angle);
        for (const { mesh, picture } of this.meshes) {
            const box = mesh.getData('box') as ReturnType<typeof solidBox>;
            const pivot = picture.pivot;
            const top = (box.top - pivot.z) * picture.scaleZ - picture.z;
            const bottom = (box.bottom - pivot.z) * picture.scaleZ - picture.z;
            for (let strip = 0; strip <= STRIPS; ++strip) {
                const across = picture.x - this.x + (Phaser.Math.Linear(box.left, box.right, strip / STRIPS) - pivot.x) * picture.scaleX;
                // What turns away from the camera shrinks towards the middle of the view, and the other side grows.
                const nearness = CAMERA_DISTANCE / (CAMERA_DISTANCE + across * sin);
                const x = (this.x + across * cos) * nearness;
                const at = strip * 8;
                mesh.vertices[at] = x;
                mesh.vertices[at + 1] = top * nearness;
                mesh.vertices[at + 4] = x;
                mesh.vertices[at + 5] = bottom * nearness;
            }
        }
    }
}
