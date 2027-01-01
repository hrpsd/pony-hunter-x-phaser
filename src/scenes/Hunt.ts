import Phaser from 'phaser';
import { ToneCurve } from '../render/ToneCurve';
import { Round } from '../Round';
import { playSound } from '../sounds';
import { lerp, randomBool, randomInt, randomRange, type Linear, type Point } from '../util';
import { AmmoDrop } from '../world/AmmoDrop';
import { CROSSHAIR_DEPTH, Countryside } from '../world/Countryside';
import type { Creature } from '../world/Creature';
import { Critter } from '../world/Critter';
import { GoreBurst } from '../world/GoreBurst';
import { NUM_ROWS, VIEW_WIDTH } from '../world/ground';
import { Guts } from '../world/Guts';
import { Horse } from '../world/Horse';
import type { Choice, Hud } from './Hud';

const HORSE_POINTS = 100;
const GUTS_POINTS = 20;
/** Seconds between two horses outside a round, and in its first and last waves. */
const IDLE_SPAWN_INTERVAL = 2;
const SPAWN_INTERVAL = [1.7, 0.7] as const;
const CRITTER_INTERVAL = [3, 8] as const;
/** How near to a missed shot, in plane units, horses take fright. */
const STARTLE_RADIUS = 650;
/** Ammo drops fall on the nearer rows, this far from the middle of the view at most, in plane units. */
const LAST_AMMO_DROP_ROW = 2;
const AMMO_DROP_HALF_WIDTH = 1050;
/** Seconds the notice stays before a click closes it. */
const NOTICE_MIN_SECONDS = 1.5;
/** The bullet of a miss lands on a bottle left in the woods. */
const MISS_ECHO_DELAY = 0.25;
const MISS_ECHO_VOLUME = 0.45;
/** A steady buzz: at this volume it is as loud as the shot it replaces. */
const WRONG_VOLUME = 0.65;
const AMBIENCE_VOLUME = 0.4;
/** Width of the crosshair, in plane units. */
const CROSSHAIR_WIDTH = 265;
/** Typed during a round or on its results, it switches the gore mode on, and off again. */
const SECRET_WORD = 'gore';
/** The same word in the address of the page, as in ?gore, goes straight to the question that comes before that mode. */
const asksForGore = (): boolean => {
    const value = new URLSearchParams(window.location.search.toLowerCase()).get(SECRET_WORD);
    return value !== null && !['0', 'false', 'off'].includes(value);
};

/** Whether it is played with a finger, on a phone or a tablet. */
const isTouchScreen = (): boolean => window.matchMedia('(pointer: coarse)').matches;

const WHITE: Linear = [1, 1, 1];

/** The field, and the hunt on it: what comes by, and what the shots do. */
export class Hunt extends Phaser.Scene {
    round!: Round;
    goreMode = false;
    /** Asking whether the player is over 18, before the gore mode. A round under way waits for the answer. */
    askingAge = asksForGore();
    /** The one the notice is about. The game waits while it is up. */
    noticeAbout?: Critter;
    creatures: Creature[] = [];
    private bursts: GoreBurst[] = [];
    /** The player said so, and is not asked again until the page is loaded anew. */
    private isOver18 = false;
    private countryside!: Countryside;
    private crosshair!: Phaser.GameObjects.Image;
    private crosshairScale = 1;
    private noticeAge = 0;
    private spawnTimer = 0;
    private critterTimer = 1.5;
    private lastCritter = -1;
    /** Creatures so far, so that each draws at a depth of its own. */
    private numCreatures = 0;
    private recoil = 0;
    private shakeAmount = 0;
    private shakeTime = 0;
    private secretLetters = 0;
    /** The pointer went down on a panel rather than in a round. */
    private pressedPanel = false;

    constructor() {
        super('Hunt');
    }

    create(): void {
        this.round = new Round((sound, volume) => playSound(this, sound, volume), () => this.spawnAmmoDrop());
        this.countryside = new Countryside(this);
        this.crosshair = this.add.image(0, 0, 'props', 'crosshair').setDepth(CROSSHAIR_DEPTH).setVisible(false);
        this.crosshairScale = CROSSHAIR_WIDTH / this.crosshair.width;
        this.cameras.main.filters.internal.add(new ToneCurve(this.cameras.main, 'tonecurve'));
        this.moveCamera(0);

        this.input.mouse?.disableContextMenu();
        this.input.on(Phaser.Input.Events.POINTER_DOWN, (pointer: Phaser.Input.Pointer) => {
            if (pointer.button === 0) {
                this.pressedPanel = this.round.state !== 'playing' || this.askingAge;
                this.click(pointer);
            } else if (pointer.button === 2) {
                this.reload();
            }
        });
        // Browsers allow it when a finger lifts, not when it lands.
        this.input.on(Phaser.Input.Events.POINTER_UP, () => {
            if (this.pressedPanel && isTouchScreen()) {
                this.goFullscreen();
            }
            this.pressedPanel = false;
        });
        this.scale.on(Phaser.Scale.Events.ENTER_FULLSCREEN, () => {
            if (isTouchScreen()) {
                this.scale.lockOrientation('landscape');
            }
        });
        this.input.keyboard?.on(Phaser.Input.Keyboard.Events.ANY_KEY_DOWN, (event: KeyboardEvent) => this.pressKey(event));

        this.scene.launch('Hud');
        this.startAmbience();
    }

