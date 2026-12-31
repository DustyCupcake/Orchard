import { member } from "@/db/schema";

/** The member columns a PersonRef is made of, for a `db.select()`. */
export const personColumns = {
  id: member.id,
  name: member.name,
  avatarColor: member.avatarColor,
  avatarEmoji: member.avatarEmoji,
};
