import type { FastifyReply } from 'fastify';

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  errors?: unknown;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly type: string;
  public readonly title: string;
  public readonly errors?: unknown;

  constructor(status: number, type: string, title: string, detail: string, errors?: unknown) {
    super(detail);
    this.status = status;
    this.type = type;
    this.title = title;
    this.errors = errors;
  }
}

export function sendProblem(reply: FastifyReply, err: ApiError | ProblemDetails) {
  const body: ProblemDetails = {
    type: err.type,
    title: err.title,
    status: err.status,
    detail: err instanceof ApiError ? err.message : err.detail,
    ...(err.errors ? { errors: err.errors } : {}),
  };
  return reply.code(body.status).type('application/problem+json').send(body);
}
