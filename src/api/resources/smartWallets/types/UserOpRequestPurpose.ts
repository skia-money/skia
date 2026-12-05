import * as core from '../../../../core';

export const UserOpRequestPurpose = {
  Raw: 'raw',
  Approve: 'approve',
  Transfer: 'transfer',
  Contract: 'contract',
} as const;

export type UserOpRequestPurpose = (typeof UserOpRequestPurpose)[keyof typeof UserOpRequestPurpose];

export const userOpRequestPurpose = core.cast.identity<UserOpRequestPurpose>();
