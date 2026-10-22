export type Theme = "light" | "dark";

/**
 * Travel time is one sequential magnitude, so it uses a single hue (blue) ordered by
 * lightness: in light mode the closest places are darkest; in dark mode they are brightest.
 * Steps come from the validated reference ramp (dataviz skill palette).
 */
export const TIME_RAMP: Record<Theme, string[]> = {
  light: ["#0d366b", "#184f95", "#256abf", "#3987e5", "#6da7ec", "#9ec5f4"],
  dark: ["#cde2fb", "#9ec5f4", "#6da7ec", "#3987e5", "#256abf", "#184f95"],
};

/** Ink for isolines drawn inside the field. */
export const ISOLINE: Record<Theme, [number, number, number]> = {
  light: [0.05, 0.13, 0.27],
  dark: [0.95, 0.97, 1.0],
};

function hexToRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/** Linear-light interpolation would wash out mid tones; OKLab keeps steps perceptually even. */
function toOklab([r, g, b]: [number, number, number]): [number, number, number] {
  const lin = (c: number) => {
    const x = c / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  const [lr, lg, lb] = [lin(r), lin(g), lin(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab([L, a, b]: [number, number, number]): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const out = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  const gamma = (x: number) => {
    const c = Math.min(1, Math.max(0, x));
    return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));
  };
  return [gamma(out[0]), gamma(out[1]), gamma(out[2])];
}

/** 256 RGBA texels sampled evenly along the ramp. */
export function rampPixels(stops: string[]): Uint8Array {
  const lab = stops.map((s) => toOklab(hexToRgb(s)));
  const pixels = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const t = (i / 255) * (lab.length - 1);
    const k = Math.min(lab.length - 2, Math.floor(t));
    const f = t - k;
    const mixed: [number, number, number] = [0, 1, 2].map((c) => lab[k][c] + (lab[k + 1][c] - lab[k][c]) * f) as [number, number, number];
    const [r, g, b] = fromOklab(mixed);
    pixels.set([r, g, b, 255], i * 4);
  }
  return pixels;
}

/** CSS gradient matching the shader ramp, for legends. */
export function rampCss(theme: Theme): string {
  const stops = TIME_RAMP[theme];
  return `linear-gradient(90deg, ${stops.map((s, i) => `${s} ${(i / (stops.length - 1)) * 100}%`).join(", ")})`;
}

/** Ramp color at a fraction 0..1, for markers and chips. */
export function rampColor(theme: Theme, fraction: number): string {
  const pixels = rampPixels(TIME_RAMP[theme]);
  const i = Math.max(0, Math.min(255, Math.round(fraction * 255))) * 4;
  return `rgb(${pixels[i]}, ${pixels[i + 1]}, ${pixels[i + 2]})`;
}