    override update(_time: number, delta: number): void {
        const deltaSeconds = Math.min(delta / 1000, 0.1);
        this.moveCamera(deltaSeconds);
        this.moveCrosshair(deltaSeconds);
        if (this.noticeAbout) {
            this.noticeAge += deltaSeconds;
            this.noticeAbout.blink(this.noticeAge);
            return;
        }
        if (this.askingAge && this.round.state === 'playing') {
            return;
        }
        this.round.update(deltaSeconds);
        this.spawn(deltaSeconds);
        this.countryside.update(deltaSeconds);
        for (const thing of [...this.creatures, ...this.bursts]) {
            thing.update(deltaSeconds);
        }
        this.creatures = this.creatures.filter((creature) => !creature.gone);
        this.bursts = this.bursts.filter((burst) => !burst.gone);
    }

    /** A panel with buttons is up, which wants a pointer rather than a crosshair. */
    private get isChoosing(): boolean {
        return this.askingAge || this.round.state === 'ready';
    }

    get canCloseNotice(): boolean {
        return this.noticeAge > NOTICE_MIN_SECONDS;
    }

    /** Where a point of the plane is on the screen, in pixels. */
    toScreen(point: Point): Phaser.Math.Vector2 {
        const { width, height, zoom, scrollX, scrollY } = this.cameras.main;
        return new Phaser.Math.Vector2(
            (point.x - scrollX - width / 2) * zoom + width / 2,
            (-point.z - scrollY - height / 2) * zoom + height / 2,
        );
    }

    toPlane(x: number, y: number): Point {
        const { width, height, zoom, scrollX, scrollY } = this.cameras.main;
        return { x: (x - width / 2) / zoom + scrollX + width / 2, z: -((y - height / 2) / zoom + scrollY + height / 2) };
    }

    private get hud(): Hud {
        return this.scene.get('Hud') as Hud;
    }

    /** The birds are a long recording: the game starts without waiting for them. */
    private startAmbience(): void {
        const start = (): void => {
            if (this.cache.audio.has('birds')) {
                this.sound.play('birds', { loop: true, volume: AMBIENCE_VOLUME });
            }
        };
        this.load.audio('birds', ['assets/birds.ogg', 'assets/birds.m4a']);
        this.load.once(Phaser.Loader.Events.COMPLETE, start);
        this.load.start();
    }

    private pressKey(event: KeyboardEvent): void {
        if (event.repeat) {
            return;
        }
        const key = event.key.toLowerCase();
        // Any other key starts the word over.
        this.secretLetters = key === SECRET_WORD[this.secretLetters] ? this.secretLetters + 1 : key === SECRET_WORD[0] ? 1 : 0;
        if (this.secretLetters === SECRET_WORD.length) {
            this.secretLetters = 0;
            if (this.goreMode && this.round.state !== 'ready') {
                this.goreMode = false;
                this.hud.announceGoreMode();
            } else {
                this.enterGoreMode();
            }
        }
        if (key === 'r') {
            this.reload();
        } else if (key === 'enter' && event.altKey) {
            this.scale.toggleFullscreen();
        } else if (key === 'escape' && this.askingAge) {
            this.choose('under-18');
        } else if (key === 'escape') {
            this.closeNotice();
            this.round.abandon();
        }
    }

    /** Not in a round, so that whoever leaves the full screen while shooting is not sent back to it. iPhones have none for a page. */
    private goFullscreen(): void {
        if (this.sys.game.device.fullscreen.available && !this.scale.isFullscreen) {
            this.scale.startFullscreen();
        }
    }

    private reload(): void {
        if (!this.noticeAbout && !this.askingAge) {
            this.round.reload();
        }
    }

    private click(pointer: Phaser.Input.Pointer): void {
        if (this.isChoosing) {
            this.choose(this.hud.choiceAt(pointer));
        } else if (this.round.state === 'results') {
            if (this.round.canStart) {
                this.startRound();
            }
        } else if (this.noticeAbout) {
            if (this.canCloseNotice) {
                this.closeNotice();
            }
        } else if (this.round.tryFire()) {
            this.shoot(new Phaser.Math.Vector2(pointer.x, pointer.y));
        }
    }

