import Phaser from 'phaser';
import { art, solidBox, type Picture, type Rect } from '../art';
import { TornMesh } from '../render/TornMesh';
import { clamp, clamp01, encode, lerp, randomBool, randomInt, randomRange, type Linear, type Point } from '../util';
import type { Anatomy, Creature } from './Creature';
import { groundSpeed, scaleAt } from './ground';
import { Guts } from './Guts';

/** Most drops in the air and splats on the ground at a time. */
const MAX_DROPS = 320;
const MAX_SPLATS = 100;
/** The splats of the drops leave room for the large ones, of the pieces and of the guts. */
const MAX_DROP_SPLATS = 75;
/** Fall, at scale 1, in plane units per second per second. */
const GRAVITY = 2300;
/** Lowest things land, at scale 1, from the ground line of the row: under it, the grass in front hides them. */
const LOWEST_Z = 5;
/** When the pieces, then the splats, fade once all is still, and for how long. The splats also wait for the guts to go. */
const PIECES_FADE_START = 1.8;
const PIECES_FADE_SECONDS = 0.8;
const SPLATS_FADE_START = 3.5;
const SPLATS_FADE_SECONDS = 1.5;
const SPLAT_SPREAD_SECONDS = 0.18;

const WHITE = 0xffffff;
const BLOOD: Linear = [0.55, 0.006, 0.01];
const FLESH: Linear = [0.6, 0.27, 0.2];
/** Black oil, and torn metal. */
const OIL: Linear = [0.03, 0.03, 0.035];
const METAL: Linear = [0.3, 0.32, 0.36];
const OIL_TINT: Linear = [0.05, 0.9, 1];

/** A picture of the creature as it was when hit, with what maps the plane onto it: it may be mirrored, squashed and turned. */
class Layer {
    readonly texture: string;
    readonly sheet: number;
    readonly tint: number;
    /** What the picture covers, in art units, and the straight box around that on the plane. */
    readonly rect: Rect;
    private readonly name: string;
    private readonly frame: Phaser.Textures.Frame;
    private readonly origin: Point;
    private readonly pivot: Point;
    /** Where a step to the right and a step down in the art lead on the plane; they stay square to each other. */
    private readonly right: Point;
    private readonly down: Point;

    constructor(picture: Picture) {
        this.frame = picture.image.frame;
        this.name = picture.frameName;
        this.texture = picture.image.texture.key;
        this.sheet = this.frame.sourceIndex;
        this.tint = picture.image.tintTopLeft;
        this.rect = solidBox(this.frame, picture.size);
        this.origin = { x: picture.x, z: picture.z };
        this.pivot = picture.pivot;
        const cos = Math.cos(picture.rotation);
        const sin = Math.sin(picture.rotation);
        this.right = { x: cos * picture.scaleX, z: -sin * picture.scaleX };
        this.down = { x: -sin * picture.scaleZ, z: -cos * picture.scaleZ };
    }

    toArt(point: Point): Point {
        const { right, down } = this;
        const x = point.x - this.origin.x;
        const z = point.z - this.origin.z;
        return {
            x: this.pivot.x + (x * right.x + z * right.z) / (right.x ** 2 + right.z ** 2),
            z: this.pivot.z + (x * down.x + z * down.z) / (down.x ** 2 + down.z ** 2),
        };
    }

    toPlane(point: Point): Point {
        const across = point.x - this.pivot.x;
        const down = point.z - this.pivot.z;
        return {
            x: this.origin.x + this.right.x * across + this.down.x * down,
            z: this.origin.z + this.right.z * across + this.down.z * down,
        };
    }

    isSolid(point: Point): boolean {
        const at = this.toArt(point);
        return art.isSolid(this.name, at.x, at.z);
    }

    /** The nearest point of the picture, past which its texture has nothing. */
    clampToArt(point: Point): Point {
        return { x: clamp(point.x, this.rect.left, this.rect.right), z: clamp(point.z, this.rect.top, this.rect.bottom) };
    }

    textureAt(point: Point): [u: number, v: number] {
        const { left, top, right, bottom } = this.rect;
        return [
            lerp(this.frame.u0, this.frame.u1, (point.x - left) / (right - left)),
            lerp(this.frame.v0, this.frame.v1, (point.z - top) / (bottom - top)),
        ];
    }
}

