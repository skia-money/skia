import { UserOpRequestCallsItem, userOpRequestCallsItem } from '../../types/UserOpRequestCallsItem';
import { UserOpRequestPurpose, userOpRequestPurpose } from '../../types/UserOpRequestPurpose';
import { UserOpRequestCalls } from '../../../../types/UserOpRequestCalls';

export interface UserOpRequest {
  address: string;
  calls: UserOpRequestCallsItem[];
  purpose?: UserOpRequestPurpose;
}

export namespace UserOpRequest {
  export type Calls = UserOpRequestCalls;
  export namespace Calls {
    export type Item = UserOpRequestCallsItem;
  }
  export type Purpose = UserOpRequestPurpose;
  export const Purpose = UserOpRequestPurpose;
}
