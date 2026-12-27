import { cache } from "react";
import { storeHome } from "@/server/services/store-home";

/** The store incharge's Home numbers, loaded once per request and shared by its three blocks. */
export const storeHomeData = cache(() => storeHome());
