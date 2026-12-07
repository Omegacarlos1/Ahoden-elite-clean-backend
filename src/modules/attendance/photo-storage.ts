import type { Knex } from 'knex';

export interface StoredPhoto {
  photo_id: string;
  sha256: string;
  size_bytes: number;
  content: Buffer;
}

export interface PhotoStorage {
  find(executor: Knex | Knex.Transaction, photoId: string): Promise<StoredPhoto | undefined>;
  put(transaction: Knex.Transaction, photoId: string, content: Buffer, sha256: string): Promise<void>;
}

/** Private MySQL byte storage for guarded development and test databases only. */
export class LocalDatabasePhotoStorage implements PhotoStorage {
  async find(executor: Knex | Knex.Transaction, photoId: string): Promise<StoredPhoto | undefined> {
    return executor<StoredPhoto>('local_photo_objects').where({ photo_id: photoId }).first();
  }

  async put(transaction: Knex.Transaction, photoId: string, content: Buffer, sha256: string): Promise<void> {
    await transaction('local_photo_objects').insert({ photo_id: photoId, content, sha256, size_bytes: content.length, created_at: new Date() });
  }
}
