import Phaser from 'phaser';
import { DOMAINS, isAllowedHost } from './domainLock';
import { ToneCurveNode } from './render/ToneCurve';
import { TornTrianglesNode } from './render/TornMesh';
import { Boot } from './scenes/Boot';
import { Hud } from './scenes/Hud';
import { Hunt } from './scenes/Hunt';

const ASPECT = 16 / 9;
/** More pixels than this would show nothing more, as the art is no finer, and slow a 4K screen down. */
const MAX_WIDTH = 2560;

const parent = document.getElementById('game')!;
const message = document.getElementById('message')!;

/** As many pixels as the screen has for the largest 16:9 view that fits the page. */
function viewSize(): { width: number; height: number } {
    const cssWidth = Math.min(parent.clientWidth, parent.clientHeight * ASPECT);
    const width = Math.max(320, Math.min(MAX_WIDTH, Math.round(cssWidth * window.devicePixelRatio)));
    return { width, height: Math.round(width / ASPECT) };
}

function start(): void {
    const game = new Phaser.Game({
        type: Phaser.WEBGL,
        backgroundColor: '#000000',
        scale: { parent, fullscreenTarget: parent, mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH, ...viewSize() },
        render: {
            powerPreference: 'high-performance',
            mipmapFilter: 'LINEAR_MIPMAP_LINEAR',
            renderNodes: { PonyToneCurve: ToneCurveNode, PonyTornTriangles: TornTrianglesNode },
        },
        disableContextMenu: true,
        banner: false,
        scene: [Boot, Hunt, Hud],
    });
    window.addEventListener('resize', () => {
        const { width, height } = viewSize();
        if (width !== game.scale.width || height !== game.scale.height) {
            game.scale.setGameSize(width, height);
        }
    });
    if (import.meta.env.DEV) {
        Object.assign(window, { game });
    }
}

/** Says where the game can be played, with a link to it. */
function refuse(): void {
    const link = document.createElement('a');
    link.href = import.meta.env.VITE_SITE_URL;
    link.target = '_blank';
    link.textContent = `Play it on ${DOMAINS[0]}`;
    const text = document.createElement('p');
    text.append(`Pony Hunter X only runs on ${DOMAINS.join(' and ')}.`, document.createElement('br'), link);
    message.append(text);
}

// The development server is let through: it is on localhost, or on the address of this computer for a phone.
if (!import.meta.env.DEV && !isAllowedHost(location.hostname)) {
    refuse();
} else {
    try {
        start();
    } catch (error) {
        console.error(error);
        message.textContent = 'Pony Hunter X needs WebGL, which this browser does not offer.';
    }
}
