import * as core from '../../core';

export const FreshnessClass = {
  Volatile: 'volatile',
  Governance: 'governance',
  CodePinned: 'code-pinned',
} as const;

export type FreshnessClass = (typeof FreshnessClass)[keyof typeof FreshnessClass];

export const freshnessClass = core.cast.identity<FreshnessClass>();
