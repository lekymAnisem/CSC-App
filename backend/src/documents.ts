import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import {
  GetObjectCommand,
  PutObjectCommand,
  HeadObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createConnection } from 'node:net';
import { randomUUID, createHash } from 'node:crypto';
import type { Response } from 'express';
import { z } from 'zod';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { JsonBody } from './openapi';
import {
  Actor,
  Current,
  audit,
  db,
  documentUploadsEnabled,
  env,
  lockApplication,
  parse,
  regionFilter,
  uuid,
} from './platform';
import { applicant } from './applications';
const region = env('AWS_REGION', 'ap-southeast-1');
const endpoint = process.env.S3_ENDPOINT;
export const s3 = new S3Client({
  region,
  endpoint,
  forcePathStyle: Boolean(endpoint),
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
});
const uploadEndpoint = process.env.S3_BROWSER_ENDPOINT || endpoint;
const signer = new S3Client({
  region,
  endpoint: uploadEndpoint,
  forcePathStyle: Boolean(uploadEndpoint),
  requestChecksumCalculation: 'WHEN_REQUIRED',
});
const quarantine = () => env('S3_QUARANTINE_BUCKET', 'examdesk-quarantine');
const clean = () => env('S3_CLEAN_BUCKET', 'examdesk-clean');
export const maxUpload = 8 * 1024 * 1024;
export const permittedMime = [
  'image/jpeg',
  'image/png',
  'application/pdf',
] as const;
const uploadInput = z.object({
  applicationId: uuid,
  requirementId: uuid,
  name: z.string().trim().min(1).max(160),
  mime: z.enum(permittedMime),
  bytes: z.number().int().min(1).max(maxUpload),
});
const editable = ['DRAFT', 'FOR_CORRECTION'];

