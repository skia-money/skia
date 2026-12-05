import { RegistryAssetLegalClassCitationsItem } from './RegistryAssetLegalClassCitationsItem';

/**
 * Stored, retrievable verification records (issuer disclosure, protocol docs, chain record, review dossier). Citations are hash-pinned where the document is pinned (sha256; null = pin queued).
 */
export type RegistryAssetLegalClassCitations = RegistryAssetLegalClassCitationsItem[];
