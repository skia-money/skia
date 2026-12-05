import * as core from '../../core';
import {
  RegistryAssetControlFreezeAuthority,
  registryAssetControlFreezeAuthority,
} from './RegistryAssetControlFreezeAuthority';
import {
  RegistryAssetControlPauseAuthority,
  registryAssetControlPauseAuthority,
} from './RegistryAssetControlPauseAuthority';
import {
  RegistryAssetControlUpgradeability,
  registryAssetControlUpgradeability,
} from './RegistryAssetControlUpgradeability';
import {
  RegistryAssetControlTransferRestrictions,
  registryAssetControlTransferRestrictions,
} from './RegistryAssetControlTransferRestrictions';

/**
 * Who can freeze, pause, restrict (R3 — citable facts, not adjectives).
 */
export interface RegistryAssetControl {
  freezeAuthority: RegistryAssetControlFreezeAuthority;
  /** Citable: 'Circle blacklist', 'Sky pause'. */
  freezeAuthorityDetail: string | null;
  pauseAuthority: RegistryAssetControlPauseAuthority;
  pauseAuthorityDetail: string | null;
  upgradeability: RegistryAssetControlUpgradeability;
  upgradeAdminDetail: string | null;
  transferRestrictions: RegistryAssetControlTransferRestrictions;
}

export namespace RegistryAssetControl {
  export type FreezeAuthority = RegistryAssetControlFreezeAuthority;
  export const FreezeAuthority = RegistryAssetControlFreezeAuthority;
  export type PauseAuthority = RegistryAssetControlPauseAuthority;
  export const PauseAuthority = RegistryAssetControlPauseAuthority;
  export type Upgradeability = RegistryAssetControlUpgradeability;
  export const Upgradeability = RegistryAssetControlUpgradeability;
  export type TransferRestrictions = RegistryAssetControlTransferRestrictions;
  export const TransferRestrictions = RegistryAssetControlTransferRestrictions;
}

/**
 * Cast schema for the RegistryAssetControl model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const registryAssetControl = core.cast.identity<RegistryAssetControl>();

/**
 * Cast schema for mapping API responses to the RegistryAssetControl application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const registryAssetControlResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'freezeAuthority',
      'freezeAuthorityDetail',
      'pauseAuthority',
      'pauseAuthorityDetail',
      'upgradeability',
      'upgradeAdminDetail',
      'transferRestrictions',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      freezeAuthority: raw['freezeAuthority'],
      freezeAuthorityDetail: raw['freezeAuthorityDetail'],
      pauseAuthority: raw['pauseAuthority'],
      pauseAuthorityDetail: raw['pauseAuthorityDetail'],
      upgradeability: raw['upgradeability'],
      upgradeAdminDetail: raw['upgradeAdminDetail'],
      transferRestrictions: raw['transferRestrictions'],
    };
  },
  [
    'freezeAuthority',
    'freezeAuthorityDetail',
    'pauseAuthority',
    'pauseAuthorityDetail',
    'upgradeability',
    'upgradeAdminDetail',
    'transferRestrictions',
  ],
);

/**
 * Cast schema for mapping the RegistryAssetControl application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const registryAssetControlRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      freezeAuthority: raw['freezeAuthority'],
      freezeAuthorityDetail: raw['freezeAuthorityDetail'],
      pauseAuthority: raw['pauseAuthority'],
      pauseAuthorityDetail: raw['pauseAuthorityDetail'],
      upgradeability: raw['upgradeability'],
      upgradeAdminDetail: raw['upgradeAdminDetail'],
      transferRestrictions: raw['transferRestrictions'],
    };
  },
  [
    'freezeAuthority',
    'freezeAuthorityDetail',
    'pauseAuthority',
    'pauseAuthorityDetail',
    'upgradeability',
    'upgradeAdminDetail',
    'transferRestrictions',
  ],
);