interface Piece {
    position: Point;
    velocity: Point;
    angle: number;
    spin: number;
    /** Height of its middle once it lies on the ground. */
    restZ: number;
    size: number;
    landed: boolean;
    resting: boolean;
    /** Drops still to shed on the way. */
    shedding: number;
    /** Its first vertex in the mesh, and where all of them are, around its middle. */
    firstVertex: number;
    shape: Point[];
}

interface Drop {
    position: Point;
    velocity: Point;
    size: number;
    age: number;
    /** A puff of mist lives this long and falls to no ground; 0 for a drop. */
    mistLife: number;
    landZ: number;
}

interface Splat {
    position: Point;
    width: number;
    /** Mirrored if negative. */
    side: number;
    picture: number;
    age: number;
}

/** A corner of a piece, and the piece across the edge that starts there, or -1 on the outside. */
interface Corner extends Point {
    neighbour: number;
}

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.z - b.z);
const between = (a: Point, b: Point, share: number): Point => ({ x: lerp(a.x, b.x, share), z: lerp(a.z, b.z, share) });

/** The part of a box nearer to seeds[index] than to any other seed. */
function makeCell(box: { min: Point; max: Point }, seeds: Point[], index: number): Corner[] {
    let cell: Corner[] = [
        { x: box.min.x, z: box.min.z, neighbour: -1 },
        { x: box.max.x, z: box.min.z, neighbour: -1 },
        { x: box.max.x, z: box.max.z, neighbour: -1 },
        { x: box.min.x, z: box.max.z, neighbour: -1 },
    ];
    const seed = seeds[index];
    seeds.forEach((other, otherIndex) => {
        if (otherIndex === index) {
            return;
        }
        const normal = { x: other.x - seed.x, z: other.z - seed.z };
        const limit = (normal.x * (other.x + seed.x) + normal.z * (other.z + seed.z)) / 2;
        const past = (point: Point): number => normal.x * point.x + normal.z * point.z - limit;
        const cut: Corner[] = [];
        cell.forEach((from, at) => {
            const to = cell[(at + 1) % cell.length];
            const fromPast = past(from);
            const toPast = past(to);
            if (fromPast <= 0) {
                cut.push(from);
            }
            if ((fromPast <= 0) !== (toPast <= 0)) {
                cut.push({ ...between(from, to, fromPast / (fromPast - toPast)), neighbour: fromPast <= 0 ? otherIndex : from.neighbour });
            }
        });
        cell = cut;
    });
    return cell;
}

/** From 0 to 1, always the same for the same numbers. */
function hash(...numbers: number[]): number {
    let state = 0x811c9dc5;
    for (const number of numbers) {
        state = Math.imul(state ^ number, 0x01000193);
        state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d);
    }
    state ^= state >>> 13;
    return (state >>> 0) / 0x100000000;
}

/** The outline of a cell with its inner edges torn: ragged, and the same seen from the pieces on both sides. */
function tearEdges(cell: Corner[], index: number, step: number, seed: number): Point[] {
    const outline: Point[] = [];
    cell.forEach((from, corner) => {
        const to = cell[(corner + 1) % cell.length];
        outline.push(from);
        const { neighbour } = from;
        const length = distance(from, to);
        const steps = Math.min(24, Math.ceil(length / step));
        if (neighbour < 0 || steps < 2) {
            return;
        }
        // Both pieces count the steps from the same end, and take the same side for the first tooth.
        const forward = index < neighbour;
        const sign = (forward ? 1 : -1) / length;
        const across = { x: -(to.z - from.z) * sign, z: (to.x - from.x) * sign };
        for (let at = 1; at < steps; ++at) {
            const tooth = forward ? at : steps - at;
            const reach = step * lerp(-0.75, 0.75, hash(seed, Math.min(index, neighbour), Math.max(index, neighbour), tooth));
            const point = between(from, to, at / steps);
            outline.push({ x: point.x + across.x * reach, z: point.z + across.z * reach });
        }
    });
    return outline;
}

/** Colours along the tear: how much of the picture is left there, and what is added to it. */
interface TornColor {
    /** How far the tear shows, from 0 to 1. */
    torn: number;
    blood: number;
    flesh: number;
}

