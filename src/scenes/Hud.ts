import Phaser from 'phaser';
import { highScores } from '../highScores';
import type { Round } from '../Round';
import { clamp01, encode, frac, randomRange, type Linear } from '../util';
import { FONT, REGULAR_FONT } from './Boot';
import type { Hunt } from './Hunt';

/** Something that shows a point: a pointer position, in pixels. */
interface Spot {
    x: number;
    y: number;
}

interface Popup extends Spot {
    id: string;
    text: string;
    color: Linear;
    size: number;
    age: number;
}

interface Speck extends Spot {
    velocityX: number;
    velocityY: number;
    color: Linear;
    size: number;
    age: number;
    life: number;
}

interface TextLook {
    color?: Linear;
    alpha?: number;
    /** 0 puts the left of the text at x, 0.5 its middle and 1 its right. */
    align?: number;
    font?: string;
    /** How much bigger it is for a moment. */
    pop?: number;
    /** Over the plates of the banner, or under all of the plates. */
    layer?: keyof typeof DEPTH;
    shadow?: { offset: number; alpha: number };
}

/** What the buttons of the start screen and of the age question stand for. */
export type Choice = 'casual' | 'gore' | 'over-18' | 'under-18';

interface Button extends Spot {
    choice: Choice;
    width: number;
    height: number;
}

/** A text on the screen, kept from one frame to the next as long as it is drawn. */
interface Line {
    object: Phaser.GameObjects.Text;
    pixels: number;
    drawn: boolean;
}

const DEPTH = { effects: 0, popup: 1, plate: 2, text: 3, bannerPlate: 4, bannerText: 5 };
const DISC = 'hud-disc';

const POPUP_LIFE = 1.1;
const FLASH_LIFE = 0.1;
const WAVE_BANNER_LIFE = 2.2;
const GORE_BANNER_LIFE = 1.8;
const FRAME_RATE_INTERVAL = 0.25;
/** Seconds before the buttons of a panel work, so that a double click on the one before does not press them too. */
const PANEL_MIN_SECONDS = 0.35;

/** Height of a line at scale 1: that of the engine's font that the layout was made for, in pixels. */
const LINE_HEIGHT = 14.4;
/** How far Roboto goes over and under its baseline, as a share of its size. */
const ASCENT = 0.927;
const DESCENT = 0.244;

const WHITE: Linear = [1, 1, 1];
const GOLD: Linear = [1, 0.82, 0.3];
const DIM: Linear = [0.75, 0.75, 0.75];
const BLOOD_RED: Linear = [0.85, 0.03, 0.03];
const BUTTON_GREEN: Linear = [0.06, 0.27, 0.04];
const BUTTON_RED: Linear = [0.38, 0.01, 0.01];
const BUTTON_GREY: Linear = [0.09, 0.09, 0.09];

const withThousands = (value: number): string => value.toLocaleString('en-US');

/** What is drawn over the field: the score and the rest of the round, the screens around it, and the effects of the shots. */
export class Hud extends Phaser.Scene {
    private hunt!: Hunt;
    private plates!: Phaser.GameObjects.Graphics;
    private bannerPlate!: Phaser.GameObjects.Graphics;
    private discs: Phaser.GameObjects.Image[] = [];
    private numDiscs = 0;
    private readonly lines = new Map<string, Line>();
    /** Those on the screen now. */
    private buttons: Button[] = [];
    private panel = '';
    private panelAge = 0;
    private popups: Popup[] = [];
    private numPopups = 0;
    private specks: Speck[] = [];
    private flashSpot: Spot = { x: 0, y: 0 };
    private flashAge = FLASH_LIFE;
    private goreBannerAge = GORE_BANNER_LIFE + 1;
    /** Pixels per unit of the layout, which was made for a view 1080 units high, then found a little small. */
    private unit = 1;
    /** Seconds since the page was opened, for what blinks. */
    private now = 0;
    private frames = 0;
    private framesSince = 0;
    private frameRate = '';

