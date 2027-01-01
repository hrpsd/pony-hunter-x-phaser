import Phaser from 'phaser';
import { wrap, type Point } from '../util';
import { FIELD_PERIOD, NUM_ROWS, ROW_GROUND_Z, SCROLL_SPEED, VIEW_LEFT, parallaxAt } from './ground';

interface LayerSpec {
    name: string;
    w: number;
    h: number;
    /** Texels per plane unit. */
    tpu: number;
    topZ: number;
    leftX: number;
    tile: number;
}

interface FieldData {
    layers: LayerSpec[];
    /** Size of the full-size texture, that the sprites' places are given in. */
    width: number;
    height: number;
    coverCell: number;
    sprites: [x: number, y: number, w: number, h: number, footX: number, footY: number][];
    items: [sprite: number, x: number, baseZ: number, unitsPerTexel: number, flip: number, flat: number][];
}

interface Layer {
    images: Phaser.GameObjects.Image[];
    period: number;
    leftX: number;
    parallax: number;
    /** Speed of its own, in plane units per second: the clouds'. */
    drift: number;
    offset: number;
}

/** A bush, fern or tree that stops shots. */
interface Cover {
    x: number;
    parallax: number;
    baseZ: number;
    left: number;
    top: number;
    width: number;
    height: number;
    flip: boolean;
    sprite: FieldData['sprites'][number];
}

/**
 * Room for what goes between two groups of scenery. Group g of the field, which stands in front of the g farthest rows,
 * is at depth g * DEPTH_STEP; the horses of a row are between the group behind it and the one in front.
 */
const DEPTH_STEP = 10000;
const FRONT_TREES_DEPTH = (NUM_ROWS + 1) * DEPTH_STEP;
/** Over all the scenery. */
export const FLIGHT_DEPTH = FRONT_TREES_DEPTH + DEPTH_STEP;
export const CROSSHAIR_DEPTH = FLIGHT_DEPTH + DEPTH_STEP;

/** Things lower than this, in plane units, let the shots through: grass and flowers. */
const MIN_COVER_HEIGHT = 110;

const LAYERS: Record<string, { parallax: number; drift?: number; depth: number }> = {
    Sky: { parallax: 0, depth: -6 },
    Clouds: { parallax: 0.01, drift: 3, depth: -5 },
    Mountains: { parallax: 0.02, depth: -4 },
    FarHills: { parallax: 0.035, depth: -3 },
    FieldGround: { parallax: parallaxAt(440), depth: -2 },
    FrontTrees: { parallax: 1.6, depth: FRONT_TREES_DEPTH },
};

/** The countryside going by: the backdrop, and the field with all that grows in it. */
export class Countryside {
    /** How far the ground has gone by, before parallax. */
    private travel = 0;
    private readonly layers: Layer[] = [];
    private readonly groups: Phaser.GameObjects.SpriteGPULayer[] = [];
    private readonly covers: Cover[] = [];
    private readonly coverBits: Uint8Array;
    private readonly coverCell: number;
    private readonly coverStride: number;

    constructor(scene: Phaser.Scene) {
        const data = scene.cache.json.get('field') as FieldData;
        this.coverBits = new Uint8Array(scene.cache.binary.get('cover') as ArrayBuffer);
        this.coverCell = data.coverCell;
        this.coverStride = data.width / data.coverCell;
        for (const spec of data.layers) {
            this.addLayer(scene, spec);
        }
        this.addField(scene, data);
        this.update(0);
    }

    /** Depth of a creature of a row, over those with a lower index. It leaves room for a second picture over the first. */
    static depthOf(row: number, index: number): number {
        return (NUM_ROWS - 1 - row) * DEPTH_STEP + 1 + (index * 2) % (DEPTH_STEP - 10);
    }

    update(deltaSeconds: number): void {
        this.travel += SCROLL_SPEED * deltaSeconds;
        for (const layer of this.layers) {
            layer.offset = wrap(layer.offset + (SCROLL_SPEED * layer.parallax + layer.drift) * deltaSeconds, layer.period);
            // The picture is repeated from just left of the view.
            const first = VIEW_LEFT - wrap(VIEW_LEFT - (layer.leftX - layer.offset), layer.period);
            layer.images.forEach((image, index) => {
                image.x = first + index * layer.period;
            });
        }
        for (const group of this.groups) {
            group.timeElapsed = this.travel / SCROLL_SPEED * 1000;
        }
    }

