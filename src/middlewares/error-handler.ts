import { Request, Response, NextFunction } from 'express';
import multer from 'multer';

export const failure = (status: number, code: string, message: string) => Object.assign(new Error(message), { status, code });

export const errorMiddleware = (err: any, req: Request, res: Response, next: NextFunction): Response | void => {
  if (res.headersSent) {
    return next(err);
  }

  const response: { status: boolean; message: string; error?: string; data?: unknown; errors?: unknown; code?: string } = {
    status: false,
    message: err.message || 'Internal Server Error',
    error: err.message || 'Something went wrong'
  };

  if (typeof err.code === 'string') {
    response.code = err.code;
  }

  const serverError = (status: number) => res.status(status).json({
    status: false, message: 'Internal Server Error', error: 'Internal Server Error',
    correlationId: res.locals?.correlationId
  }).end();

  const statusCode = err.status || 500;
  if (err.data !== undefined) response.data = err.data;
  if (err.errors !== undefined) response.errors = err.errors;

  console.error({ name: err.name, method: req.method, statusCode: err.status, correlationId: res.locals?.correlationId, message: err.message, stack: err.stack });

  if (err instanceof multer.MulterError) {
    let message = 'File upload error';
    switch (err.code) {
      case 'LIMIT_FILE_SIZE':
        message = 'File too large. Max allowed size is 5MB.';
        break;
      case 'LIMIT_FILE_COUNT':
        message = 'Too many files uploaded.';
        break;
      case 'LIMIT_UNEXPECTED_FILE':
        message = 'Unexpected file format.';
        break;
      default:
        message = 'File upload error';
        break;
    }
    return res.status(400).json({ status: false, message, error: err.message }).end();
  }

  switch (err.name) {
    case 'BadRequestError':
      return res.status(400).json({ status: false, message: 'Bad Request', error: err.message }).end();

    case 'JsonWebTokenError':
    case 'InvalidTokenError':
      return res.status(401).json({ status: false, message: 'Invalid token', error: err.message }).end();

    case 'TokenExpiredError':
    case 'UnauthorizedError':
      return res.status(401).json({ status: false, message: 'Token expired or unauthorized', error: err.message }).end();

    case 'ForbiddenError':
      return res.status(403).json({ status: false, message: 'Access Forbidden', error: err.message }).end();

    case 'NotFoundError':
      return res.status(404).json({ status: false, message: 'Resource Not Found', error: err.message }).end();

    case 'MethodNotAllowedError':
      return res.status(405).json({ status: false, message: 'Method Not Allowed', error: err.message }).end();

    case 'NotAcceptableError':
      return res.status(406).json({ status: false, message: 'Not Acceptable', error: err.message }).end();

    case 'RequestTimeoutError':
      return res.status(408).json({ status: false, message: 'Request Timeout', error: err.message }).end();

    case 'ConflictError':
      return res.status(409).json({ status: false, message: 'Conflict', error: err.message }).end();

    case 'LengthRequiredError':
      return res.status(411).json({ status: false, message: 'Length Required', error: err.message }).end();

    case 'PreconditionFailedError':
      return res.status(412).json({ status: false, message: err.message || 'Precondition Failed', error: err.message, data: err.data }).end();

    case 'UnsupportedMediaTypeError':
      return res.status(415).json({ status: false, message: 'Unsupported Media Type', error: err.message }).end();

    case 'RangeNotSatisfiableError':
      return res.status(416).json({ status: false, message: 'Range Not Satisfiable', error: err.message }).end();

    case 'ExpectationFailedError':
      return res.status(417).json({ status: false, message: 'Expectation Failed', error: err.message }).end();

    case 'TooManyRequestsError':
      return res.status(429).json({ status: false, message: 'Too Many Requests', error: err.message }).end();

    case 'UnavailableForLegalReasonsError':
      return res.status(451).json({ status: false, message: 'Unavailable For Legal Reasons', error: err.message }).end();

    case 'InternalServerError':
      return serverError(500);

    case 'NotImplementedError':
      return serverError(501);

    case 'BadGatewayError':
      return serverError(502);

    case 'ServiceUnavailableError':
      return serverError(503);

    case 'GatewayTimeoutError':
      return serverError(504);

    case 'InsufficientStorageError':
      return serverError(507);

    case 'LoopDetectedError':
      return serverError(508);

    case 'NotExtendedError':
      return serverError(510);

    case 'NetworkAuthenticationRequiredError':
      return serverError(511);

    case 'ValidationError':
      return res.status(422).json({ status: false, message: 'Validation Error', error: 'Validation Error' }).end();

    case 'MongoServerError':
      if (err.code === 11000) {
        return res.status(409).json({ status: false, message: 'Duplicate value', error: 'Duplicate value' }).end();
      }
      return serverError(500);

    case 'CastError':
      return res.status(400).json({ status: false, message: 'Invalid ID format', error: 'Invalid ID format' }).end();
  }

  switch (err.code) {
    case 'LIMIT_FILE_SIZE':
      return res.status(400).json({ status: false, message: 'File too large', error: err.message }).end();
    case 'LIMIT_FILE_COUNT':
      return res.status(400).json({ status: false, message: 'Too many files', error: err.message }).end();
    case 'LIMIT_UNEXPECTED_FILE':
      return res.status(400).json({ status: false, message: 'Unexpected file', error: err.message }).end();
  }

  if (!Number.isInteger(statusCode) || statusCode < 400 || statusCode > 599) return serverError(500);
  if (statusCode >= 500) return serverError(statusCode);
  return res.status(statusCode).json(response).end();
};