    constructor() {
        super('Hud');
    }

    create(): void {
        this.hunt = this.scene.get('Hunt') as Hunt;
        this.makeDisc();
        this.plates = this.add.graphics().setDepth(DEPTH.plate);
        this.bannerPlate = this.add.graphics().setDepth(DEPTH.bannerPlate);
        this.framesSince = performance.now();
    }

    /** A text that rises from a shot and fades. below moves it down, in units of a view 1080 high. */
    addPopup(at: Spot, below: number, text: string, color: Linear, size: number, delay = 0): void {
        this.popups.push({ id: `popup-${this.numPopups++}`, x: at.x, y: at.y + below * this.scale.height / 1080, text, color, size, age: -delay });
    }

    /** Specks thrown up where a shot lands. */
    addPuff(at: Spot, color: Linear, count: number, spread: number): void {
        for (let index = 0; index < count; ++index) {
            const angle = randomRange(0, 2 * Math.PI);
            const speed = randomRange(120, 420) * spread;
            const light = randomRange(0.8, 1.1);
            this.specks.push({
                x: at.x,
                y: at.y,
                velocityX: Math.cos(angle) * speed,
                velocityY: (Math.sin(angle) - 0.4) * speed,
                color: [color[0] * light, color[1] * light, color[2] * light],
                size: randomRange(7, 15),
                age: 0,
                life: randomRange(0.35, 0.7),
            });
        }
    }

    flash(at: Spot): void {
        this.flashSpot = { x: at.x, y: at.y };
        this.flashAge = 0;
    }

    announceGoreMode(): void {
        this.goreBannerAge = 0;
    }

    /** The choice of the button at a point of the screen, if there is one there that works yet. */
    choiceAt({ x, y }: Spot): Choice | undefined {
        if (this.panelAge < PANEL_MIN_SECONDS) {
            return undefined;
        }
        return this.buttons.find((button) => x >= button.x && x < button.x + button.width && y >= button.y && y < button.y + button.height)?.choice;
    }

    /** The middle of the magazine on the screen, that caught ammo flies to. */
    get ammoGauge(): Spot {
        const { x, y, width, height, gap } = this.cartridges;
        return { x: x + this.hunt.round.magazineSize * (width + gap) / 2, y: y + height / 2 };
    }

    override update(time: number, delta: number): void {
        const deltaSeconds = Math.min(delta / 1000, 0.1);
        const { round } = this.hunt;
        this.unit = this.scale.height / 1080 * 1.3;
        this.now = time / 1000;
        this.plates.clear();
        this.bannerPlate.clear();
        this.numDiscs = 0;
        const panel = this.hunt.askingAge ? 'age' : round.state;
        this.panelAge = panel === this.panel ? this.panelAge + deltaSeconds : 0;
        this.panel = panel;
        // The pointer is over one of those of the last frame, if any.
        const hovered = this.choiceAt(this.input.activePointer);
        this.buttons = [];
        for (const line of this.lines.values()) {
            line.drawn = false;
        }

        this.drawFrameRate();
        this.drawEffects(deltaSeconds);
        if (this.hunt.askingAge) {
            this.drawAgeQuestion(hovered);
        } else if (round.state === 'ready') {
            this.drawStartScreen(hovered);
        } else if (round.state === 'results') {
            this.drawResults(round);
        } else {
            this.drawRoundInfo(round);
            this.drawAmmo(round);
            if (this.hunt.noticeAbout) {
                this.drawNotice();
            } else {
                this.drawWaveBanner(round);
            }
        }
        this.drawGoreBanner(deltaSeconds);

        for (const [id, line] of this.lines) {
            if (!line.drawn) {
                line.object.destroy();
                this.lines.delete(id);
            }
        }
        for (let index = this.numDiscs; index < this.discs.length; ++index) {
            this.discs[index].setVisible(false);
        }
    }

