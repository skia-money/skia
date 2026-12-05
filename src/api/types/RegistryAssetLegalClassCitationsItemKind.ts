import * as core from '../../core';

export const RegistryAssetLegalClassCitationsItemKind = {
  IssuerDisclosure: 'issuer-disclosure',
  ProtocolDocs: 'protocol-docs',
  ChainRecord: 'chain-record',
  ReviewDossier: 'review-dossier',
} as const;

export type RegistryAssetLegalClassCitationsItemKind =
  (typeof RegistryAssetLegalClassCitationsItemKind)[keyof typeof RegistryAssetLegalClassCitationsItemKind];

export const registryAssetLegalClassCitationsItemKind =
  core.cast.identity<RegistryAssetLegalClassCitationsItemKind>();
