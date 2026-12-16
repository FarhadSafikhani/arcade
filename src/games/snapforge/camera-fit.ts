import { BRICK_HEIGHT } from './brick3d';
import type { SnapBrick, SnapLevel } from './level';

export interface Vec3 { x: number; y: number; z: number; }
export interface Box { min: Vec3; max: Vec3; }
export interface FrameSphere extends Vec3 { radius: number; }

/** Footprint the whole-model frame always allows for, so a tiny model does not fill the view. */
export const MIN_FOOTPRINT = 8;
/** Closest the build view gets: room for a small piece and what it attaches to. */
export const FOCUS_RADIUS = 6.5;
/** Surroundings kept around a piece too big for the closest view. */
const FOCUS_SURROUNDINGS = 3;
/** The view holds still while the target stays within this share of the frame... */
const DEAD_ZONE = 0.8;
/** ...unless the frame is this much wider than the target needs. */
const LOOSEST_FRAME = 1.4;
/** A target showing less of itself than this is hard to see, and worth turning the model for. */
const ENOUGH_VISIBLE = 0.2;
/** The four corner views the model rests at. */
export const REST_YAWS = [Math.PI / 4, 3 * Math.PI / 4, 5 * Math.PI / 4, 7 * Math.PI / 4];
/** Camera rise over run; shared by the build view and the gallery so both read as the same angle. */
export const VIEW_RISE = 0.62;

interface Footprint { width: number; depth: number; }

function footprint(level: SnapLevel): Footprint {
    return {
        width: Math.max(...level.bricks.map(brick => brick.x + brick.w)),
        depth: Math.max(...level.bricks.map(brick => brick.y + brick.d))
    };
}

/** Same coordinate space as `brickPosition`: footprint centered on the origin, floor at y = 0. */
function brickBox(brick: SnapBrick, size: Footprint): Box {
    const x = brick.x - size.width / 2, z = brick.y - size.depth / 2;
    return {
        min: { x, y: brick.z * BRICK_HEIGHT, z },
        max: { x: x + brick.w, y: (brick.z + (brick.h ?? 1)) * BRICK_HEIGHT, z: z + brick.d }
    };
}

function union(box: Box, other: Box): Box {
    return {
        min: { x: Math.min(box.min.x, other.min.x), y: Math.min(box.min.y, other.min.y), z: Math.min(box.min.z, other.min.z) },
        max: { x: Math.max(box.max.x, other.max.x), y: Math.max(box.max.y, other.max.y), z: Math.max(box.max.z, other.max.z) }
    };
}

function floorBox(size: Footprint): Box {
    const half = Math.max(size.width, size.depth, MIN_FOOTPRINT) / 2;
    return { min: { x: -half, y: 0, z: -half }, max: { x: half, y: 0, z: half } };
}

/** The finished model, on at least the minimum footprint. */
export function modelBox(level: SnapLevel): Box {
    const size = footprint(level);
    return level.bricks.reduce((box, brick) => union(box, brickBox(brick, size)), floorBox(size));
}

/**
 * Where the build view looks for the next piece: close enough to work on, never wider than the whole model. Passing the
 * current frame keeps it while the target sits comfortably inside. A new frame is centered on the target together with
 * the pieces right after it that fit just as comfortably, so alternating left and right pieces share one view.
 */
export function focusFrame(level: SnapLevel, order: SnapBrick[], placedCount: number,
    current: FrameSphere | null = null): FrameSphere {
    const whole = boxSphere(modelBox(level)), size = footprint(level);
    const pieces = order.slice(placedCount, placedCount + 12).map(brick => brickBox(brick, size));
    if (!pieces.length) return current ?? whole;
    const wanted = (piece: Box) => Math.max(FOCUS_RADIUS, boxSphere(piece).radius + FOCUS_SURROUNDINGS);
    const comfortable = (box: Box, frame: FrameSphere) => {
        const piece = boxSphere(box);
        return frame.radius <= wanted(box) * LOOSEST_FRAME &&
            Math.hypot(piece.x - frame.x, piece.y - frame.y, piece.z - frame.z) + piece.radius <= frame.radius * DEAD_ZONE;
    };
    if (current && comfortable(pieces[0], current)) return current;
    const radius = wanted(pieces[0]);
    if (radius >= whole.radius) return whole;
    let group = pieces[0], frame = { ...boxSphere(group), radius };
    for (let count = 2; count <= pieces.length; count++) {
        group = union(group, pieces[count - 1]);
        const wider = { ...boxSphere(group), radius };
        if (!pieces.slice(0, count).every(piece => comfortable(piece, wider))) break;
        frame = wider;
    }
    return frame;
}

function rayHits(from: Vec3, direction: Vec3, box: Box): boolean {
    let near = 0, far = Infinity;
    for (const axis of ['x', 'y', 'z'] as const) {
        const a = (box.min[axis] - from[axis]) / direction[axis], b = (box.max[axis] - from[axis]) / direction[axis];
        near = Math.max(near, Math.min(a, b));
        far = Math.min(far, Math.max(a, b));
    }
    return far - near > 1e-6;
}

