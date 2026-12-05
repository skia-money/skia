import {
  ListReceivablesRequestRole,
  listReceivablesRequestRole,
} from '../../types/ListReceivablesRequestRole';
import { InvoiceStatus, invoiceStatus } from '../../../../types/InvoiceStatus';

export interface ListReceivablesRequest {
  role?: ListReceivablesRequestRole;
  status?: InvoiceStatus;
  currency?: string;
  settleChainId?: number;
  limit?: number;
  cursor?: string;
}
