
/* ==========================================================
   IZAKAZ v0.3.0 — Restaurant Requests Chat
   8.3.6 + 8.3.7
   Messages / Authors / Realtime / Private Attachments
   ========================================================== */

import { mimeOf } from "./requests-utils.js";

const BUCKET = "izakaz-request-files";
const MAX_FILES = 5;
const MAX_SIZE = 10 * 1024 * 1024;
const OPEN_STATUSES = new Set(["new", "in_review"]);

const FILE_ACCEPT = ".jpg,.jpeg,.png,.webp,.pdf,.docx,.xlsx";

function create(tag, className = "", text = null) {
  const node = document.createElement(tag);

  if (className) node.className = className;
  if (text !== null) node.textContent = String(text);

  return node;
}

function formatTime(value) {
  if (!value) return "—";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";

  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Asia/Almaty",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  }).format(date);
}

function formatSize(bytes) {
  const value = Number(bytes) || 0;

  if (value < 1024) return value + " Б";

  if (value < 1024 * 1024) {
    return (value / 1024).toFixed(1) + " КБ";
  }

  return (value / (1024 * 1024)).toFixed(2) + " МБ";
}

function fileType(mime = "") {
  if (mime.startsWith("image/")) return "Фото";
  if (mime === "application/pdf") return "PDF";
  if (mime.includes("spreadsheet")) return "XLSX";
  if (mime.includes("wordprocessing")) return "DOCX";
  return "Файл";
}

function checkRpc(data) {
  if (
    !data ||
    typeof data !== "object" ||
    data.success === false ||
    data.ok === false ||
    data.error
  ) {
    const reason =
      data?.error ||
      data?.message ||
      "Сервер не подтвердил операцию";

    throw new Error(
      typeof reason === "string"
        ? reason
        : JSON.stringify(reason)
    );
  }
}