/** Share of the target's camera-facing surface that the placed bricks leave uncovered at an orbit angle. */
export function targetVisibility(level: SnapLevel, order: SnapBrick[], placedCount: number, yaw: number): number {
    const size = footprint(level), target = brickBox(order[placedCount], size), toCamera = viewDirection(yaw);
    const placed = order.slice(0, placedCount).map(brick => brickBox(brick, size));
    const axes = ['x', 'y', 'z'] as const;
    let seen = 0, total = 0;
    for (const facing of axes) {
        const [u, v] = axes.filter(axis => axis !== facing);
        const spanU = target.max[u] - target.min[u], spanV = target.max[v] - target.min[v];
        const weight = Math.abs(toCamera[facing]) * spanU * spanV;
        for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
            const point: Vec3 = { x: 0, y: 0, z: 0 };
            point[facing] = toCamera[facing] > 0 ? target.max[facing] : target.min[facing];
            point[u] = target.min[u] + spanU * (i + 0.5) / 4;
            point[v] = target.min[v] + spanV * (j + 0.5) / 4;
            total += weight;
            if (!placed.some(box => rayHits(point, toCamera, box))) seen += weight;
        }
    }
    return seen / total;
}

/**
 * Keeps the current resting angle while the next piece can be seen from it. When it must turn, it takes the corner
 * that stays good for the most upcoming pieces, then the smaller turn.
 */
export function restingYaw(level: SnapLevel, order: SnapBrick[], placedCount: number, current: number): number {
    if (!order[placedCount]) return current;
    const visible = targetVisibility(level, order, placedCount, current);
    if (visible >= ENOUGH_VISIBLE) return current;
    const others = REST_YAWS.filter(yaw => yaw !== current)
        .map(yaw => ({ yaw, visible: targetVisibility(level, order, placedCount, yaw) }));
    const best = Math.max(...others.map(option => option.visible));
    // A piece hidden from everywhere is no reason to turn.
    if (best < visible + 0.15) return current;
    let choice = current, score = -Infinity;
    for (const option of others) {
        if (option.visible < Math.min(ENOUGH_VISIBLE, best)) continue;
        let run = 1;
        while (run < 12 && order[placedCount + run] &&
            targetVisibility(level, order, placedCount + run, option.yaw) >= ENOUGH_VISIBLE) run++;
        const value = run + (1 + Math.cos(option.yaw - current)) / 4;
        if (value > score) { choice = option.yaw; score = value; }
    }
    return choice;
}

export function boxSphere(box: Box): FrameSphere {
    const x = (box.min.x + box.max.x) / 2, y = (box.min.y + box.max.y) / 2, z = (box.min.z + box.max.z) / 2;
    return { x, y, z, radius: Math.hypot(box.max.x - x, box.max.y - y, box.max.z - z) };
}

/** Distance at which a sphere fits the limiting axis of a perspective camera from any direction. */
export function fitDistance(radius: number, verticalFovDegrees: number, aspect: number, margin = 1.1): number {
    const vertical = verticalFovDegrees * Math.PI / 360;
    const limiting = Math.min(vertical, Math.atan(Math.tan(vertical) * Math.max(0.1, aspect)));
    return radius / Math.sin(limiting) * margin;
}

/**
 * Tighter than a sphere for a model that turns about the vertical axis through the origin under a fixed camera:
 * finds the closest distance where every corner of the box stays in view at every turn angle.
 */
export function fitSpinningBox(box: Box, center: Vec3, direction: Vec3, verticalFovDegrees: number,
    aspect: number, margin = 1.1): number {
    const tanV = Math.tan(verticalFovDegrees * Math.PI / 360), tanH = tanV * Math.max(0.1, aspect);
    // Camera basis for a camera at center + direction * distance, looking back at center.
    const forward = { x: -direction.x, y: -direction.y, z: -direction.z };
    const rightLength = Math.hypot(forward.z, forward.x);
    const right = { x: -forward.z / rightLength, y: 0, z: forward.x / rightLength };
    const up = { x: right.y * forward.z - right.z * forward.y, y: right.z * forward.x - right.x * forward.z,
        z: right.x * forward.y - right.y * forward.x };
    const points: Vec3[] = [];
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z])
        for (let step = 0; step < 32; step++) {
            const turn = step / 32 * Math.PI * 2, sin = Math.sin(turn), cos = Math.cos(turn);
            points.push({ x: x * cos + z * sin - center.x, y: y - center.y, z: -x * sin + z * cos - center.z });
        }
    const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
    // Each point needs distance >= its own share of the frustum; a point's depth grows one-for-one with distance.
    let distance = 0;
    for (const point of points) {
        const along = dot(point, forward), sideways = Math.abs(dot(point, right)), lift = Math.abs(dot(point, up));
        distance = Math.max(distance, sideways / tanH - along, lift / tanV - along);
    }
    return distance * margin;
}

/** Unit direction from the frame center to the camera for a given orbit angle. */
export function viewDirection(yaw: number): Vec3 {
    const length = Math.hypot(1, VIEW_RISE);
    return { x: Math.sin(yaw) / length, y: VIEW_RISE / length, z: Math.cos(yaw) / length };
}

export interface View extends FrameSphere { yaw: number; }

/**
 * One frame of a critically damped glide: starts and stops gently at any frame rate, and carries its speed into a new
 * target. Mutates `view` and `velocity`; a zero rate snaps. Yaw takes the short way round.
 */
export function glideView(view: View, velocity: View, target: View, seconds: number, rate: number): void {
    const decay = Math.exp(-rate * seconds);
    for (const key of ['x', 'y', 'z', 'radius', 'yaw'] as const) {
        let offset = view[key] - target[key];
        if (key === 'yaw') offset = Math.atan2(Math.sin(offset), Math.cos(offset));
        const push = velocity[key] + rate * offset;
        view[key] = rate <= 0 ? target[key] : target[key] + (offset + push * seconds) * decay;
        velocity[key] = rate <= 0 ? 0 : (velocity[key] - rate * push * seconds) * decay;
    }
}
