import { SessionKeyIssuedPolicyTokenCapsItem } from './SessionKeyIssuedPolicyTokenCapsItem';

/**
 * Per-token 24h outflow caps echoed back (symbol + human-units dailyLimit; raw units are bound on-chain via setSessionTokenCaps).
 */
export type SessionKeyIssuedPolicyTokenCaps = SessionKeyIssuedPolicyTokenCapsItem[];
