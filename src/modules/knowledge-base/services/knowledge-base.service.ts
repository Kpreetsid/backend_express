import fs from 'node:fs/promises';
import path from 'node:path';
import { Types } from 'mongoose';
import { KnowledgeBaseGuide, KnowledgeBaseGuideModel } from '@modules/knowledge-base/models/knowledge-base.model';

const uploadsRoot = path.resolve(__dirname, '../../../../uploadFiles');
const defaultGuideRoot = path.join(uploadsRoot, 'knowledge_base');

function assertPrivateGuideRoot(root: string, uploadRoot = uploadsRoot, allowedRoot = defaultGuideRoot): void {
  const relative = path.relative(uploadRoot, root);
  const inUploads = relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep));
  if (inUploads && root !== allowedRoot) {
    throw Object.assign(new Error('Knowledge Base storage must use the reserved knowledge_base directory or a separate private directory.'), { status: 500 });
  }
}

export const guideFilesDirectory = (): string => {
  const setting = process.env.KNOWLEDGE_BASE_FILES_DIR?.trim();
  if (!setting) return defaultGuideRoot;
  if (!path.isAbsolute(setting)) {
    throw Object.assign(new Error('KNOWLEDGE_BASE_FILES_DIR must be an absolute private path.'), { status: 500 });
  }
  const configured = path.resolve(setting);
  assertPrivateGuideRoot(configured);
  return configured;
};

const unavailable = (): Error => Object.assign(new Error('This guide is unavailable.'), { status: 404 });

export async function resolveGuidePdf(fileName: string, root = guideFilesDirectory()): Promise<string> {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.pdf$/i.test(fileName)) {
    throw unavailable();
  }
  try {
    const [realRoot, realFile] = await Promise.all([
      fs.realpath(root), fs.realpath(path.join(root, fileName))
    ]);
    const realUploads = await fs.realpath(uploadsRoot).catch(() => uploadsRoot);
    const actualReservedRoot = path.join(realUploads, 'knowledge_base');
    assertPrivateGuideRoot(realRoot, realUploads, actualReservedRoot);
    if (!realFile.startsWith(realRoot + path.sep)) { throw unavailable(); }
    const stats = await fs.stat(realFile);
    if (!stats.isFile()) { throw unavailable(); }
    const file = await fs.open(realFile, 'r');
    try {
      const signature = Buffer.alloc(5);
      await file.read(signature, 0, 5, 0);
      if (signature.toString('ascii') !== '%PDF-') { throw unavailable(); }
    } finally {
      await file.close();
    }
    return realFile;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (['ENOENT', 'ENOTDIR', 'EACCES'].includes(code || '')) { throw unavailable(); }
    throw error;
  }
}

export const knowledgeBaseService = {
  async listGuides() {
    const guides = await KnowledgeBaseGuideModel.find({ published: true })
      .select('_id title description category size updatedAt').sort({ title: 1 }).lean().exec();
    return guides.map(guide => ({
      id: String(guide._id), title: guide.title, description: guide.description,
      category: guide.category, size: guide.size, updatedAt: guide.updatedAt
    }));
  },

  async findPublishedGuide(id: string): Promise<KnowledgeBaseGuide> {
    if (!/^[a-f0-9]{24}$/i.test(id)) { throw unavailable(); }
    const guide = await KnowledgeBaseGuideModel.findOne({
      _id: new Types.ObjectId(id), published: true
    }).lean().exec();
    if (!guide) { throw unavailable(); }
    return guide;
  }
};