    /** A solid core with a soft rim. */
    private makeDisc(): void {
        const size = 64;
        const texture = this.textures.createCanvas(DISC, size, size)!;
        const pixels = texture.context.createImageData(size, size);
        for (let y = 0; y < size; ++y) {
            for (let x = 0; x < size; ++x) {
                const fromMiddle = Math.hypot((x + 0.5) / size * 2 - 1, (y + 0.5) / size * 2 - 1);
                pixels.data.set([255, 255, 255, (1 - Phaser.Math.SmoothStep(fromMiddle, 0.35, 1)) * 255], (y * size + x) * 4);
            }
        }
        texture.context.putImageData(pixels, 0, 0);
        texture.refresh();
    }

    private drawDisc(x: number, y: number, radius: number, color: Linear, alpha: number, additive: boolean): void {
        const disc = this.discs[this.numDiscs] ??= this.add.image(0, 0, DISC).setDepth(DEPTH.effects);
        this.numDiscs++;
        disc.setPosition(x, y).setDisplaySize(radius * 2, radius * 2).setVisible(true);
        if (additive) {
            // Added light has no alpha to fade it: the colour carries the fade instead.
            disc.setBlendMode(Phaser.BlendModes.ADD).setAlpha(1).setTint(encode([color[0] * alpha, color[1] * alpha, color[2] * alpha]));
        } else {
            disc.setBlendMode(Phaser.BlendModes.NORMAL).setAlpha(alpha).setTint(encode(color));
        }
    }

    /** A dark, see-through plate behind the text, so that it reads over the grass. */
    private drawPlate(x: number, y: number, width: number, height: number, alpha: number, color = 0x000000): void {
        this.plates.fillStyle(color, alpha).fillRect(x, y, width, height);
    }

    /** Draws a line of text with its top at y. The same id from one frame to the next keeps the same object. */
    private drawLine(id: string, text: string, x: number, y: number, scale: number, look: TextLook = {}): Phaser.GameObjects.Text {
        const { color = WHITE, alpha = 1, align = 0, font = FONT, pop = 1, layer = 'text', shadow = { offset: 2 * this.unit, alpha: 0.7 } } = look;
        // In whole points, as Unreal has its fonts.
        const lineHeight = LINE_HEIGHT * scale;
        const pixels = Math.max(1, Math.round(lineHeight * 0.64)) * 4 / 3;
        const ascent = Math.round(ASCENT * pixels);
        const height = ascent + Math.round(DESCENT * pixels);
        const room = Math.ceil(shadow.offset) + 2;

        let line = this.lines.get(id);
        if (line && line.pixels !== pixels) {
            line.object.destroy();
            line = undefined;
        }
        if (!line) {
            const object = this.add.text(0, 0, text, {
                fontFamily: font,
                fontSize: `${pixels}px`,
                color: '#ffffff',
                padding: { x: room, y: room },
                shadow: { offsetX: shadow.offset, offsetY: shadow.offset, color: `rgba(0, 0, 0, ${shadow.alpha})`, blur: 0, fill: true },
                metrics: { ascent, descent: height - ascent, fontSize: height },
            } as Phaser.Types.GameObjects.Text.TextStyle).setDepth(DEPTH[layer]);
            line = { object, pixels, drawn: true };
            this.lines.set(id, line);
        }
        line.drawn = true;
        const { object } = line;
        object.setText(text).setTint(encode(color)).setAlpha(alpha).setScale(pop);
        const left = x - pop * ((object.width - 2 * room) * align + room);
        const top = y + pop * ((lineHeight - height) / 2 - room);
        // On whole pixels, but for what moves.
        object.setPosition(pop === 1 && layer === 'text' ? Math.round(left) : left, pop === 1 && layer === 'text' ? Math.round(top) : top);
        return object;
    }