const scaleColor = (color: number, by: number): number =>
    (Math.round((color >> 16) * by) << 16) | (Math.round((color >> 8 & 255) * by) << 8) | Math.round((color & 255) * by);
const withAlpha = (color: number, alpha: number): number => ((Math.round(clamp01(alpha) * 255) << 24) | color) >>> 0;

/**
 * The end of a creature shot in gore mode: its picture, as it was when hit, is torn into ragged pieces that fly off,
 * bleed, fall to the ground and fade, among drops of blood that leave splats on the grass. The guts are creatures of
 * their own, as they can be shot; the blood stays until they are gone.
 */
export class GoreBurst {
    gone = false;
    private readonly groundZ: number;
    private readonly groundScale: number;
    private readonly splatMesh: TornMesh;
    private readonly pieceMesh: TornMesh;
    private readonly dropMesh: TornMesh;
    private readonly bloodFrames: Phaser.Textures.Frame[];
    private readonly bloodTint: number;
    private pieces: Piece[] = [];
    private readonly drops: Drop[] = [];
    private readonly splats: Splat[] = [];
    private guts: Guts[] = [];
    /** How far all of it has gone by with the ground: the meshes move, not what is in them. */
    private offset = 0;
    /** Seconds since the last piece came to rest, and since the splats began to fade. */
    private restAge = 0;
    private splatsFadeAge = 0;

    /** Tears a creature apart around the point it was shot at. The caller removes the creature, and takes care of the guts. */
    constructor(
        private readonly scene: Phaser.Scene,
        victim: Creature & { anatomy: Anatomy },
        shot: Point,
        addGuts: (guts: Guts) => void,
    ) {
        const { anatomy, groundZ, row } = victim;
        this.groundZ = groundZ;
        this.groundScale = scaleAt(groundZ);
        const layers = anatomy.pictures.map((picture) => new Layer(picture));
        const depth = anatomy.pictures[0].image.depth;
        this.splatMesh = new TornMesh(scene, 'props').setDepth(depth);
        this.pieceMesh = new TornMesh(scene, layers[0].texture).setDepth(depth + 0.1);
        this.dropMesh = new TornMesh(scene, 'props').setDepth(depth + 0.2);
        this.bloodFrames = [0, 1, 2, 3].map((index) => scene.textures.getFrame('props', `blood-${index}`));
        this.bloodTint = anatomy.machine ? encode(OIL_TINT) : WHITE;

        const box = this.boxAround(layers);
        const width = box.max.x - box.min.x;
        const height = box.max.z - box.min.z;

        // Points of the creature's body, to tear it around and to bleed from.
        const spacing = Math.sqrt(width * height / 1600);
        const body: Point[] = [];
        for (let z = box.min.z + spacing / 2; z < box.max.z; z += spacing) {
            for (let x = box.min.x + spacing / 2; x < box.max.x; x += spacing) {
                if (layers.some((layer) => layer.isSolid({ x, z }))) {
                    body.push({ x, z });
                }
            }
        }
        if (body.length === 0) {
            body.push(shot);
        }
        this.tearBody(anatomy, layers, box, body, spacing, shot);
        this.bleed(anatomy.blood, body, shot, height);

        // And a pool where it stood.
        const foot = { x: (box.min.x + box.max.x) / 2, z: groundZ + 45 * this.groundScale };
        this.addSplat(foot, Math.max(0.75 * height, 200 * this.groundScale));
        this.addSplat({ x: foot.x + randomRange(-0.3, 0.3) * height, z: foot.z + 20 * this.groundScale }, 0.5 * height);
        this.spillGuts(anatomy.guts, box, row, depth + 1, addGuts);
        this.drawPieces();
        this.drawBlood();
    }

    /** Blood of the guts: a drop on their way, and the splat they land in. */
    drip(position: Point, velocity: Point, size: number): void {
        this.addDrop(this.toMesh(position), velocity, size);
    }

    splash(position: Point, width: number): void {
        const at = this.toMesh(position);
        this.addSplat(at, width);
        for (let index = 0; index < 8; ++index) {
            this.addDrop({ ...at }, this.thrown(randomRange(-320, 320), randomRange(140, 460)), randomRange(10, 24) * this.groundScale);
        }
    }

