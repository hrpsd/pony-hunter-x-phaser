import Phaser from 'phaser';

const NODE = 'PonyTornTriangles';
const FLOATS_PER_VERTEX = 4;

/**
 * Triangles with a colour of their own at each vertex: the picture is multiplied by one, and the other is added.
 * Phaser's own Mesh2D has one colour for the whole mesh.
 */
export class TornMesh extends Phaser.GameObjects.Mesh2D {
    /** 0xaarrggbb by vertex. */
    readonly multiply: number[] = [];
    /** 0xrrggbb by vertex. */
    readonly add: number[] = [];

    constructor(scene: Phaser.Scene, texture: string) {
        super(scene, 0, 0, texture, [], []);
        this.renderAsTriangles = true;
        this.setRenderNodeRole('BatchHandlerTriangles', NODE);
        scene.add.existing(this);
    }

    addVertex(x: number, y: number, u: number, v: number, multiply: number, add: number): number {
        this.vertices.push(x, y, u, v);
        this.multiply.push(multiply);
        return this.add.push(add) - 1;
    }

    addTriangle(a: number, b: number, c: number, sheet: number): void {
        this.indices.push(a, b, c, sheet);
    }

    clear(): void {
        this.vertices.length = 0;
        this.indices.length = 0;
        this.multiply.length = 0;
        this.add.length = 0;
    }
}

export class TornTrianglesNode extends Phaser.Renderer.WebGL.RenderNodes.BatchHandlerTri {
    private readonly corner = new Phaser.Math.Vector2();

    constructor(manager: Phaser.Renderer.WebGL.RenderNodes.RenderNodeManager) {
        super(manager, { name: NODE } as Phaser.Types.Renderer.WebGL.RenderNodes.BatchHandlerConfig);
    }

    /** As the method it replaces, but for the colours. */
    override batchTriangles(
        drawingContext: Phaser.Renderer.WebGL.DrawingContext,
        mesh: TornMesh,
        parentMatrix: Phaser.GameObjects.Components.TransformMatrix | undefined,
        transformer: Phaser.Renderer.WebGL.RenderNodes.TransformerVertex,
        vertices: number[],
        indices: number[],
        renderOptions: Phaser.Types.Renderer.WebGL.RenderNodes.BatchHandlerQuadRenderOptions,
    ): void {
        if (this.instanceCount === 0) {
            this.manager.setCurrentBatchNode(this, drawingContext);
        }
        const batch = this as unknown as { _renderOptionsChanged: boolean };
        (renderOptions as { alphaStrategy?: unknown }).alphaStrategy = (drawingContext as unknown as { alphaStrategy: unknown }).alphaStrategy;
        this.updateRenderOptions(renderOptions);
        if (batch._renderOptionsChanged) {
            this.run(drawingContext);
            this.updateShaderConfig();
        }
        transformer.setupMatrix(drawingContext, mesh, parentMatrix);

        const floats = this.vertexBufferLayout.buffer.viewF32!;
        const words = this.vertexBufferLayout.buffer.viewU32!;
        const mode = Phaser.TintModes.MULTIPLY_ADD << 24;
        for (let i = 0; i < indices.length; i += 4) {
            const texture = mesh.texture.source[indices[i + 3]].glTexture!;
            const textureUnit = this.batchTextures(texture, renderOptions);
            let at = this.instanceCount * this.floatsPerInstance;
            for (let corner = 0; corner < 3; ++corner) {
                const vertex = indices[i + corner];
                const from = vertex * FLOATS_PER_VERTEX;
                transformer.transformVertex(this.corner.set(vertices[from], vertices[from + 1]));
                floats[at++] = this.corner.x;
                floats[at++] = this.corner.y;
                floats[at++] = vertices[from + 2];
                floats[at++] = vertices[from + 3];
                floats[at++] = textureUnit;
                words[at++] = mode | mesh.add[vertex];
                words[at++] = mesh.multiply[vertex];
            }
            this.instanceCount++;
            this.currentBatchEntry.count++;
            if (this.instanceCount === this.instancesPerBatch) {
                this.run(drawingContext);
            }
        }
    }
}
