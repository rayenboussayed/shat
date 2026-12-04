import { describe, expect, it } from "vitest";

import { publicErrorBody } from "../../src/app.filter.ts";

describe("publicErrorBody", () => {
  it("maps known statuses to the canonical public body", () => {
    expect(publicErrorBody(401)).toEqual({
      statusCode: 401,
      error: "Unauthorized",
      message: "Authentication is required",
    });
    expect(publicErrorBody(503)).toEqual({
      statusCode: 503,
      error: "Service Unavailable",
      message: "The service is not configured",
    });
  });

  it("reduces unknown statuses to the status code alone", () => {
    expect(publicErrorBody(599)).toEqual({ statusCode: 599 });
  });
});