    private drawFrameRate(): void {
        const now = performance.now();
        const seconds = (now - this.framesSince) / 1000;
        this.frames++;
        if (seconds >= FRAME_RATE_INTERVAL) {
            this.frameRate = `${Math.round(this.frames / seconds)} FPS  (${(1000 * seconds / this.frames).toFixed(1)} ms)`;
            this.frames = 0;
            this.framesSince = now;
        }
        if (!this.frameRate) {
            return;
        }
        const { width, height } = this.scale;
        const scale = Math.max(1, height / 1080 * 2.2);
        const lineHeight = LINE_HEIGHT * scale;
        const top = height - lineHeight - height * 0.015;
        const object = this.drawLine('frame-rate', this.frameRate, width / 2, top, scale, { align: 0.5, font: REGULAR_FONT, shadow: { offset: 2, alpha: 0.6 } });
        const textWidth = object.width - 8;
        this.drawPlate((width - textWidth) / 2 - lineHeight * 0.5, top - lineHeight * 0.15, textWidth + lineHeight, lineHeight * 1.3, 0.45);
    }

    private drawEffects(deltaSeconds: number): void {
        const { unit } = this;
        // Muzzle flash: a hot core in a wider warm glow.
        if (this.flashAge < FLASH_LIFE) {
            const strength = 1 - this.flashAge / FLASH_LIFE;
            const { x, y } = this.flashSpot;
            this.drawDisc(x, y, 90 * unit * (0.7 + 0.3 * strength), [1, 0.7, 0.3], strength * 0.8, true);
            this.drawDisc(x, y, 34 * unit, [1, 1, 0.9], strength, true);
        }
        this.flashAge += deltaSeconds;

        this.specks = this.specks.filter((speck) => (speck.age += deltaSeconds) < speck.life);
        const drag = Math.exp(-2.5 * deltaSeconds);
        for (const speck of this.specks) {
            speck.velocityX *= drag;
            speck.velocityY = (speck.velocityY + 700 * deltaSeconds) * drag;
            speck.x += speck.velocityX * deltaSeconds * unit;
            speck.y += speck.velocityY * deltaSeconds * unit;
            this.drawDisc(speck.x, speck.y, speck.size * unit, speck.color, 1 - speck.age / speck.life, false);
        }

        this.popups = this.popups.filter((popup) => (popup.age += deltaSeconds) < POPUP_LIFE);
        for (const { id, x, y, text, color, size, age } of this.popups) {
            if (age >= 0) {
                // Pops in a little big, then rises and fades.
                this.drawLine(id, text, x, y - (40 + 90 * age) * unit, 1.6 * size * unit, {
                    color,
                    alpha: clamp01((POPUP_LIFE - age) / 0.4),
                    align: 0.5,
                            pop: 1 + 0.35 * Math.max(0, 1 - age / 0.12),
                    layer: 'popup',
                });
            }
        }
    }

    private drawRoundInfo(round: Round): void {
        const { unit } = this;
        const margin = 28 * unit;

        // Score and combo, top left.
        this.drawPlate(margin - 14 * unit, margin - 8 * unit, 380 * unit, (round.combo > 0 ? 122 : 80) * unit, 0.4);
        this.drawLine('score-label', 'SCORE', margin, margin, 1.6 * unit, { color: DIM });
        this.drawLine('score', withThousands(round.score), margin + 110 * unit, margin - 6 * unit, 2.2 * unit);
        if (round.combo > 0) {
            const { multiplier } = round;
            const text = `COMBO ${round.combo}${multiplier > 1 ? `   x${multiplier}` : ''}`;
            this.drawLine('combo', text, margin, margin + 66 * unit, 1.7 * unit, { color: multiplier > 1 ? GOLD : WHITE });
        }

        // Time and wave, top right; the last ten seconds in red.
        const { timeLeft } = round;
        const seconds = Math.ceil(timeLeft);
        const right = this.scale.width - margin;
        this.drawPlate(right - 260 * unit, margin - 8 * unit, 274 * unit, 122 * unit, 0.4);
        this.drawLine('time', `${Math.floor(seconds / 60)}:${`${seconds % 60}`.padStart(2, '0')}`, right, margin - 6 * unit, 2.2 * unit, {
            color: timeLeft < 10 && frac(timeLeft) > 0.5 ? [1, 0.3, 0.25] : WHITE,
            align: 1,
        });
        this.drawLine('wave', `WAVE ${round.wave + 1} / ${round.numWaves}`, right, margin + 66 * unit, 1.6 * unit, { color: DIM, align: 1 });
    }