    update(deltaSeconds: number): void {
        // A long frame must not throw the pieces through the ground.
        const step = Math.min(deltaSeconds, 0.05);
        // All goes by with the ground, as the scenery there.
        this.offset += groundSpeed(this.groundZ) * deltaSeconds;
        for (const mesh of [this.splatMesh, this.pieceMesh, this.dropMesh]) {
            mesh.x = this.offset;
        }
        for (const piece of this.pieces) {
            this.movePiece(piece, step);
        }
        this.moveDrops(step);
        for (const splat of this.splats) {
            splat.age += deltaSeconds;
        }
        if (this.pieces.every((piece) => piece.resting)) {
            this.restAge += deltaSeconds;
        }
        this.guts = this.guts.filter((organ) => !organ.gone);
        if (this.restAge > SPLATS_FADE_START && this.guts.length === 0) {
            this.splatsFadeAge += deltaSeconds;
        }
        this.drawPieces();
        this.drawBlood();
        if (this.splatsFadeAge > SPLATS_FADE_SECONDS) {
            this.destroy();
        }
    }

    destroy(): void {
        this.gone = true;
        this.splatMesh.destroy();
        this.pieceMesh.destroy();
        this.dropMesh.destroy();
    }

    private toMesh(position: Point): Point {
        return { x: position.x - this.offset, z: position.z };
    }

    /** A speed given at scale 1. */
    private thrown(x: number, z: number): Point {
        return { x: x * this.groundScale, z: z * this.groundScale };
    }

    private boxAround(layers: Layer[]): { min: Point; max: Point } {
        const corners = layers.flatMap((layer) => {
            const { left, top, right, bottom } = layer.rect;
            return [{ x: left, z: top }, { x: right, z: top }, { x: left, z: bottom }, { x: right, z: bottom }].map((corner) => layer.toPlane(corner));
        });
        return {
            min: { x: Math.min(...corners.map(({ x }) => x)), z: Math.min(...corners.map(({ z }) => z)) },
            max: { x: Math.max(...corners.map(({ x }) => x)), z: Math.max(...corners.map(({ z }) => z)) },
        };
    }

    private tearBody(anatomy: Anatomy, layers: Layer[], box: { min: Point; max: Point }, body: Point[], spacing: number, shot: Point): void {
        const height = box.max.z - box.min.z;
        // The middles of the pieces, spread over the body: each new one is the farthest from the others of a few tries.
        const seeds: Point[] = [];
        for (let index = 0; index < Math.min(anatomy.pieces, body.length); ++index) {
            let best = Phaser.Math.RND.pick(body);
            let bestDistance = -1;
            for (let attempt = 0; attempt < 5; ++attempt) {
                const candidate = Phaser.Math.RND.pick(body);
                const nearest = Math.min(...seeds.map((seed) => distance(seed, candidate)));
                if (nearest > bestDistance) {
                    bestDistance = nearest;
                    best = candidate;
                }
            }
            seeds.push(best);
        }
        const sums = seeds.map(() => ({ x: 0, z: 0, count: 0 }));
        for (const point of body) {
            let nearest = 0;
            seeds.forEach((seed, index) => {
                if (distance(seed, point) < distance(seeds[nearest], point)) {
                    nearest = index;
                }
            });
            sums[nearest].x += point.x;
            sums[nearest].z += point.z;
            sums[nearest].count++;
        }

        const blood = encode(anatomy.machine ? OIL : BLOOD);
        const flesh = encode(anatomy.machine ? METAL : FLESH);
        const seed = randomInt(0, 0x7fffffff);
        seeds.forEach((_, index) => {
            const { x, z, count } = sums[index];
            if (count < 3) {
                return;
            }
            const middle = { x: x / count, z: z / count };
            const outline = tearEdges(makeCell(box, seeds, index), index, height * 0.035, seed);
            if (outline.length < 3) {
                return;
            }
            const size = Math.sqrt(count) * spacing;
            // Flung away from the shot, the nearest and the smallest pieces the hardest, and all of them up.
            const away = { x: (middle.x - shot.x) / height, z: (middle.z - shot.z) / height };
            const far = Math.hypot(away.x, away.z) || 1;
            const force = randomRange(0.7, 1.3) * lerp(1.25, 0.7, clamp01((size / height - 0.15) / 0.3)) * this.groundScale;
            const push = 620 - 300 * Math.min(1, far);
            const velocity = {
                x: (away.x / far * push + randomRange(-160, 160)) * force,
                z: (away.z / far * push + 520) * force,
            };
            const piece: Piece = {
                position: middle,
                velocity,
                angle: 0,
                spin: randomRange(120, 520) * Math.PI / 180 * (velocity.x > 0 ? -1 : 1),
                restZ: this.groundZ + size * 0.3 + randomRange(LOWEST_Z, 50) * this.groundScale,
                size,
                landed: false,
                resting: false,
                shedding: 26,
                firstVertex: this.pieceMesh.multiply.length,
                shape: [],
            };
            this.addPieceArt(piece, layers, outline, height, blood, flesh);
            this.pieces.push(piece);
        });
    }

