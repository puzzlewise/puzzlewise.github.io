import { describe, expect, test } from 'vitest';
import { CLIP_MAX_POINTS, CLIP_SEGMENT_EPSILON, CLIP_TEXTURE_WIDTH } from './corner-clip.js';
import { CLIP_DEPTH_EXTENTS, CLIP_LIMIT_EXTENTS } from './inner-tails.js';
import { GeometryStore } from './geometry-store.js';
import { TRANSFORM_HELD_COLOR } from './scene.js';
import * as shaders from './shaders.js';
import { buildStrokeMesh } from './stroke-mesh.js';
import { makeRectPiece } from '../../test-helpers/fixtures.js';
import { straightCorner } from '../../test-helpers/stroke-corners.js';

describe('shaders', () => {
    test('no shader uses flat varyings (Safari 17 provoking-vertex bug)', () => {
        const sources = Object.entries(shaders).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].startsWith('#version'),
        );
        expect(sources.length).toBeGreaterThan(1);
        for (const [name, source] of sources) {
            expect(source, name).not.toMatch(/\bflat\b/);
        }
    });

    test('the clip loop and texel addressing use the corner-clip constants', () => {
        expect(shaders.MAIN_FS).toContain(`j < ${CLIP_MAX_POINTS}`);
        expect(shaders.MAIN_FS).toContain(`% ${CLIP_TEXTURE_WIDTH}`);
        expect(shaders.MAIN_FS).toContain('uniform highp sampler2D u_clips');
    });

    test('glslFloat writes every value as a float literal that reads back exactly', () => {
        for (const value of [2, 1.75, 0.1, 1e-6, 40, 123456.5]) {
            const literal = shaders.glslFloat(value);
            expect(literal).toMatch(/^\d+\.\d+(e-?\d+)?$|^\d+(\.\d+)?e-?\d+$/);
            expect(Number(literal)).toBe(value);
        }
    });

    test('the clip regions use the depth and segment epsilon of the CPU twin', () => {
        const literal = (pattern: RegExp) => Number(shaders.MAIN_FS.match(pattern)?.[1]);
        expect(literal(/float depth = ([^ ]+) \* extent;/)).toBe(CLIP_DEPTH_EXTENTS);
        expect(literal(/if \(len > ([^)]+)\)/)).toBe(CLIP_SEGMENT_EPSILON);
        expect(literal(/float limit = extent \* header\.z \+ ([^ ]+) \* extent;/)).toBe(CLIP_LIMIT_EXTENTS);
    });

    test('the main vertex shader maps world to screen as world * scale + offset, the convention hit-testing and the debug overlay invert and apply', () => {
        const { scale, offset, viewportSize } = shaders.MAIN_UNIFORMS;
        expect(shaders.MAIN_VS).toContain(`(world * ${scale} + ${offset}) / ${viewportSize}`);
    });

    test('the vertex shader reads the halo atlas layer from the normal component writeHalo stores it in', () => {
        const store = new GeometryStore([], () => undefined, 1);
        store.writeHalo(0, { refSlot: 7, x0: 1, y0: 2, x1: 3, y1: 4, u0: 0.5, v0: 0.25, u1: 0.75, v1: 0.125, layer: 2 });
        const vertex = store.vertices().subarray(0, shaders.MAIN_VERTEX_FLOATS);
        const { normal, imagePosition } = shaders.MAIN_ATTRIBUTES;
        const layerAt = [0, 1].find((k) => vertex[normal.offsetFloats + k] === 2)!;
        expect(vertex[normal.offsetFloats + 1 - layerAt]).toBe(0);
        expect(shaders.MAIN_VS).toContain(`v_layer = ${normal.name}.${'xy'[layerAt]};`);
        expect(shaders.MAIN_VS).toContain(`v_imagePosition = ${imagePosition.name} + offset;`);
        expect(shaders.MAIN_FS).toContain(`texture(${shaders.MAIN_UNIFORMS.halo}, vec3(v_imagePosition, v_layer))`);
    });

    test('both vertex shaders offset a vertex by its stored normal as given and never normalize it, because mitred joints store normals of length 1 / cos(turn / 2)', () => {
        const { position, normal, side } = shaders.MAIN_ATTRIBUTES;
        expect(shaders.MAIN_VS).toContain(`vec2 offset = ${normal.name} * (${side.name} * extent);`);
        expect(shaders.SILHOUETTE_VS).toContain(`vec2 local = ${position.name} + ${normal.name} * (${side.name} * extent);`);
        for (const source of [shaders.MAIN_VS, shaders.SILHOUETTE_VS]) expect(source).not.toMatch(/normalize|length\(/);
    });

    test('the vertex shader passes the clip tags on from the one attribute GeometryStore writes them to, because stroke fragments never read their image position', () => {
        const sharp = () => buildStrokeMesh([{ x: 0, y: 0 }, { x: 6, y: 0 }], false, 1,
            { start: straightCorner(0, 40), end: straightCorner(180, 140, { x: 6, y: 0 }) });
        const first = sharp();
        const firstTexels = (first.startClip!.length + first.endClip!.length) / 4;
        const pieces = [makeRectPiece({ id: 0, col: 0 }), makeRectPiece({ id: 1, col: 1 })];
        const store = new GeometryStore(pieces, (id) => id);
        store.addStrokes({ pieceId: 1, edgeOutlines: [] }, new Map([[5, first], [6, sharp()]]));

        const tail = store.strokeParts(6)!.startClipTail;
        const vertices = store.vertices();
        expect(firstTexels).toBeGreaterThan(0);
        expect(tail.length).toBeGreaterThan(0);
        const carriers = Object.values(shaders.MAIN_ATTRIBUTES).filter((attribute) => attribute.size === 2
            && Array.from(tail).every((index) => {
                const at = index * shaders.MAIN_VERTEX_FLOATS + attribute.offsetFloats;
                return vertices[at] === firstTexels && vertices[at + 1] === -1;
            }));
        expect(carriers).toHaveLength(1);
        expect(shaders.MAIN_VS).toContain(`v_clip = ${carriers[0].name};`);
    });

    test('the vertical blur pass tints its coverage with the premultiplied color it is blended under the halo with', () => {
        expect(shaders.BLUR_Y_FS).toContain(`fragColor = ${shaders.PASS_UNIFORMS.color} * sum;`);
    });

    test('the vertex and fragment shaders take the stroke extent from one function', () => {
        const definition = (source: string) => source.match(/float strokeExtent\(\) \{[^}]*\}/)?.[0];
        expect(definition(shaders.MAIN_VS)).toBeDefined();
        expect(definition(shaders.MAIN_FS)).toBe(definition(shaders.MAIN_VS));
        expect(shaders.MAIN_VS).toContain('extent = strokeExtent();');
        expect(shaders.MAIN_FS).toContain('float extent = strokeExtent();');
    });

    test('the fragment shader passes each clip tag to outsideCorner as the texel offset GeometryStore stores, and cuts at the extent it draws while the records reach as far as the largest one', () => {
        expect(shaders.MAIN_FS).toContain('outsideCorner(int(v_clip.x + 0.5), v_imagePosition, extent)');
        expect(shaders.MAIN_FS).toContain('outsideCorner(int(v_clip.y + 0.5), v_imagePosition, extent)');
    });

    test('the plain programs carry no held-outline code, because it costs a solo player frames', () => {
        expect(shaders.MAIN_VS).not.toMatch(/held/i);
        expect(shaders.MAIN_FS).not.toMatch(/held/i);
        expect(shaders.MAIN_VS.split('texelFetch(')).toHaveLength(2);
    });

    test('both held stages widen a held stroke by the same factor of the outline width, so its coverage fits its geometry', () => {
        const factor = shaders.glslFloat(shaders.HELD_WIDTH_FACTOR);
        const outlineWidth = shaders.HELD_VS.match(/float halfWidth = ([^;]+);/)?.[1];
        expect(shaders.HELD_WIDTH_FACTOR).toBe(2.5);
        expect(outlineWidth).toBeDefined();
        expect(shaders.HELD_VS).toContain(`if (held) extent += (${factor} - 1.0) * (${outlineWidth});`);
        expect(shaders.HELD_FS).toContain(`if (held) halfWidth *= ${factor};`);
    });

    test('the held fragment shader takes its varying from the held vertex shader and draws held strokes in it', () => {
        expect(shaders.HELD_VS).toContain('out vec4 v_held;');
        expect(shaders.HELD_FS).toContain('in vec4 v_held;');
        expect(shaders.HELD_FS).toContain('fragColor = (held ? v_held : outline()) * coverage;');
    });

    test('a held group ignores the inside-outline setting, because its stroke lies under its fills', () => {
        expect(shaders.HELD_FS).toContain(`bool innerOnly = ${shaders.MAIN_UNIFORMS.innerOnly} && !held;`);
        expect(shaders.HELD_FS.split(shaders.MAIN_UNIFORMS.innerOnly)).toHaveLength(3);
    });

    test('the held vertex shader reads the held color from the transform components the scene stores it in', () => {
        const { transforms } = shaders.MAIN_UNIFORMS;
        expect(TRANSFORM_HELD_COLOR).toBe(5);
        expect(shaders.HELD_VS).toMatch(new RegExp(`heldColorAt\\(int slot\\) \\{[^}]*\\+ 1;[^}]*texelFetch\\(${transforms}[^}]*\\.yzw;`));
    });
});
