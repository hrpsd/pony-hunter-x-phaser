import Phaser from 'phaser';
import robotoBold from '@fontsource/roboto/files/roboto-latin-700-normal.woff2?url';
import robotoRegular from '@fontsource/roboto/files/roboto-latin-400-normal.woff2?url';
import { art } from '../art';
import { makeSounds } from '../sounds';

/** Everything is written in the bold one but the frame rate. */
export const FONT = 'RobotoBold';
export const REGULAR_FONT = 'RobotoRegular';

const LAYERS = ['sky', 'clouds', 'mountains', 'farhills', 'fieldground', 'fronttrees'];

/** Loads what the game needs to start. */
export class Boot extends Phaser.Scene {
    constructor() {
        super('Boot');
    }

    preload(): void {
        this.showProgress();
        this.load.setPath('assets');
        for (const atlas of ['horses', 'critters', 'props']) {
            this.load.multiatlas(atlas, `${atlas}.json`, 'assets');
        }
        for (const layer of LAYERS) {
            this.load.image(`layer-${layer}`, `layer-${layer}.webp`);
        }
        this.load.image('field', 'field-half.webp');
        this.load.image('tonecurve', 'tonecurve.png');
        this.load.json('field', 'field.json');
        this.load.json('art', 'art.json');
        this.load.binary('hitmasks', 'hitmasks.bin');
        this.load.binary('cover', 'cover.bin');
        for (const sound of ['rifle', 'miss', 'wrong']) {
            this.load.audio(sound, [`${sound}.ogg`, `${sound}.m4a`]);
        }
        this.load.setPath();
        this.load.font(FONT, robotoBold, 'woff2');
        this.load.font(REGULAR_FONT, robotoRegular, 'woff2');
    }

    create(): void {
        art.load(this);
        makeSounds(this);
        for (const layer of LAYERS) {
            this.clampTopAndBottom(`layer-${layer}`);
        }
        this.scene.start('Hunt');
    }

    private showProgress(): void {
        const bar = this.add.graphics();
        // Measured in each frame, as the window may change size meanwhile.
        this.events.on(Phaser.Scenes.Events.UPDATE, () => {
            const { width, height } = this.scale;
            const barWidth = width * 0.3;
            const barHeight = Math.max(4, height * 0.008);
            bar.clear()
                .fillStyle(0xffffff, 0.2).fillRect((width - barWidth) / 2, height / 2, barWidth, barHeight)
                .fillStyle(0xffea95).fillRect((width - barWidth) / 2, height / 2, barWidth * this.load.progress, barHeight);
        });
    }

    /** Phaser repeats these textures both ways, which would show the foot of a layer as a line along its top. */
    private clampTopAndBottom(key: string): void {
        const renderer = this.renderer as Phaser.Renderer.WebGL.WebGLRenderer;
        const { gl } = renderer;
        const texture = this.textures.get(key).source[0].glTexture!;
        renderer.glTextureUnits.bind(texture, 0);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        texture.wrapT = gl.CLAMP_TO_EDGE;
    }
}
