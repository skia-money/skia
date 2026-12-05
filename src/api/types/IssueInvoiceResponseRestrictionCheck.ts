import * as core from '../../core';

export const IssueInvoiceResponseRestrictionCheck = {
  Attested: 'attested',
  NoAttestation: 'no-attestation',
  Stale: 'stale',
} as const;

export type IssueInvoiceResponseRestrictionCheck =
  (typeof IssueInvoiceResponseRestrictionCheck)[keyof typeof IssueInvoiceResponseRestrictionCheck];

export const issueInvoiceResponseRestrictionCheck =
  core.cast.identity<IssueInvoiceResponseRestrictionCheck>();
