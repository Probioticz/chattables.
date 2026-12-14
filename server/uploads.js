import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { bad, cleanText, uid } from './util.js';

const IMAGE_SIGNATURES = [
  { mime: 'image/png', ext: 'png', test: (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { mime: 'image/jpeg', ext: 'jpg', test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/gif', ext: 'gif', test: (b) => b.length > 6 && (b.subarray(0, 6).toString('ascii') === 'GIF89a' || b.subarray(0, 6).toString('ascii') === 'GIF87a') },
  { mime: 'image/webp', ext: 'webp', test: (b) => b.length > 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP' },
];

const FILE_TYPES = {
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'application/json': 'json',
  'application/zip': 'zip',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/webm': 'weba',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
};

export function sniffImage(buffer) {
  return IMAGE_SIGNATURES.find((signature) => signature.test(buffer)) || null;
}

function matchesFileSignature(buffer, ext) {
  const head = buffer.subarray(0, 12);
  switch (ext) {
    case 'pdf': return head.subarray(0, 4).toString('ascii') === '%PDF';
    case 'zip':
    case 'docx':
    case 'xlsx':
    case 'pptx': return head[0] === 0x50 && head[1] === 0x4b;
    case 'mp3': return head.subarray(0, 3).toString('ascii') === 'ID3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0);
    case 'ogg': return head.subarray(0, 4).toString('ascii') === 'OggS';
    case 'wav': return head.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WAVE';
    case 'webm': return head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3;
    case 'mp4': return buffer.length > 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp';
    default: return true;
  }
}

export function saveDataUrl(dataUrl, originalName = '') {
  if (typeof dataUrl !== 'string') throw bad('No file supplied.', 'upload');
  const match = /^data:([^;,]+)(?:;[^,]*)?;base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
  if (!match) throw bad('Uploads must be base64 data.', 'upload');
  const declared = match[1].toLowerCase();
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length) throw bad('That file is empty.', 'upload');
  if (buffer.length > config.maxUploadBytes) throw bad('Files can be at most 8 MB.', 'upload');

  const image = sniffImage(buffer);
  if (image) {
    const name = `${uid()}.${image.ext}`;
    fs.writeFileSync(path.join(config.uploadDir, name), buffer, { mode: 0o644 });
    return { url: `/uploads/${name}`, mime: image.mime, size: buffer.length, kind: 'image' };
  }

  const ext = FILE_TYPES[declared];
  if (!ext) throw bad('That file type is not supported.', 'upload');
  if (!matchesFileSignature(buffer, ext)) throw bad('The file contents do not match its type.', 'upload');
  const name = `${uid()}.${ext}`;
  fs.writeFileSync(path.join(config.uploadDir, name), buffer, { mode: 0o644 });
  const displayName = cleanText(String(originalName || '').split(/[\\/]/).pop(), 120, { allowNewlines: false }) || `file.${ext}`;
  return { url: `/uploads/${name}`, mime: declared, size: buffer.length, kind: 'file', name: displayName };
}

export function uploadFile(name) {
  const base = path.basename(name);
  if (!/^[a-f0-9-]{36}\.([a-z0-9]{2,5})$/i.test(base)) return null;
  return path.join(config.uploadDir, base);
}

export function isImageUpload(name) {
  return /\.(png|jpe?g|gif|webp)$/i.test(name);
}
