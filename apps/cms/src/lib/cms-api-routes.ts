import type { CmsRepository } from "./cms-repository";

export interface ApiSession {
  userId: string;
  role: string;
  propertyId: string;
}

export interface ApiResponse<T = unknown> {
  status: number;
  body: T;
}

const FO_ROLES = new Set(["hotel_fo", "hotel_gm", "super_admin"]);

export function createCmsApiHandlers(repo: CmsRepository) {
  return {
    async foCheckOut(input: {
      session: ApiSession | null;
      propertyId: string;
      roomNumber: string;
    }): Promise<ApiResponse> {
      if (!input.session) {
        return { status: 401, body: { error: "Unauthorized" } };
      }
      if (
        !FO_ROLES.has(input.session.role) ||
        input.session.propertyId !== input.propertyId
      ) {
        return { status: 403, body: { error: "Forbidden" } };
      }
      const ok = repo.setRoomStatus(input.propertyId, input.roomNumber, "vacant");
      if (!ok) {
        return { status: 404, body: { error: "Room not found" } };
      }
      return { status: 200, body: { status: "checked_out", roomNumber: input.roomNumber } };
    },

    async syncDelta(input: {
      gatewayToken: string | null;
      propertyId: string;
      sinceSeq: number;
    }): Promise<ApiResponse> {
      if (!input.gatewayToken || !repo.verifyGatewayToken(input.propertyId, input.gatewayToken)) {
        return { status: 401, body: { error: "Unauthorized" } };
      }
      const delta = repo.getDelta(input.propertyId, input.sinceSeq);
      return { status: 200, body: delta };
    },
  };
}
