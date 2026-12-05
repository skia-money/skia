import * as core from '../../core';

export const SmartAccountInfoKind = {
  Erc4337: 'erc-4337',
} as const;

export type SmartAccountInfoKind = (typeof SmartAccountInfoKind)[keyof typeof SmartAccountInfoKind];

export const smartAccountInfoKind = core.cast.identity<SmartAccountInfoKind>();
