import { SkiaApiError } from '../../http/errors/throwable-error';
import { RawResponse } from '../../http/utils/fetcher';
import { Error_ } from '../types/Error_';

export class UnprocessableEntityError extends SkiaApiError {
  public declare readonly body: Error_;

  constructor(body: Error_, rawResponse?: RawResponse) {
    super({ message: 'UnprocessableEntityError', statusCode: 422, body, rawResponse });
    Object.setPrototypeOf(this, new.target.prototype);
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, this.constructor);
    }

    this.name = 'UnprocessableEntityError';
  }
}
