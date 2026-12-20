import { cache } from "react";
import { leadHome } from "@/server/services/lead-home";

/** The production lead's numbers, loaded once per request and shared by the tiles and the machines. */
export const leadHomeData = cache(() => leadHome());