    /** Writes a piece into the mesh, picture by picture: bright and fleshy along the tear, dark a little further in, then as it was. */
    private addPieceArt(piece: Piece, layers: Layer[], outline: Point[], height: number, blood: number, flesh: number): void {
        const around = outline.length;
        const middle = { ...piece.position };
        const colors: TornColor[] = [
            ...outline.map(() => ({ torn: 1, blood: randomRange(0.55, 1), flesh: randomBool() ? randomRange(0.24, 0.86) : 0 })),
            ...outline.map(() => ({ torn: randomRange(0.84, 1), blood: randomRange(0.31, 0.59), flesh: 0 })),
            ...outline.map(() => ({ torn: randomRange(0, 0.51), blood: 0.43, flesh: 0 })),
            { torn: randomRange(0, 0.16), blood: 0.35, flesh: 0 },
        ];
        // On each ring, the points of the outline moved in by so much.
        const points = [0, height * 0.03, height * 0.085].flatMap((rim) => outline.map((point) =>
            between(point, middle, Math.min(0.9, rim / Math.max(1, distance(point, middle))))));
        points.push(middle);

        for (const layer of layers) {
            const first = this.pieceMesh.multiply.length;
            points.forEach((point, index) => {
                const onArt = layer.clampToArt(layer.toArt(point));
                const at = layer.toPlane(onArt);
                const { torn, blood: bloodShare, flesh: fleshShare } = colors[index];
                const add = Phaser.Display.Color.IntegerToRGB(scaleColor(blood, bloodShare ** (1 / 2.2) * torn));
                const more = Phaser.Display.Color.IntegerToRGB(scaleColor(flesh, fleshShare ** (1 / 2.2) * torn));
                const added = (Math.max(add.r, more.r) << 16) | (Math.max(add.g, more.g) << 8) | Math.max(add.b, more.b);
                piece.shape.push({ x: at.x - middle.x, z: at.z - middle.z });
                this.pieceMesh.addVertex(0, 0, ...layer.textureAt(onArt), scaleColor(layer.tint, 1 - torn), added);
            });
            for (let ring = 0; ring < 2; ++ring) {
                for (let at = 0; at < around; ++at) {
                    const a = first + ring * around + at;
                    const b = first + ring * around + (at + 1) % around;
                    this.pieceMesh.addTriangle(a, b, b + around, layer.sheet);
                    this.pieceMesh.addTriangle(a, b + around, a + around, layer.sheet);
                }
            }
            for (let at = 0; at < around; ++at) {
                this.pieceMesh.addTriangle(first + 2 * around + at, first + 2 * around + (at + 1) % around, first + 3 * around, layer.sheet);
            }
        }
    }

    /** Most of the blood from around the shot, the rest from all over the body, in a short-lived mist. */
    private bleed(amount: number, body: Point[], shot: Point, height: number): void {
        const anyBodyPoint = (): Point => Phaser.Math.RND.pick(body);
        const numDrops = Math.round(clamp(90 + 0.3 * height, 110, 220) * amount);
        for (let index = 0; index < numDrops; ++index) {
            const from = index % 3 ? between(shot, anyBodyPoint(), randomRange(0, 0.35)) : { ...anyBodyPoint() };
            const angle = randomRange(0, 2 * Math.PI);
            const speed = 980 * Math.sqrt(Math.random()) + 60;
            this.addDrop(from, this.thrown(Math.cos(angle) * speed, (Math.sin(angle) * 0.8 + 0.45) * speed), (14 + 46 * Math.random() ** 3) * this.groundScale);
        }
        for (let index = 0; index < Math.ceil(12 * amount); ++index) {
            this.drops.push({
                position: between(shot, anyBodyPoint(), 0.5),
                velocity: this.thrown(randomRange(-220, 220), randomRange(-40, 260)),
                size: randomRange(0.2, 0.36) * height,
                age: 0,
                mistLife: randomRange(0.35, 0.65),
                landZ: 0,
            });
        }
    }

