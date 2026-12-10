import { Controller, Get, Post, Req, Res } from "@nestjs/common";
import { RouteSchema } from "@nestjs/platform-fastify";
import type { FastifyReply, FastifyRequest } from "fastify";
import { DeviceService } from "./device.service.ts";
import { PrekeyService } from "./prekey.service.ts";
import type {
  DeviceBody,
  DevicesQuery,
  DeviceParams,
  DeviceQuery,
  PrekeyBody,
  OneTimePrekeyBody,
  SessionHeaders,
} from "./schemas.ts";
import {
  deviceCreateBodySchema,
  devicesQuerySchema,
  deviceParamsSchema,
  deviceQuerySchema,
  signedPrekeyBodySchema,
  oneTimePrekeyBodySchema,
  claimPrekeyBodySchema,
  deviceCreateResponseSchema,
  devicesResponseSchema,
  deviceRevokeResponseSchema,
  deviceResponseSchema,
  identityErrorResponseSchema,
  oneTimePrekeyClaimResponseSchema,
  oneTimePrekeysPublishResponseSchema,
  signedPrekeyPublishResponseSchema,
  signedPrekeyResponseSchema,
} from "./schemas.ts";

type BodyRequest<B, H = SessionHeaders> = FastifyRequest<{ Body: B; Headers: H }>;
type QueryRequest<Q> = FastifyRequest<{ Querystring: Q; Headers: SessionHeaders }>;
type ParamsRequest<P> = FastifyRequest<{ Params: P; Headers: SessionHeaders }>;

/** Maps the eight identity and prekey endpoints onto injectable services. */
@Controller()
export class IdentityController {
  constructor(
    private readonly devices: DeviceService,
    private readonly prekeys: PrekeyService,
  ) {}

  /** Enrolls a device under the configured bootstrap account. */
  @Post("identity/devices")
  @RouteSchema({
    body: deviceCreateBodySchema,
    response: {
      201: deviceCreateResponseSchema,
      400: identityErrorResponseSchema,
      401: identityErrorResponseSchema,
      403: identityErrorResponseSchema,
      404: identityErrorResponseSchema,
      409: identityErrorResponseSchema,
      500: identityErrorResponseSchema,
      503: identityErrorResponseSchema,
    },
  })
  async createDevice(
    @Req() request: BodyRequest<DeviceBody>,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const result = await this.devices.createDevice(request.body, request.headers);
    await reply.code(result.status).send(result.body);
  }

  /** Lists the authenticated user's devices; limit defaults to 50 and is capped at 100. */
  @Get("identity/devices")
  @RouteSchema({
    querystring: devicesQuerySchema,
    response: {
      200: devicesResponseSchema,
      400: identityErrorResponseSchema,
      401: identityErrorResponseSchema,
      403: identityErrorResponseSchema,
      500: identityErrorResponseSchema,
    },
  })
  async listDevices(
    @Req() request: QueryRequest<DevicesQuery>,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const result = await this.devices.listDevices(request.headers, request.query);
    await reply.code(result.status).send(result.body);
  }

  /** Revokes a device and its sessions. */
  @Post("identity/devices/:deviceId/revoke")
  @RouteSchema({
    params: deviceParamsSchema,
    response: {
      200: deviceRevokeResponseSchema,
      400: identityErrorResponseSchema,
      401: identityErrorResponseSchema,
      403: identityErrorResponseSchema,
      404: identityErrorResponseSchema,
      409: identityErrorResponseSchema,
      500: identityErrorResponseSchema,
    },
  })
  async revokeDevice(
    @Req() request: ParamsRequest<DeviceParams>,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const result = await this.devices.revokeDevice(request.headers, request.params);
    await reply.code(result.status).send(result.body);
  }

  /** Returns one device and its identity key. */
  @Get("identity/device")
  @RouteSchema({
    querystring: deviceQuerySchema,
    response: {
      200: deviceResponseSchema,
      400: identityErrorResponseSchema,
      401: identityErrorResponseSchema,
      403: identityErrorResponseSchema,
      404: identityErrorResponseSchema,
      500: identityErrorResponseSchema,
    },
  })
  async getDevice(
    @Req() request: QueryRequest<DeviceQuery>,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const result = await this.devices.getDevice(request.headers, request.query);
    await reply.code(result.status).send(result.body);
  }

  /** Publishes the current signed prekey for the authenticated device. */
  @Post("prekeys/publish")
  @RouteSchema({
    body: signedPrekeyBodySchema,
    response: {
      201: signedPrekeyPublishResponseSchema,
      400: identityErrorResponseSchema,
      401: identityErrorResponseSchema,
      500: identityErrorResponseSchema,
    },
  })
  async publishSignedPrekey(
    @Req() request: BodyRequest<PrekeyBody>,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const result = await this.prekeys.publishSignedPrekey(request.headers, request.body);
    await reply.code(result.status).send(result.body);
  }

  /** Publishes a bounded batch of one-time prekeys. */
  @Post("prekeys/one-time")
  @RouteSchema({
    body: oneTimePrekeyBodySchema,
    response: {
      201: oneTimePrekeysPublishResponseSchema,
      400: identityErrorResponseSchema,
      401: identityErrorResponseSchema,
      500: identityErrorResponseSchema,
    },
  })
  async publishOneTimePrekeys(
    @Req() request: BodyRequest<OneTimePrekeyBody>,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const result = await this.prekeys.publishOneTimePrekeys(request.headers, request.body);
    await reply.code(result.status).send(result.body);
  }

  /** Atomically claims one one-time prekey for a recipient. */
  @Post("prekeys/claim")
  @RouteSchema({
    body: claimPrekeyBodySchema,
    response: {
      200: oneTimePrekeyClaimResponseSchema,
      400: identityErrorResponseSchema,
      401: identityErrorResponseSchema,
      403: identityErrorResponseSchema,
      404: identityErrorResponseSchema,
      500: identityErrorResponseSchema,
    },
  })
  async claimOneTimePrekey(
    @Req() request: BodyRequest<DeviceQuery>,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const result = await this.prekeys.claimOneTimePrekey(request.headers, request.body);
    await reply.code(result.status).send(result.body);
  }

  /**
   * Returns a device's latest signed prekey to any authenticated caller with an active target.
   * This cross-device lookup is the public-key directory used to start conversations; unlike
   * one-time prekey claims, it is not restricted to the caller's user.
   */
  @Get("prekeys/signed")
  @RouteSchema({
    querystring: deviceQuerySchema,
    response: {
      200: signedPrekeyResponseSchema,
      400: identityErrorResponseSchema,
      401: identityErrorResponseSchema,
      404: identityErrorResponseSchema,
      500: identityErrorResponseSchema,
    },
  })
  async getSignedPrekey(
    @Req() request: QueryRequest<DeviceQuery>,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const result = await this.prekeys.getSignedPrekey(request.headers, request.query);
    await reply.code(result.status).send(result.body);
  }
}