    /** Where the first cartridge is, and the size of them all. */
    private get cartridges(): { x: number; y: number; width: number; height: number; gap: number } {
        const { unit } = this;
        return { x: 28 * unit, y: this.scale.height - (28 + 54) * unit, width: 18 * unit, height: 54 * unit, gap: 10 * unit };
    }

    private drawAmmo(round: Round): void {
        const { unit } = this;
        const { x, y, width, height, gap } = this.cartridges;
        // The cartridges of an ammo drop come on top of a full magazine.
        const count = Math.max(round.magazineSize, round.ammo);
        this.drawPlate(x - 12 * unit, y - 10 * unit, count * (width + gap) + 14 * unit, height + 20 * unit, 0.4);

        // Loaded rounds in brass, spent ones dark; while reloading they fill up from the left.
        const loaded = round.isReloading ? Math.floor(round.reloadProgress * count) : round.ammo;
        for (let index = 0; index < count; ++index) {
            const left = x + index * (width + gap);
            const full = index < loaded;
            this.drawPlate(left, y + height * 0.3, width, height * 0.7, full ? 1 : 0.8, encode(full ? [0.85, 0.62, 0.22] : [0.18, 0.16, 0.14]));
            this.drawPlate(left + width * 0.15, y, width * 0.7, height * 0.32, full ? 1 : 0.8, encode(full ? [0.7, 0.42, 0.25] : [0.12, 0.11, 0.1]));
        }

        const textX = x + count * (width + gap) + 16 * unit;
        const textY = y + 10 * unit;
        if (round.isReloading) {
            this.drawLine('reload', 'RELOADING...', textX, textY, 1.5 * unit, { color: GOLD });
        } else if (round.ammo === 0) {
            this.drawLine('reload', 'RELOAD!  (R or right-click)', textX, textY, 1.5 * unit, { color: [1, 0.4, 0.3], alpha: frac(this.now * 2) < 0.5 ? 1 : 0.5 });
        }
    }

    private drawWaveBanner(round: Round): void {
        const age = round.waveAge;
        if (age > WAVE_BANNER_LIFE) {
            return;
        }
        const text = round.wave === round.numWaves - 1 ? 'FINAL WAVE' : `WAVE ${round.wave + 1}`;
        const alpha = clamp01(age / 0.2) * clamp01((WAVE_BANNER_LIFE - age) / 0.5);
        this.drawLine('wave-banner', text, this.scale.width / 2, this.scale.height * 0.3, 3 * this.unit, { alpha, align: 0.5 });
    }

    /** Below the score and the time, and above the people it is about, so that they are seen blinking. */
    private drawNotice(): void {
        const { unit } = this;
        const x = this.scale.width / 2;
        const y = 146 * unit;
        this.drawPlate(x - 340 * unit, y, 680 * unit, 164 * unit, 0.8);
        this.drawLine('notice-1', 'This is inappropriate', x, y + 8 * unit, 2.6 * unit, { color: [1, 0.45, 0.35], align: 0.5 });
        this.drawLine('notice-2', "please don't shoot the disabled people", x, y + 72 * unit, 2.4 * unit, { align: 0.5 });
        if (this.hunt.canCloseNotice) {
            this.drawLine('notice-3', 'CLICK TO CONTINUE', x, y + 126 * unit, 1.4 * unit, { color: DIM, align: 0.5 });
        }
    }