    private choose(choice?: Choice): void {
        if (choice === 'casual') {
            this.goreMode = false;
            this.clearGore();
            this.startRound();
        } else if (choice === 'gore') {
            this.enterGoreMode();
        } else if (choice === 'over-18') {
            this.isOver18 = true;
            this.askingAge = false;
            this.enterGoreMode();
        } else if (choice === 'under-18') {
            this.askingAge = false;
        }
    }

    /** Asks for the age first. From the start screen, it starts a round. */
    private enterGoreMode(): void {
        if (!this.isOver18) {
            this.askingAge = true;
            return;
        }
        this.goreMode = true;
        if (this.round.state === 'ready') {
            this.startRound();
        } else {
            this.hud.announceGoreMode();
        }
    }

    /** Takes away what a round in gore mode left on the field. */
    private clearGore(): void {
        for (const thing of [...this.bursts, ...this.creatures.filter((creature) => creature instanceof Guts)]) {
            thing.destroy();
        }
    }

    private startRound(): void {
        this.round.start();
        this.spawnTimer = 0;
    }

    private shoot(screen: Phaser.Math.Vector2): void {
        // The kick of the gun: muzzle flash, crosshair recoil and a little shake.
        this.hud.flash(screen);
        this.recoil = 1;
        this.shake(4);

        const point = this.toPlane(screen.x, screen.y);
        // The front-most one under the shot. Those already hit, spinning away, don't stop it.
        const target = this.creatures
            .filter((creature) => creature.isTarget)
            .sort((a, b) => b.depth - a.depth)
            .find((creature) => creature.hits(point));
        // Scenery in front of it is in front of all those behind it too.
        const blocked = target !== undefined && this.countryside.isCoveredAt(point, target.groundZ);
        // Someone who must not be shot gets a buzzer instead of the shot.
        if (target instanceof Critter && !target.isShootable && !blocked) {
            playSound(this, 'wrong', WRONG_VOLUME);
        } else {
            playSound(this, 'rifle');
        }
        if (!target || blocked) {
            this.miss(screen, point, blocked);
        } else if (target instanceof Horse) {
            this.award(HORSE_POINTS, target.row, target.isJumping, screen);
            this.finish(target, point);
        } else if (target instanceof Critter) {
            if (target.isShootable) {
                this.award(target.points, target.row, false, screen);
                this.finish(target, point);
            } else {
                // Neither a hit nor a miss: the score and the combo stay as they are.
                this.noticeAbout = target;
                this.noticeAge = 0;
            }
        } else if (target instanceof Guts) {
            this.award(GUTS_POINTS, target.row, target.isInAir, screen);
            // They may still lie about once the gore mode is off.
            this.tearApart(target, point);
        } else if (target instanceof AmmoDrop) {
            this.catchAmmo(target, screen);
        }
    }

    private finish(target: Horse | Critter, point: Point): void {
        if (this.goreMode) {
            this.tearApart(target, point);
        } else {
            target.hit();
        }
    }

    private tearApart(target: Horse | Critter | Guts, point: Point): void {
        this.bursts.push(new GoreBurst(this, target, point, (guts) => this.creatures.push(guts)));
        target.destroy();
    }

    private award(basePoints: number, row: number, inAir: boolean, screen: Phaser.Math.Vector2): void {
        const { points, steppedUp } = this.round.scoreHit(basePoints, row, inAir);
        const { hud } = this;
        hud.addPopup(screen, 0, `+${points}`, WHITE, 1.2 + 0.1 * row);
        let below = 40;
        if (inAir) {
            hud.addPopup(screen, below, 'MID-AIR x2', [0.45, 0.85, 1], 0.9, 0.08);
            below += 32;
        }
        if (steppedUp) {
            hud.addPopup(screen, below, `COMBO x${this.round.multiplier}`, [1, 0.7, 0.2], 1, 0.16);
        }
        hud.addPuff(screen, [1, 0.97, 0.9], 12, 1);
    }

    private catchAmmo(drop: AmmoDrop, screen: Phaser.Math.Vector2): void {
        const taken = this.round.catchAmmo();
        // Ammo drops are often shot high up: keep the text, which rises, within the view.
        const popup = new Phaser.Math.Vector2(screen.x, Math.max(screen.y, 0.2 * this.scale.height));
        this.hud.addPopup(popup, 0, `+${taken} AMMO`, [1, 0.78, 0.35], 1.3);
        this.hud.addPuff(screen, [0.85, 0.62, 0.3], 12, 1);
        const gauge = this.hud.ammoGauge;
        drop.catch(this.toPlane(gauge.x, gauge.y));
    }