    private spillGuts(count: number, box: { min: Point; max: Point }, row: number, depth: number, addGuts: (guts: Guts) => void): void {
        // The first two organs, the bowels, always come out; the others are drawn at random, each once.
        const organs: number[] = [];
        for (let organ = 0; organ < Guts.numOrgans; ++organ) {
            organs.splice(organ < 3 ? organ : randomInt(2, organs.length), 0, organ);
        }
        organs.length = Math.min(count, organs.length);
        const width = box.max.x - box.min.x;
        const height = box.max.z - box.min.z;
        const belly = { x: (box.min.x + box.max.x) / 2, z: lerp(box.min.z, box.max.z, 0.4) };
        organs.forEach((organ, index) => {
            // Fanned out to both sides, so that they don't land in one heap.
            const side = (index + randomRange(0.2, 0.8)) / organs.length * 2 - 1;
            const from = { x: belly.x + side * 0.15 * width, z: belly.z + randomRange(-0.08, 0.12) * height };
            const guts = new Guts(this.scene, organ, from, this.thrown(side * 740, randomRange(480, 980)), this.groundZ, row, depth, this);
            this.guts.push(guts);
            addGuts(guts);
        });
    }

    private addDrop(position: Point, velocity: Point, size: number): void {
        if (this.drops.length < MAX_DROPS) {
            this.drops.push({ position, velocity, size, age: 0, mistLife: 0, landZ: this.groundZ + randomRange(LOWEST_Z, 85) * this.groundScale });
        }
    }

    private addSplat(position: Point, width: number): void {
        if (this.splats.length < MAX_SPLATS) {
            this.splats.push({ position, width, side: randomBool() ? 1 : -1, picture: randomInt(2, 3), age: 0 });
        }
    }

    private movePiece(piece: Piece, deltaSeconds: number): void {
        if (piece.resting) {
            return;
        }
        const { position, velocity } = piece;
        velocity.z -= GRAVITY * this.groundScale * deltaSeconds;
        position.x += velocity.x * deltaSeconds;
        position.z += velocity.z * deltaSeconds;
        piece.angle += piece.spin * deltaSeconds;

        // Bleeds on the way, less and less.
        if (piece.shedding > 1 && !piece.landed) {
            const shed = piece.shedding * 2.2 * deltaSeconds;
            piece.shedding -= shed;
            for (let count = Math.floor(shed + Math.random()); count > 0; --count) {
                const x = randomRange(-0.4, 0.4) * piece.size;
                const z = randomRange(-0.4, 0.4) * piece.size;
                this.addDrop({ x: position.x + x, z: position.z + z }, { x: velocity.x * 0.45 + x * 2, z: velocity.z * 0.45 + z * 2 }, randomRange(12, 28) * this.groundScale);
            }
        }

        if (position.z > piece.restZ || velocity.z >= 0) {
            return;
        }
        position.z = piece.restZ;
        if (!piece.landed) {
            piece.landed = true;
            this.addSplat({ x: position.x, z: position.z - piece.size * 0.3 }, Math.max(piece.size * randomRange(1.6, 2.4), 110 * this.groundScale));
            for (let index = 0; index < 5; ++index) {
                this.addDrop({ ...position }, this.thrown(randomRange(-260, 260), randomRange(120, 380)), randomRange(10, 24) * this.groundScale);
            }
        }
        // Bounces lower and lower, then lies still.
        velocity.x *= 0.45;
        velocity.z *= -0.28;
        piece.spin *= 0.35;
        piece.resting = velocity.z < 90 * this.groundScale;
    }