    /** Returns where the next line goes. */
    private drawHighScores(x: number, y: number, highlight: number): number {
        const { unit } = this;
        const { scores } = highScores;
        if (scores.length === 0) {
            return y;
        }
        this.drawLine('best-scores', 'BEST SCORES', x, y + 18 * unit, 1.5 * unit, { color: DIM, align: 0.5 });
        scores.forEach((score, place) => {
            const mine = place === highlight;
            this.drawLine(`best-score-${place}`, `${place + 1}.   ${withThousands(score)}`, x, y + (58 + 36 * place) * unit, (mine ? 1.7 : 1.5) * unit, { color: mine ? GOLD : WHITE, align: 0.5 });
        });
        return y + (58 + 36 * scores.length) * unit;
    }

    /** A big button, with its left top corner at x and y. It lights up under the pointer. */
    private drawButton(choice: Choice, text: string, x: number, y: number, width: number, height: number, color: Linear, hovered?: Choice): void {
        const { unit } = this;
        const light = choice === hovered ? 2 : 1;
        this.drawPlate(x, y, width, height, 1, encode([color[0] * light, color[1] * light, color[2] * light]));
        this.plates.lineStyle(3 * unit, 0xffffff, choice === hovered ? 1 : 0.55).strokeRect(x, y, width, height);
        const scale = 2.3 * unit;
        this.drawLine(`button-${choice}`, text, x + width / 2, y + (height - LINE_HEIGHT * scale) / 2, scale, { align: 0.5 });
        this.buttons.push({ choice, x, y, width, height });
    }

    /** Two buttons side by side, about the middle of the screen. */
    private drawButtons(y: number, left: [Choice, string, Linear], right: [Choice, string, Linear], hovered?: Choice): void {
        const { unit } = this;
        const width = 400 * unit;
        const gap = 30 * unit;
        const x = this.scale.width / 2;
        for (const [[choice, text, color], start] of [[left, x - gap / 2 - width], [right, x + gap / 2]] as const) {
            this.drawButton(choice, text, start, y, width, 96 * unit, color, hovered);
        }
    }

    private drawAgeQuestion(hovered?: Choice): void {
        const { unit } = this;
        const { width, height } = this.scale;
        const plateHeight = 420 * unit;
        const x = width / 2;
        const y = (height - plateHeight) / 2;
        this.drawPlate(x - 450 * unit, y, 900 * unit, plateHeight, 0.85);
        this.drawLine('age-title', 'GORE MODE', x, y + 30 * unit, 3.2 * unit, { color: BLOOD_RED, align: 0.5 });
        this.drawLine('age-warning', 'Warning: this mode shows blood, guts and ponies torn to pieces.', x, y + 130 * unit, 1.5 * unit, { align: 0.5 });
        this.drawLine('age-question', 'Are you over 18?', x, y + 194 * unit, 2.6 * unit, { color: GOLD, align: 0.5 });
        this.drawButtons(y + 290 * unit, ['over-18', "YES, I'M OVER 18", BUTTON_RED], ['under-18', 'NO', BUTTON_GREY], hovered);
    }

    private drawStartScreen(hovered?: Choice): void {
        const { unit } = this;
        const { width, height } = this.scale;
        const numScores = highScores.scores.length;
        const plateHeight = (numScores > 0 ? 600 + 36 * numScores : 542) * unit;
        const x = width / 2;
        let y = (height - plateHeight) / 2;
        this.drawPlate(x - 450 * unit, y, 900 * unit, plateHeight, 0.72);

        y += 30 * unit;
        this.drawLine('title', 'PONY HUNTER X', x, y, 3.2 * unit, { color: GOLD, align: 0.5 });
        y += 110 * unit;
        [
            'Shoot ponies and passers-by before time runs out.',
            'Far rows score more, and mid-air hits score double.',
            'Hits in a row build a combo multiplier; a miss breaks it.',
            'Trees and bushes stop your shots.',
            'Reload with R or right-click, or shoot an ammo parachute.',
        ].forEach((text, index) => {
            this.drawLine(`help-${index}`, text, x, y, 1.5 * unit, { align: 0.5 });
            y += 40 * unit;
        });
        y += 6 * unit;
        this.drawLine('rule', "Please don't shoot disabled people", x, y, 1.7 * unit, { color: GOLD, align: 0.5 });
        y = this.drawHighScores(x, y + 50 * unit, -1);
        this.drawButtons(y + 20 * unit, ['casual', 'CASUAL MODE', BUTTON_GREEN], ['gore', 'GORE MODE', BUTTON_RED], hovered);
    }

