import * as core from '../../../../core';
import type * as SkiaApi from '../../..';
import { BaseService } from '../../../../services/base-service';
import {
  BaseClientOptions,
  BaseRequestOptions,
  ContentType,
  HttpResponse,
} from '../../../../http/types';
import { RequestBuilder } from '../../../../http/transport/request-builder';
import { SerializationStyle } from '../../../../http/serialization/base-serializer';
import { SkiaApiError } from '../../../../http/errors/throwable-error';
import { requireCredential, resolveAuthHeaders } from '../../../../http/auth';
import { HttpResponsePromise, WithRawResponse } from '../../../../http/response-promise';
import { Supplier, resolveHeaders } from '../../../../http/utils/supplier';
import { SkiaApiEnvironment } from '../../../../http/environment';
import { IssueInvoiceRequest, issueInvoiceRequestRequest } from '../types/IssueInvoiceRequest';
import {
  IssueInvoiceResponse,
  issueInvoiceResponseResponse,
} from '../../../types/IssueInvoiceResponse';
import { Error_ } from '../../../types/Error_';
import { ackInvoiceRequestRequest } from '../types/AckInvoiceRequest';
import { Receivable, receivableResponse } from '../../../types/Receivable';
import {
  AckInvoiceRequest,
  BindPaymentOrderRequest,
  CreditNoteRequest,
  DisputeInvoiceRequest,
  GetInvoiceReceivableRequest,
  ListReceivablesRequest,
  PaymentIntentRequest,
} from './requests';
import { disputeInvoiceRequestRequest } from '../types/DisputeInvoiceRequest';
import { creditNoteRequestRequest } from '../types/CreditNoteRequest';
import { paymentIntentRequestRequest } from '../types/PaymentIntentRequest';
import {
  PaymentIntentResponse,
  paymentIntentResponseResponse,
} from '../../../types/PaymentIntentResponse';
import {
  BindPaymentOrderResponse,
  bindPaymentOrderResponseResponse,
} from '../types/BindPaymentOrderResponse';
import {
  ListReceivablesResponse,
  listReceivablesResponseResponse,
} from '../types/ListReceivablesResponse';

export declare namespace InvoiceClient {
  export type Options = Partial<BaseClientOptions>;
  export interface RequestOptions extends BaseRequestOptions {}
}

/**
 * Client for Invoice operations.
 * Provides methods to interact with Invoice-related API endpoints.
 * All methods return promises and handle request/response serialization automatically.
 */
export class InvoiceClient extends BaseService {
  protected issueInvoiceConfig?: Partial<BaseClientOptions>;

  protected acknowledgeInvoiceConfig?: Partial<BaseClientOptions>;

  protected disputeInvoiceConfig?: Partial<BaseClientOptions>;

  protected issueCreditNoteConfig?: Partial<BaseClientOptions>;

  protected createPaymentIntentConfig?: Partial<BaseClientOptions>;

  protected bindPaymentOrderConfig?: Partial<BaseClientOptions>;

  protected getInvoiceReceivableConfig?: Partial<BaseClientOptions>;

  protected listReceivablesConfig?: Partial<BaseClientOptions>;

