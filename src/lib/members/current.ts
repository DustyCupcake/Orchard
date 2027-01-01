import { and, eq, isNull } from "drizzle-orm";
import { member } from "@/db/schema";

/**
 * The people who are members now. Somebody who left keeps a row, so that what
 * they did still reads as somebody's: resolve names with the community alone,
 * and use this wherever people are listed, counted, chosen or told something.
 */
export function membersOf(communityId: string) {
  return and(eq(member.communityId, communityId), isNull(member.leftAt));
}