    /** Whether something in front of the ground at groundZ would stop a shot at a point of the plane. */
    isCoveredAt(point: Point, groundZ: number): boolean {
        for (const cover of this.covers) {
            const down = cover.top - point.z;
            if (cover.baseZ >= groundZ || down < 0 || down > cover.height) {
                continue;
            }
            const across = wrap(point.x - (cover.x - this.travel * cover.parallax) - cover.left, FIELD_PERIOD);
            if (across > cover.width) {
                continue;
            }
            const [left, top, width, height] = cover.sprite;
            const u = across / cover.width;
            const x = Math.floor((left + (cover.flip ? 1 - u : u) * width) / this.coverCell);
            const y = Math.floor((top + down / cover.height * height) / this.coverCell);
            const cell = y * this.coverStride + x;
            if (this.coverBits[cell >> 3] & (1 << (cell & 7))) {
                return true;
            }
        }
        return false;
    }

    private addLayer(scene: Phaser.Scene, spec: LayerSpec): void {
        const { parallax, drift = 0, depth } = LAYERS[spec.name];
        const images = Array.from({ length: spec.tile ? 2 : 1 }, () => scene.add
            .image(spec.leftX, -spec.topZ, `layer-${spec.name.toLowerCase()}`)
            .setOrigin(0, 0)
            .setScale(1 / spec.tpu)
            .setDepth(depth));
        if (spec.tile) {
            this.layers.push({ images, period: spec.w / spec.tpu, leftX: spec.leftX, parallax, drift, offset: 0 });
        }
    }

    private addField(scene: Phaser.Scene, data: FieldData): void {
        const texture = scene.textures.get('field');
        const shrink = data.width / texture.getSourceImage().width;
        // Whole texels of the smaller texture, around the sprite: the layer's frames cannot start between two.
        const feet = data.sprites.map(([x, y, w, h, footX, footY], index) => {
            const left = Math.floor(x / shrink);
            const top = Math.floor(y / shrink);
            const width = Math.ceil((x + w) / shrink) - left;
            const height = Math.ceil((y + h) / shrink) - top;
            texture.add(`${index}`, 0, left, top, width, height);
            return { originX: ((x + footX) / shrink - left) / width, originY: ((y + footY) / shrink - top) / height };
        });

        // Far to near already, after the flat patches of turf, which lie under everything that stands.
        const groups: FieldData['items'][] = Array.from({ length: NUM_ROWS + 1 }, () => []);
        for (const item of data.items) {
            const [, , baseZ, , , flat] = item;
            groups[flat ? 0 : ROW_GROUND_Z.filter((rowZ) => baseZ < rowZ).length].push(item);
        }
        groups.forEach((items, group) => {
            const layer = scene.add.spriteGPULayer(texture, items.length);
            layer.setDepth(group * DEPTH_STEP);
            // Its clock is the way the ground has gone, so that it stops with the game and agrees with isCoveredAt.
            layer.timePaused = true;
            for (const [index, x, baseZ, unitsPerTexel, flip, flat] of items) {
                const sprite = data.sprites[index];
                const [, , w, h, footX, footY] = sprite;
                const left = (flip ? footX - w : -footX) * unitsPerTexel;
                const top = baseZ + footY * unitsPerTexel;
                const width = w * unitsPerTexel;
                const height = h * unitsPerTexel;
                const parallax = parallaxAt(baseZ);

                // It goes a whole period to the left, from where it comes into view, and starts over.
                const start = VIEW_LEFT - (left + width);
                const milliseconds = FIELD_PERIOD / (SCROLL_SPEED * parallax) * 1000;
                layer.addMember({
                    x: {
                        base: start + FIELD_PERIOD,
                        amplitude: -FIELD_PERIOD,
                        duration: milliseconds,
                        delay: wrap(x - start, FIELD_PERIOD) / FIELD_PERIOD * milliseconds,
                        ease: 'Linear',
                        yoyo: false,
                        loop: true,
                    },
                    y: -baseZ,
                    frame: `${index}`,
                    ...feet[index],
                    scaleX: (flip ? -1 : 1) * unitsPerTexel * shrink,
                    scaleY: unitsPerTexel * shrink,
                    creationTime: 0,
                } as Phaser.Types.GameObjects.SpriteGPULayer.Member);
                if (!flat && height > MIN_COVER_HEIGHT) {
                    this.covers.push({ x, parallax, baseZ, left, top, width, height, flip: flip !== 0, sprite });
                }
            }
            this.groups.push(layer);
        });
    }
}
