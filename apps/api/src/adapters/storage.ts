import fs from 'node:fs/promises';
import path from 'node:path';
import { Storage } from '@google-cloud/storage';
import sharp from 'sharp';
import type { AppConfig } from '../config.js';
import { hmacSign, hmacVerify, sha256Hex } from '../utils/hash.js';

export interface StorageAdapter {
  getSignedUploadUrl(objectPath: string, mimeType: string, expiresMinutes?: number): Promise<string>;
  getSignedReadUrl(objectPath: string, expiresMinutes?: number): Promise<string>;
  readObject(objectPath: string): Promise<Buffer>;
  writeObject(objectPath: string, data: Buffer, mimeType?: string): Promise<void>;
  objectExists(objectPath: string): Promise<boolean>;
  deleteObject(objectPath: string): Promise<void>;
  verifyAndDerivePreview(
    objectPath: string,
    expectedSha256: string,
    mimeType: string,
  ): Promise<{ byteSize: number; sha256: string; derivedPath: string | null }>;
}

export class LocalDiskStorageAdapter implements StorageAdapter {
  private readonly baseDir: string;

  constructor(private readonly config: AppConfig) {
    this.baseDir = path.resolve(process.cwd(), config.localStorageDir);
  }

  private resolvePath(objectPath: string): string {
    const clean = objectPath.replace(/^\/+/, '').replace(/\.\./g, '');
    return path.join(this.baseDir, clean);
  }

  async getSignedUploadUrl(objectPath: string, _mimeType: string, expiresMinutes = 30): Promise<string> {
    const exp = Date.now() + expiresMinutes * 60_000;
    const payload = `PUT:${objectPath}:${exp}`;
    const sig = hmacSign(payload, this.config.localSigningSecret);
    return `${this.config.apiPublicUrl}/api/v1/dev-storage/object?path=${encodeURIComponent(objectPath)}&exp=${exp}&sig=${sig}`;
  }

  async getSignedReadUrl(objectPath: string, expiresMinutes = 15): Promise<string> {
    const clamped = Math.min(expiresMinutes, 15);
    const exp = Date.now() + clamped * 60_000;
    const payload = `GET:${objectPath}:${exp}`;
    const sig = hmacSign(payload, this.config.localSigningSecret);
    return `/api/v1/dev-storage/object?path=${encodeURIComponent(objectPath)}&exp=${exp}&sig=${sig}`;
  }

  verifySignedUrl(method: 'GET' | 'PUT', objectPath: string, exp: number, sig: string): boolean {
    if (Date.now() > exp) return false;
    return hmacVerify(`${method}:${objectPath}:${exp}`, sig, this.config.localSigningSecret);
  }

  async readObject(objectPath: string): Promise<Buffer> {
    return fs.readFile(this.resolvePath(objectPath));
  }

  async writeObject(objectPath: string, data: Buffer, _mimeType?: string): Promise<void> {
    const full = this.resolvePath(objectPath);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, data);
  }

  async objectExists(objectPath: string): Promise<boolean> {
    try {
      await fs.access(this.resolvePath(objectPath));
      return true;
    } catch {
      return false;
    }
  }

  async deleteObject(objectPath: string): Promise<void> {
    try {
      await fs.unlink(this.resolvePath(objectPath));
    } catch {
      // ignore
    }
  }

  async verifyAndDerivePreview(
    objectPath: string,
    expectedSha256: string,
    mimeType: string,
  ): Promise<{ byteSize: number; sha256: string; derivedPath: string | null }> {
    const data = await this.readObject(objectPath);
    const actualSha = sha256Hex(data);
    if (expectedSha256 && actualSha.toLowerCase() !== expectedSha256.toLowerCase()) {
      throw new Error(`SHA-256 mismatch: expected ${expectedSha256}, got ${actualSha}`);
    }
    let derivedPath: string | null = null;
    if (mimeType.startsWith('image/') && !mimeType.includes('svg')) {
      try {
        // Strip EXIF metadata (rotate respects orientation, then drops EXIF by default)
        const previewBuf = await sharp(data)
          .rotate()
          .resize({ width: 1200, withoutEnlargement: true })
          .webp({ quality: 82 })
          .toBuffer();
        derivedPath = `derived/${objectPath.replace(/^originals\//, '').replace(/\.[^.]+$/, '')}.webp`;
        await this.writeObject(derivedPath, previewBuf, 'image/webp');
      } catch {
        // Non-decodable image fallback: serve original via signed URL
        derivedPath = null;
      }
    }
    return { byteSize: data.byteLength, sha256: actualSha, derivedPath };
  }
}

