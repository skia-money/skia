export const SkiaApiEnvironment = {
  Default: 'https://api.skia.money',
} as const;

export type SkiaApiEnvironment = (typeof SkiaApiEnvironment)[keyof typeof SkiaApiEnvironment];
