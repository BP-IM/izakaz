/* Initial attachments: same private Storage/RPC contract as Admin chat */
import { mimeOf } from './requests-utils.js';
const BUCKET = 'izakaz-request-files';
const MAX_SIZE = 10 * 1024 * 1024;

export function validateAttachments(fileInput) {
  const files = Array.from(fileInput.files || []);
  if (files.length > 5) throw new Error('Можно прикрепить максимум 5 файлов');
  for (const file of files) {
    if (!mimeOf(file)) throw new Error('Недопустимый формат: ' + file.name);
    if (file.size <= 0 || file.size > MAX_SIZE) throw new Error('Лимит 10 МБ: ' + file.name);
  }
  return files;
}

export async function attachInitialFiles(ctx, requestId, files, onProgress = () => {}) {
  if (!files.length) return;
  const uploaded = [];
  let messageSaved = false;
  try {
    for (let i = 0; i < files.length; i++) {
      onProgress(`Загрузка файла ${i + 1} из ${files.length}...`);
      const file = files[i];
      const ext = '.' + file.name.split('.').pop().toLowerCase();
      const path = `${requestId}/${ctx.userId}/${crypto.randomUUID()}${ext}`;
      const { error } = await ctx.db.storage.from(BUCKET)
        .upload(path, file, { contentType: mimeOf(file), upsert: false, cacheControl: '3600' });
      if (error) throw error;
      uploaded.push({ file, path });
    }
    onProgress('Создание сообщения с вложениями...');
    const { data, error } = await ctx.db.rpc('send_request_message', {
      p_request_id: requestId, p_message: '[Вложения к заявке]'
    });
    if (error) throw error;
    if (data?.success !== true || !data.id) throw new Error('Сервер не подтвердил сообщение');
    messageSaved = true;
    for (const { file, path } of uploaded) {
      const { data: result, error: registerError } = await ctx.db.rpc('register_request_attachment', {
        p_message_id: data.id, p_storage_path: path,
        p_file_name: file.name, p_mime_type: mimeOf(file), p_size_bytes: file.size
      });
      if (registerError) throw registerError;
      if (result?.success !== true) throw new Error('Не удалось зарегистрировать: ' + file.name);
    }
  } catch (error) {
    if (!messageSaved && uploaded.length) {
      const { error: cleanupError } = await ctx.db.storage.from(BUCKET)
        .remove(uploaded.map(item => item.path));
      if (cleanupError) console.warn('Storage cleanup:', cleanupError);
    }
    throw error;
  }
}
