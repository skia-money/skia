import * as core from '../../../../core';

export const ListReceivablesRequestRole = {
  Issuer: 'issuer',
  Debtor: 'debtor',
} as const;

export type ListReceivablesRequestRole =
  (typeof ListReceivablesRequestRole)[keyof typeof ListReceivablesRequestRole];

export const listReceivablesRequestRole = core.cast.identity<ListReceivablesRequestRole>();
