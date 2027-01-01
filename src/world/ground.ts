/**
 * The lie of the land, as CountrysidePainter::Ground and ::Field have it in the Unreal project.
 *
 * Everything in the world is placed in plane units: x to the right and z up from the middle of the view, on the plane
 * the horses run on. The Unreal camera looks at that plane from its back, so its x is minus the x of the Unreal world.
 * Phaser's y is -z.
 */
export const VIEW_WIDTH = 3000;
export const VIEW_HEIGHT = 1687.5;
/** From the camera to the plane. */
export const CAMERA_DISTANCE = 1500;

export const HORIZON_Z = 520;
/** Ground height of each horse row, the nearest first. */
export const ROW_GROUND_Z = [-700, -510, -320, -130, 60] as const;
export const NUM_ROWS = ROW_GROUND_Z.length;
/** The row height at which speeds are given. */
export const BASE_SPEED_GROUND_Z = -290;
export const HORSE_HEIGHT = 980;
/** From the middle of a horse's picture down to its hooves. */
export const HORSE_FOOT_DROP = 480;

/** The scenery repeats after this many plane units. */
export const FIELD_PERIOD = 6000;
/** How fast the scenery goes by to the left, before parallax, in plane units per second. */
export const SCROLL_SPEED = 50;
/** Left edge of the view, with a margin for the camera's shake. */
export const VIEW_LEFT = -0.53 * VIEW_WIDTH;

/** Size of what stands on the ground at this height: the lower, the nearer, the bigger. */
export const scaleAt = (groundZ: number): number => (HORIZON_Z - groundZ) / 1770;
/** Share of the scroll speed the ground at this height goes by at. */
export const parallaxAt = (groundZ: number): number => 1.045 * scaleAt(groundZ);
/** Speed of the ground across the view, in plane units per second: to the left. */
export const groundSpeed = (groundZ: number): number => -SCROLL_SPEED * parallaxAt(groundZ);
