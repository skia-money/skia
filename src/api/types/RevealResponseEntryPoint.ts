import * as core from '../../core';

export const RevealResponseEntryPoint = {
  Swap: 'swap',
  SwapAnySender: 'swapAnySender',
} as const;

export type RevealResponseEntryPoint =
  (typeof RevealResponseEntryPoint)[keyof typeof RevealResponseEntryPoint];

export const revealResponseEntryPoint = core.cast.identity<RevealResponseEntryPoint>();
