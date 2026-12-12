import { integer, sqliteTable, text, index } from "drizzle-orm/sqlite-core";

export const guests = sqliteTable("guests", {
  id: text("id").primaryKey(),
  state: text("state").notNull(),
  version: integer("version").notNull().default(0),
  expires: integer("expires").notNull()
}, table => [index("guests_expiry").on(table.expires)]);

export const reviews = sqliteTable("reviews", {
  id: text("id").primaryKey(),
  guest: text("guest").notNull().references(() => guests.id, { onDelete: "cascade" }),
  content: text("content").notNull(),
  expires: integer("expires").notNull()
}, table => [
  index("reviews_owner").on(table.guest, table.expires),
  index("reviews_expiry").on(table.expires)
]);

export const usage = sqliteTable("usage", {
  bucket: text("bucket").primaryKey(),
  calls: integer("calls").notNull(),
  expires: integer("expires").notNull()
});
