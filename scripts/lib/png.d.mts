// Types for the small PNG/GIF encoders used by the fixture generator and tests.
export function encodePng(width: number, height: number, pixel: (x: number, y: number) => number[], opts?: { alpha?: boolean; level?: number }): Buffer;
export function encodePngRaw(width: number, height: number, rgb: Buffer, level?: number): Buffer;
export function encodeGif(width: number, height: number, frames: number[], palette: number[][], delayCs?: number): Buffer;
export function withExifOrientation(jpeg: Buffer, orientation: number): Buffer;
