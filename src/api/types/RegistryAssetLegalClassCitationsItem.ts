import * as core from '../../core';
import {
  RegistryAssetLegalClassCitationsItemKind,
  registryAssetLegalClassCitationsItemKind,
} from './RegistryAssetLegalClassCitationsItemKind';

export interface RegistryAssetLegalClassCitationsItem {
  kind: RegistryAssetLegalClassCitationsItemKind;
  uri: string;
  /** document hash pin; null until the artifact is pinned in-repo. */
  sha256: string | null;
  /** unix-seconds string. */
  retrievedAt: string | null;
  note: string | null;
}

export namespace RegistryAssetLegalClassCitationsItem {
  export type Kind = RegistryAssetLegalClassCitationsItemKind;
  export const Kind = RegistryAssetLegalClassCitationsItemKind;
}

/**
 * Cast schema for the RegistryAssetLegalClassCitationsItem model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const registryAssetLegalClassCitationsItem =
  core.cast.identity<RegistryAssetLegalClassCitationsItem>();

/**
 * Cast schema for mapping API responses to the RegistryAssetLegalClassCitationsItem application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const registryAssetLegalClassCitationsItemResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['kind', 'uri', 'sha256', 'retrievedAt', 'note']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      kind: raw['kind'],
      uri: raw['uri'],
      sha256: raw['sha256'],
      retrievedAt: raw['retrievedAt'],
      note: raw['note'],
    };
  },
  ['kind', 'uri', 'sha256', 'retrievedAt', 'note'],
);

/**
 * Cast schema for mapping the RegistryAssetLegalClassCitationsItem application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const registryAssetLegalClassCitationsItemRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      kind: raw['kind'],
      uri: raw['uri'],
      sha256: raw['sha256'],
      retrievedAt: raw['retrievedAt'],
      note: raw['note'],
    };
  },
  ['kind', 'uri', 'sha256', 'retrievedAt', 'note'],
);
