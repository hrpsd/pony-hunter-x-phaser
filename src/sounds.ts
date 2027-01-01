import Phaser from 'phaser';
import { clamp01, lerp } from './util';

/** The sounds that are made here rather than recorded, as in PonySounds.cpp of the Unreal project. */
export type MadeSound = 'empty' | 'reload' | 'round-start' | 'wave' | 'round-end';

const SAMPLE_RATE = 44100;

/** Noise that is the same from one time to the next. */
function makeNoise(seed: number): () => number {
    let state = (Math.imul(seed, 747796405) + 2891336453) >>> 0;
    return () => {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return (state & 0xffffff) / 0x800000 - 1;
    };
}

/** A mono sound being made, in seconds and -1..1 samples. */
class Track {
    private readonly samples: Float32Array;

    constructor(seconds: number) {
        this.samples = new Float32Array(Math.ceil(seconds * SAMPLE_RATE));
    }

    /** A sine whose pitch slides from one frequency to another, fading out (decay per second). square adds some odd harmonics, for a reedier tone. */
    tone(start: number, length: number, fromHz: number, toHz: number, gain: number, decay: number, attack = 0.003, square = 0): this {
        let phase = 0;
        this.write(start, length, gain, decay, attack, (time) => {
            phase += lerp(fromHz, toHz, time / length) / SAMPLE_RATE;
            const turn = phase * 2 * Math.PI;
            return Math.sin(turn) + square * (Math.sin(turn * 3) / 3 + Math.sin(turn * 5) / 5);
        });
        return this;
    }

    /** Noise through a one-pole low-pass (bright goes from 0, dull, to 1, sharp), fading out. */
    noise(start: number, length: number, bright: number, gain: number, decay: number, seed: number, attack = 0.001): this {
        const next = makeNoise(seed);
        let low = 0;
        this.write(start, length, gain, decay, attack, () => {
            low += (next() - low) * bright;
            return low;
        });
        return this;
    }

    /** Softly clipped, so that loud mixes saturate instead of cracking. */
    finish(): Float32Array<ArrayBuffer> {
        return Float32Array.from(this.samples, (sample) => Math.tanh(sample) * 32000 / 32768);
    }

    private write(start: number, length: number, gain: number, decay: number, attack: number, wave: (time: number) => number): void {
        const first = Math.round(start * SAMPLE_RATE);
        const last = Math.min(this.samples.length, Math.round((start + length) * SAMPLE_RATE));
        for (let i = first; i < last; ++i) {
            const time = (i - first) / SAMPLE_RATE;
            const envelope = Math.min(1, time / attack) * Math.exp(-decay * time) * clamp01((length - time) / 0.004);
            this.samples[i] += wave(time) * envelope * gain;
        }
    }
}

const MAKERS: Record<MadeSound, () => Track> = {
    // The dry click of an empty chamber.
    'empty': () => new Track(0.12)
        .noise(0, 0.02, 0.9, 0.8, 250, 31)
        .tone(0, 0.03, 2400, 2200, 0.3, 150, 0.0005)
        .noise(0.05, 0.015, 0.9, 0.4, 300, 37),
    // Lever back with a slide, then forward and locked.
    'reload': () => new Track(0.75)
        .noise(0, 0.025, 0.85, 0.9, 160, 41)
        .tone(0, 0.05, 1800, 1500, 0.25, 90, 0.0005)
        .noise(0.03, 0.18, 0.35, 0.25, 6, 43, 0.03)
        .noise(0.45, 0.03, 0.85, 1, 140, 47)
        .tone(0.45, 0.08, 1200, 1000, 0.35, 60, 0.0005)
        .noise(0.52, 0.02, 0.9, 0.6, 200, 53),
    // Two bells, up a fifth.
    'round-start': () => new Track(1.3)
        .tone(0, 0.8, 880, 880, 0.4, 4, 0.002, 0.15)
        .tone(0, 0.8, 2210, 2210, 0.08, 7, 0.002)
        .tone(0.25, 1, 1320, 1320, 0.45, 3.5, 0.002, 0.15)
        .tone(0.25, 1, 3300, 3300, 0.08, 7, 0.002),
    'wave': () => new Track(0.7)
        .tone(0, 0.3, 988, 988, 0.35, 7, 0.002, 0.3)
        .tone(0.12, 0.55, 1319, 1319, 0.4, 5, 0.002, 0.3),
    // Three bells going down.
    'round-end': () => [1319, 1047, 784].reduce((track, hz, note) => track
        .tone(note * 0.28, 1.2, hz, hz, 0.4, 3, 0.002, 0.15)
        .tone(note * 0.28, 0.6, hz * 2.51, hz * 2.51, 0.07, 6, 0.002), new Track(1.8)),
};

/** Makes the sounds, for scene.sound.play to find them by their names. Without Web Audio, they are left out. */
export function makeSounds(scene: Phaser.Scene): void {
    if (!(scene.sound instanceof Phaser.Sound.WebAudioSoundManager)) {
        return;
    }
    for (const [name, make] of Object.entries(MAKERS)) {
        const samples = make().finish();
        const buffer = scene.sound.context.createBuffer(1, samples.length, SAMPLE_RATE);
        buffer.copyToChannel(samples, 0);
        scene.cache.audio.add(name, buffer);
    }
}

export function playSound(scene: Phaser.Scene, name: MadeSound | 'rifle' | 'miss' | 'wrong', volume = 1): void {
    if (scene.cache.audio.has(name)) {
        scene.sound.play(name, { volume });
    }
}
