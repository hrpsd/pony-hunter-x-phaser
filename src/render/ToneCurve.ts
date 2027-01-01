import Phaser from 'phaser';

/** Slices of the table, and texels along each side of a slice. See build_tone_curve in tools/pack_assets.py. */
const SIZE = 33;

const fragmentShader = `
#pragma phaserTemplate(shaderName)
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D uMainSampler;
uniform sampler2D uCurve;
uniform vec2 uReach;
varying vec2 outTexCoord;
#pragma phaserTemplate(fragmentHeader)

const float SIZE = ${SIZE}.0;

vec3 slice(float blue, vec2 redGreen)
{
    vec2 texel = vec2(blue * SIZE, 0.0) + redGreen * (SIZE - 1.0) + 0.5;
    return texture2D(uCurve, vec2(texel.x / (SIZE * SIZE), 1.0 - texel.y / SIZE)).rgb;
}

void main()
{
    vec2 fromMiddle = (outTexCoord * 2.0 - 1.0) * uReach;
    // The lens darkens towards the corners: 1 / (1 + d2)^2 of the light, which is that to the 1/2.2 as encoded.
    float shade = pow(1.0 + dot(fromMiddle, fromMiddle), -2.0 / 2.2);
    vec3 color = clamp(texture2D(uMainSampler, outTexCoord).rgb * shade, 0.0, 1.0);
    float blue = color.b * (SIZE - 1.0);
    float below = min(floor(blue), SIZE - 2.0);
    gl_FragColor = vec4(mix(slice(below, color.rg), slice(below + 1.0, color.rg), blue - below), 1.0);
}
`;

/** Strength of the vignette, as in Unreal's default post-processing. */
const VIGNETTE = 0.4;

/**
 * Gives the world the colours Unreal gives it: its default vignette, bloom and film tone curve, out of a table that
 * tools/pack_assets.py works out.
 */
export class ToneCurve extends Phaser.Filters.Controller {
    readonly curve: Phaser.Renderer.WebGL.Wrappers.WebGLTextureWrapper;

    constructor(camera: Phaser.Cameras.Scene2D.Camera, texture: string) {
        super(camera, 'PonyToneCurve');
        this.curve = camera.scene.textures.get(texture).get().glTexture;
    }
}

export class ToneCurveNode extends Phaser.Renderer.WebGL.RenderNodes.BaseFilterShader {
    constructor(manager: Phaser.Renderer.WebGL.RenderNodes.RenderNodeManager) {
        super('PonyToneCurve', manager, undefined, fragmentShader);
    }

    override setupTextures(controller: ToneCurve, textures: Phaser.Renderer.WebGL.Wrappers.WebGLTextureWrapper[]): void {
        textures[1] = controller.curve;
    }

    override setupUniforms(_controller: ToneCurve, drawingContext: Phaser.Renderer.WebGL.DrawingContext): void {
        const aspect = drawingContext.width / drawingContext.height;
        // The corners are at the same distance whatever the shape of the view.
        const unit = VIGNETTE * Math.SQRT2 / Math.sqrt(1 + aspect * aspect);
        this.programManager.setUniform('uCurve', 1);
        this.programManager.setUniform('uReach', [unit * aspect, unit]);
    }
}
