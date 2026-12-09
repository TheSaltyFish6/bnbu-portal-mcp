import {sqliteTable,text,integer} from 'drizzle-orm/sqlite-core';
export const mailDrafts=sqliteTable('mail_drafts',{
  id:text('id').primaryKey(),owner:text('owner').notNull(),sender:text('sender').notNull(),
  mimeKey:text('mime_key').notNull(),mimeHash:text('mime_hash').notNull(),preview:text('preview_json').notNull(),
  state:text('state').notNull(),expires:integer('expires_at').notNull(),created:integer('created_at').notNull(),
  sent:integer('sent_at'),result:text('result_json'),
});
export const mailAttachments=sqliteTable('mail_attachments',{
  id:text('id').primaryKey(),owner:text('owner').notNull(),name:text('name').notNull(),
  contentType:text('content_type').notNull(),size:integer('size').notNull(),objectKey:text('object_key').notNull(),
  hash:text('sha256').notNull(),expires:integer('expires_at').notNull(),created:integer('created_at').notNull(),
});
export const mailAccountState=sqliteTable('mail_account_state',{
  id:text('id').primaryKey(),policyKey:text('policy_key').notNull(),updated:integer('updated_at').notNull(),
});

// Session payloads are AES-GCM ciphertext; never store plaintext cookies or sesskey.
export const ispaceSessions=sqliteTable('ispace_sessions',{
  id:text('id').primaryKey(),payload:text('payload'),leaseOwner:text('lease_owner'),
  leaseUntil:integer('lease_until').notNull().default(0),cooldownUntil:integer('cooldown_until').notNull().default(0),failures:integer('failures').notNull().default(0),
});
