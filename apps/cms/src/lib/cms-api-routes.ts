import type { CmsRepository } from "./cms-repository";
import { authorizePropertyAccess, type UserRole } from "./rbac";

export interface ApiSession {
  userId: string;
  role: UserRole;
  propertyId: string;
  partnerId?: string;
}

export interface ApiResponse<T = unknown> {
  status: number;
  body: T;
}

const FO_ROLES = new Set<UserRole>(["hotel_fo", "hotel_gm", "super_admin", "partner_admin"]);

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
      if (!FO_ROLES.has(input.session.role)) {
        return { status: 403, body: { error: "Forbidden" } };
      }
      const property = repo.getProperty(input.propertyId);
      if (!property) {
        return { status: 404, body: { error: "Property not found" } };
      }
      const authz = authorizePropertyAccess(
        {
          id: input.session.userId,
          role: input.session.role,
          propertyId: input.session.propertyId,
          partnerId: input.session.partnerId,
        },
        property
      );
      if (authz.status === 403) {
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
