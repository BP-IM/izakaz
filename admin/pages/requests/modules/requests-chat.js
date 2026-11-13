
/* ==========================================================
   IZAKAZ v0.3.0 — REQUEST CHAT
   Version 7.6.8.7

   - Text messages
   - Supabase Realtime
   - Read receipts
   - Read-only closed requests
   - Photo / PDF / DOCX / XLSX attachments
   - Private Supabase Storage
   - Max 5 files, max 10 MB each
   ========================================================== */

const TIMEZONE = "Asia/Almaty";
const BUCKET = "izakaz-request-files";
const MAX_FILES = 5;
const MAX_SIZE = 10 * 1024 * 1024;

const MIME_TYPES = {
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/webp": [".webp"],
  "application/pdf": [".pdf"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"]
};

const FILE_ACCEPT =
  ".jpg,.jpeg,.png,.webp,.pdf,.docx,.xlsx";

function el(tag, className = "", value = null) {
  const node = document.createElement(tag);

  if (className) node.className = className;

  if (value !== null) {
    node.textContent = String(value);
  }

  return node;
}

function formatTime(value) {
  if (!value) return "—";

  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(value));
}

function formatSize(bytes) {
  if (bytes < 1024) return bytes + " Б";

  if (bytes < 1024 * 1024) {
    return (bytes / 1024).toFixed(1) + " КБ";
  }

  return (bytes / (1024 * 1024)).toFixed(2) + " МБ";
}

function errorText(error) {
  return error?.message || "Неизвестная ошибка";
}

function detectMime(file) {
  const extension = "." +
    file.name.split(".").pop().toLowerCase();

  for (const [mime, extensions] of Object.entries(
    MIME_TYPES
  )) {
    if (extensions.includes(extension)) {
      return mime;
    }
  }

  return null;
}

function fileIcon(mime) {
  if (mime.startsWith("image/")) return "Фото";
  if (mime === "application/pdf") return "PDF";
  if (mime.includes("spreadsheet")) return "XLSX";
  if (mime.includes("wordprocessing")) return "DOCX";
  return "Файл";
}