    private miss(screen: Phaser.Math.Vector2, point: Point, blocked: boolean): void {
        this.round.miss();
        this.time.delayedCall(MISS_ECHO_DELAY * 1000, () => playSound(this, 'miss', MISS_ECHO_VOLUME));
        if (blocked) {
            this.hud.addPopup(screen, 0, 'BLOCKED', [0.75, 0.85, 0.6], 0.9);
            this.hud.addPuff(screen, [0.35, 0.55, 0.2], 10, 0.8);
        } else {
            this.hud.addPuff(screen, [0.5, 0.38, 0.22], 12, 0.7);
        }
        for (const creature of this.creatures) {
            if (creature instanceof Horse && creature.isTarget && Math.hypot(creature.x - point.x, creature.z - point.z) < STARTLE_RADIUS) {
                creature.startle();
            }
        }
    }

    private closeNotice(): void {
        this.noticeAbout?.stopBlinking();
        this.noticeAbout = undefined;
    }

    private spawn(deltaSeconds: number): void {
        this.spawnTimer -= deltaSeconds;
        if (this.spawnTimer <= 0) {
            this.spawnHorse();
            this.spawnTimer = this.round.state === 'playing' ? lerp(...SPAWN_INTERVAL, this.round.hardness) : IDLE_SPAWN_INTERVAL;
        }
        this.critterTimer -= deltaSeconds;
        if (this.critterTimer <= 0) {
            this.spawnCritter();
            this.critterTimer = randomRange(...CRITTER_INTERVAL);
        }
    }

    private spawnHorse(): void {
        const { hardness } = this.round;
        const row = randomInt(0, NUM_ROWS - 1);
        const pace = lerp(1, 1.6, hardness) * randomRange(0.9, 1.1);
        const horse = new Horse(this, row, pace, lerp(0.3, 0.7, hardness), this.numCreatures++);
        if (Math.random() < lerp(0.1, 0.45, hardness)) {
            // Wander to a neighbouring row a little after coming into view.
            const newRow = row === 0 ? 1 : row === NUM_ROWS - 1 ? row - 1 : row + (randomBool() ? 1 : -1);
            horse.planRowChange(newRow, randomRange(1.5, 6));
        }
        this.creatures.push(horse);
    }

    private spawnCritter(): void {
        // Any kind but the last one.
        let kind = randomInt(0, Critter.numKinds - 1);
        if (kind === this.lastCritter) {
            kind = (kind + 1) % Critter.numKinds;
        }
        this.lastCritter = kind;
        this.creatures.push(new Critter(this, kind, this.numCreatures++));
    }

    private spawnAmmoDrop(): void {
        const x = randomRange(-AMMO_DROP_HALF_WIDTH, AMMO_DROP_HALF_WIDTH);
        this.creatures.push(new AmmoDrop(this, randomInt(0, LAST_AMMO_DROP_ROW), x, this.numCreatures++));
    }

    private shake(amount: number): void {
        this.shakeAmount = Math.max(this.shakeAmount, amount);
    }

    private moveCamera(deltaSeconds: number): void {
        const camera = this.cameras.main;
        camera.setZoom(this.scale.width / VIEW_WIDTH);
        if (this.shakeAmount < 0.01) {
            this.shakeAmount = 0;
            camera.centerOn(0, 0);
            return;
        }
        this.shakeTime += deltaSeconds;
        // Two unrelated wobbles per axis, so the shake does not look like a circle.
        const time = this.shakeTime;
        const x = Math.sin(time * 71) * 0.7 + Math.sin(time * 113 + 1.3) * 0.3;
        const y = Math.sin(time * 89 + 0.5) * 0.7 + Math.sin(time * 127 + 2.1) * 0.3;
        camera.centerOn(x * this.shakeAmount, y * this.shakeAmount);
        // Halves about every 50 ms.
        this.shakeAmount *= Math.exp(-14 * deltaSeconds);
    }

    private moveCrosshair(deltaSeconds: number): void {
        const pointer = this.input.activePointer;
        // The recoil lifts the crosshair; the shot itself still goes where the pointer is.
        const lift = Math.sin(Math.min(1, this.recoil) * Math.PI / 2) * this.scale.height * 0.04;
        const { x, z } = this.toPlane(pointer.x, pointer.y - lift);
        this.crosshair
            .setPosition(x, -z)
            .setScale(this.crosshairScale * (1 + 0.35 * this.recoil))
            .setVisible(!this.isChoosing && this.input.isOver && pointer.event !== undefined);
        this.input.setDefaultCursor(!this.isChoosing ? 'none' : this.hud.choiceAt(pointer) ? 'pointer' : 'default');
        this.recoil *= Math.exp(-12 * deltaSeconds);
    }
}
