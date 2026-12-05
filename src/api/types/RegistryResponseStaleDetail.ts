import { RegistryResponseStaleDetailItem } from './RegistryResponseStaleDetailItem';

/**
 * ADDITIVE (R4-19/RA-5): per-group freshness breaches — empty/absent when nothing breached.
 */
export type RegistryResponseStaleDetail = RegistryResponseStaleDetailItem[];
