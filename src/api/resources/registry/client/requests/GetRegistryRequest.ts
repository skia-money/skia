import { SkiaChainId, skiaChainId } from '../../../../types/SkiaChainId';
import { Exposure, exposure } from '../../../../types/Exposure';
import { CapitalState, capitalState } from '../../../../types/CapitalState';

export interface GetRegistryRequest {
  /** Filter to one app-chain key (live keys carry rows; dormant keys return an empty result). */
  chainId?: SkiaChainId;
  /** Uppercase symbol filter. */
  symbol?: string;
  exposure?: Exposure;
  capitalState?: CapitalState;
  /** Include routes whose class is not yet executable (executableNow: false). */
  includeGated?: boolean;
  /** Include deprecated rows — deprecated rows are NEVER deleted (dormancy precedent). */
  includeDeprecated?: boolean;
}