    private drawResults(round: Round): void {
        const { unit } = this;
        const { width, height } = this.scale;
        const plateHeight = (520 + 36 * highScores.scores.length) * unit;
        const x = width / 2;
        let y = (height - plateHeight) / 2;
        this.drawPlate(x - 380 * unit, y, 760 * unit, plateHeight, 0.75 * clamp01(round.resultsAge / 0.3));

        y += 30 * unit;
        this.drawLine('time-up', 'TIME UP!', x, y, 3 * unit, { color: GOLD, align: 0.5 });
        y += 100 * unit;
        this.drawLine('final-score', `Score  ${withThousands(round.score)}`, x, y, 2.2 * unit, { align: 0.5 });
        y += 66 * unit;
        if (round.lastPlace === 0) {
            const pulse = 0.7 + 0.3 * Math.sin(this.now * 6);
            this.drawLine('new-high-score', 'NEW HIGH SCORE!', x, y, 1.8 * unit, { color: [1, 0.82 * pulse + 0.1, 0.3], align: 0.5 });
            y += 46 * unit;
        }
        const accuracy = round.shots > 0 ? Math.round(100 * round.hits / round.shots) : 0;
        this.drawLine('accuracy', `Hits ${round.hits} of ${round.shots} shots   -   accuracy ${accuracy}%`, x, y, 1.5 * unit, { align: 0.5 });
        y += 40 * unit;
        this.drawLine('best-combo', `Best combo ${round.bestCombo}`, x, y, 1.5 * unit, { align: 0.5 });
        y = this.drawHighScores(x, y + 46 * unit, round.lastPlace);
        if (round.canStart) {
            this.drawLine('again', 'CLICK TO PLAY AGAIN', x, y + 20 * unit, 1.8 * unit, { alpha: this.blink, align: 0.5 });
            this.drawLine('change-mode', 'Escape to change mode', x, y + 58 * unit, 1.3 * unit, { color: DIM, align: 0.5 });
        }
    }

    private drawGoreBanner(deltaSeconds: number): void {
        this.goreBannerAge += deltaSeconds;
        if (this.goreBannerAge > GORE_BANNER_LIFE) {
            return;
        }
        const { unit } = this;
        const { width, height } = this.scale;
        const alpha = clamp01((GORE_BANNER_LIFE - this.goreBannerAge) / 0.4);
        this.bannerPlate.fillStyle(0x000000, 0.92 * alpha).fillRect(width / 2 - 310 * unit, height / 2 - 60 * unit, 620 * unit, 120 * unit);
        // Lands on the screen, a little too big at first.
        const pop = 1 + 0.5 * Math.max(0, 1 - this.goreBannerAge / 0.12);
        const { goreMode } = this.hunt;
        this.drawLine('gore-banner', goreMode ? 'GORE MODE' : 'GORE MODE OFF', width / 2, height / 2 - 36 * unit * pop, 3.2 * unit, {
            color: goreMode ? BLOOD_RED : DIM,
            alpha,
            align: 0.5,
            pop,
            layer: 'bannerText',
        });
    }

    /** The slow breathing of what asks for a click. */
    private get blink(): number {
        return 0.8 + 0.2 * Math.sin(this.now * 4);
    }
}