    private moveDrops(deltaSeconds: number): void {
        for (let index = this.drops.length - 1; index >= 0; --index) {
            const drop = this.drops[index];
            drop.age += deltaSeconds;
            drop.position.x += drop.velocity.x * deltaSeconds;
            drop.position.z += drop.velocity.z * deltaSeconds;
            if (drop.mistLife > 0) {
                if (drop.age >= drop.mistLife) {
                    Phaser.Utils.Array.SpliceOne(this.drops, index);
                }
                continue;
            }
            drop.velocity.z -= GRAVITY * this.groundScale * deltaSeconds;
            if (drop.position.z <= drop.landZ && drop.velocity.z < 0) {
                if (this.splats.length < MAX_DROP_SPLATS && Math.random() < 0.7) {
                    this.addSplat({ x: drop.position.x, z: drop.landZ }, drop.size * randomRange(3, 5.5));
                }
                Phaser.Utils.Array.SpliceOne(this.drops, index);
            }
        }
    }

    private drawPieces(): void {
        const alpha = 1 - clamp01((this.restAge - PIECES_FADE_START) / PIECES_FADE_SECONDS);
        // Once gone, they take no more time, however long the guts and the blood stay.
        if (alpha <= 0) {
            this.pieces = [];
            this.pieceMesh.clear();
            return;
        }
        const { vertices, multiply } = this.pieceMesh;
        for (const { position, angle, firstVertex, shape } of this.pieces) {
            const cos = Math.cos(angle);
            const sin = Math.sin(angle);
            shape.forEach((point, index) => {
                const vertex = firstVertex + index;
                vertices[vertex * 4] = position.x + point.x * cos - point.z * sin;
                vertices[vertex * 4 + 1] = -(position.z + point.x * sin + point.z * cos);
                multiply[vertex] = withAlpha(multiply[vertex] & WHITE, alpha);
            });
        }
    }

    private drawBlood(): void {
        // The splats lie flat on the ground, which is seen at a slant. They spread as they land.
        const splatAlpha = 1 - clamp01(this.splatsFadeAge / SPLATS_FADE_SECONDS);
        this.splatMesh.clear();
        for (const { position, width, side, picture, age } of this.splats) {
            const half = width / 2 * lerp(0.4, 1, Math.min(1, age / SPLAT_SPREAD_SECONDS));
            this.addQuad(this.splatMesh, position, { x: half * side, z: 0 }, { x: 0, z: half * 0.36 }, picture, splatAlpha);
        }

        this.dropMesh.clear();
        for (const { position, velocity, size, age, mistLife } of this.drops) {
            if (mistLife > 0) {
                const life = age / mistLife;
                const half = size * (0.5 + 0.9 * life);
                this.addQuad(this.dropMesh, position, { x: half, z: 0 }, { x: 0, z: half }, 1, 0.9 * (1 - life));
                continue;
            }
            // Drawn out along the way it goes.
            const speed = Math.hypot(velocity.x, velocity.z);
            const along = speed > 1 ? { x: velocity.x / speed, z: velocity.z / speed } : { x: 1, z: 0 };
            const half = size / 2;
            const stretched = half * (1 + Math.min(1.8, speed / (550 * this.groundScale)));
            this.addQuad(this.dropMesh, position, { x: along.x * stretched, z: along.z * stretched }, { x: -along.z * half, z: along.x * half }, 0, 1);
        }
    }

    /** A picture of blood, along and up being half the sides of its square. */
    private addQuad(mesh: TornMesh, middle: Point, along: Point, up: Point, picture: number, alpha: number): void {
        const frame = this.bloodFrames[picture];
        const { left, top, right, bottom } = solidBox(frame, [2, 2]);
        const color = withAlpha(this.bloodTint, alpha);
        const corner = (x: number, y: number, u: number, v: number): number => mesh.addVertex(
            middle.x + along.x * (x - 1) - up.x * (y - 1),
            -(middle.z + along.z * (x - 1) - up.z * (y - 1)),
            u, v, color, 0,
        );
        const a = corner(left, top, frame.u0, frame.v0);
        const b = corner(right, top, frame.u1, frame.v0);
        const c = corner(right, bottom, frame.u1, frame.v1);
        const d = corner(left, bottom, frame.u0, frame.v1);
        mesh.addTriangle(a, b, c, frame.sourceIndex);
        mesh.addTriangle(a, c, d, frame.sourceIndex);
    }
}