function matchesMime(bytes: Buffer, mime: string) {
  if (mime === 'image/jpeg')
    return bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
  if (mime === 'image/png')
    return bytes
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  return (
    mime === 'application/pdf' && bytes.subarray(0, 5).toString() === '%PDF-'
  );
}
function scan(bytes: Buffer): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({
      host: env('CLAMAV_HOST', '127.0.0.1'),
      port: Number(env('CLAMAV_PORT', '3310')),
    });
    const chunks: Buffer[] = [];
    socket.setTimeout(20000);
    socket.on('timeout', () => socket.destroy(new Error('Scanner timeout')));
    socket.on('error', reject);
    socket.on('connect', () => {
      const size = Buffer.alloc(4);
      size.writeUInt32BE(bytes.length);
      socket.write(
        Buffer.concat([
          Buffer.from('zINSTREAM\0'),
          size,
          bytes,
          Buffer.alloc(4),
        ]),
      );
    });
    socket.on('data', (chunk) => {
      chunks.push(chunk);
      if (chunk.includes(0)) socket.end();
    });
    socket.on('end', () => {
      const result = Buffer.concat(chunks)
        .toString()
        .replaceAll('\0', '')
        .trim();
      if (result === 'stream: OK') resolve(true);
      else if (result.endsWith(' FOUND')) resolve(false);
      else reject(new Error('Scanner unavailable'));
    });
  });
}
export async function scanDocument(id: string) {
  const doc = await db.document.findUnique({ where: { id } });
  if (!doc || doc.status !== 'PENDING') return;
  const result = await s3.send(
    new GetObjectCommand({ Bucket: quarantine(), Key: doc.objectKey }),
  );
  if (
    !result.Body ||
    result.ContentLength !== doc.bytes ||
    doc.bytes > maxUpload
  ) {
    if (result.Body && 'destroy' in result.Body) result.Body.destroy();
    await db.document.updateMany({
      where: { id, status: 'PENDING' },
      data: {
        status: 'REJECTED',
        remarks: 'Uploaded file length differs from the grant',
      },
    });
    return;
  }
  const bytes = Buffer.from(await result.Body.transformToByteArray());
  if (
    bytes.length !== doc.bytes ||
    !matchesMime(bytes, doc.mime) ||
    !(await scan(bytes))
  ) {
    await db.document.updateMany({
      where: { id, status: 'PENDING' },
      data: {
        status: 'REJECTED',
        remarks: 'File did not pass content or malware checks',
      },
    });
    return;
  }
  const key = `clean/${id}/${createHash('sha256').update(bytes).digest('hex')}`;
  await s3.send(
    new PutObjectCommand({
      Bucket: clean(),
      Key: key,
      Body: bytes,
      ContentType: doc.mime,
    }),
  );
  await db.document.updateMany({
    where: { id, status: 'PENDING' },
    data: { cleanKey: key, status: 'CLEAN' },
  });
}
export function getClean(key: string) {
  return s3.send(new GetObjectCommand({ Bucket: clean(), Key: key }));
}
@ApiTags('Private documents')
@ApiCookieAuth()
@Controller('documents')
export class DocumentsController {
  @Post('upload')
  @JsonBody(uploadInput)
  async upload(@Current() actor: Actor, @Body() body: unknown) {
    applicant(actor);
    if (!documentUploadsEnabled())
      throw new ForbiddenException(
        'Document uploads are disabled in load-test mode',
      );
    const data = parse(uploadInput, body);
    const document = await db.$transaction(async (tx) => {
      await lockApplication(tx, data.applicationId);
      const app = await tx.application.findFirst({
        where: { id: data.applicationId, applicantId: actor.id },
      });
      if (!app) throw new NotFoundException();
      if (!editable.includes(app.status))
        throw new ConflictException('Documents are read-only');
      const requirement = await tx.requirement.findFirst({
        where: { id: data.requirementId, examId: app.examId },
      });
      if (
        !requirement ||
        data.bytes > requirement.maxBytes ||
        !requirement.mimeTypes.includes(data.mime)
      )
        throw new ConflictException('File exceeds the configured size or type');
      if (
        (await tx.document.count({
          where: { applicationId: app.id, requirementId: requirement.id },
        })) >= 25
      )
        throw new ConflictException('Upload limit reached. Contact support.');
      return tx.document.create({
        data: { ...data, objectKey: `incoming/${randomUUID()}` },
      });
    });
    const command = new PutObjectCommand({
      Bucket: quarantine(),
      Key: document.objectKey,
      ContentType: data.mime,
      ContentLength: data.bytes,
    });
    const url = await getSignedUrl(signer, command, {
      expiresIn: 180,
      signableHeaders: new Set(['content-type', 'content-length']),
    });
    return { id: document.id, url };
  }
  @Post(':id/complete')
  async complete(@Current() actor: Actor, @Param('id') raw: string) {
    applicant(actor);
    const id = parse(uuid, raw);
    const doc = await db.document.findFirst({
      where: { id, application: { applicantId: actor.id } },
    });
    if (!doc) throw new NotFoundException();
    if (doc.status !== 'UPLOADING') return { status: doc.status };
    let head;
    try {
      head = await s3.send(
        new HeadObjectCommand({ Bucket: quarantine(), Key: doc.objectKey }),
      );
    } catch {
      throw new ConflictException('Upload was not received');
    }
    if (head.ContentLength !== doc.bytes || head.ContentType !== doc.mime)
      throw new ConflictException('Uploaded file does not match the grant');
    return db.$transaction(async (tx) => {
      await lockApplication(tx, doc.applicationId);
      const app = await tx.application.findUniqueOrThrow({
        where: { id: doc.applicationId },
      });
      if (!editable.includes(app.status))
        throw new ConflictException('Documents are read-only');
      if (
        (
          await tx.document.updateMany({
            where: { id, status: 'UPLOADING' },
            data: { status: 'PENDING' },
          })
        ).count
      ) {
        await tx.outbox.create({ data: { kind: 'scan', payload: { id } } });
      }
      return { status: 'PENDING' };
    });
  }
  @Get(':id')
  async read(
    @Current() actor: Actor,
    @Param('id') raw: string,
    @Res() res: Response,
  ) {
    const id = parse(uuid, raw);
    const scope =
      actor.roleId === 'APPLICANT'
        ? { applicantId: actor.id }
        : actor.permissions.includes('review')
          ? {
              submittedAt: { not: null },
              schedule: { center: regionFilter(actor) },
            }
          : null;
    if (!scope) throw new NotFoundException();
    const doc = await db.document.findFirst({
      where: {
        id,
        application: scope,
        status: {
          in:
            actor.roleId === 'APPLICANT'
              ? ['CLEAN', 'VERIFIED']
              : ['CLEAN', 'VERIFIED', 'REJECTED'],
        },
      },
    });
    if (!doc?.cleanKey) throw new NotFoundException();
    const result = await getClean(doc.cleanKey);
    await audit(db, actor.id, 'DOCUMENT_READ', doc.id);
    res
      .type(doc.mime)
      .set(
        'Content-Disposition',
        doc.mime === 'application/pdf'
          ? 'attachment; filename="requirement.pdf"'
          : 'inline',
      );
    res.send(Buffer.from(await result.Body!.transformToByteArray()));
  }
}
