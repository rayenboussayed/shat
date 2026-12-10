import { Controller, Get, UseFilters, UseGuards } from "@nestjs/common";
import { RouteSchema } from "@nestjs/platform-fastify";
import { AdminGuard } from "../admin/admin.guard.ts";
import { ServiceUnavailableFilter } from "../admin/service-unavailable.filter.ts";
import { publicErrorResponseSchema } from "../http-schemas.ts";
import { telemetrySummaryResponseSchema } from "./schemas.ts";
import { TelemetryService } from "./telemetry.service.ts";
import type { TelemetrySummary } from "./telemetry.service.ts";

/** Admin-only aggregated telemetry. Requires the SHAT_ADMIN_TOKEN header. */
@Controller("telemetry")
@UseGuards(AdminGuard)
@UseFilters(ServiceUnavailableFilter)
export class TelemetryController {
  constructor(private readonly telemetry: TelemetryService) {}

  /** Returns window counters and identifier-free storage totals. */
  @Get("summary")
  @RouteSchema({
    response: {
      200: telemetrySummaryResponseSchema,
      401: publicErrorResponseSchema,
      500: publicErrorResponseSchema,
      503: publicErrorResponseSchema,
    },
  })
  summary(): Promise<TelemetrySummary> {
    return this.telemetry.summary();
  }
}
