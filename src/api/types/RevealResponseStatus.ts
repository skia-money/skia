import * as core from '../../core';

export const RevealResponseStatus = {
  Executed: 'executed',
} as const;

export type RevealResponseStatus = (typeof RevealResponseStatus)[keyof typeof RevealResponseStatus];

export const revealResponseStatus = core.cast.identity<RevealResponseStatus>();