export function mountRequestsChat(ctx, options) {
  const {
    requestId,
    status,
    alive,
    onRead = () => {}
  } = options;

  const ui = window.RestaurantUI;
  const controller = new AbortController();

  let disposed = false;
  let sending = false;
  let loading = false;
  let pendingRefresh = false;
  let channel = null;
  let refreshTimer = null;
  let userId = null;
  let currentStatus = status;

  let selectedFiles = [];
  let latestMessages = [];
  let latestAttachments = [];

  const authorNames = new Map();
  const signedImages = new Map();

  const root = create("section", "rr-chat");

  const heading = create("div", "rr-chat-heading");
  const title = create("h3", "", "Чат заявки");
  const connection = create(
    "span",
    "rr-chat-state",
    "Подключение..."
  );

  heading.append(title, connection);

  const messages = create("div", "rr-chat-messages");
  messages.setAttribute("role", "log");
  messages.setAttribute("aria-label", "Сообщения заявки");

  const feedback = create("p", "rr-chat-feedback");
  feedback.hidden = true;

  const form = create("form", "rr-chat-form");
  const input = create("textarea", "rr-chat-input");

  input.placeholder = "Напишите сообщение...";
  input.rows = 2;
  input.maxLength = 3000;
  input.setAttribute("aria-label", "Текст сообщения");

  const fileInput = create("input");
  fileInput.type = "file";
  fileInput.accept = FILE_ACCEPT;
  fileInput.multiple = true;
  fileInput.hidden = true;

  const attachButton = create(
    "button",
    "rr-chat-attach",
    "Прикрепить"
  );
  attachButton.type = "button";

  const sendButton = create(
    "button",
    "rr-chat-send",
    "Отправить"
  );
  sendButton.type = "submit";

  const selectedBox = create(
    "div",
    "rr-chat-selected-files"
  );

  const actions = create(
    "div",
    "rr-chat-actions"
  );

  actions.append(attachButton, sendButton);

  const composer = create(
    "div",
    "rr-chat-composer"
  );

  composer.append(
    input,
    fileInput,
    selectedBox,
    actions
  );

  form.append(composer);

  const note = create(
    "p",
    "rr-chat-note",
    "До 5 файлов по 10 МБ · Enter — отправить"
  );

  const refreshButton = create(
    "button",
    "rr-chat-refresh",
    "Обновить"
  );
  refreshButton.type = "button";

  const toolbar = create(
    "div",
    "rr-chat-toolbar"
  );
  toolbar.append(heading, refreshButton);

  root.append(
    toolbar,
    messages,
    feedback,
    form,
    note
  );

  function active() {
    return !disposed && alive();
  }

  function canSend() {
    return OPEN_STATUSES.has(currentStatus);
  }

  function showFeedback(text = "", error = false) {
    if (!active()) return;

    feedback.textContent = text;
    feedback.hidden = !text;
    feedback.dataset.error = String(error);
  }

  function updateComposer() {
    if (!active()) return;

    form.hidden = !canSend();

    input.disabled = sending || !canSend();
    attachButton.disabled = sending || !canSend();
    sendButton.disabled = sending || !canSend();

    sendButton.textContent = sending
      ? "Отправка..."
      : "Отправить";

    note.textContent = canSend()
      ? "До 5 файлов по 10 МБ · Enter — отправить"
      : "Заявка закрыта. Чат доступен только для чтения.";
  }

  function authorName(senderId) {
    return authorNames.get(senderId) ||
      (senderId === userId ? "Вы" : "Участник обсуждения");
  }

  async function loadAuthorNames(rows) {
    const ids = [
      ...new Set(
        rows.map(item => item.sender_id).filter(Boolean)
      )
    ];

    if (
      !ids.length ||
      ids.every(id => authorNames.has(id))
    ) {
      return;
    }

    try {
      const { data, error } = await ctx.db.rpc(
        "get_request_chat_authors",
        { p_request_id: requestId }
      );

      if (error) throw error;
      if (!active()) return;

      for (const item of data || []) {
        const name = String(item.full_name || "").trim();

        if (name) {
          authorNames.set(item.sender_id, name);
        }
      }
    } catch (error) {
      console.warn("Chat authors:", error.message);
    }
  }

  function renderSelectedFiles() {
    selectedBox.replaceChildren();

    selectedBox.hidden = selectedFiles.length === 0;

    for (const file of selectedFiles) {
      const chip = create("div", "rr-chat-selected-item");

      const label = create(
        "span",
        "",
        file.name + " · " + formatSize(file.size)
      );

      const remove = create("button", "", "×");
      remove.type = "button";
      remove.title = "Убрать файл";
      remove.disabled = sending;

      remove.addEventListener("click", () => {
        if (sending) return;

        selectedFiles = selectedFiles.filter(
          item => item !== file
        );

        renderSelectedFiles();
      });

      chip.append(label, remove);
      selectedBox.append(chip);
    }
  }

  function validateFile(file) {
    const mime = mimeOf(file);

    if (!mime) {
      throw new Error("Недопустимый формат: " + file.name);
    }

    if (file.size <= 0 || file.size > MAX_SIZE) {
      throw new Error(
        "Размер файла должен быть от 1 байта до 10 МБ: " +
        file.name
      );
    }

    return mime;
  }

  fileInput.addEventListener(
    "change",
    () => {
      if (!active() || sending || !canSend()) return;

      const incoming = [...(fileInput.files || [])];
      fileInput.value = "";

      try {
        if (selectedFiles.length + incoming.length > MAX_FILES) {
          throw new Error(
            "Можно прикрепить максимум 5 файлов"
          );
        }

        for (const file of incoming) {
          validateFile(file);
        }

        selectedFiles.push(...incoming);

        renderSelectedFiles();
        showFeedback("");

      } catch (error) {
        showFeedback(error.message, true);
      }
    },
    { signal: controller.signal }
  );

  attachButton.addEventListener(
    "click",
    () => {
      if (active() && canSend() && !sending) {
        fileInput.click();
      }
    },
    { signal: controller.signal }
  );

  async function signedUrl(path, lifetime = 300) {
    const { data, error } = await ctx.db.storage
      .from(BUCKET)
      .createSignedUrl(path, lifetime);

    if (error) throw error;

    if (!data?.signedUrl) {
      throw new Error("Не удалось получить ссылку на файл");
    }

    return data.signedUrl;
  }

  async function openAttachment(item) {
    // Open an empty tab synchronously, before await,
    // to avoid browser popup blocking.
    const tab = window.open(
      "about:blank",
      "_blank"
    );

    try {
      const url = await signedUrl(
        item.storage_path,
        300
      );

      if (!active()) {
        tab?.close();
        return;
      }

      if (tab) {
        tab.opener = null;
        tab.location.replace(url);
      } else {
        const link = create("a");
        link.href = url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        document.body.append(link);
        link.click();
        link.remove();
      }

    } catch (error) {
      tab?.close();

      if (active()) {
        showFeedback(
          "Не удалось открыть файл: " + error.message,
          true
        );
      }
    }
  }

  function attachmentNode(item) {
    const wrapper = create(
      "div",
      "rr-chat-attachment"
    );

    const isImage = String(
      item.mime_type || ""
    ).startsWith("image/");

    if (isImage) {
      const preview = create(
        "button",
        "rr-chat-image-button"
      );
      preview.type = "button";
      preview.title = "Открыть фото";

      const image = create("img", "rr-chat-image");
      image.alt = item.file_name || "Фото";
      image.loading = "lazy";

      const cached = signedImages.get(item.storage_path);

      if (cached) {
        image.src = cached;
      } else {
        signedUrl(item.storage_path, 900)
          .then(url => {
            if (!active() || !image.isConnected) return;

            signedImages.set(item.storage_path, url);
            image.src = url;
          })
          .catch(error => {
            console.warn(
              "Photo preview:",
              error.message
            );
          });
      }

      preview.append(image);

      preview.addEventListener(
        "click",
        () => openAttachment(item)
      );

      wrapper.append(preview);
    }

    const fileButton = create(
      "button",
      "rr-chat-file-button"
    );
    fileButton.type = "button";

    const type = create(
      "span",
      "rr-chat-file-type",
      fileType(item.mime_type)
    );

    const details = create(
      "span",
      "rr-chat-file-info"
    );

    details.append(
      create("strong", "", item.file_name || "Файл"),
      create("small", "", formatSize(item.size_bytes))
    );

    fileButton.append(
      type,
      details,
      create("span", "", "↗")
    );

    fileButton.addEventListener(
      "click",
      () => openAttachment(item)
    );

    wrapper.append(fileButton);

    return wrapper;
  }

  function renderRows() {
    const nearBottom =
      messages.scrollHeight -
      messages.scrollTop -
      messages.clientHeight < 100;

    const firstRender = !messages.dataset.loaded;

    const byMessage = new Map();

    for (const item of latestAttachments) {
      if (!byMessage.has(item.message_id)) {
        byMessage.set(item.message_id, []);
      }

      byMessage.get(item.message_id).push(item);
    }

    const fragment = document.createDocumentFragment();

    if (!latestMessages.length) {
      fragment.append(
        create(
          "p",
          "rr-chat-empty",
          "Сообщений пока нет. Начните переписку."
        )
      );
    }

    for (const item of latestMessages) {
      const own = Boolean(
        userId && item.sender_id === userId
      );

      const bubble = create(
        "div",
        "rr-chat-bubble " +
        (own ? "rr-chat-own" : "rr-chat-other")
      );

      const author = create(
        "div",
        "rr-chat-author",
        authorName(item.sender_id)
      );

      const attached = byMessage.get(item.id) || [];

      bubble.append(author);

      // Technical placeholders are hidden when files exist.
      const technicalText = [
        "[Вложения]",
        "[Вложения к заявке]"
      ].includes(item.message);

      if (item.message && !(technicalText && attached.length)) {
        bubble.append(
          create(
            "div",
            "rr-chat-text",
            item.message
          )
        );
      }

      if (attached.length) {
        const filesBox = create(
          "div",
          "rr-chat-attachments"
        );

        for (const attachment of attached) {
          filesBox.append(
            attachmentNode(attachment)
          );
        }

        bubble.append(filesBox);
      }

      const time = create(
        "time",
        "rr-chat-time",
        formatTime(item.created_at)
      );

      bubble.append(time);
      fragment.append(bubble);
    }

    messages.replaceChildren(fragment);

    if (nearBottom || firstRender) {
      messages.scrollTop = messages.scrollHeight;
    }

    messages.dataset.loaded = "true";
  }

  async function refreshStatus() {
    const { data, error } = await ctx.db
      .from("requests")
      .select("status")
      .eq("id", requestId)
      .eq("restaurant_id", ctx.restaurantId)
      .single();

    if (error) throw error;
    if (!active()) return;

    currentStatus = data.status;
    updateComposer();
  }

  async function markRead() {
    if (!active()) return;

    try {
      const { data, error } = await ctx.db.rpc(
        "mark_request_messages_read",
        { p_request_id: requestId }
      );

      if (error) throw error;
      checkRpc(data);

      if (active()) onRead();

    } catch (error) {
      console.warn("Chat mark read:", error.message);
    }
  }

  async function loadMessages(markAsRead = true) {
    if (!active()) return;

    if (loading) {
      pendingRefresh = true;
      return;
    }

    loading = true;
    refreshButton.disabled = true;

    try {
      const [messageResult, attachmentResult] =
        await Promise.all([
          ctx.db
            .from("request_messages")
            .select(
              "id,request_id,sender_id,message,created_at"
            )
            .eq("request_id", requestId)
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
            .limit(500)
            .abortSignal(controller.signal),

          ctx.db
            .from("request_attachments")
            .select(
              "id,request_id,message_id,file_name," +
              "mime_type,size_bytes,storage_path,created_at"
            )
            .eq("request_id", requestId)
            .order("created_at", { ascending: true })
            .limit(2500)
            .abortSignal(controller.signal)
        ]);

      if (messageResult.error) throw messageResult.error;
      if (attachmentResult.error) throw attachmentResult.error;

      if (!active()) return;

      const rows = messageResult.data || [];

      await loadAuthorNames(rows);

      if (!active()) return;

      latestMessages = rows;
      latestAttachments = attachmentResult.data || [];

      renderRows();
      showFeedback("");

      await refreshStatus();

      if (markAsRead) {
        await markRead();
      }

    } catch (error) {
      if (!active()) return;

      console.error("Chat loading:", error);

      showFeedback(
        "Не удалось загрузить чат: " + error.message,
        true
      );

    } finally {
      loading = false;

      if (active()) {
        refreshButton.disabled = false;

        if (pendingRefresh) {
          pendingRefresh = false;
          scheduleRefresh();
        }
      }
    }
  }

  function scheduleRefresh() {
    if (!active()) return;

    clearTimeout(refreshTimer);

    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      loadMessages(true);
    }, 300);
  }

  async function uploadFile(file) {
    const mime = validateFile(file);

    const extension =
      "." + file.name.split(".").pop().toLowerCase();

    const path =
      requestId + "/" +
      userId + "/" +
      crypto.randomUUID() +
      extension;

    const { error } = await ctx.db.storage
      .from(BUCKET)
      .upload(path, file, {
        contentType: mime,
        cacheControl: "3600",
        upsert: false
      });

    if (error) throw error;

    return {
      path,
      name: file.name,
      mime,
      size: file.size
    };
  }

  async function registerFile(messageId, file) {
    const { data, error } = await ctx.db.rpc(
      "register_request_attachment",
      {
        p_message_id: messageId,
        p_storage_path: file.path,
        p_file_name: file.name,
        p_mime_type: file.mime,
        p_size_bytes: file.size
      }
    );

    if (error) throw error;
    checkRpc(data);
  }

  async function send(event) {
    event.preventDefault();

    if (!active() || sending || !canSend()) return;

    const text = input.value.trim();
    const files = [...selectedFiles];

    if (!text && !files.length) {
      showFeedback(
        "Напишите сообщение или прикрепите файл.",
        true
      );
      return;
    }

    if (text.length > 3000) {
      showFeedback(
        "Максимум 3000 символов.",
        true
      );
      return;
    }

    sending = true;
    updateComposer();
    renderSelectedFiles();
    showFeedback("");

    const uploaded = [];
    let messageSaved = false;
    let registeredCount = 0;

    try {
      // Check status again before uploading files.
      await refreshStatus();

      if (!canSend()) {
        throw new Error(
          "Заявка уже обработана. Отправка недоступна."
        );
      }

      for (let index = 0; index < files.length; index++) {
        if (!active()) return;

        note.textContent =
          `Загрузка файла ${index + 1} из ${files.length}...`;

        uploaded.push(await uploadFile(files[index]));
      }

      if (!active()) return;

      note.textContent = "Отправка сообщения...";

      const { data, error } = await ctx.db.rpc(
        "send_request_message",
        {
          p_request_id: requestId,
          p_message: text || "[Вложения]"
        }
      );

      if (error) throw error;
      checkRpc(data);

      if (!data.id) {
        throw new Error(
          "Сервер не вернул ID сообщения"
        );
      }

      messageSaved = true;

      for (let index = 0; index < uploaded.length; index++) {
        note.textContent =
          `Регистрация файла ${index + 1} из ${uploaded.length}...`;

        await registerFile(data.id, uploaded[index]);
        registeredCount++;
      }

      if (!active()) return;

      input.value = "";
      selectedFiles = [];
      renderSelectedFiles();

      await loadMessages(true);

      ui?.toast?.(
        "Сообщение отправлено",
        "success"
      );

    } catch (error) {
      console.error("Chat send:", error);

      // If message insertion failed, remove orphaned
      // Storage objects uploaded during this attempt.
      if (!messageSaved && uploaded.length) {
        const { error: cleanupError } =
          await ctx.db.storage
            .from(BUCKET)
            .remove(uploaded.map(item => item.path));

        if (cleanupError) {
          console.warn(
            "Storage cleanup:",
            cleanupError.message
          );
        }
      }

      if (!active()) return;

      if (messageSaved) {
        input.value = "";
        selectedFiles = [];
        renderSelectedFiles();

        showFeedback(
          "Сообщение создано, но не все вложения " +
          "зарегистрированы (" +
          registeredCount + "/" + files.length +
          "). Не отправляйте сообщение повторно. " +
          error.message,
          true
        );

        await loadMessages(true);

      } else {
        showFeedback(
          "Не удалось отправить: " + error.message,
          true
        );
      }

      ui?.toast?.(
        "Ошибка отправки: " + error.message,
        "error",
        6000
      );

    } finally {
      sending = false;

      if (active()) {
        updateComposer();
        renderSelectedFiles();

        if (canSend()) {
          input.focus();
        }
      }
    }
  }

  function subscribe() {
    channel = ctx.db.channel(
      "rr-chat-" + requestId + "-" + crypto.randomUUID()
    );

    channel
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "request_messages",
          filter: "request_id=eq." + requestId
        },
        scheduleRefresh
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "request_attachments",
          filter: "request_id=eq." + requestId
        },
        scheduleRefresh
      )
      .subscribe(value => {
        if (!active()) return;

        if (value === "SUBSCRIBED") {
          connection.textContent = "В сети";
          connection.dataset.online = "true";
          scheduleRefresh();

        } else if (
          value === "CHANNEL_ERROR" ||
          value === "TIMED_OUT"
        ) {
          connection.textContent = "Нет подключения";
          connection.dataset.online = "false";

        } else if (value === "CLOSED") {
          connection.textContent = "Отключено";
          connection.dataset.online = "false";
        }
      });
  }

  async function init() {
    messages.append(
      create(
        "p",
        "rr-chat-empty",
        "Загрузка сообщений..."
      )
    );

    try {
      const { data, error } =
        await ctx.db.auth.getUser();

      if (error) throw error;

      userId = data?.user?.id;

      if (!userId) {
        throw new Error(
          "Сессия пользователя не найдена"
        );
      }

      await loadMessages(true);

      if (active()) {
        subscribe();
      }

    } catch (error) {
      if (!active()) return;

      showFeedback(
        "Ошибка инициализации: " + error.message,
        true
      );
    }
  }

  form.addEventListener(
    "submit",
    send,
    { signal: controller.signal }
  );

  input.addEventListener(
    "keydown",
    event => {
      if (
        event.key === "Enter" &&
        !event.shiftKey &&
        !event.isComposing
      ) {
        event.preventDefault();
        form.requestSubmit();
      }
    },
    { signal: controller.signal }
  );

  refreshButton.addEventListener(
    "click",
    () => loadMessages(true),
    { signal: controller.signal }
  );

  updateComposer();
  init();

  return {
    element: root,

    refresh: () => loadMessages(true),

    cleanup() {
      disposed = true;
      controller.abort();

      clearTimeout(refreshTimer);
      refreshTimer = null;

      signedImages.clear();

      if (channel) {
        const oldChannel = channel;
        channel = null;

        ctx.db.removeChannel(oldChannel).catch(
          error => console.warn(
            "Chat channel cleanup:",
            error
          )
        );
      }
    }
  };
}
