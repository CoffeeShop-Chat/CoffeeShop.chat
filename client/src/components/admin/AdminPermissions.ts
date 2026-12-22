import { createContext, useContext } from "react";
import { permissionKeys, type Permission } from "@shared/adminPermissions";

export const AdminPermissions =
  createContext<readonly Permission[]>(permissionKeys);
export function useGrant(key: Permission) {
  return useContext(AdminPermissions).includes(key);
}