  /**
   * Sets method-level configuration for issueInvoice.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setIssueInvoiceConfig(config: Partial<BaseClientOptions>): this {
    this.issueInvoiceConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for acknowledgeInvoice.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setAcknowledgeInvoiceConfig(config: Partial<BaseClientOptions>): this {
    this.acknowledgeInvoiceConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for disputeInvoice.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setDisputeInvoiceConfig(config: Partial<BaseClientOptions>): this {
    this.disputeInvoiceConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for issueCreditNote.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setIssueCreditNoteConfig(config: Partial<BaseClientOptions>): this {
    this.issueCreditNoteConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for createPaymentIntent.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setCreatePaymentIntentConfig(config: Partial<BaseClientOptions>): this {
    this.createPaymentIntentConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for bindPaymentOrder.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setBindPaymentOrderConfig(config: Partial<BaseClientOptions>): this {
    this.bindPaymentOrderConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for getInvoiceReceivable.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setGetInvoiceReceivableConfig(config: Partial<BaseClientOptions>): this {
    this.getInvoiceReceivableConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for listReceivables.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setListReceivablesConfig(config: Partial<BaseClientOptions>): this {
    this.listReceivablesConfig = config;
    return this;
  }

  /**
   * SERVED (round-13 (A): work-order steps 2-5 landed the implementation 2026-11-30 — the prose below is the ENFORCED contract; the CLAIM-1 citations are the source files). The ISSUER submits a signed InvoiceClaim (EIP-712, domain per D-INV-1: name "Skia InvoiceClaim", version "1", chainId = settleChainId, verifyingContract = the pinned SwapERC20 on that chain — the claim's signature is anchored to the rail where it resolves; the program-constant-domain alternative was REJECTED in the intake, R-7). The server verifies the signature recovers to claim.issuer, validates the terms (dueAt > issuedAt; gracePeriodSeconds >= 0; 0 <= lateFeeBpsPerDay <= 10000 — a validation guard, not a moral one), runs the ISSUANCE GATE, appends the ISSUE event, and returns the canonical claimHash — PINNED (round-13 (F), G-1): keccak256(0x19 ‖ 0x01 ‖ domainSeparator ‖ structHash), the EIP-712 digest ITSELF (reference implementation src/lib/server/invoice-claim.ts) — the digest every countersignature references. ISSUANCE GATE (R-4 — application-layer policy CONSUMING registry-encoded data; LIVE since work-order step 5, one law across /v1, /api/invoices, the demo issuer and the MCP issue_invoice proxy): when the currency's registry asset row carries jurisdictionRestrictions, the counterparties' jurisdiction codes are checked and an overlap refuses with 422 INVOICE_JURISDICTION_RESTRICTED — the registry itself still ENCODES restrictions and does NOT ENFORCE them (the pinned v0.2.0 posture is unchanged; this gate lives in the invoice service). COUNTERPARTY DECLARATION (Amendment 2, D): the codes are ISSUER-DECLARED at ISSUE via the optional `counterpartyJurisdictions` field (ISO-3166 alpha-2, <= 64 entries, case-insensitive; malformed entries are 400 INVALID_PARAM); on a RESTRICTED currency an ABSENT declaration is itself a refusal — 422 (the no-declaration shape: the gate cannot clear what it cannot check). Fallback contract (locked, Gemini watchout 4): metadata ABSENT -> allow + restrictionCheck "no-attestation"; provenance past its cadence -> treat as absent + restrictionCheck "stale" (Amendment 2, E: the governance cadence, GOVERNANCE_TTL_SECONDS = 30d — Registry- Jurisdiction carries asOf but no cadence of its own); registry transport failure -> allow + restrictionCheck "no-attestation" — degradation is LOUD (the flag is in the response), never a silent misfire against unrestricted issuances. Phase-1 gate value is rehearsal-only (X Layer stables carry no restrictions) — the deliberately contained first enforcement. ACTIVE-CHAIN RULE (Gemini sharp check 1 — zero ambiguity about where a claim executes): the Phase-1 invoice service operates and indexes exactly ONE active settlement chain at a time — the release chain (X Layer at ship). An InvoiceClaim whose settleChainId differs from the active chainId is refused at ISSUE with 400 INVOICE_CHAIN_NOT_ACTIVE (the message names the active chain); there is NO per-request cross-chain routing in Phase 1 — Phase 2 introduces an explicit routing table. The ledger records the claim's settleChainId verbatim regardless (chainId from day one), so Phase 2's multi-chain routing is a service change, not schema surgery. IDEMPOTENCY: invoiceId is issuer-supplied and globally unique — a replay of the SAME claim (same claimHash) returns the SAME record (200, idempotent by claimHash); the same invoiceId with a DIFFERENT claim is 409 INVOICE_ID_EXISTS.
   * @param {SkiaApi.IssueInvoiceRequest} request
   * @param {InvoiceClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.IssueInvoiceResponse>} - Issued (or the same-claim replay) — ISSUE event appended
   *
   * @throws {@link SkiaApi.BadRequestError}
   * @throws {@link SkiaApi.ForbiddenError}
   * @throws {@link SkiaApi.ConflictError}
   * @throws {@link SkiaApi.UnprocessableEntityError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.invoice.issueInvoice({
   *         claim: {
   *             invoiceId: "invoiceId",
   *             issuer: "issuer",
   *             debtor: "debtor",
   *             amount: "amount",
   *             currency: "currency",
   *             settleChainId: 1,
   *             issuedAt: 1,
   *             dueAt: 1,
   *             gracePeriodSeconds: 1,
   *             lateFeeBpsPerDay: 1,
   *             feeBearer: "debtor",
   *             memo: "memo"
   *         },
   *         issuerSignature: "issuerSignature"
   *     })
   */
  issueInvoice(
    request: SkiaApi.IssueInvoiceRequest,
    requestOptions?: InvoiceClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.IssueInvoiceResponse> {
    return HttpResponsePromise.fromPromise(this.__issueInvoice(request, requestOptions));
  }
  private async __issueInvoice(
    request: SkiaApi.IssueInvoiceRequest,
    requestOptions?: InvoiceClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.IssueInvoiceResponse>> {
    const resolvedConfig = this.getResolvedConfig(this.issueInvoiceConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('POST')
      .setPath('/v1/invoices')
      .setRequestSchema(issueInvoiceRequestRequest)
      .addAuthHeaders(
        await resolveAuthHeaders(
          resolvedConfig,
          async () =>
            requireCredential(
              await Supplier.get(resolvedConfig?.token),
              "Please provide 'token' when initializing the client",
            ),
          'Bearer',
        ),
      )
      .setRequestContentType(ContentType.Json)
      .addResponse({
        schema: issueInvoiceResponseResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([400, 403, 409, 422])
      .addHeaderParam({ key: 'Content-Type', value: 'application/json' })
      .addBody(request)
      .build();
    return this.client.callWithRawResponse<SkiaApi.IssueInvoiceResponse>(_request);
  }

  /**
   * SERVED (round-13). The DEBTOR countersigns the SAME InvoiceClaim digest (confirmed vote #1: ack = countersign same claim digest — NO second EIP-712 type; issuer and debtor are struct fields of the claim, so the signatures are role-bound, and the ACK event records the signing role). decision "acknowledge" moves the fold to ACKNOWLEDGED — this is the credit moment: an acknowledged invoice IS a receivable. decision "reject" records the terminal REJECTED state (authenticated so the issuer sees a reputation signal instead of silence). The countersignature MUST recover to claim.debtor and the bearer must be the debtor (403 INVOICE_PARTY_MISMATCH); it MUST verify against the issued claim's claimHash (409 INVOICE_CLAIM_HASH_MISMATCH). DISCLOSED PHASE-1 LEDGER-TRUST BOUNDARY: the decision word itself is recorded by the ledger and is not covered by the countersignature (the signature proves the debtor saw and signed the claim; Phase 2 binds decisions into signed structs alongside the negotiation transcript protocol). State guards: ack/reject from a terminal state (REJECTED/VOIDED/DEFAULTED/ SETTLED) is 409 INVOICE_STATE_INVALID.
   * @param {SkiaApi.AckInvoiceRequest} request
   * @param {InvoiceClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.Receivable>} - Decision recorded (ACK or REJECT event appended)
   *
   * @throws {@link SkiaApi.BadRequestError}
   * @throws {@link SkiaApi.ForbiddenError}
   * @throws {@link SkiaApi.NotFoundError}
   * @throws {@link SkiaApi.ConflictError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.invoice.acknowledgeInvoice({
   *         invoiceId: "invoiceId",
   *         decision: "acknowledge",
   *         debtorSignature: "debtorSignature"
   *     })
   */
  acknowledgeInvoice(
    request: SkiaApi.AckInvoiceRequest,
    requestOptions?: InvoiceClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.Receivable> {
    return HttpResponsePromise.fromPromise(this.__acknowledgeInvoice(request, requestOptions));
  }
  private async __acknowledgeInvoice(
    request: SkiaApi.AckInvoiceRequest,
    requestOptions?: InvoiceClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.Receivable>> {
    const resolvedConfig = this.getResolvedConfig(this.acknowledgeInvoiceConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('POST')
      .setPath('/v1/invoices/{invoiceId}/ack')
      .setRequestSchema(ackInvoiceRequestRequest)
      .addAuthHeaders(
        await resolveAuthHeaders(
          resolvedConfig,
          async () =>
            requireCredential(
              await Supplier.get(resolvedConfig?.token),
              "Please provide 'token' when initializing the client",
            ),
          'Bearer',
        ),
      )
      .setRequestContentType(ContentType.Json)
      .addResponse({
        schema: receivableResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([400, 403, 404, 409])
      .addPathParam({
        key: 'invoiceId',
        value: request.invoiceId,
      })
      .addHeaderParam({ key: 'Content-Type', value: 'application/json' })
      .addBody({ decision: request.decision, debtorSignature: request.debtorSignature })
      .build();
    return this.client.callWithRawResponse<SkiaApi.Receivable>(_request);
  }

  /**
   * SERVED (round-13). The DEBTOR countersigns the claim digest (one-pattern rule: every state-changing act is a signature + an event). disputedAmount (<= outstanding — 409 INVOICE_STATE_INVALID otherwise) and reason (<= 512 chars, free text — the negotiation transcript protocol is DEFERRED to Phase 2; this field is NOT a transcript) are recorded by the ledger — the same DISCLOSED Phase-1 ledger-trust boundary as the ack decision word. The dispute is a flag on the remainder, NOT a payment blocker: payments still settle against the undisputed remainder and the late fee accrues on outstanding − disputed (R-3). ONE open dispute at a time: a new DISPUTE event SUPERSEDES the open disputed amount (replace, never sum — the fold reads the latest open dispute). Dispute closure is DERIVED, never posted: a CREDIT_NOTE covering the disputed amount (or full settlement) appends a RESOLVE event (see credit-notes).
   * @param {SkiaApi.DisputeInvoiceRequest} request
   * @param {InvoiceClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.Receivable>} - DISPUTE event appended
   *
   * @throws {@link SkiaApi.BadRequestError}
   * @throws {@link SkiaApi.ForbiddenError}
   * @throws {@link SkiaApi.NotFoundError}
   * @throws {@link SkiaApi.ConflictError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.invoice.disputeInvoice({
   *         invoiceId: "invoiceId",
   *         disputedAmount: "disputedAmount",
   *         debtorSignature: "debtorSignature"
   *     })
   */
  disputeInvoice(
    request: SkiaApi.DisputeInvoiceRequest,
    requestOptions?: InvoiceClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.Receivable> {
    return HttpResponsePromise.fromPromise(this.__disputeInvoice(request, requestOptions));
  }
  private async __disputeInvoice(
    request: SkiaApi.DisputeInvoiceRequest,
    requestOptions?: InvoiceClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.Receivable>> {
    const resolvedConfig = this.getResolvedConfig(this.disputeInvoiceConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('POST')
      .setPath('/v1/invoices/{invoiceId}/dispute')
      .setRequestSchema(disputeInvoiceRequestRequest)
      .addAuthHeaders(
        await resolveAuthHeaders(
          resolvedConfig,
          async () =>
            requireCredential(
              await Supplier.get(resolvedConfig?.token),
              "Please provide 'token' when initializing the client",
            ),
          'Bearer',
        ),
      )
      .setRequestContentType(ContentType.Json)
      .addResponse({
        schema: receivableResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([400, 403, 404, 409])
      .addPathParam({
        key: 'invoiceId',
        value: request.invoiceId,
      })
      .addHeaderParam({ key: 'Content-Type', value: 'application/json' })
      .addBody({
        disputedAmount: request.disputedAmount,
        reason: request.reason,
        debtorSignature: request.debtorSignature,
      })
      .build();
    return this.client.callWithRawResponse<SkiaApi.Receivable>(_request);
  }

  /**
   * SERVED (round-13). The ISSUER signs an EIP-712 CreditNotice — the ONLY second EIP-712 type on this surface (confirmed vote #2), in the SAME D-INV-1 domain as the referenced claim; the signature MUST recover to the referenced claim's issuer (403 INVOICE_PARTY_MISMATCH). FOLD PRECEDENCE — LOCKED BEFORE CODE (R-3, the Gemini condition): a credit note reduces PRINCIPAL ONLY — it is credited exactly once; the dispute closure it triggers is a FLAG transition (the fold appends a DERIVED RESOLVE event, sourceEventId = the closing CREDIT_NOTE), never a second deduction. RESOLVE is NEVER client-posted. Guards: creditId unique per invoice and amount > 0 and <= outstanding at fold time (409 INVOICE_STATE_INVALID). Bilateral only — there is NO arbitrator role in Phase 1 (defer list: build a court only after commerce).
   * @param {SkiaApi.CreditNoteRequest} request
   * @param {InvoiceClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.Receivable>} - CREDIT_NOTE event appended (+ derived RESOLVE when it covers the open dispute)
   *
   * @throws {@link SkiaApi.BadRequestError}
   * @throws {@link SkiaApi.ForbiddenError}
   * @throws {@link SkiaApi.NotFoundError}
   * @throws {@link SkiaApi.ConflictError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.invoice.issueCreditNote({
   *         invoiceId: "invoiceId",
   *         creditNotice: {
   *             claimHash: "claimHash",
   *             creditId: "creditId",
   *             amount: "amount",
   *             issuedAt: 1,
   *             memo: "memo"
   *         },
   *         issuerSignature: "issuerSignature"
   *     })
   */
  issueCreditNote(
    request: SkiaApi.CreditNoteRequest,
    requestOptions?: InvoiceClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.Receivable> {
    return HttpResponsePromise.fromPromise(this.__issueCreditNote(request, requestOptions));
  }
  private async __issueCreditNote(
    request: SkiaApi.CreditNoteRequest,
    requestOptions?: InvoiceClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.Receivable>> {
    const resolvedConfig = this.getResolvedConfig(this.issueCreditNoteConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('POST')
      .setPath('/v1/invoices/{invoiceId}/credit-notes')
      .setRequestSchema(creditNoteRequestRequest)
      .addAuthHeaders(
        await resolveAuthHeaders(
          resolvedConfig,
          async () =>
            requireCredential(
              await Supplier.get(resolvedConfig?.token),
              "Please provide 'token' when initializing the client",
            ),
          'Bearer',
        ),
      )
      .setRequestContentType(ContentType.Json)
      .addResponse({
        schema: receivableResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([400, 403, 404, 409])
      .addPathParam({
        key: 'invoiceId',
        value: request.invoiceId,
      })
      .addHeaderParam({ key: 'Content-Type', value: 'application/json' })
      .addBody({ creditNotice: request.creditNotice, issuerSignature: request.issuerSignature })
      .build();
    return this.client.callWithRawResponse<SkiaApi.Receivable>(_request);
  }

  /**
   * SERVED (round-13). Creates a payment ATTEMPT (mapping 1->N — R-1) and returns an UNSIGNED 10-minute Order template. The debtor's agent signs it, BINDS it to the attempt (ORDER_SIGNED's wire path — the bind endpoint POST /v1/invoices/{invoiceId}/payments/{attemptId}/order, round-13 (B); the app lane /api/.../order is the same handler), and settles through the EXISTING /api/commit -> /api/reveal lanes (bearer = debtor; the reveal's Swap event completes the attempt; the ledger maps invoiceId <-> attempt <-> nonce <-> txHash <-> chainId, and chainId is recorded FROM DAY ONE alongside nonce/txHash — Gemini watchout 1, so Phase 2 cross-chain settlement needs no schema surgery). The existing commit/reveal lanes stay BYTE-IDENTICAL (additive-only rule). IDEMPOTENCY (R-1 — the Gemini condition): Idempotency-Key header (declared HERE, round-13 (I), G-4 — the same convention as commit/reveal); a retried intent with the SAME key returns the SAME attempt (200 replay); the same key with a DIFFERENT payload is 409 INVOICE_IDEMPOTENCY_CONFLICT — a network retry never burns a second nonce or double-counts an in-flight payment. NONCE DISCIPLINE (R-2): a fresh nonce per attempt, never reused — even when the previous attempt expired unburned (the bitmap only burns on success); auditability over cleverness: the nonce column is a complete payment history with no exceptions to explain. Attempt state machine (PaymentAttempt.status): INTENT_CREATED -> ORDER_SIGNED (via the bind endpoint) -> SUBMITTED -> RECEIPTED | FAILED | EXPIRED. ACTIVE-CHAIN INHERITANCE (Gemini sharp check 1): the attempt settles on the claim's settleChainId — Phase 1 has ONE active settlement chain and NO per-request cross-chain routing; an intent on a claim whose settleChainId is not the active chain cannot exist (it was refused at ISSUE, INVOICE_CHAIN_NOT_ACTIVE). AMOUNT LAW (round-13 (D), B-4): the template's signerAmount targets the attempt's amount — the outstanding at intent creation BY DEFAULT, or the client-pinned optional `amount` (invoice-currency atomic units, > 0, <= outstanding at intent creation — else 400 INVOICE_AMOUNT_INVALID): partial payment intents EXIST (PARTIALLY_PAID is reachable through this declared lane). The attempt PINS its target (intentAmount, immutable for the attempt's life — replays return the same template, R-1). THE RACE IS DISCLOSED: outstanding can shrink between intent and receipt — the bind's stale-template guard refuses an order whose signer leg exceeds the CURRENT outstanding; two concurrent full-outstanding attempts can both receipt -> surplus (out-of-band, already disclosed). THE DUST LEG IS RECEIPTED AND PINNED: SwapERC20 requires sender.amount > 0 (INVALID_AMOUNT refuted the zero-value sender leg — receipted by the step-3 E2E and the F1 battery), so the template carries target + 1 atomic unit with a 1-unit round-trip dust leg: debtor-cost = target + fee, creditor-net = target, dust returns to the debtor. MULTI-CURRENCY METRIC FROM DAY ONE (Kimi): every attempt records paymentCurrency (null for swap-direct), so multi-currency settlement usage — the USDG-face / USD₮0-settlement lane — is measurable from the FIRST receipted attempt and feeds the R-6 conversion-book inventory decision with data instead of assumptions. TERMINAL-RETRY RULE (Gemini sharp check 2): the Idempotency-Key namespace is scoped PER INVOICE — uniqueness is (invoiceId, idempotencyKey), and the same key on a different invoice names a different attempt; a key on a FAILED/EXPIRED attempt replays the SAME terminal record and NEVER re-executes (a key never resurrects) — the next attempt mints a NEW key (or omits the header for the derived (invoiceId, attemptSeq) key), which allocates the next attemptSeq and a fresh nonce (R-2), so a failed/expired attempt never blocks a legitimate new payment attempt while retries of the SAME attempt stay deduplicated. Attempt rows are permanent (append-only ledger posture): replay-by-key never expires; the only TTLs are the 10-minute Order liveness clock inside the attempt and the attempt's own terminality. TEMPLATES (confirmed vote #3): "swap-direct" (payment currency = invoice currency — the debtor signs, fee semantics follow the RECEIPTED model: debtor-cost = target + 7 bps in the payment token, creditor-net = target); "swap-convert" (currency != payment currency — the DESK quotes the conversion Order, maxHops: 1, real desk conversion inventory — R-6, an ops item, not a protocol change); "swap-sponsored" (RESERVED Phase 2 — requesting it in Phase 1 is 501 PHASE_GATED; behind the public-bundler receipt gate — the surface's ONLY remaining 501, round-13 (A)). feeBearer is a PRICING TERM on the claim (who prices the fee into the deal), never a protocol path. The EXACT leg construction above is receipted by the F1 battery (execute -> verify-by-deltas -> replay-burn) — this spec pins the semantics (who nets what, who pays the fee, where the receipt comes from) AND, since round-13, the receipted dust-leg shape.
   * @param {SkiaApi.PaymentIntentRequest} request
   * @param {InvoiceClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.PaymentIntentResponse>} - Intent created (or the SAME attempt replayed under the same Idempotency-Key)
   *
   * @throws {@link SkiaApi.BadRequestError}
   * @throws {@link SkiaApi.ForbiddenError}
   * @throws {@link SkiaApi.NotFoundError}
   * @throws {@link SkiaApi.ConflictError}
   * @throws {@link SkiaApi.NotImplementedError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.invoice.createPaymentIntent({
   *         invoiceId: "invoiceId",
   *         templateId: "swap-direct"
   *     })
   */
  createPaymentIntent(
    request: SkiaApi.PaymentIntentRequest,
    requestOptions?: InvoiceClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.PaymentIntentResponse> {
    return HttpResponsePromise.fromPromise(this.__createPaymentIntent(request, requestOptions));
  }
  private async __createPaymentIntent(
    request: SkiaApi.PaymentIntentRequest,
    requestOptions?: InvoiceClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.PaymentIntentResponse>> {
    const resolvedConfig = this.getResolvedConfig(this.createPaymentIntentConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('POST')
      .setPath('/v1/invoices/{invoiceId}/payments')
      .setRequestSchema(paymentIntentRequestRequest)
      .addAuthHeaders(
        await resolveAuthHeaders(
          resolvedConfig,
          async () =>
            requireCredential(
              await Supplier.get(resolvedConfig?.token),
              "Please provide 'token' when initializing the client",
            ),
          'Bearer',
        ),
      )
      .setRequestContentType(ContentType.Json)
      .addResponse({
        schema: paymentIntentResponseResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([400, 403, 404, 409, 501])
      .addPathParam({
        key: 'invoiceId',
        value: request.invoiceId,
      })
      .addHeaderParam({
        key: 'Idempotency-Key',
        value: request['Idempotency-Key'],
      })
      .addHeaderParam({ key: 'Content-Type', value: 'application/json' })
      .addBody({
        templateId: request.templateId,
        paymentCurrency: request.paymentCurrency,
        amount: request.amount,
        attemptSeq: request.attemptSeq,
      })
      .build();
    return this.client.callWithRawResponse<SkiaApi.PaymentIntentResponse>(_request);
  }

  /**
   * THE ORDER_SIGNED WIRE PATH (round-13 (B), B-2 — the attempt state machine is drivable from the declared surface: the debtor's agent signs the intent's Order template OFFLINE and posts it here; NO new EIP-712 type — the Order signature IS the payment's signature, the one-pattern rule). TEMPLATE LAW (the two-tier convention, round-13 (C): template law answers 400): the posted order must satisfy the attempt's payment template law — nonce == the attempt's fresh nonce (R-2), signerWallet == the DEBTOR, senderWallet == the creditor, senderToken/signerToken == the template's resolved tokens, senderAmount == the round-trip dust leg (1 atomic unit), protocolFee == the order-struct bps, expiry == mint + 600 (the 10-minute clock — two-clocks rule), signerAmount a positive integer within the CURRENT outstanding + dust (the STALE-TEMPLATE guard: outstanding only shrinks — a template minted before a settlement/credit can never bind; request a fresh intent instead of overpaying); signatureType == 0. THE SIGNATURE MUST RECOVER to the debtor over the exact fields (400 INVOICE_SIGNATURE_INVALID otherwise — SwapERC20 v4 EIP-712 order domain). An expired window (10-minute liveness past mint) refuses 409 INVOICE_STATE_INVALID and flips the attempt EXPIRED (round-13 (C): fold/machine tier — no third status tier). An idempotent re-bind of the SAME order digest returns 200 with the same record; a different order on an ORDER_SIGNED attempt is 409 (one signed Order per attempt). The app lane POST /api/invoices/{invoiceId}/payments/ {attemptId}/order is the SAME handler (one law, two mounts); the custodial DEMO signing path /api/.../sign is the TESTNET-only console convenience (SIGNING_REQUIRES_CUSTODIAL_WALLET).
   * @param {SkiaApi.BindPaymentOrderRequest} request
   * @param {InvoiceClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.BindPaymentOrderResponse>} - Bound (ORDER_SIGNED) — the five-way mapping (invoiceId <-> attempt <-> nonce <-> txHash <-> chainId) now carries orderDigest
   *
   * @throws {@link SkiaApi.BadRequestError}
   * @throws {@link SkiaApi.ForbiddenError}
   * @throws {@link SkiaApi.NotFoundError}
   * @throws {@link SkiaApi.ConflictError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.invoice.bindPaymentOrder({
   *         invoiceId: "invoiceId",
   *         attemptId: "attemptId"
   *     })
   */
  bindPaymentOrder(
    request: SkiaApi.BindPaymentOrderRequest,
    requestOptions?: InvoiceClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.BindPaymentOrderResponse> {
    return HttpResponsePromise.fromPromise(this.__bindPaymentOrder(request, requestOptions));
  }
  private async __bindPaymentOrder(
    request: SkiaApi.BindPaymentOrderRequest,
    requestOptions?: InvoiceClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.BindPaymentOrderResponse>> {
    const resolvedConfig = this.getResolvedConfig(this.bindPaymentOrderConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('POST')
      .setPath('/v1/invoices/{invoiceId}/payments/{attemptId}/order')
      .setRequestSchema(core.cast.identity<unknown>())
      .addAuthHeaders(
        await resolveAuthHeaders(
          resolvedConfig,
          async () =>
            requireCredential(
              await Supplier.get(resolvedConfig?.token),
              "Please provide 'token' when initializing the client",
            ),
          'Bearer',
        ),
      )
      .setRequestContentType(ContentType.Json)
      .addResponse({
        schema: bindPaymentOrderResponseResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([400, 403, 404, 409])
      .addPathParam({
        key: 'invoiceId',
        value: request.invoiceId,
      })
      .addPathParam({
        key: 'attemptId',
        value: request.attemptId,
      })
      .build();
    return this.client.callWithRawResponse<SkiaApi.BindPaymentOrderResponse>(_request);
  }

  /**
   * SERVED (round-13). The fold view of ONE invoice (Receivable). STATUS IS NEVER STORED — it is a PURE FOLD over the append-only event list (property-tested: no unreachable states; overdue/partial always derivable). Money arithmetic is INTEGER atomic-unit math — floats never touch money on this surface. The late fee is a NON-COMPOUNDING read-time accrual on outstanding − disputed (see Receivable for the locked formula; round-13 (H): the clock FREEZES at the DEFAULT event's recordedAt once the invoice is DEFAULTED). Auth: bearer must be the issuer or the debtor (403 otherwise). The events list is included — the audit trail is first-class.
   * @param {SkiaApi.GetInvoiceReceivableRequest} request
   * @param {InvoiceClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.Receivable>} - The fold view (recomputed at read time)
   *
   * @throws {@link SkiaApi.ForbiddenError}
   * @throws {@link SkiaApi.NotFoundError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.invoice.getInvoiceReceivable({
   *         invoiceId: "invoiceId"
   *     })
   */
  getInvoiceReceivable(
    request: SkiaApi.GetInvoiceReceivableRequest,
    requestOptions?: InvoiceClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.Receivable> {
    return HttpResponsePromise.fromPromise(this.__getInvoiceReceivable(request, requestOptions));
  }
  private async __getInvoiceReceivable(
    request: SkiaApi.GetInvoiceReceivableRequest,
    requestOptions?: InvoiceClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.Receivable>> {
    const resolvedConfig = this.getResolvedConfig(this.getInvoiceReceivableConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('GET')
      .setPath('/v1/invoices/{invoiceId}/receivable')
      .setRequestSchema(core.cast.identity<unknown>())
      .addAuthHeaders(
        await resolveAuthHeaders(
          resolvedConfig,
          async () =>
            requireCredential(
              await Supplier.get(resolvedConfig?.token),
              "Please provide 'token' when initializing the client",
            ),
          'Bearer',
        ),
      )
      .setRequestContentType(ContentType.Json)
      .addResponse({
        schema: receivableResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([403, 404])
      .addPathParam({
        key: 'invoiceId',
        value: request.invoiceId,
      })
      .build();
    return this.client.callWithRawResponse<SkiaApi.Receivable>(_request);
  }

  /**
   * SERVED (round-13). Fold views for every invoice where the bearer address is issuer or debtor. Filters: role (issuer|debtor — default: both roles of the caller), status (fold state), currency, settleChainId (numeric). Cursor pagination: limit <= 100 (default 50), cursor = the last invoiceId (lexicographic) — the ledger is append-only so a lexicographic cursor is stable. CURSOR CAVEAT (round-13 (I), G-5): a lexicographic cursor is NOT insertion-monotonic — an invoice issued mid-scan whose id sorts LOWER than the cursor lands on an earlier page and is missed by the CONTINUING scan (a fresh scan without a cursor always sees it); the (recordedAt, invoiceId) stable-scan ordering stays a service change, disclosed rather than silently assumed. Same fold discipline as the single view: integer money math, derived status, read-time non-compounding late-fee accrual (frozen at DEFAULT per round-13 (H)).
   * @param {SkiaApi.ListReceivablesRequest} request
   * @param {InvoiceClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.ListReceivablesResponse>} - Page of fold views + the next cursor (absent on the last page)
   *
   * @throws {@link SkiaApi.ForbiddenError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.invoice.listReceivables()
   */
  listReceivables(
    request: SkiaApi.ListReceivablesRequest = {},
    requestOptions?: InvoiceClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.ListReceivablesResponse> {
    return HttpResponsePromise.fromPromise(this.__listReceivables(request, requestOptions));
  }
  private async __listReceivables(
    request: SkiaApi.ListReceivablesRequest = {},
    requestOptions?: InvoiceClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.ListReceivablesResponse>> {
    const resolvedConfig = this.getResolvedConfig(this.listReceivablesConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('GET')
      .setPath('/v1/receivables')
      .setRequestSchema(core.cast.identity<unknown>())
      .addAuthHeaders(
        await resolveAuthHeaders(
          resolvedConfig,
          async () =>
            requireCredential(
              await Supplier.get(resolvedConfig?.token),
              "Please provide 'token' when initializing the client",
            ),
          'Bearer',
        ),
      )
      .setRequestContentType(ContentType.Json)
      .addResponse({
        schema: listReceivablesResponseResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([403])
      .addQueryParam({
        key: 'role',
        value: request.role,
      })
      .addQueryParam({
        key: 'status',
        value: request.status,
      })
      .addQueryParam({
        key: 'currency',
        value: request.currency,
      })
      .addQueryParam({
        key: 'settleChainId',
        value: request.settleChainId,
      })
      .addQueryParam({
        key: 'limit',
        value: request.limit,
      })
      .addQueryParam({
        key: 'cursor',
        value: request.cursor,
      })
      .build();
    return this.client.callWithRawResponse<SkiaApi.ListReceivablesResponse>(_request);
  }
}