export class GcsStorageAdapter implements StorageAdapter {
  private readonly storage: Storage;
  private readonly bucketName: string;

  constructor(config: AppConfig, bucketOverride?: string) {
    this.storage = new Storage();
    this.bucketName = bucketOverride || config.gcsMediaBucket;
  }

  async getSignedUploadUrl(objectPath: string, mimeType: string, expiresMinutes = 30): Promise<string> {
    const [url] = await this.storage
      .bucket(this.bucketName)
      .file(objectPath)
      .getSignedUrl({
        version: 'v4',
        action: 'write',
        expires: Date.now() + expiresMinutes * 60_000,
        contentType: mimeType,
      });
    return url;
  }

  async getSignedReadUrl(objectPath: string, expiresMinutes = 15): Promise<string> {
    const clamped = Math.min(expiresMinutes, 15);
    const [url] = await this.storage
      .bucket(this.bucketName)
      .file(objectPath)
      .getSignedUrl({
        version: 'v4',
        action: 'read',
        expires: Date.now() + clamped * 60_000,
      });
    return url;
  }

  async readObject(objectPath: string): Promise<Buffer> {
    const [buf] = await this.storage.bucket(this.bucketName).file(objectPath).download();
    return buf;
  }

  async writeObject(objectPath: string, data: Buffer, mimeType = 'application/octet-stream'): Promise<void> {
    await this.storage.bucket(this.bucketName).file(objectPath).save(data, {
      contentType: mimeType,
      resumable: false,
    });
  }

  async objectExists(objectPath: string): Promise<boolean> {
    const [exists] = await this.storage.bucket(this.bucketName).file(objectPath).exists();
    return exists;
  }

  async deleteObject(objectPath: string): Promise<void> {
    await this.storage.bucket(this.bucketName).file(objectPath).delete({ ignoreNotFound: true });
  }

  async verifyAndDerivePreview(
    objectPath: string,
    expectedSha256: string,
    mimeType: string,
  ): Promise<{ byteSize: number; sha256: string; derivedPath: string | null }> {
    const data = await this.readObject(objectPath);
    const actualSha = sha256Hex(data);
    if (expectedSha256 && actualSha.toLowerCase() !== expectedSha256.toLowerCase()) {
      throw new Error(`SHA-256 mismatch: expected ${expectedSha256}, got ${actualSha}`);
    }
    let derivedPath: string | null = null;
    if (mimeType.startsWith('image/') && !mimeType.includes('svg')) {
      try {
        const previewBuf = await sharp(data)
          .rotate()
          .resize({ width: 1200, withoutEnlargement: true })
          .webp({ quality: 82 })
          .toBuffer();
        derivedPath = `derived/${objectPath.replace(/^originals\//, '').replace(/\.[^.]+$/, '')}.webp`;
        await this.writeObject(derivedPath, previewBuf, 'image/webp');
      } catch {
        derivedPath = null;
      }
    }
    return { byteSize: data.byteLength, sha256: actualSha, derivedPath };
  }
}

export function createStorageAdapter(config: AppConfig, bucketOverride?: string): StorageAdapter {
  if (config.storageMode === 'gcs') {
    return new GcsStorageAdapter(config, bucketOverride);
  }
  return new LocalDiskStorageAdapter(config);
}