export async function mountRequestChat({
  request,
  db,
  ui,
  container,
  alive,
  personName
}) {
  let disposed = false;
  let sending = false;
  let loadingPromise = null;
  let reloadRequested = false;
  let currentUserId = null;
  let currentStatus = request.status;
  let channel = null;

  let selectedFiles = [];
  let latestRows = [];
  let latestAttachments = [];

  const signedImageUrls = new Map();

  const isActive = () =>
    !disposed &&
    alive() &&
    container.isConnected;

  const canSend = () =>
    ["new", "in_review"].includes(currentStatus);

  // ========================================================
  // DOM
  // ========================================================

  const root = el("div", "rq-chat");
  const toolbar = el("div", "rq-chat-toolbar");

  const title = el(
    "span",
    "rq-chat-heading",
    "Обсуждение заявки"
  );

  const connection = el(
    "span",
    "rq-chat-connection",
    "Подключение..."
  );

  const refresh = ui.button("Обновить", "outline");
  refresh.type = "button";

  toolbar.append(title, connection, refresh);

  const messagesBox = el(
    "div",
    "rq-chat-messages"
  );

  const composer = el(
    "form",
    "rq-chat-composer"
  );

  const textarea = el(
    "textarea",
    "ui-textarea"
  );

  textarea.rows = 2;
  textarea.maxLength = 3000;
  textarea.placeholder = "Написать сообщение...";

  const fileInput = el("input");

  fileInput.type = "file";
  fileInput.accept = FILE_ACCEPT;
  fileInput.multiple = true;
  fileInput.hidden = true;

  const attach = ui.button("Прикрепить", "outline");
  attach.type = "button";
  attach.title = "Прикрепить фото или документ";

  const send = ui.button("Отправить", "primary");
  send.type = "submit";

  const selectedBox = el(
    "div",
    "rq-chat-selected-files"
  );

  const composerActions = el(
    "div",
    "rq-chat-composer-actions"
  );

  composerActions.append(attach, send);

  composer.append(
    textarea,
    fileInput,
    selectedBox,
    composerActions
  );

  const feedback = el(
    "div",
    "rq-chat-feedback"
  );

  const note = el(
    "div",
    "rq-chat-note"
  );

  feedback.hidden = true;

  root.append(
    toolbar,
    messagesBox,
    composer,
    feedback,
    note
  );

  container.replaceChildren(root);

  // ========================================================
  // UI HELPERS
  // ========================================================

  function setFeedback(message = "") {
    if (!isActive()) return;

    feedback.textContent = message;
    feedback.hidden = !message;
  }

  function setConnection(label, online = false) {
    if (!isActive()) return;

    connection.textContent = label;
    connection.style.color = online
      ? "#16803c"
      : "var(--muted)";
  }

  function updateComposer() {
    if (!isActive()) return;

    composer.hidden = !canSend();

    note.textContent = canSend()
      ? "До 5 файлов по 10 МБ · Enter — отправить"
      : "Заявка закрыта. Чат доступен только для чтения.";

    textarea.disabled = sending || !canSend();
    attach.disabled = sending || !canSend();
    send.disabled = sending || !canSend();
  }

  function scrollToBottom() {
    messagesBox.scrollTop =
      messagesBox.scrollHeight;
  }

  function renderSelectedFiles() {
    selectedBox.replaceChildren();

    if (!selectedFiles.length) {
      selectedBox.hidden = true;
      return;
    }

    selectedBox.hidden = false;

    for (const file of selectedFiles) {
      const item = el("div", "rq-chat-selected-item");

      const name = el(
        "span",
        "",
        file.name + " · " + formatSize(file.size)
      );

      const remove = el(
        "button",
        "",
        "×"
      );

      remove.type = "button";
      remove.title = "Убрать файл";
      remove.disabled = sending;

      remove.addEventListener("click", () => {
        if (sending) return;

        selectedFiles = selectedFiles.filter(
          selected => selected !== file
        );

        renderSelectedFiles();
      });

      item.append(name, remove);
      selectedBox.append(item);
    }
  }

  // ========================================================
  // FILE SELECTION
  // ========================================================

  attach.addEventListener("click", () => {
    if (!sending && canSend()) {
      fileInput.click();
    }
  });

  fileInput.addEventListener("change", () => {
    if (!canSend() || sending) return;

    const incoming = Array.from(fileInput.files || []);

    fileInput.value = "";

    if (selectedFiles.length + incoming.length > MAX_FILES) {
      setFeedback(
        "Можно прикрепить максимум 5 файлов."
      );
      return;
    }

    for (const file of incoming) {
      const mime = detectMime(file);

      if (!mime) {
        setFeedback(
          "Недопустимый формат: " + file.name
        );
        return;
      }

      if (file.size <= 0 || file.size > MAX_SIZE) {
        setFeedback(
          "Файл должен быть не больше 10 МБ: " +
          file.name
        );
        return;
      }
    }

    selectedFiles.push(...incoming);

    renderSelectedFiles();
    setFeedback("");
  });

  // ========================================================
  // PRIVATE STORAGE
  // ========================================================

  async function signedUrl(path, expires = 3600) {
    const { data, error } = await db.storage
      .from(BUCKET)
      .createSignedUrl(path, expires);

    if (error) throw error;

    return data.signedUrl;
  }

  async function openAttachment(attachment) {
    try {
      const url = await signedUrl(
        attachment.storage_path,
        300
      );

      const opened = window.open(
        url,
        "_blank",
        "noopener,noreferrer"
      );

      if (!opened) {
        window.location.assign(url);
      }

    } catch (error) {
      setFeedback(
        "Не удалось открыть файл: " +
        errorText(error)
      );
    }
  }

  function attachmentNode(attachment) {
    const wrapper = el(
      "div",
      "rq-chat-attachment"
    );

    const isImage =
      attachment.mime_type?.startsWith("image/");

    if (isImage) {
      const preview = el(
        "button",
        "rq-chat-image-button"
      );

      preview.type = "button";
      preview.title = "Открыть фото";

      const image = el(
        "img",
        "rq-chat-image"
      );

      image.alt = attachment.file_name;
      image.loading = "lazy";

      const cachedUrl = signedImageUrls.get(
        attachment.storage_path
      );

      if (cachedUrl) {
        image.src = cachedUrl;
      } else {
        signedUrl(
          attachment.storage_path,
          3600
        ).then(url => {
          if (!isActive()) return;

          signedImageUrls.set(
            attachment.storage_path,
            url
          );

          image.src = url;
        }).catch(error => {
          console.warn(
            "Photo preview:",
            error
          );
        });
      }

      preview.append(image);

      preview.addEventListener("click", () => {
        openAttachment(attachment);
      });

      wrapper.append(preview);
    }

    const fileButton = el(
      "button",
      "rq-chat-file-button"
    );

    fileButton.type = "button";

    const label = el(
      "span",
      "rq-chat-file-type",
      fileIcon(attachment.mime_type || "")
    );

    const info = el(
      "span",
      "rq-chat-file-info"
    );

    info.append(
      el(
        "strong",
        "",
        attachment.file_name
      ),
      el(
        "small",
        "",
        formatSize(attachment.size_bytes)
      )
    );

    fileButton.append(
      label,
      info,
      el("span", "", "↗")
    );

    fileButton.addEventListener(
      "click",
      () => openAttachment(attachment)
    );

    wrapper.append(fileButton);

    return wrapper;
  }

  // ========================================================
  // RENDER
  // ========================================================

  function renderMessages() {
    if (!isActive()) return;

    messagesBox.replaceChildren();

    if (!latestRows.length) {
      messagesBox.append(
        el(
          "div",
          "rq-chat-empty",
          "Сообщений пока нет. Начните обсуждение."
        )
      );
      return;
    }

    const byMessage = new Map();

    for (const attachment of latestAttachments) {
      if (!byMessage.has(attachment.message_id)) {
        byMessage.set(attachment.message_id, []);
      }

      byMessage.get(attachment.message_id).push(
        attachment
      );
    }

    for (const message of latestRows) {
      const own =
        message.sender_id === currentUserId;

      const line = el(
        "div",
        "rq-chat-line" +
          (own ? " rq-chat-line-own" : "")
      );

      const bubble = el(
        "div",
        "rq-chat-bubble" +
          (own ? " rq-chat-bubble-own" : "")
      );

      const header = el(
        "div",
        "rq-chat-message-header"
      );

      header.append(
        el(
          "strong",
          "",
          own
            ? "Вы"
            : personName(message.sender_id)
        ),
        el(
          "span",
          "",
          formatTime(message.created_at)
        )
      );

      bubble.append(header);

      const attached =
        byMessage.get(message.id) || [];

      // Hide the technical text used for
      // messages containing only attachments.
      if (
        message.message &&
        !(
          message.message === "[Вложения]" &&
          attached.length > 0
        )
      ) {
        bubble.append(
          el(
            "div",
            "rq-chat-message-text",
            message.message
          )
        );
      }

      if (attached.length) {
        const filesBox = el(
          "div",
          "rq-chat-attachments"
        );

        for (const attachment of attached) {
          filesBox.append(
            attachmentNode(attachment)
          );
        }

        bubble.append(filesBox);
      }

      line.append(bubble);
      messagesBox.append(line);
    }

    scrollToBottom();
  }

  // ========================================================
  // REQUEST STATUS
  // ========================================================

  async function refreshRequestStatus() {
    const { data, error } = await db
      .from("requests")
      .select("status")
      .eq("id", request.id)
      .single();

    if (error) throw error;
    if (!isActive()) return;

    currentStatus = data.status;
    updateComposer();
  }

  // ========================================================
  // LOAD CHAT DATA
  // ========================================================

  async function markAsRead() {
    if (!isActive()) return;

    const { error } = await db.rpc(
      "mark_request_messages_read",
      { p_request_id: request.id }
    );

    if (error) {
      console.warn("Mark read:", error);
    }
  }

  async function fetchChat() {
    const [messages, attachments] =
      await Promise.all([
        db.from("request_messages")
          .select(
            "id,request_id,sender_id,message,created_at"
          )
          .eq("request_id", request.id)
          .order("created_at", {
            ascending: true
          })
          .order("id", {
            ascending: true
          })
          .limit(500),

        db.from("request_attachments")
          .select(
            "id,request_id,message_id,file_name," +
            "mime_type,size_bytes,storage_path,created_at"
          )
          .eq("request_id", request.id)
          .order("created_at", {
            ascending: true
          })
          .limit(2500)
      ]);

    if (messages.error) throw messages.error;
    if (attachments.error) throw attachments.error;

    if (!isActive()) return;

    latestRows = messages.data || [];
    latestAttachments = attachments.data || [];

    renderMessages();

    await markAsRead();
  }

  async function loadMessages() {
    if (!isActive()) return;

    if (loadingPromise) {
      reloadRequested = true;
      return loadingPromise;
    }

    loadingPromise = (async () => {
      try {
        do {
          reloadRequested = false;
          refresh.disabled = true;

          await Promise.all([
            fetchChat(),
            refreshRequestStatus()
          ]);

        } while (
          reloadRequested &&
          isActive()
        );

      } catch (error) {
        if (!isActive()) return;

        console.error("Chat loading:", error);

        setFeedback(
          "Не удалось обновить чат: " +
          errorText(error)
        );

      } finally {
        if (isActive()) {
          refresh.disabled = false;
        }
      }
    })();

    try {
      await loadingPromise;
    } finally {
      loadingPromise = null;
    }
  }

  // ========================================================
  // UPLOAD FILES
  // ========================================================

  async function uploadFile(file) {
    const mime = detectMime(file);

    if (!mime) {
      throw new Error(
        "Недопустимый формат файла: " +
        file.name
      );
    }

    if (file.size <= 0 || file.size > MAX_SIZE) {
      throw new Error(
        "Превышен лимит 10 МБ: " +
        file.name
      );
    }

    const ext = MIME_TYPES[mime]
      .find(suffix =>
        file.name.toLowerCase().endsWith(suffix)
      );

    const path =
      request.id + "/" +
      currentUserId + "/" +
      crypto.randomUUID() + ext;

    const { error } = await db.storage
      .from(BUCKET)
      .upload(path, file, {
        contentType: mime,
        upsert: false,
        cacheControl: "3600"
      });

    if (error) throw error;

    return {
      path,
      name: file.name,
      mime,
      size: file.size
    };
  }

  async function registerFile(messageId, uploaded) {
    const { data, error } = await db.rpc(
      "register_request_attachment",
      {
        p_message_id: messageId,
        p_storage_path: uploaded.path,
        p_file_name: uploaded.name,
        p_mime_type: uploaded.mime,
        p_size_bytes: uploaded.size
      }
    );

    if (error) throw error;

    if (data?.success !== true) {
      throw new Error(
        "Сервер не подтвердил вложение."
      );
    }
  }

  // ========================================================
  // SEND MESSAGE + FILES
  // ========================================================

  async function sendMessage(event) {
    event.preventDefault();

    if (
      !isActive() ||
      sending ||
      !canSend()
    ) {
      return;
    }

    const text = textarea.value.trim();
    const files = [...selectedFiles];

    if (!text && !files.length) {
      setFeedback(
        "Введите сообщение или прикрепите файл."
      );
      return;
    }

    if (text.length > 3000) {
      setFeedback(
        "Сообщение не должно превышать 3000 символов."
      );
      return;
    }

    sending = true;
    updateComposer();
    renderSelectedFiles();
    setFeedback("");

    let messageSaved = false;
    let registeredCount = 0;

    try {
      // 1. Upload selected files to private Storage.
      const uploadedFiles = [];

      for (let i = 0; i < files.length; i++) {
        if (!isActive()) return;

        note.textContent =
          `Загрузка файла ${i + 1} из ${files.length}...`;

        const uploaded = await uploadFile(files[i]);

        uploadedFiles.push(uploaded);
      }

      // 2. Save message using the existing secure RPC.
      // A placeholder is used for file-only messages.
      const messageText = text || "[Вложения]";

      note.textContent = "Отправка сообщения...";

      const { data, error } = await db.rpc(
        "send_request_message",
        {
          p_request_id: request.id,
          p_message: messageText
        }
      );

      if (error) throw error;

      if (
        data?.success !== true ||
        !data.id
      ) {
        throw new Error(
          "Сервер не подтвердил сообщение."
        );
      }

      messageSaved = true;

      // 3. Register uploaded files to this message.
      for (let i = 0; i < uploadedFiles.length; i++) {
        note.textContent =
          `Привязка файла ${i + 1} из ` +
          `${uploadedFiles.length}...`;

        await registerFile(
          data.id,
          uploadedFiles[i]
        );

        registeredCount++;
      }

      if (!isActive()) return;

      textarea.value = "";
      selectedFiles = [];

      renderSelectedFiles();

      await loadMessages();

      setFeedback("");

    } catch (error) {
      if (!isActive()) return;

      console.error(
        "Request message / attachment:",
        error
      );

      if (messageSaved) {
        // Message may already exist in Supabase.
        // Avoid resending it automatically.
        textarea.value = "";

        if (registeredCount === files.length) {
          selectedFiles = [];
        } else {
          selectedFiles = [];
        }

        renderSelectedFiles();

        setFeedback(
          "Сообщение сохранено, но не все файлы " +
          "удалось прикрепить: " +
          errorText(error)
        );

        await loadMessages();

      } else {
        // Preserve message text for a possible retry.
        setFeedback(
          "Не удалось отправить: " +
          errorText(error)
        );
      }

      try {
        await refreshRequestStatus();
      } catch (statusError) {
        console.warn(
          "Request status:",
          statusError
        );
      }

    } finally {
      sending = false;

      if (isActive()) {
        updateComposer();
        renderSelectedFiles();

        if (canSend()) {
          textarea.focus();
        }
      }
    }
  }

  // ========================================================
  // REALTIME
  // ========================================================

  function subscribeRealtime() {
    if (!isActive() || channel) return;

    channel = db.channel(
      "izakaz-request-chat-" +
      request.id + "-" +
      crypto.randomUUID()
    );

    channel
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "request_messages",
          filter: "request_id=eq." + request.id
        },
        () => {
          if (isActive()) {
            loadMessages();
          }
        }
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "request_attachments",
          filter: "request_id=eq." + request.id
        },
        () => {
          if (isActive()) {
            loadMessages();
          }
        }
      )
      .subscribe(status => {
        if (!isActive()) return;

        if (status === "SUBSCRIBED") {
          setConnection("В сети", true);
          loadMessages();

        } else if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT"
        ) {
          setConnection("Нет подключения");

        } else if (status === "CLOSED") {
          setConnection("Отключено");
        }
      });
  }

  // ========================================================
  // EVENTS
  // ========================================================

  refresh.addEventListener(
    "click",
    () => loadMessages()
  );

  composer.addEventListener(
    "submit",
    sendMessage
  );

  textarea.addEventListener(
    "keydown",
    event => {
      if (
        event.key === "Enter" &&
        !event.shiftKey &&
        !event.isComposing
      ) {
        event.preventDefault();
        composer.requestSubmit();
      }
    }
  );

  // ========================================================
  // INITIALIZATION
  // ========================================================

  messagesBox.append(
    el(
      "p",
      "rq-chat-empty",
      "Загрузка сообщений..."
    )
  );

  const {
    data: authData,
    error: authError
  } = await db.auth.getUser();

  if (authError) throw authError;

  if (!authData?.user?.id) {
    throw new Error(
      "Сессия пользователя не найдена."
    );
  }

  currentUserId = authData.user.id;

  if (isActive()) {
    updateComposer();
    renderSelectedFiles();
    subscribeRealtime();

    await loadMessages();
  }

  // ========================================================
  // CLEANUP
  // ========================================================

  return () => {
    if (disposed) return;

    disposed = true;

    if (channel) {
      db.removeChannel(channel).catch(error => {
        console.warn(
          "Request chat cleanup:",
          error
        );
      });

      channel = null;
    }

    signedImageUrls.clear();
  };
}
