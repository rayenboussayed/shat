import { Controller, Header, Post, Req, UseFilters } from "@nestjs/common";
import { RouteSchema } from "@nestjs/platform-fastify";
import type { FastifyRequest } from "fastify";
import type { SessionHeaders } from "../identity/schemas.ts";
import { TurnService } from "./turn.service.ts";
import type { TurnCredentialResponse } from "./turn.service.ts";
import { ServiceUnavailableFilter } from "../admin/service-unavailable.filter.ts";
import { publicErrorResponseSchema } from "../http-schemas.ts";
import { turnCredentialResponseSchema } from "./schemas.ts";

/** Exposes the authenticated TURN credential endpoint. */
@Controller("turn")
@UseFilters(ServiceUnavailableFilter)
export class TurnController {
  constructor(private readonly turn: TurnService) {}

  /** Issues a short-lived TURN credential bound to the session's device. */
  @Post("credentials")
  @Header("cache-control", "no-store")
  @RouteSchema({
    response: {
      201: turnCredentialResponseSchema,
      401: publicErrorResponseSchema,
      503: publicErrorResponseSchema,
    },
  })
  issue(
    @Req() request: FastifyRequest<{ Headers: SessionHeaders }>,
  ): Promise<TurnCredentialResponse> {
    return this.turn.issue(request.headers);
  }
}
