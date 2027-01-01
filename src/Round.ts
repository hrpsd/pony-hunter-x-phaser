import { highScores } from './highScores';
import type { MadeSound } from './sounds';
import { clamp, randomRange } from './util';

export type RoundState = 'ready' | 'playing' | 'results';

const ROUND_SECONDS = 75;
const NUM_WAVES = 5;
const MAGAZINE_SIZE = 6;
const RELOAD_SECONDS = 1.1;
const AMMO_DROP_SIZE = 6;
const AMMO_DROP_INTERVAL = [12, 18] as const;
/** Hits in a row for each step of the multiplier. */
const HITS_PER_COMBO_STEP = 5;
const MAX_COMBO_MULTIPLIER = 5;
/** Seconds the results stay before a click starts another round. */
const RESULTS_SECONDS = 1.5;

/** The rules: time and waves, ammunition, score and combo. */
export class Round {
    readonly numWaves = NUM_WAVES;
    readonly magazineSize = MAGAZINE_SIZE;
    state: RoundState = 'ready';
    wave = 0;
    score = 0;
    combo = 0;
    bestCombo = 0;
    shots = 0;
    hits = 0;
    ammo = 0;
    resultsAge = 0;
    /** Place of the last round among the best scores, 0 being the best, or -1. */
    lastPlace = -1;
    private time = 0;
    private waveStart = 0;
    private reloadLeft = 0;
    private ammoDropTimer = 0;

    constructor(private readonly play: (sound: MadeSound, volume: number) => void, private readonly dropAmmo: () => void) {}

    get timeLeft(): number {
        return Math.max(0, ROUND_SECONDS - this.time);
    }

    get waveAge(): number {
        return this.time - this.waveStart;
    }

    /** From 0 in the first wave to 1 in the last; 0 outside a round. */
    get hardness(): number {
        return this.state === 'playing' ? this.wave / (NUM_WAVES - 1) : 0;
    }

    get multiplier(): number {
        return Math.min(MAX_COMBO_MULTIPLIER, 1 + Math.floor(this.combo / HITS_PER_COMBO_STEP));
    }

    get isReloading(): boolean {
        return this.reloadLeft > 0;
    }

    get reloadProgress(): number {
        return 1 - this.reloadLeft / RELOAD_SECONDS;
    }

    get canStart(): boolean {
        return this.state === 'ready' || (this.state === 'results' && this.resultsAge > RESULTS_SECONDS);
    }

    start(): void {
        this.state = 'playing';
        this.time = 0;
        this.wave = 0;
        this.waveStart = 0;
        this.score = 0;
        this.combo = 0;
        this.bestCombo = 0;
        this.shots = 0;
        this.hits = 0;
        this.ammo = MAGAZINE_SIZE;
        this.reloadLeft = 0;
        this.lastPlace = -1;
        this.ammoDropTimer = 0.5 * randomRange(...AMMO_DROP_INTERVAL);
        this.play('round-start', 0.8);
    }

    /** Back to the start screen, whatever goes on; the score is forgotten. */
    abandon(): void {
        this.state = 'ready';
    }

    update(deltaSeconds: number): void {
        if (this.state === 'results') {
            this.resultsAge += deltaSeconds;
        }
        if (this.state !== 'playing') {
            return;
        }
        this.time += deltaSeconds;
        const wave = Math.min(NUM_WAVES - 1, Math.floor(this.time / (ROUND_SECONDS / NUM_WAVES)));
        if (wave > this.wave) {
            this.wave = wave;
            this.waveStart = this.time;
            this.play('wave', 0.8);
        }
        if (this.reloadLeft > 0) {
            this.reloadLeft = Math.max(0, this.reloadLeft - deltaSeconds);
            if (this.reloadLeft === 0) {
                this.ammo = MAGAZINE_SIZE;
            }
        }
        this.ammoDropTimer -= deltaSeconds;
        if (this.ammoDropTimer <= 0) {
            this.dropAmmo();
            this.ammoDropTimer = randomRange(...AMMO_DROP_INTERVAL);
        }
        if (this.time >= ROUND_SECONDS) {
            this.end();
        }
    }

    /** Takes a cartridge, if there is one. Otherwise the gun clicks, and reloads. */
    tryFire(): boolean {
        if (this.ammo <= 0 || this.isReloading) {
            this.play('empty', 0.9);
            this.reload();
            return false;
        }
        this.ammo--;
        this.shots++;
        return true;
    }

    reload(): void {
        if (this.state === 'playing' && !this.isReloading && this.ammo < MAGAZINE_SIZE) {
            this.reloadLeft = RELOAD_SECONDS;
            this.play('reload', 0.9);
        }
    }

    /** Returns the points a hit is worth, and whether it raised the multiplier. Far rows score more. */
    scoreHit(basePoints: number, row: number, inAir: boolean): { points: number; steppedUp: boolean } {
        const before = this.multiplier;
        this.hits++;
        this.combo++;
        this.bestCombo = Math.max(this.bestCombo, this.combo);
        const points = Math.round(basePoints * (1 + 0.5 * row) * (inAir ? 2 : 1)) * this.multiplier;
        this.score += points;
        return { points, steppedUp: this.multiplier > before };
    }

    miss(): void {
        this.combo = 0;
    }

    /** Returns how many cartridges there was room for: another magazine on top of a full one. */
    catchAmmo(): number {
        const taken = clamp(2 * MAGAZINE_SIZE - this.ammo, 0, AMMO_DROP_SIZE);
        this.ammo += taken;
        this.hits++;
        return taken;
    }

    private end(): void {
        this.state = 'results';
        this.resultsAge = 0;
        this.reloadLeft = 0;
        this.lastPlace = highScores.add(this.score);
        this.play('round-end', 0.8);
    }
}
